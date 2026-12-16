"""Bounded asynchronous search and page reading, independent of model engines."""
from __future__ import annotations

import asyncio
import contextvars
import ipaddress
import json
import logging
import re
import socket
from html.parser import HTMLParser
from typing import Any
from urllib.parse import quote, unquote, urlencode, urljoin, urlsplit

import httpx

from .web_activity import _url, normalize_activity
from .web_tools_settings import DEEPSEEK_SEARCH_ENDPOINT, WebToolsSettingsStore

MAX_QUERIES = 4
MAX_QUERY_LENGTH = 300
MAX_RESULTS = 16
MAX_RESPONSE_BYTES = 512_000
MAX_TEXT_LENGTH = 100_000
MAX_REDIRECTS = 4
REQUEST_TIMEOUT = 20.0

# HTTP clients can log upstream response headers at DEBUG, and a misbehaving
# provider might echo its credential there. Redact only while a web-tools
# request is active; unrelated requests and their logs are left alone.
_log_secrets: contextvars.ContextVar[tuple[str, ...]] = contextvars.ContextVar('web_tools_log_secrets', default=())


class _SecretLogFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        secrets = _log_secrets.get()
        if secrets:
            message = record.getMessage()
            for secret in secrets:
                message = message.replace(secret, '[redacted]')
                if '%' in secret:
                    message = re.sub(re.escape(secret), '[redacted]', message, flags=re.IGNORECASE)
            record.msg, record.args = message, ()
        return True


for _logger_name in ('httpx', 'httpcore.connection', 'httpcore.http11', 'httpcore.http2'):
    logging.getLogger(_logger_name).addFilter(_SecretLogFilter())


class WebToolsError(Exception):
    def __init__(self, code: str, message: str, *, status: int = 400) -> None:
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def _address_allowed(address: str, allow_private: bool) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if ip.is_unspecified or ip.is_multicast or (isinstance(ip, ipaddress.IPv6Address) and ip.scope_id):
        return False
    # Some Python versions mark reserved IPv6 translation ranges as global.
    # They can tunnel a private IPv4 target, so do not treat them as public.
    return allow_private or (ip.is_global and not ip.is_reserved)


async def _resolve(host: str, port: int, allow_private: bool) -> str:
    try:
        literal = ipaddress.ip_address(host)
        addresses = [str(literal)]
    except ValueError:
        try:
            records = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except (OSError, UnicodeError):
            raise WebToolsError('dns_failed', '无法解析目标地址。', status=502) from None
        addresses = list(dict.fromkeys(record[4][0] for record in records))
    if not addresses or len(addresses) > 64 or any(not _address_allowed(ip, allow_private) for ip in addresses):
        raise WebToolsError('address_blocked', '目标地址不允许访问；私网需要明确启用。', status=403)
    # Resolve once per hop and connect to that exact address. This also prevents
    # the HTTP client from resolving a different address after validation.
    return addresses[0]


def _origin(url: str) -> tuple[str, str | None, int]:
    parts = urlsplit(url)
    return parts.scheme, parts.hostname, parts.port or (443 if parts.scheme == 'https' else 80)


class _PageText(HTMLParser):
    _skip_tags = {'script', 'style', 'noscript', 'template', 'svg', 'head'}
    _block_tags = {'p', 'div', 'section', 'article', 'main', 'header', 'footer', 'li', 'br', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote'}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.skip: list[str] = []
        self.in_title = False
        self.title: list[str] = []
        self.text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if tag == 'title' and self.skip == ['head']:
            self.in_title = True
        if self.skip:
            if tag in self._skip_tags:
                self.skip.append(tag)
            return
        if tag in self._skip_tags:
            self.skip.append(tag)
        elif tag in self._block_tags:
            self.text.append('\n')

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag == 'title':
            self.in_title = False
        if self.skip:
            if tag == self.skip[-1]:
                self.skip.pop()
            return
        if tag in self._block_tags:
            self.text.append('\n')

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title.append(data)
        elif not self.skip:
            self.text.append(data)

    def values(self) -> tuple[str, str]:
        title = ' '.join(''.join(self.title).split())[:240]
        text = '\n'.join(' '.join(line.split()) for line in ''.join(self.text).splitlines())
        return title, re.sub(r'\n{3,}', '\n\n', text).strip()


class WebToolsService:
    def __init__(self, settings: WebToolsSettingsStore, *, timeout: float = REQUEST_TIMEOUT) -> None:
        self.settings = settings
        self.timeout = timeout

    async def _request(self, url: str, *, method: str = 'GET', payload: dict[str, Any] | None = None,
                       headers: dict[str, str] | None = None, allow_private: bool = False,
                       same_origin_redirects: bool = False) -> tuple[str, int, dict[str, str], bytes, bool]:
        current = _url(url)
        if not current:
            raise WebToolsError('invalid_url', '网址无效，只支持不含凭据的 HTTP 或 HTTPS 地址。')
        first_origin = _origin(current)

        async def send() -> tuple[str, int, dict[str, str], bytes, bool]:
            nonlocal current
            for hop in range(MAX_REDIRECTS + 1):
                parts = urlsplit(current)
                hostname = parts.hostname
                assert hostname is not None
                port = parts.port or (443 if parts.scheme == 'https' else 80)
                ip = await _resolve(hostname, port, allow_private)
                pinned = httpx.URL(current).copy_with(host=ip)
                request_headers = {'Host': parts.netloc, 'Accept-Encoding': 'identity', 'User-Agent': 'DevWisp-WebTools/1.0'}
                request_headers.update(headers or {})
                # A fresh client per hop prevents connection reuse across distinct
                # hostnames which happen to resolve to the same address.
                async with httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=self.timeout) as client:
                    async with client.stream(method, pinned, json=payload, headers=request_headers,
                                             extensions={'sni_hostname': hostname}) as response:
                        status = response.status_code
                        if status in {301, 302, 303, 307, 308}:
                            location = response.headers.get('location')
                            if hop == MAX_REDIRECTS or not location:
                                raise WebToolsError('redirect_failed', '重定向次数过多或缺少目标地址。', status=502)
                            target = _url(urljoin(current, location))
                            if not target:
                                raise WebToolsError('invalid_redirect', '重定向目标网址无效。', status=502)
                            if same_origin_redirects and _origin(target) != first_origin:
                                raise WebToolsError('unsafe_redirect', '搜索服务不能重定向到其他地址。', status=502)
                            if method != 'GET' and status not in {307, 308}:
                                raise WebToolsError('redirect_failed', '搜索服务的重定向不支持此请求。', status=502)
                            current = target
                            continue
                        if not 200 <= status < 300:
                            if url == DEEPSEEK_SEARCH_ENDPOINT and method == 'POST':
                                errors = {
                                    401: ('authentication_failed', 'DeepSeek 搜索密钥无效，请检查 API 密钥。'),
                                    402: ('insufficient_balance', 'DeepSeek 账户余额不足。'),
                                    429: ('rate_limited', 'DeepSeek 搜索请求过于频繁，请稍后重试。'),
                                }
                                if status in errors:
                                    raise WebToolsError(*errors[status], status=502)
                            code = 'authentication_failed' if status in {401, 403} else 'http_error'
                            raise WebToolsError(code, f'目标服务返回 HTTP {status}。', status=502)
                        encoding = response.headers.get('content-encoding', '').strip().lower()
                        if encoding not in ('', 'identity'):
                            raise WebToolsError('unsupported_encoding', '目标服务使用了不支持的压缩格式。', status=502)
                        data = bytearray()
                        truncated = False
                        async for chunk in response.aiter_raw(chunk_size=16_384):
                            remaining = MAX_RESPONSE_BYTES - len(data)
                            if len(chunk) > remaining:
                                data.extend(chunk[:remaining])
                                truncated = True
                                break
                            data.extend(chunk)
                        return current, status, dict(response.headers), bytes(data), truncated
            raise WebToolsError('redirect_failed', '重定向次数过多。', status=502)

        authorization = (headers or {}).get('Authorization', '')
        secret = authorization.removeprefix('Bearer ') if authorization.startswith('Bearer ') else ''
        redactions = tuple({value for value in (secret, quote(secret, safe=''), repr(secret.encode())[2:-1]) if value})
        token = _log_secrets.set(redactions)
        try:
            return await asyncio.wait_for(send(), timeout=self.timeout)
        except asyncio.TimeoutError:
            raise WebToolsError('timeout', '网页请求超时。', status=504) from None
        except httpx.TimeoutException:
            raise WebToolsError('timeout', '网页请求超时。', status=504) from None
        except (httpx.HTTPError, OSError, ValueError):
            raise WebToolsError('connection_failed', '无法连接目标服务。', status=502) from None
        finally:
            _log_secrets.reset(token)

    async def search(self, queries: list[str]) -> dict[str, Any]:
        if not isinstance(queries, list) or not 1 <= len(queries) <= MAX_QUERIES:
            raise WebToolsError('invalid_queries', f'请提供 1 至 {MAX_QUERIES} 个搜索词。')
        if any(not isinstance(q, str) or not q.strip() or len(q) > MAX_QUERY_LENGTH for q in queries):
            raise WebToolsError('invalid_queries', '搜索词为空或过长。')
        queries = list(dict.fromkeys(query.strip() for query in queries))
        settings = self.settings.snapshot()
        provider, endpoint, secret = settings['provider'], settings['endpoint'], settings['apiKey']
        if provider == 'none' or not endpoint:
            raise WebToolsError('not_configured', '尚未配置搜索服务。')
        if provider == 'tavily' and not secret:
            raise WebToolsError('not_configured', 'Tavily 尚未配置 API 密钥。')
        if provider == 'deepseek':
            if not secret:
                raise WebToolsError('not_configured', 'DeepSeek 搜索尚未配置 API 密钥。')
            if any(len(query) > 128 for query in queries):
                raise WebToolsError('invalid_queries', 'DeepSeek 搜索词最多 128 个字符。')

        async def one(query: str) -> tuple[list[dict[str, Any]], bool]:
            if provider == 'searxng':
                target = endpoint + '?' + urlencode({'q': query, 'format': 'json'})
                method, body = 'GET', None
            elif provider == 'deepseek':
                target, method = endpoint, 'POST'
                body = {'query': query, 'count': 5, 'need_content': False}
            else:
                target, method = endpoint, 'POST'
                body = {'query': query, 'max_results': MAX_RESULTS, 'include_raw_content': False}
            headers = {'Accept': 'application/json'}
            if secret:
                headers['Authorization'] = 'Bearer ' + secret
            _, _, _, raw, cut = await self._request(
                target, method=method, payload=body, headers=headers,
                allow_private=settings['allowPrivateNetwork'], same_origin_redirects=True)
            if cut:
                raise WebToolsError('response_too_large', '搜索服务返回内容过长。', status=502)
            try:
                data = json.loads(raw)
            except (ValueError, UnicodeDecodeError, RecursionError):
                raise WebToolsError('invalid_response', '搜索服务未返回有效的 JSON。', status=502) from None
            if not isinstance(data, dict) or not isinstance(data.get('results'), list):
                raise WebToolsError('invalid_response', '搜索服务返回的数据格式无效。', status=502)
            results = []
            redactions = [secret, quote(secret, safe='')] if secret else []
            for item in data['results'][:128]:
                if not isinstance(item, dict) or not isinstance(item.get('url'), str):
                    continue
                if secret and (any(value and value in item['url'] for value in redactions)
                               or secret in unquote(item['url'])):
                    continue
                def safe(value: Any) -> Any:
                    if not isinstance(value, str):
                        return None
                    for token in redactions:
                        if token:
                            value = value.replace(token, '[redacted]')
                    return value
                if provider == 'deepseek':
                    results.append({'url': item['url'], 'title': safe(item.get('title')),
                                    'snippet': safe(item.get('snippet')) or safe(item.get('summary')),
                                    'siteName': safe(item.get('site_name')), 'publishedAt': safe(item.get('date'))})
                    continue
                results.append({'url': item['url'], 'title': safe(item.get('title')),
                                'snippet': safe(item.get('content')),
                                'siteName': safe(item.get('siteName')),
                                'publishedAt': safe(item.get('publishedDate') if provider == 'searxng' else item.get('published_date'))})
            return results, len(data['results']) > 128

        outcomes = await asyncio.gather(*(one(query) for query in queries), return_exceptions=True)
        sources: list[dict[str, Any]] = []
        errors: list[dict[str, str]] = []
        truncated = False
        for query, outcome in zip(queries, outcomes):
            if isinstance(outcome, asyncio.CancelledError):
                raise outcome
            if isinstance(outcome, BaseException):
                if not isinstance(outcome, WebToolsError):
                    raise outcome
                errors.append({'query': query, 'code': outcome.code, 'message': outcome.message})
            else:
                rows, cut = outcome
                sources.extend(rows)
                truncated |= cut
        if len(errors) == len(queries):
            first = outcomes[0]
            assert isinstance(first, WebToolsError)
            raise first
        activity = normalize_activity({'kind': 'search', 'queries': queries, 'sources': sources,
                                       'error': f"{len(errors)} 个搜索失败：{errors[0]['message']}" if errors else None,
                                       'truncated': truncated}, 'search')
        return {'webActivity': activity, 'errors': errors}

    async def fetch(self, url: str) -> dict[str, Any]:
        requested = _url(url)
        if not requested:
            raise WebToolsError('invalid_url', '网址无效，只支持不含凭据的 HTTP 或 HTTPS 地址。')
        settings = self.settings.snapshot()
        final_url, status, headers, raw, truncated = await self._request(
            requested, allow_private=settings['allowPrivateNetwork'], headers={'Accept': 'text/html, text/plain;q=0.9, application/xhtml+xml;q=0.8'})
        content_type = headers.get('content-type', '').lower()
        media_type = content_type.split(';', 1)[0].strip()
        if not (media_type.startswith('text/') or media_type in {
            'application/xhtml+xml', 'application/json', 'application/xml', 'application/javascript',
        }):
            raise WebToolsError('unsupported_content', '仅支持 HTML 和文本网页。', status=415)
        charset_match = re.search(r'charset\s*=\s*["\']?([a-z0-9._-]+)', content_type)
        charset = charset_match.group(1) if charset_match else 'utf-8'
        try:
            decoded = raw.decode(charset, errors='replace')
        except (LookupError, ValueError):
            raise WebToolsError('unsupported_content', '网页字符编码不受支持。', status=415) from None
        if '\0' in decoded:
            raise WebToolsError('unsupported_content', '仅支持 HTML 和文本网页。', status=415)
        title = ''
        if media_type in {'text/html', 'application/xhtml+xml'}:
            parser = _PageText()
            parser.feed(decoded)
            title, content = parser.values()
        else:
            content = decoded.strip()
        if len(content) > MAX_TEXT_LENGTH:
            content, truncated = content[:MAX_TEXT_LENGTH], True
        activity = normalize_activity({'kind': 'fetch', 'requestedUrl': requested, 'sources': [
            {'url': requested, 'title': title, 'fetchedUrl': final_url, 'fetchStatus': status, 'truncated': truncated}],
            'truncated': truncated}, 'fetch')
        return {'content': content, 'title': title or None, 'finalUrl': final_url, 'status': status,
                'truncated': truncated, 'webActivity': activity}
