from __future__ import annotations

import asyncio
import json
import os
import shutil
import ssl
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx

from devwisp.app import create_app
from devwisp.web_activity import normalize_activity
from devwisp.web_tools import MAX_RESPONSE_BYTES, MAX_TEXT_LENGTH, WebToolsError, WebToolsService, _address_allowed
from devwisp.web_tools_settings import DEEPSEEK_SEARCH_ENDPOINT, WebToolsSettingsError, WebToolsSettingsStore


class WebToolsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.settings = WebToolsSettingsStore(self.root)
        self.slow_started = asyncio.Event()
        self.slow_closed = asyncio.Event()
        self.requests = []
        self.server = await asyncio.start_server(self.handle, '127.0.0.1', 0)
        self.base = 'http://127.0.0.1:' + str(self.server.sockets[0].getsockname()[1])
        self.settings.update({'allowPrivateNetwork': True})
        self.service = WebToolsService(self.settings, timeout=2)

    async def asyncTearDown(self):
        self.server.close()
        await self.server.wait_closed()
        self.temp.cleanup()

    async def handle(self, reader, writer):
        try:
            raw_headers = await reader.readuntil(b'\r\n\r\n')
            lines = raw_headers.decode('iso-8859-1').split('\r\n')
            method, path, _ = lines[0].split(' ', 2)
            headers = dict(line.split(': ', 1) for line in lines[1:] if ': ' in line)
            request_body = await reader.readexactly(int(headers.get('Content-Length', '0')))
            self.requests.append((method, path, headers, request_body))
            route = urlsplit(path).path
            if route == '/slow':
                self.slow_started.set()
                await reader.read()
                self.slow_closed.set()
                return
            status, extra = '200 OK', {'Content-Type': 'application/json'}
            if route == '/searx':
                query = parse_qs(urlsplit(path).query).get('q', [''])[0]
                if query == 'bad':
                    status, data = '503 Service Unavailable', b'SECRET_KEY_NOT_FOR_CLIENT'
                else:
                    data = json.dumps({'results': [
                        {'url': 'https://example.org/' + query, 'title': query, 'content': '摘要', 'publishedDate': '2026-12-01'},
                        {'url': 'https://example.org/' + query + '#part', 'title': 'duplicate'},
                        {'url': 'javascript:alert(1)', 'title': 'bad'},
                    ]}).encode()
            elif route == '/tavily':
                query = json.loads(request_body)['query']
                extra['X-Provider-Echo'] = headers.get('Authorization', '').removeprefix('Bearer ')
                data = json.dumps({'results': [
                    {'url': 'https://example.org/tavily', 'title': query + ' SECRET_KEY_NOT_FOR_CLIENT',
                     'content': 'Tavily 摘要', 'published_date': '2025-01-01'},
                    {'url': 'https://example.org/SECRET_KEY_NOT_FOR_CLIENT', 'title': 'leak'},
                ]}).encode()
            elif route == '/many':
                data = json.dumps({'results': [{'url': f'https://example.org/{index}', 'title': str(index)}
                                               for index in range(30)]}).encode()
            elif route == '/duplicates':
                data = json.dumps({'results': [{'url': f'https://example.org/page#{index}'}
                                               for index in range(30)]}).encode()
            elif route == '/auth':
                status, data = '401 Unauthorized', b'SECRET_KEY_NOT_FOR_CLIENT'
            elif route == '/page':
                extra['Content-Type'] = 'text/html; charset=utf-8'
                data = b'<html><head><title>Page title</title><style>bad style</style></head><body><h1>Hello</h1><script>bad script</script><p>World</p></body></html>'
            elif route == '/text':
                extra['Content-Type'] = 'text/plain; charset=utf-8'
                data = 'plain 正文'.encode()
            elif route == '/utf16':
                extra['Content-Type'] = 'text/plain; charset=utf-16'
                data = 'utf16 正文'.encode('utf-16')
            elif route == '/json':
                extra['Content-Type'], data = 'application/json', b'{"text":"hello"}'
            elif route == '/binary':
                extra['Content-Type'], data = 'image/png', b'\x89PNG\0'
            elif route == '/large':
                extra['Content-Type'], data = 'text/plain', b'x' * (MAX_RESPONSE_BYTES + 100)
            elif route == '/largehtml':
                extra['Content-Type'], data = 'text/html', b'<script>' + b'x' * (MAX_RESPONSE_BYTES + 100)
            elif route == '/largejson':
                data = b' ' * (MAX_RESPONSE_BYTES + 100)
            elif route == '/gzip':
                extra['Content-Type'], extra['Content-Encoding'], data = 'text/plain', 'gzip', b'fake'
            elif route == '/redirect':
                status, extra, data = '302 Found', {'Location': '/page'}, b''
            elif route == '/loop':
                status, extra, data = '302 Found', {'Location': '/loop'}, b''
            elif route == '/external':
                status, extra, data = '307 Temporary Redirect', {'Location': 'http://localhost:' + str(self.server.sockets[0].getsockname()[1]) + '/tavily'}, b''
            else:
                status, data = '404 Not Found', b'not found'
            extra['Content-Length'] = str(len(data))
            extra['Connection'] = 'close'
            writer.write(('HTTP/1.1 ' + status + '\r\n' + ''.join(k + ': ' + v + '\r\n' for k, v in extra.items()) + '\r\n').encode() + data)
            await writer.drain()
        except (ConnectionError, asyncio.IncompleteReadError):
            pass
        finally:
            writer.close()
            try:
                await writer.wait_closed()
            except ConnectionError:
                pass

    def configure(self, provider='searxng', endpoint='/searx', key=''):
        return self.settings.update({'provider': provider, 'endpoint': self.base + endpoint,
                                     'apiKey': key, 'allowPrivateNetwork': True})

    async def test_default_configuration_key_semantics_and_permissions(self):
        fresh = WebToolsSettingsStore(self.root / 'fresh')
        self.assertEqual(fresh.public_settings(), {'provider': 'none', 'endpoint': '', 'allowPrivateNetwork': False,
                                                   'hasApiKey': False, 'configured': False})
        with self.assertRaises(WebToolsError) as err:
            await WebToolsService(fresh).search(['hello'])
        self.assertEqual(err.exception.code, 'not_configured')
        settings = self.configure('tavily', '/tavily', 'SECRET_KEY_NOT_FOR_CLIENT')
        self.assertTrue(settings['hasApiKey'])
        self.assertNotIn('SECRET_KEY_NOT_FOR_CLIENT', json.dumps(settings))
        self.settings.update({'allowPrivateNetwork': False})
        self.assertTrue(WebToolsSettingsStore(self.root).public_settings()['hasApiKey'])
        unchanged = self.settings.update({'endpoint': self.base.replace('http://', 'HTTP://') + '/tavily'})
        self.assertTrue(unchanged['hasApiKey'])
        if os.name != 'nt':
            self.assertEqual(self.settings.path.stat().st_mode & 0o777, 0o600)
        self.settings.update({'apiKey': None})
        self.assertFalse(self.settings.public_settings()['hasApiKey'])
        self.settings.update({'apiKey': 'SECRET_KEY_NOT_FOR_CLIENT'})
        with self.assertRaises(WebToolsSettingsError):
            self.settings.update({'endpoint': self.base + '/SECRET_KEY_NOT_FOR_CLIENT'})
        self.settings.update({'endpoint': self.base + '/elsewhere'})
        self.assertFalse(self.settings.public_settings()['hasApiKey'])
        with self.assertRaises(WebToolsSettingsError):
            self.settings.update({'endpoint': 'http://user:password@example.org/'})
        with self.assertRaises(WebToolsSettingsError):
            self.settings.update({'endpoint': 'http://example.org/?api_key=foo'})
        with self.assertRaises(WebToolsSettingsError):
            self.settings.update({'endpoint': 'http://[invalid'})
        with self.assertRaises(WebToolsSettingsError):
            self.settings.update({'apiKey': 'invalid key'})

    async def test_searxng_sources_deduplication_partial_failure_and_stability(self):
        self.configure()
        result = await self.service.search(['alpha', 'bad', 'alpha'])
        activity = result['webActivity']
        self.assertEqual(activity['queries'], ['alpha', 'bad'])
        self.assertEqual(len(activity['sources']), 1)
        self.assertEqual(activity['sources'][0]['snippet'], '摘要')
        self.assertEqual(activity['sources'][0]['publishedAt'], '2026-12-01')
        self.assertEqual(activity, normalize_activity(activity, 'search'))
        self.assertEqual(result['errors'][0]['code'], 'http_error')
        self.assertIn('HTTP 503', activity['error'])
        self.assertNotIn('SECRET_KEY_NOT_FOR_CLIENT', json.dumps(result))
        self.assertIn('format=json', next(req[1] for req in self.requests if req[1].startswith('/searx')))

    async def test_tavily_authorization_redaction_and_auth_failure(self):
        self.configure('tavily', '/tavily', 'SECRET_KEY_NOT_FOR_CLIENT')
        with self.assertLogs('httpcore.http11', level='DEBUG') as core_logs:
            with self.assertLogs('httpx', level='INFO') as client_logs:
                result = await self.service.search(['search'])
        logs = '\n'.join(core_logs.output + client_logs.output)
        self.assertIn('x-provider-echo', logs.lower())
        self.assertIn('[redacted]', logs)
        self.assertNotIn('SECRET_KEY_NOT_FOR_CLIENT', logs)
        self.assertNotIn('SECRET_KEY_NOT_FOR_CLIENT', json.dumps(result))
        self.assertEqual(len(result['webActivity']['sources']), 1)
        self.assertIn('[redacted]', result['webActivity']['sources'][0]['title'])
        self.assertEqual(self.requests[-1][2]['Authorization'], 'Bearer SECRET_KEY_NOT_FOR_CLIENT')
        self.configure('tavily', '/auth', 'SECRET_KEY_NOT_FOR_CLIENT')
        with self.assertRaises(WebToolsError) as err:
            await self.service.search(['search'])
        self.assertEqual(err.exception.code, 'authentication_failed')
        self.assertNotIn('SECRET_KEY_NOT_FOR_CLIENT', str(err.exception))

    async def test_deepseek_key_destination_bounds_and_source_projection(self):
        self.configure('tavily', '/tavily', 'previous-key')
        public = self.settings.update({'provider': 'deepseek'})
        self.assertEqual(public['endpoint'], DEEPSEEK_SEARCH_ENDPOINT)
        self.assertFalse(public['hasApiKey'])
        self.assertFalse(public['configured'])
        with self.assertRaises(WebToolsError):
            await self.service.search(['test'])
        with self.assertRaises(WebToolsSettingsError):
            self.settings.update({'endpoint': self.base + '/search', 'apiKey': 'other-key'})
        self.assertTrue(self.settings.update({'apiKey': 'private-secret'})['configured'])
        results = [
            {'title': 'News', 'url': 'https://example.org/1', 'snippet': 'short private-secret',
             'summary': 'long', 'site_name': 'Example', 'date': '2026-12-11T12:00:00Z'},
            {'url': 'https://example.org/2', 'summary': 'summary only'},
            {'url': 'https://example.org/private-secret'},
        ]
        with patch.object(self.service, '_request', return_value=('', 200, {}, json.dumps({'results': results}).encode(), False)) as http:
            with self.assertRaises(WebToolsError) as error:
                await self.service.search(['查' * 129])
            self.assertEqual(error.exception.code, 'invalid_queries')
            query = '查' * 128
            response = await self.service.search([query, query])
            http.assert_awaited_once_with(DEEPSEEK_SEARCH_ENDPOINT, method='POST',
                payload={'query': query, 'count': 5, 'need_content': False},
                headers={'Authorization': 'Bearer private-secret', 'Accept': 'application/json'},
                allow_private=True, same_origin_redirects=True)
        self.assertNotIn('private-secret', json.dumps(response))
        first, second = response['webActivity']['sources']
        self.assertEqual(first['snippet'], 'short [redacted]')
        self.assertEqual(first['siteName'], 'Example')
        self.assertEqual(first['publishedAt'], results[0]['date'])
        self.assertEqual(second['snippet'], 'summary only')
        self.assertFalse(self.settings.update({'provider': 'none'})['hasApiKey'])

    async def test_fetch_html_text_redirect_size_and_unsupported(self):
        html = await self.service.fetch(self.base + '/redirect')
        self.assertEqual(html['title'], 'Page title')
        self.assertEqual(html['finalUrl'], self.base + '/page')
        self.assertEqual(html['status'], 200)
        self.assertIn('Hello', html['content'])
        self.assertIn('World', html['content'])
        self.assertNotIn('bad script', html['content'])
        self.assertNotIn('bad style', html['content'])
        self.assertEqual(html['webActivity']['sources'][0]['fetchedUrl'], self.base + '/page')
        self.assertNotIn('content', json.dumps(html['webActivity']))
        self.assertEqual((await self.service.fetch(self.base + '/text'))['content'], 'plain 正文')
        self.assertEqual((await self.service.fetch(self.base + '/utf16'))['content'], 'utf16 正文')
        self.assertEqual((await self.service.fetch(self.base + '/json'))['content'], '{"text":"hello"}')
        large = await self.service.fetch(self.base + '/large')
        self.assertTrue(large['truncated'])
        self.assertEqual(len(large['content']), MAX_TEXT_LENGTH)
        self.assertTrue((await self.service.fetch(self.base + '/largehtml'))['truncated'])
        for route, expected in [('/binary', 'unsupported_content'), ('/gzip', 'unsupported_encoding'), ('/absent', 'http_error')]:
            with self.subTest(route=route), self.assertRaises(WebToolsError) as err:
                await self.service.fetch(self.base + route)
            self.assertEqual(err.exception.code, expected)
        with self.assertRaises(WebToolsError) as err:
            await self.service.fetch(self.base + '/loop')
        self.assertEqual(err.exception.code, 'redirect_failed')
        self.assertEqual(sum(path == '/loop' for _, path, _, _ in self.requests), 5)

    async def test_ip_validation_redirect_and_no_credential_forwarding(self):
        for value in ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1',
                      '64:ff9b::7f00:1', '0.0.0.0', '224.0.0.1']:
            self.assertFalse(_address_allowed(value, False), value)
        self.assertTrue(_address_allowed('8.8.8.8', False))
        self.assertFalse(_address_allowed('224.0.0.1', True))
        self.settings.update({'allowPrivateNetwork': False})
        with self.assertRaises(WebToolsError) as err:
            await self.service.fetch(self.base + '/page')
        self.assertEqual(err.exception.code, 'address_blocked')
        self.settings.update({'provider': 'searxng', 'endpoint': self.base + '/searx'})
        with self.assertRaises(WebToolsError) as err:
            await self.service.search(['query'])
        self.assertEqual(err.exception.code, 'address_blocked')
        for url in ['file:///tmp/x', 'http://user:pass@example.com/', 'http://[broken']:
            with self.assertRaises(WebToolsError) as err:
                await self.service.fetch(url)
            self.assertEqual(err.exception.code, 'invalid_url')
        self.configure('tavily', '/external', 'SECRET_KEY_NOT_FOR_CLIENT')
        with self.assertRaises(WebToolsError) as err:
            await self.service.search(['query'])
        self.assertEqual(err.exception.code, 'unsafe_redirect')
        self.assertFalse(any(path == '/tavily' for _, path, _, _ in self.requests))

    async def test_dns_pinning_host_sni_and_mixed_answer_blocking(self):
        seen = []
        class BytesStream(httpx.AsyncByteStream):
            async def __aiter__(self):
                yield b'pinned'

        async def handler(request):
            seen.append(request)
            return httpx.Response(200, headers={'content-type': 'text/plain'}, stream=BytesStream())
        real_client = httpx.AsyncClient
        def make_client(*args, **kwargs):
            kwargs['transport'] = httpx.MockTransport(handler)
            return real_client(*args, **kwargs)
        answer = [(2, 1, 6, '', ('8.8.8.8', 443))]
        loop = asyncio.get_running_loop()
        with patch.object(loop, 'getaddrinfo', unittest.mock.AsyncMock(return_value=answer)):
            with patch('devwisp.web_tools.httpx.AsyncClient', side_effect=make_client):
                result = await self.service.fetch('https://example.org/page')
        self.assertEqual(result['content'], 'pinned')
        self.assertEqual(seen[0].url.host, '8.8.8.8')
        self.assertEqual(seen[0].headers['host'], 'example.org')
        self.assertEqual(seen[0].extensions['sni_hostname'], 'example.org')
        mixed = answer + [(2, 1, 6, '', ('127.0.0.1', 443))]
        self.settings.update({'allowPrivateNetwork': False})
        loop = asyncio.get_running_loop()
        with patch.object(loop, 'getaddrinfo', unittest.mock.AsyncMock(return_value=mixed)):
            with self.assertRaises(WebToolsError) as err:
                await self.service.fetch('https://example.org/page')
        self.assertEqual(err.exception.code, 'address_blocked')

    async def test_each_redirect_is_revalidated_before_connecting(self):
        seen = []
        async def handler(request):
            seen.append(str(request.url))
            return httpx.Response(302, headers={'location': 'http://127.0.0.1/private'})
        real_client = httpx.AsyncClient
        def make_client(*args, **kwargs):
            kwargs['transport'] = httpx.MockTransport(handler)
            return real_client(*args, **kwargs)
        self.settings.update({'allowPrivateNetwork': False})
        loop = asyncio.get_running_loop()
        answer = [(2, 1, 6, '', ('8.8.8.8', 80))]
        with patch.object(loop, 'getaddrinfo', unittest.mock.AsyncMock(return_value=answer)):
            with patch('devwisp.web_tools.httpx.AsyncClient', side_effect=make_client):
                with self.assertRaises(WebToolsError) as err:
                    await self.service.fetch('http://public.example/start')
        self.assertEqual(err.exception.code, 'address_blocked')
        self.assertEqual(len(seen), 1)

    @unittest.skipUnless(shutil.which('openssl'), 'OpenSSL is required for the local TLS fixture')
    async def test_tls_uses_original_hostname_for_sni_and_certificate(self):
        key, cert = self.root / 'local.key', self.root / 'local.crt'
        process = await asyncio.create_subprocess_exec(
            'openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
            '-subj', '/CN=web.test', '-addext', 'subjectAltName=DNS:web.test',
            '-keyout', str(key), '-out', str(cert), stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        self.assertEqual(await process.wait(), 0)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(str(cert), str(key))
        names = []
        context.set_servername_callback(lambda _socket, name, _context: names.append(name))
        server = await asyncio.start_server(self.handle, '127.0.0.1', 0, ssl=context)
        port = server.sockets[0].getsockname()[1]
        real_client = httpx.AsyncClient
        def make_client(*args, **kwargs):
            kwargs['verify'] = ssl.create_default_context(cafile=str(cert))
            return real_client(*args, **kwargs)
        loop = asyncio.get_running_loop()
        answer = [(2, 1, 6, '', ('127.0.0.1', port))]
        try:
            with patch.object(loop, 'getaddrinfo', unittest.mock.AsyncMock(return_value=answer)):
                with patch('devwisp.web_tools.httpx.AsyncClient', side_effect=make_client):
                    result = await self.service.fetch(f'https://web.test:{port}/text')
        finally:
            server.close()
            await server.wait_closed()
        self.assertEqual(result['content'], 'plain 正文')
        self.assertEqual(names, ['web.test'])
        self.assertEqual(self.requests[-1][2]['Host'], f'web.test:{port}')

    async def test_query_bounds_and_oversized_search_response(self):
        self.configure('searxng', '/largejson')
        with self.assertRaises(WebToolsError) as err:
            await self.service.search(['query'])
        self.assertEqual(err.exception.code, 'response_too_large')
        for queries in ([], ['x'] * 5, ['x' * 301], [' '], ['x', None]):
            with self.subTest(queries=queries), self.assertRaises(WebToolsError) as err:
                await self.service.search(queries)
            self.assertEqual(err.exception.code, 'invalid_queries')
        self.configure('searxng', '/many')
        activity = (await self.service.search(['query']))['webActivity']
        self.assertEqual(len(activity['sources']), 16)
        self.assertTrue(activity['truncated'])
        self.configure('searxng', '/duplicates')
        activity = (await self.service.search(['query']))['webActivity']
        self.assertEqual(len(activity['sources']), 1)
        self.assertFalse(activity['truncated'])

    async def test_concurrent_calls_cancel_and_timeout_close_actual_socket(self):
        self.configure()
        first, second = await asyncio.gather(self.service.search(['first']), self.service.search(['second']))
        self.assertEqual(first['webActivity']['sources'][0]['title'], 'first')
        self.assertEqual(second['webActivity']['sources'][0]['title'], 'second')
        task = asyncio.create_task(self.service.fetch(self.base + '/slow'))
        await asyncio.wait_for(self.slow_started.wait(), 2)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        await asyncio.wait_for(self.slow_closed.wait(), 2)
        self.slow_started.clear()
        self.slow_closed.clear()
        with self.assertRaises(WebToolsError) as err:
            await WebToolsService(self.settings, timeout=0.1).fetch(self.base + '/slow')
        self.assertEqual(err.exception.code, 'timeout')
        await asyncio.wait_for(self.slow_closed.wait(), 2)
        self.slow_started.clear()
        self.slow_closed.clear()
        self.configure('searxng', '/slow')
        task = asyncio.create_task(self.service.search(['cancel search']))
        await asyncio.wait_for(self.slow_started.wait(), 2)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        await asyncio.wait_for(self.slow_closed.wait(), 2)

    async def test_authenticated_api_key_privacy_validation_and_connection_test(self):
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(self.root / 'auth.json'),
                                     'DEVWISP_STATE_FILE': str(self.root / 'state.sqlite3')}):
            app = create_app(self.root)
        app.state.auth.token_hashes.add(app.state.auth._token_hash('test-token'))
        transport = httpx.ASGITransport(app=app)
        try:
            async with httpx.AsyncClient(transport=transport, base_url='http://test') as client:
                self.assertEqual((await client.get('/api/v1/web-tools/settings')).status_code, 401)
                headers = {'Authorization': 'Bearer test-token'}
                response = await client.put('/api/v1/web-tools/settings', headers=headers, json={
                    'provider': 'tavily', 'endpoint': self.base + '/tavily', 'allowPrivateNetwork': True,
                    'apiKey': 'SECRET_KEY_NOT_FOR_CLIENT'})
                self.assertEqual(response.status_code, 200)
                self.assertTrue(response.json()['hasApiKey'])
                self.assertNotIn('SECRET_KEY_NOT_FOR_CLIENT', response.text)
                self.assertIn('no-store', response.headers['cache-control'])
                readback = await client.get('/api/v1/web-tools/settings', headers=headers)
                self.assertTrue(readback.json()['hasApiKey'])
                self.assertNotIn('SECRET_KEY_NOT_FOR_CLIENT', readback.text)
                invalid = await client.put('/api/v1/web-tools/settings', headers=headers, json={
                    'provider': 'invalid', 'apiKey': 'SECRET_KEY_NOT_FOR_CLIENT'})
                self.assertEqual(invalid.status_code, 422)
                self.assertNotIn('SECRET_KEY_NOT_FOR_CLIENT', invalid.text)
                saved = await client.put('/api/v1/web-tools/settings', headers=headers, json={'allowPrivateNetwork': True})
                self.assertTrue(saved.json()['hasApiKey'])
                checked = await client.post('/api/v1/web-tools/test', headers=headers)
                self.assertEqual(checked.json(), {'ok': True, 'sourceCount': 1})
                self.assertNotIn('SECRET_KEY_NOT_FOR_CLIENT', checked.text)
                cleared = await client.put('/api/v1/web-tools/settings', headers=headers, json={'apiKey': None})
                self.assertFalse(cleared.json()['hasApiKey'])
                failed = await client.post('/api/v1/web-tools/test', headers=headers)
                self.assertEqual(failed.json()['code'], 'not_configured')
        finally:
            app.state.shared_state.close()
            app.state.local_usage.close()


if __name__ == '__main__':
    unittest.main()
