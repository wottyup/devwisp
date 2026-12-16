"""Bounded projections of recognised native web-tool activity.

Tool results and arbitrary model text are deliberately not parsed for links.
Adapters supply structured fields only when the native tool format is known.
"""
from __future__ import annotations

import hashlib
import ipaddress
import json
import re
import unicodedata
from typing import Any
from urllib.parse import urlsplit, urlunsplit

MAX_SOURCES = 16
MAX_ACTIVITY_BYTES = 24_000
MAX_URL = 2_048
_MAX_INPUT_SOURCES = 128
_TOOL_KINDS = {
    ('Claude Code', 'WebSearch'): 'search',
    ('Claude Code', 'WebFetch'): 'fetch',
    ('DeepSeek Harness', 'web_search'): 'search',
    ('DeepSeek Harness', 'web_fetch'): 'fetch',
    ('devwisp_web', 'web_search'): 'search',
    ('devwisp_web', 'web_fetch'): 'fetch',
}


def shared_claude_tool(name: Any) -> str | None:
    return {'mcp__devwisp_web__web_search': 'web_search',
            'mcp__devwisp_web__web_fetch': 'web_fetch'}.get(name) if isinstance(name, str) else None


def shared_claude_result(name: Any, arguments: Any, block: Any) -> dict[str, Any] | None:
    return _shared_mcp_result(shared_claude_tool(name), arguments, block)


def _shared_mcp_result(tool: str | None, arguments: Any, block: Any) -> dict[str, Any] | None:
    """Recover only our exact MCP tool's JSON result, never arbitrary tool text."""
    if tool not in ('web_search', 'web_fetch') or not isinstance(block, dict):
        return None
    content = block.get('content')
    if isinstance(content, list) and len(content) == 1 and isinstance(content[0], dict) and content[0].get('type') == 'text':
        content = content[0].get('text')
    if not isinstance(content, str) or len(content) > 1_000_000:
        return None
    try:
        result = json.loads(content)
    except (ValueError, RecursionError):
        return None
    call_id = result.get('callId') if isinstance(result, dict) else None
    if not isinstance(call_id, str) or not re.fullmatch(r'[0-9a-f]{32}', call_id):
        return None
    kind = 'search' if tool == 'web_search' else 'fetch'
    activity = normalize_activity(result.get('webActivity'), kind)
    failure = result.get('error')
    if activity is None and isinstance(failure, dict):
        args = arguments if isinstance(arguments, dict) else {}
        activity = normalize_activity({'kind': kind, 'queries': args.get('queries'), 'requestedUrl': args.get('url'),
                                       'sources': [], 'error': failure.get('message')}, kind)
    if activity is None:
        return None
    return {'id': f'web-{call_id}', 'type': 'dynamicToolCall', 'server': 'devwisp_web', 'tool': tool,
            'status': 'failed' if block.get('is_error') is True or isinstance(failure, dict) else 'completed',
            'webActivity': activity}


def _url(value: Any) -> str | None:
    """Validate and canonicalise a display URL without fetching or resolving it."""
    if not isinstance(value, str) or not value or len(value) > MAX_URL:
        return None
    if any(char.isspace() or unicodedata.category(char).startswith('C') for char in value):
        return None
    try:
        parts = urlsplit(value)
        scheme = parts.scheme.lower()
        if scheme not in {'http', 'https'} or not parts.netloc or parts.username is not None or parts.password is not None:
            return None
        hostname, port = parts.hostname, parts.port
        if not hostname:
            return None
        if ':' in hostname:
            host = f'[{ipaddress.IPv6Address(hostname).compressed}]'
        else:
            host = hostname.encode('idna').decode('ascii').lower().rstrip('.')
            labels = host.split('.')
            if len(host) > 253 or any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in labels):
                return None
        if port is not None and not (1 <= port <= 65535):
            return None
        netloc = host + (f':{port}' if port is not None and port != (80 if scheme == 'http' else 443) else '')
        result = urlunsplit((scheme, netloc, parts.path or '/', parts.query, parts.fragment))
        return result if len(result) <= MAX_URL else None
    except (ValueError, UnicodeError):
        return None


def _text(value: Any, limit: int) -> tuple[str | None, bool]:
    if not isinstance(value, str):
        return None, False
    bounded = value[:limit * 4 + 1]
    cleaned = ''.join(' ' if char in '\r\n\t' else char for char in bounded
                      if char in '\r\n\t' or not unicodedata.category(char).startswith('C')).strip()
    return (cleaned[:limit] or None), len(value) > len(bounded) or len(cleaned) > limit


def _size(value: Any) -> int:
    return len(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))


def _source(value: Any, default_origin: str) -> tuple[dict[str, Any] | None, bool]:
    if not isinstance(value, dict):
        return None, False
    raw_url = value.get('url')
    if not (url := _url(raw_url)):
        return None, isinstance(raw_url, str) and len(raw_url) > MAX_URL
    # Fragment links remain usable, while references to sections of the same
    # page share one source identity. Query strings remain significant.
    identity = urlsplit(url)._replace(fragment='').geturl()
    result: dict[str, Any] = {
        'sourceId': hashlib.sha256(identity.encode('utf-8')).hexdigest(), 'url': url, 'origin': default_origin,
    }
    cut = False
    for field, limit in (('title', 240), ('siteName', 160), ('snippet', 800), ('publishedAt', 80)):
        text, shortened = _text(value.get(field), limit)
        cut |= shortened
        if text:
            result[field] = text
    if default_origin == 'fetch':
        cut |= isinstance(value.get('fetchedUrl'), str) and len(value['fetchedUrl']) > MAX_URL
        if fetched_url := _url(value.get('fetchedUrl')):
            result['fetchedUrl'] = fetched_url
        status = value.get('fetchStatus')
        if type(status) is int and 100 <= status <= 599:
            result['fetchStatus'] = status
        if type(value.get('truncated')) is bool:
            result['truncated'] = value['truncated']
    return result, cut


def normalize_activity(value: Any, kind: str) -> dict[str, Any] | None:
    """Revalidate a known activity, including already projected data."""
    if kind not in {'search', 'fetch'} or not isinstance(value, dict) or value.get('kind') != kind:
        return None
    activity: dict[str, Any] = {'kind': kind, 'sources': []}
    cut = value.get('truncated') is True
    if kind == 'search' and isinstance(value.get('queries'), list):
        queries: list[str] = []
        for raw in value['queries'][:16]:
            query, shortened = _text(raw, 300)
            cut |= shortened
            if query and query not in queries:
                if len(queries) == 8:
                    cut = True
                    break
                queries.append(query)
        cut |= len(value['queries']) > 16
        if queries:
            activity['queries'] = queries
    if kind == 'fetch':
        raw_requested = value.get('requestedUrl')
        cut |= isinstance(raw_requested, str) and len(raw_requested) > MAX_URL
        if requested := _url(raw_requested):
            activity['requestedUrl'] = requested
    error, shortened = _error_text(value.get('error'))
    cut |= shortened
    if error:
        activity['error'] = error
    sources = value.get('sources')
    seen: dict[str, dict[str, Any]] = {}
    if isinstance(sources, list):
        cut |= len(sources) > _MAX_INPUT_SOURCES
        for raw in sources[:_MAX_INPUT_SOURCES]:
            source, shortened = _source(raw, kind)
            cut |= shortened
            if source is None:
                continue
            previous = seen.get(source['sourceId'])
            if previous is not None:
                # Merge missing fields without changing first-seen order or origin.
                before = dict(previous)
                previous.update({key: val for key, val in source.items() if key not in previous})
                if _size(activity) > MAX_ACTIVITY_BYTES - 30:
                    previous.clear()
                    previous.update(before)
                    cut = True
                continue
            if len(activity['sources']) >= MAX_SOURCES:
                cut = True
                break
            activity['sources'].append(source)
            if _size(activity) > MAX_ACTIVITY_BYTES - 30:
                activity['sources'].pop()
                cut = True
                break
            seen[source['sourceId']] = source
    if cut:
        activity['truncated'] = True
    elif type(value.get('truncated')) is bool:
        activity['truncated'] = value['truncated']
    return activity


def _arguments(value: Any) -> dict[str, Any]:
    if isinstance(value, str) and len(value) <= 20_000:
        try:
            value = json.loads(value)
        except (ValueError, RecursionError):
            return {}
    return value if isinstance(value, dict) else {}


def web_activity(item: dict[str, Any]) -> dict[str, Any] | None:
    """Recognise Codex webSearch or an exact known adapter/tool pair."""
    item_type = str(item.get('type', '')).replace('_', '').replace('-', '').lower()
    if item_type == 'websearch':
        action = item.get('action') if isinstance(item.get('action'), dict) else {}
        action_type = action.get('type')
        prior = item.get('webActivity') if isinstance(item.get('webActivity'), dict) else {}
        if isinstance(action_type, str):
            kind = 'fetch' if action_type in {'openPage', 'open_page', 'findInPage', 'find_in_page'} else 'search'
        else:
            kind = 'fetch' if prior.get('kind') == 'fetch' else 'search'
        existing = normalize_activity(item.get('webActivity'), kind)
        if existing is not None:
            return existing
        queries = action.get('queries') if isinstance(action.get('queries'), list) else []
        query_limit = len(queries) > 16
        queries = [query for query in (item.get('query'), action.get('query'), *queries[:16])
                   if isinstance(query, str)]
        error = item.get('error')
        if isinstance(error, dict):
            error = error.get('message')
        return normalize_activity({'kind': kind, 'queries': queries, 'requestedUrl': action.get('url'),
                                   'sources': item.get('results'), 'error': error,
                                   'truncated': query_limit or item.get('truncated') is True}, kind)
    if item_type not in {'dynamictoolcall', 'mcptoolcall'}:
        return None
    server, tool = item.get('server'), item.get('tool') or item.get('name')
    kind = _TOOL_KINDS.get((server, tool)) if isinstance(server, str) and isinstance(tool, str) else None
    # ACP's fetch kind is distinct from its generic file/web search kind.
    if server == 'antigravity' and item.get('nativeKind') == 'fetch':
        kind = 'fetch'
    if kind is None:
        return None
    existing = normalize_activity(item.get('webActivity'), kind)
    if existing is not None:
        return existing
    raw_args = item.get('arguments', item.get('args', item.get('input')))
    if server == 'devwisp_web' and item_type == 'mcptoolcall':
        result = item.get('result')
        if isinstance(result, dict):
            block = result.get('Ok', result)
            recovered = _shared_mcp_result(tool, raw_args, block)
            if recovered:
                return recovered['webActivity']
    args = _arguments(raw_args)
    queries = args.get('queries') if isinstance(args.get('queries'), list) else [args.get('query')]
    if server == 'antigravity' and not _url(args.get('url')):
        return None
    return normalize_activity({'kind': kind, 'queries': queries, 'requestedUrl': args.get('url'), 'sources': [],
                               **({'truncated': True} if isinstance(raw_args, str) and len(raw_args) > 20_000 else {})}, kind)


def _error_text(content: Any) -> tuple[str | None, bool]:
    if isinstance(content, list):
        content = next((part.get('text') for part in content[:16]
                        if isinstance(part, dict) and part.get('type') == 'text' and isinstance(part.get('text'), str)), None)
    if not isinstance(content, str):
        return None, False
    # Keep the actual leading error, without forwarding full tool output.
    first_line = content[:2_001].split('\n', 1)[0].split('\r', 1)[0]
    first_line = re.sub(r'(?i)(https?://)[^\s/@]+@', r'\1[redacted]@', first_line)
    text, shortened = _text(first_line, 500)
    return text, shortened or len(first_line) >= 2_001


def harness_activity(item: dict[str, Any], data: dict[str, Any]) -> dict[str, Any] | None:
    """Read rc2 session.event tool/result's structured data.meta."""
    activity = web_activity(item)
    if activity is None or item.get('server') != 'DeepSeek Harness':
        return None
    meta = data.get('meta') if isinstance(data.get('meta'), dict) else {}
    message = data.get('message') if isinstance(data.get('message'), dict) else {}
    if activity['kind'] == 'search' and isinstance(meta.get('sources'), list):
        activity['sources'] = meta['sources']
    elif activity['kind'] == 'fetch' and (fetched := _url(meta.get('url'))):
        activity['sources'] = [{'url': activity.get('requestedUrl') or fetched, 'origin': 'fetch',
                                'fetchedUrl': fetched, 'fetchStatus': meta.get('statusCode'),
                                'truncated': meta.get('truncated')}]
    if activity['kind'] == 'fetch' and isinstance(meta.get('url'), str) and len(meta['url']) > MAX_URL:
        activity['truncated'] = True
    if type(meta.get('truncated')) is bool:
        activity['truncated'] = activity.get('truncated') is True or meta['truncated']
    if message.get('isError') is True:
        error, shortened = _error_text(message.get('content'))
        details = data.get('error') if isinstance(data.get('error'), dict) else {}
        if error or isinstance(details.get('code'), str):
            activity['error'] = error or details['code']
        if shortened:
            activity['truncated'] = True
    return normalize_activity(activity, activity['kind'])


def acp_activity(item: dict[str, Any], output: Any) -> dict[str, Any] | None:
    """ACP's fetch kind and URL identify a request; output formats vary."""
    activity = web_activity(item)
    if activity is None or item.get('server') != 'antigravity':
        return None
    if item.get('status') == 'failed':
        error, shortened = _error_text(output)
        if error:
            activity['error'] = error
        if shortened:
            activity['truncated'] = True
    return normalize_activity(activity, activity['kind'])


def _claude_results(value: Any) -> tuple[list[dict[str, Any]], bool]:
    """Accept typed Anthropic web_search_result blocks, never free-form text."""
    result: list[dict[str, Any]] = []
    pending = [(value, 0)]
    visited, cut = 0, False
    while pending:
        if visited >= _MAX_INPUT_SOURCES * 2:
            cut = True
            break
        entry, depth = pending.pop()
        visited += 1
        if depth > 6:
            cut = True
        elif isinstance(entry, list):
            cut |= len(entry) > _MAX_INPUT_SOURCES
            pending.extend((part, depth + 1) for part in reversed(entry[:_MAX_INPUT_SOURCES]))
        elif isinstance(entry, dict):
            if entry.get('type') == 'web_search_result':
                result.append(entry)
                if len(result) >= _MAX_INPUT_SOURCES:
                    cut |= bool(pending)
                    break
            elif entry.get('type') == 'web_search_tool_result' or (
                    isinstance(entry.get('tool_use_id'), str) and isinstance(entry.get('content'), list)):
                pending.append((entry.get('content'), depth + 1))
            elif depth == 0 and isinstance(entry.get('results'), list):
                pending.append((entry['results'], depth + 1))
    return result, cut


def _claude_error(value: Any) -> str | None:
    pending = [(value, 0)]
    visited = 0
    while pending and visited < _MAX_INPUT_SOURCES * 2:
        entry, depth = pending.pop()
        visited += 1
        if depth > 6:
            continue
        if isinstance(entry, list):
            pending.extend((part, depth + 1) for part in reversed(entry[:_MAX_INPUT_SOURCES]))
        elif isinstance(entry, dict):
            if entry.get('type') == 'web_search_tool_result_error':
                return _text(entry.get('error_code'), 160)[0]
            if entry.get('type') == 'web_search_tool_result' or (
                    isinstance(entry.get('tool_use_id'), str) and isinstance(entry.get('content'), list)):
                pending.append((entry.get('content'), depth + 1))
            elif depth == 0 and isinstance(entry.get('results'), list):
                pending.append((entry['results'], depth + 1))
    return None


def claude_activity(item: dict[str, Any], block: dict[str, Any], extra: Any = None) -> dict[str, Any] | None:
    activity = web_activity(item)
    if activity is None or item.get('server') != 'Claude Code':
        return None
    if activity['kind'] == 'search':
        block_sources, block_cut = _claude_results(block.get('content'))
        extra_sources, extra_cut = _claude_results(extra)
        activity['sources'] = block_sources + extra_sources
        if block_cut or extra_cut:
            activity['truncated'] = True
        if error := _claude_error(block.get('content')) or _claude_error(extra):
            activity['error'] = error
    if block.get('is_error') is True:
        error, shortened = _error_text(block.get('content'))
        if error:
            activity['error'] = error
        if shortened:
            activity['truncated'] = True
    return normalize_activity(activity, activity['kind'])
