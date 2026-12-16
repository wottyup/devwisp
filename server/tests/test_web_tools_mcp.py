from __future__ import annotations

import asyncio
import copy
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

from devwisp.browser_payload import browser_item
from devwisp.codex_app_server import CodexAppServer, CodexRuntimeError, CodexThreadBusyError, CodexWebToolsUnavailable
from devwisp.codex_web_tools import CodexWebTools
from devwisp.shared_state import SharedStateStore
from devwisp.web_tools import WebToolsService
from devwisp.web_tools_mcp import WebToolsBroker, WebTurnGrant
from devwisp.web_tools_mcp_stdio import MAX_REQUEST_BYTES, codex_version
from devwisp.web_tools_settings import WebToolsSettingsStore


class Client:
    def __init__(self, process):
        self.process = process

    @classmethod
    async def start(cls, config):
        process = await asyncio.create_subprocess_exec(config['command'], *config['args'], env=config['env'],
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            limit=1_100_000)
        client = cls(process)
        await client.send(1, 'initialize', {'protocolVersion': '2025-03-26', 'capabilities': {}, 'clientInfo': {'name': 'test', 'version': '1'}})
        response = await client.read()
        assert response['result']['serverInfo']['name'] == 'devwisp_web', response
        await client.notify('notifications/initialized', {})
        return client

    async def send(self, identifier, method, params):
        raw = json.dumps({'jsonrpc': '2.0', 'id': identifier, 'method': method, 'params': params}, ensure_ascii=False).encode() + b'\n'
        self.process.stdin.write(raw)
        await self.process.stdin.drain()

    async def notify(self, method, params):
        self.process.stdin.write(json.dumps({'jsonrpc': '2.0', 'method': method, 'params': params}).encode() + b'\n')
        await self.process.stdin.drain()

    async def read(self):
        raw = await asyncio.wait_for(self.process.stdout.readline(), 5)
        if not raw:
            raise AssertionError('stdio ended early: ' + (await self.process.stderr.read()).decode())
        return json.loads(raw)

    async def call(self, identifier, tool, arguments):
        await self.send(identifier, 'tools/call', {'name': tool, 'arguments': arguments})
        response = await self.read()
        assert response['id'] == identifier, response
        return response

    async def close(self):
        if self.process.stdin and not self.process.stdin.is_closing():
            self.process.stdin.close()
        try:
            await asyncio.wait_for(self.process.wait(), 5)
        except asyncio.TimeoutError:
            self.process.kill()
            await self.process.wait()
            raise AssertionError('MCP child did not exit on EOF')
        if self.process.returncode != 0:
            raise AssertionError('MCP child failed: ' + (await self.process.stderr.read()).decode())


def tool_data(response):
    return json.loads(response['result']['content'][0]['text'])


class WebToolsMcpTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.clients = []
        self.requests = []
        self.events = []
        self.activity_queue = asyncio.Queue()
        self.slow_opened = asyncio.Queue()
        self.slow_closed = asyncio.Queue()
        self.http = await asyncio.start_server(self.handle_http, '127.0.0.1', 0)
        self.base = 'http://127.0.0.1:' + str(self.http.sockets[0].getsockname()[1])
        self.settings = WebToolsSettingsStore(Path(self.temp.name))
        self.settings.update({'provider': 'searxng', 'endpoint': self.base + '/search', 'allowPrivateNetwork': True,
                              'apiKey': 'PROVIDER_SECRET_ONLY_IN_BROKER'})
        self.service = WebToolsService(self.settings, timeout=3)
        self.broker = await self.new_broker(self.service)

    async def new_broker(self, service, max_in_flight=8):
        def on_activity(event):
            self.events.append(event)
            self.activity_queue.put_nowait(event)
        broker = WebToolsBroker(service, on_activity=on_activity, max_in_flight=max_in_flight)
        await broker.start()
        return broker

    async def asyncTearDown(self):
        errors = []
        for client in self.clients:
            try:
                await client.close()
            except Exception as error:
                errors.append(error)
        await self.broker.close()
        self.http.close()
        await self.http.wait_closed()
        self.temp.cleanup()
        if errors:
            raise errors[0]

    async def handle_http(self, reader, writer):
        try:
            raw = await reader.readuntil(b'\r\n\r\n')
            lines = raw.decode('iso-8859-1').split('\r\n')
            _, path, _ = lines[0].split(' ', 2)
            self.requests.append(path)
            route = urlsplit(path).path
            if route.startswith('/slow'):
                self.slow_opened.put_nowait(route)
                await reader.read()
                self.slow_closed.put_nowait(route)
                return
            if route == '/search':
                query = parse_qs(urlsplit(path).query)['q'][0]
                if query == 'bad':
                    status, body = '503 Unavailable', b'private details'
                else:
                    status = '200 OK'
                    results = ([{'url': f'https://example.org/{query}/{index}', 'title': f'{query}-{index}', 'content': 'snippet'}
                                for index in range(30)] if query == 'many' else
                               [{'url': 'https://example.org/' + query, 'title': query, 'content': 'snippet'}])
                    body = json.dumps({'results': results}).encode()
                mime = 'application/json'
            elif route == '/page':
                status, body, mime = '200 OK', b'<title>Title</title><p>REAL PAGE TEXT</p><script>ignored</script>', 'text/html'
            else:
                status, body, mime = '404 Not Found', b'', 'text/plain'
            writer.write(f'HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n'.encode() + body)
            await writer.drain()
        except (ConnectionError, asyncio.IncompleteReadError):
            pass
        finally:
            writer.close()
            try:
                await writer.wait_closed()
            except ConnectionError:
                pass

    async def client(self, token, broker=None):
        broker = broker or self.broker
        config = broker.stdio_config(token)
        self.assertEqual(config['name'], 'devwisp_web')
        self.assertNotIn('PROVIDER_SECRET_ONLY_IN_BROKER', json.dumps(config))
        self.assertEqual(set(config['env']) - {'SystemRoot'}, {'DEVWISP_WEB_BROKER_PORT', 'DEVWISP_WEB_CAPABILITY', 'PYTHONIOENCODING'})
        client = await Client.start(config)
        self.clients.append(client)
        return client

    async def event(self, *, status, thread=None, turn=None):
        async def find():
            while True:
                event = await self.activity_queue.get()
                if event['status'] == status and (thread is None or event['threadId'] == thread) and (turn is None or event['turnId'] == turn):
                    return event
        return await asyncio.wait_for(find(), 5)

    async def test_stdio_protocol_authorization_partial_results_and_reading(self):
        thread_cap = self.broker.thread_capability('thread-a')
        client = await self.client(thread_cap)
        await client.send(2, 'tools/list', {})
        listed = await client.read()
        self.assertEqual([tool['name'] for tool in listed['result']['tools']], ['web_search', 'web_fetch'])
        self.assertIn('not full page', listed['result']['tools'][0]['description'])
        await client.send(3, 'ping', {})
        self.assertEqual((await client.read())['result'], {})
        client.process.stdin.write(b'{"jsonrpc":"2.0","id":"\\ud800","method":"ping"}\n')
        await client.process.stdin.drain()
        invalid_id = await client.read()
        self.assertIsNone(invalid_id['id'])
        self.assertEqual(invalid_id['error']['code'], -32600)
        unauthorized = await client.call(4, 'web_search', {'queries': ['hello']})
        self.assertEqual(tool_data(unauthorized)['error']['code'], 'unauthorized')
        self.assertEqual(self.requests, [])
        token = await self.broker.bind_turn(WebTurnGrant('thread-a', 'request-1', 'native-turn-1', True, False))
        not_armed = await client.call(40, 'web_search', {'queries': ['too-early']})
        self.assertEqual(tool_data(not_armed)['error']['code'], 'unauthorized')
        self.assertEqual(self.requests, [])
        self.broker.arm_thread_capability(thread_cap, token)
        for arguments in ({'queries': ['hello'], 'turnId': 'native-turn-2'}, {'queries': []}, {'queries': ['x' * 301]}):
            result = await client.call(5, 'web_search', arguments)
            self.assertEqual(tool_data(result)['error']['code'], 'invalid_arguments')
        self.assertEqual(self.requests, [])
        denied = await client.call(6, 'web_fetch', {'url': self.base + '/page'})
        self.assertEqual(tool_data(denied)['error']['code'], 'unauthorized')
        unknown = await client.call(7, 'shell', {})
        self.assertEqual(unknown['error']['code'], -32602)
        await client.send(8, 'tools/call', {'name': [], 'arguments': {}})
        self.assertEqual((await client.read())['error']['code'], -32602)
        response = await client.call(9, 'web_search', {'queries': ['good', 'bad']})
        result = tool_data(response)
        self.assertFalse(response['result']['isError'])
        self.assertEqual(result['webActivity']['sources'][0]['title'], 'good')
        self.assertEqual(result['errors'][0]['code'], 'http_error')
        self.assertIn('503', result['webActivity']['error'])
        event = await self.event(status='completed', thread='thread-a')
        self.assertEqual((event['requestId'], event['turnId']), ('request-1', 'native-turn-1'))
        self.assertEqual(result['callId'], event['callId'])
        self.assertNotIn('content', json.dumps(event))
        self.assertTrue(await self.broker.revoke_turn(token))
        self.assertFalse(await self.broker.revoke_turn(token))
        token2 = await self.broker.bind_turn(WebTurnGrant('thread-a', 'request-2', 'native-turn-2', False, True))
        self.broker.arm_thread_capability(thread_cap, token2)
        result = tool_data(await client.call(10, 'web_fetch', {'url': self.base + '/page'}))
        self.assertIn('REAL PAGE TEXT', result['content'])
        self.assertNotIn('ignored', result['content'])
        self.assertEqual(result['webActivity']['sources'][0]['fetchStatus'], 200)
        event = await self.event(status='completed', turn='native-turn-2')
        self.assertNotIn('REAL PAGE TEXT', json.dumps(event))
        failed = await client.call(11, 'web_fetch', {'url': self.base + '/missing'})
        self.assertEqual(tool_data(failed)['error']['code'], 'http_error')
        failure_event = await self.event(status='failed', turn='native-turn-2')
        self.assertEqual(tool_data(failed)['callId'], failure_event['callId'])
        self.assertEqual(failure_event['webActivity']['sources'], [])
        self.assertIn('404', failure_event['webActivity']['error'])
        self.assertTrue(await self.broker.revoke_turn(token2))

    async def test_codex_fast_stdio_call_requires_matching_native_item_and_turn_response(self):
        store = SharedStateStore(Path(self.temp.name) / 'state.sqlite')
        self.addCleanup(store.close)
        server = CodexAppServer('codex', Path(self.temp.name))
        web = server.web_tools = CodexWebTools(self.broker, store)
        self.addAsyncCleanup(server.close)
        policy = {'search': True, 'fetch': False}
        start_sent, ack = asyncio.Event(), asyncio.Event()

        async def request(method, params):
            if method == 'thread/start':
                self.assertNotIn('PROVIDER_SECRET_ONLY_IN_BROKER', json.dumps(params))
                return {'thread': {'id': 'chat'}}
            if method == 'mcpServerStatus/list':
                self.assertEqual(params['threadId'], 'chat')
                return {'data': [{'name': 'devwisp_web', 'runtimeStatus': 'connected', 'tools': {'web_search': {}},
                                  'serverInfo': {'version': codex_version(web.clients['chat'])}}]}
            self.assertEqual(method, 'turn/start')
            self.assertEqual(params['input'], [{'type': 'text', 'text': 'prompt'}])
            self.assertIn('web_search', params['additionalContext']['devwisp_web']['value'])
            start_sent.set()
            await ack.wait()
            return {'turn': {'id': 'turn'}}

        server.request = request
        await server.start_thread()
        token = web.clients['chat']
        client = await Client.start(web.config(token))
        self.clients.append(client)
        starting = asyncio.create_task(server.start_turn('chat', 'prompt', web_tools=policy))
        await asyncio.wait_for(start_sent.wait(), 2)
        ids = {'threadId': 'chat', 'turnId': 'turn', 'callId': 'native'}
        args = {'queries': ['alpha']}
        params = {'name': 'web_search', 'arguments': args, '_meta': {
            'threadId': 'chat', 'callId': 'native', 'x-codex-turn-metadata': {'turn_id': 'turn'}}}
        await client.send(2, 'tools/call', params)
        await server._handle_message({'method': 'turn/started', 'params': {'threadId': 'chat', 'turn': {'id': 'turn'}}})
        item = {'id': 'native', 'type': 'mcpToolCall', 'server': 'devwisp_web', 'tool': 'web_search', 'arguments': args}
        await server._handle_message({'method': 'item/started', 'params': {**ids, 'item': item}})
        clone = asyncio.create_task(web.receive(token, ids, 'web_search', args))
        await asyncio.sleep(0)
        self.assertFalse(self.requests)
        ack.set()
        await starting
        self.assertFalse((await web.receive(token, ids, 'web_search', {'queries': ['tampered']}))['ok'])
        self.assertFalse((await web.receive(token, {**ids, 'threadId': 'other'}, 'web_search', args))['ok'])
        self.assertFalse((await web.receive(token, ids, 'web_fetch', {'url': self.base + '/page'}))['ok'])
        result = await client.read()
        self.assertEqual(tool_data(result), (await clone)['data'])
        self.assertEqual(len(self.requests), 1)
        projected = browser_item({**item, 'result': result['result']})
        self.assertEqual(projected['webActivity']['sources'][0]['url'], 'https://example.org/alpha')
        self.assertNotIn('result', projected)
        self.assertEqual(store.codex_web_policy('chat', 'turn'), policy)
        with self.assertRaises(CodexThreadBusyError):
            await server.steer_turn('chat', 'different policy', web_tools={'search': False, 'fetch': False})
        await server._handle_message({'method': 'item/completed', 'params': {**ids, 'item': item}})
        self.assertFalse((await web.receive(token, ids, 'web_search', args))['ok'])
        await server._handle_message({'method': 'turn/completed', 'params': {'threadId': 'chat', 'turn': {'id': 'turn'}}})
        self.assertFalse((await web.receive(token, ids, 'web_search', args))['ok'])
        self.assertFalse(self.broker._active)
        self.assertEqual(len(self.requests), 1)
        server.request = AsyncMock(return_value={'data': []})
        with self.assertRaisesRegex(CodexWebToolsUnavailable, '未能加载'):
            await server.start_turn('chat', 'missing tools', web_tools=policy)
        self.assertEqual(server.request.await_count, 1)
        server.request = AsyncMock(side_effect=CodexRuntimeError('unsupported method'))
        with self.assertRaises(CodexWebToolsUnavailable):
            await server.start_turn('chat', 'unavailable inventory', web_tools=policy)
        self.assertEqual(server.request.await_count, 1)
        server.request = AsyncMock(return_value={'turn': {'id': 'next'}})
        await server.start_turn('chat', 'no search')
        self.assertEqual(server.request.await_args.args[0], 'turn/start')
        self.assertIn('disabled', server.request.await_args.args[1]['additionalContext']['devwisp_web']['value'])
        self.assertFalse(self.broker._active)

    async def test_concurrent_codex_resumes_reuse_the_first_mcp_client(self):
        store = SharedStateStore(Path(self.temp.name) / 'state.sqlite')
        self.addCleanup(store.close)
        server = CodexAppServer('codex', Path(self.temp.name))
        web = server.web_tools = CodexWebTools(self.broker, store)
        self.addAsyncCleanup(server.close)
        server._prepare_runtime_thread = AsyncMock()
        server._runtime_home = server._history_home
        tokens = []

        async def request(method, params):
            self.assertEqual(method, 'thread/resume')
            config = params['config']['mcp_servers']['devwisp_web']
            tokens.append(config['env']['DEVWISP_WEB_CAPABILITY'])
            await asyncio.sleep(0)
            return {'thread': {'id': 'same-thread'}}

        server.request = request
        await asyncio.gather(server.resume_thread('same-thread'), server.resume_thread('same-thread'))
        self.assertEqual(tokens, [web.clients['same-thread']] * 2)

    async def test_codex_interruption_and_delayed_calls_are_isolated(self):
        store = SharedStateStore(Path(self.temp.name) / 'state.sqlite')
        self.addCleanup(store.close)
        web = CodexWebTools(self.broker, store)
        policy = {'search': False, 'fetch': True}
        async def start(thread, turn, path):
            web.clients[thread] = thread * 32
            await web.begin(thread, policy)
            await web.accept(thread, turn, None, policy, False)
            args = {'url': self.base + path}
            item = {'type': 'mcpToolCall', 'server': 'devwisp_web', 'tool': 'web_fetch', 'id': 'same', 'arguments': args}
            web.observe('item/started', thread, turn, {'item': item})
            return (web.clients[thread], {'threadId': thread, 'turnId': turn, 'callId': 'same'}, 'web_fetch', args)

        a = await start('a', 'first', '/slow')
        b = await start('b', 'second', '/page')
        pending = asyncio.create_task(web.receive(*a))
        await asyncio.wait_for(self.slow_opened.get(), 3)
        await web.finish('a', 'first')
        await asyncio.wait_for(self.slow_closed.get(), 3)
        self.assertFalse((await pending)['ok'])
        await start('a', 'next', '/page')
        self.assertFalse((await web.receive(*a))['ok'])
        self.assertFalse((await web.receive(a[0], *b[1:]))['ok'])
        self.assertTrue((await web.receive(*b))['ok'])
        self.assertEqual(self.requests, ['/slow', '/page'])
        await web.reset()

    async def test_thread_capability_turn_rotation_and_group_isolation(self):
        a_thread = self.broker.thread_capability('a')
        b_thread = self.broker.thread_capability('b')
        a_old = await self.broker.bind_turn(WebTurnGrant('a', 'ra1', 'ta1', True, True))
        b_old = await self.broker.bind_turn(WebTurnGrant('b', 'rb1', 'tb1', True, True))
        with self.assertRaises(ValueError):
            self.broker.arm_thread_capability(a_thread, b_old)
        self.broker.arm_thread_capability(a_thread, a_old)
        self.broker.arm_thread_capability(b_thread, b_old)
        a_client, a_turn, b_client = await self.client(a_thread), await self.client(a_old), await self.client(b_thread)
        await a_client.call(2, 'web_search', {'queries': ['a1']})
        await b_client.call(2, 'web_search', {'queries': ['b1']})
        a_new = await self.broker.bind_turn(WebTurnGrant('a', 'ra2', 'ta2', True, True))
        denied = await a_turn.call(3, 'web_search', {'queries': ['old']})
        self.assertEqual(tool_data(denied)['error']['code'], 'unauthorized')
        self.assertFalse(await self.broker.revoke_turn(a_old))
        late = await a_client.call(30, 'web_search', {'queries': ['before-rearm']})
        self.assertEqual(tool_data(late)['error']['code'], 'unauthorized')
        with self.assertRaises(ValueError):
            self.broker.arm_thread_capability(a_thread, a_old)
        self.broker.arm_thread_capability(a_thread, a_new)
        self.assertFalse((await a_client.call(3, 'web_search', {'queries': ['a2']}))['result']['isError'])
        self.assertFalse((await b_client.call(3, 'web_search', {'queries': ['b2']}))['result']['isError'])
        completed = [event for event in self.events if event['status'] == 'completed']
        self.assertEqual([(e['threadId'], e['turnId']) for e in completed],
                         [('a', 'ta1'), ('b', 'tb1'), ('a', 'ta2'), ('b', 'tb1')])
        self.assertEqual(len({e['callId'] for e in completed}), 4)
        self.assertTrue(await self.broker.revoke_turn(a_new))
        self.assertTrue(await self.broker.revoke_turn(b_old))

    async def test_notification_cancellation_closes_real_http_and_keeps_other_turn(self):
        a = await self.broker.bind_turn(WebTurnGrant('a', 'ra', 'ta', True, True))
        b = await self.broker.bind_turn(WebTurnGrant('b', 'rb', 'tb', True, True))
        a_client, b_client = await self.client(a), await self.client(b)
        await a_client.send(2, 'tools/call', {'name': 'web_fetch', 'arguments': {'url': self.base + '/slow-a'}})
        self.assertEqual(await asyncio.wait_for(self.slow_opened.get(), 5), '/slow-a')
        self.assertFalse((await b_client.call(2, 'web_search', {'queries': ['other']}))['result']['isError'])
        await a_client.notify('notifications/cancelled', {'requestId': 2})
        cancelled = await a_client.read()
        self.assertEqual(cancelled['error']['code'], -32800)
        self.assertEqual(await asyncio.wait_for(self.slow_closed.get(), 5), '/slow-a')
        event = await self.event(status='cancelled', thread='a')
        self.assertEqual(event['turnId'], 'ta')
        self.assertEqual(len([e for e in self.events if e['status'] == 'completed' and e['threadId'] == 'b']), 1)
        self.assertTrue(await self.broker.revoke_turn(a))
        self.assertTrue(await self.broker.revoke_turn(b))

    async def test_revocation_closes_real_http_and_does_not_cancel_other_member(self):
        a = await self.broker.bind_turn(WebTurnGrant('a', 'ra', 'ta', True, True))
        b = await self.broker.bind_turn(WebTurnGrant('b', 'rb', 'tb', True, True))
        a_client, b_client = await self.client(a), await self.client(b)
        await a_client.send(2, 'tools/call', {'name': 'web_fetch', 'arguments': {'url': self.base + '/slow-revoke'}})
        self.assertEqual(await asyncio.wait_for(self.slow_opened.get(), 5), '/slow-revoke')
        self.assertTrue(await self.broker.revoke_turn(a))
        self.assertEqual(await asyncio.wait_for(self.slow_closed.get(), 5), '/slow-revoke')
        self.assertEqual(tool_data(await a_client.read())['error']['code'], 'cancelled')
        self.assertFalse((await b_client.call(2, 'web_search', {'queries': ['survivor']}))['result']['isError'])
        self.assertTrue(await self.broker.revoke_turn(b))

    async def test_reusable_capability_can_be_revoked_without_revoking_turn(self):
        reusable = self.broker.thread_capability('thread')
        turn = await self.broker.bind_turn(WebTurnGrant('thread', 'request', 'turn', True, True))
        self.broker.arm_thread_capability(reusable, turn)
        reused_client, turn_client = await self.client(reusable), await self.client(turn)
        await reused_client.send(2, 'tools/call', {'name': 'web_fetch', 'arguments': {'url': self.base + '/slow-thread'}})
        self.assertEqual(await asyncio.wait_for(self.slow_opened.get(), 5), '/slow-thread')
        self.assertTrue(await self.broker.revoke_thread_capability(reusable))
        self.assertFalse(await self.broker.revoke_thread_capability(reusable))
        self.assertEqual(await asyncio.wait_for(self.slow_closed.get(), 5), '/slow-thread')
        self.assertEqual(tool_data(await reused_client.read())['error']['code'], 'cancelled')
        denied = await reused_client.call(3, 'web_search', {'queries': ['denied']})
        self.assertEqual(tool_data(denied)['error']['code'], 'unauthorized')
        self.assertFalse((await turn_client.call(2, 'web_search', {'queries': ['still-active']}))['result']['isError'])
        self.assertTrue(await self.broker.revoke_turn(turn))

    async def test_eof_and_broker_close_cancel_actual_http(self):
        a = await self.broker.bind_turn(WebTurnGrant('a', 'ra', 'ta', True, True))
        client = await self.client(a)
        await client.send(2, 'tools/call', {'name': 'web_fetch', 'arguments': {'url': self.base + '/slow-eof'}})
        self.assertEqual(await asyncio.wait_for(self.slow_opened.get(), 5), '/slow-eof')
        await client.close()
        self.clients.remove(client)
        self.assertEqual(await asyncio.wait_for(self.slow_closed.get(), 5), '/slow-eof')
        await self.event(status='cancelled', thread='a')
        client2 = await self.client(a)
        await client2.send(3, 'tools/call', {'name': 'web_fetch', 'arguments': {'url': self.base + '/slow-close'}})
        self.assertEqual(await asyncio.wait_for(self.slow_opened.get(), 5), '/slow-close')
        await self.broker.close()
        self.assertEqual(await asyncio.wait_for(self.slow_closed.get(), 5), '/slow-close')
        self.assertFalse(self.broker._handlers)
        self.assertFalse(self.broker._active)
        self.assertFalse(self.broker._turn_tokens)
        self.assertTrue((await client2.read())['result']['isError'])

    async def test_queued_request_is_not_transferred_during_rotation(self):
        await self.broker.close()
        self.broker = await self.new_broker(self.service, max_in_flight=1)
        a = await self.broker.bind_turn(WebTurnGrant('a', 'ra', 'ta', True, True))
        b_thread = self.broker.thread_capability('b')
        b_old = await self.broker.bind_turn(WebTurnGrant('b', 'rb1', 'tb1', True, True))
        self.broker.arm_thread_capability(b_thread, b_old)
        a_client, b_client = await self.client(a), await self.client(b_thread)
        await a_client.send(2, 'tools/call', {'name': 'web_fetch', 'arguments': {'url': self.base + '/slow-queue'}})
        self.assertEqual(await asyncio.wait_for(self.slow_opened.get(), 5), '/slow-queue')
        await b_client.send(2, 'tools/call', {'name': 'web_search', 'arguments': {'queries': ['queued-old']}})
        await self.event(status='queued', thread='b', turn='tb1')
        b_new = await self.broker.bind_turn(WebTurnGrant('b', 'rb2', 'tb2', True, True))
        self.broker.arm_thread_capability(b_thread, b_new)
        old = await b_client.read()
        self.assertEqual(tool_data(old)['error']['code'], 'cancelled')
        self.assertFalse(any('queued-old' in path for path in self.requests))
        self.assertFalse(await self.broker.revoke_turn(b_old))
        await a_client.notify('notifications/cancelled', {'requestId': 2})
        await a_client.read()
        self.assertEqual(await asyncio.wait_for(self.slow_closed.get(), 5), '/slow-queue')
        result = await b_client.call(3, 'web_search', {'queries': ['new']})
        self.assertFalse(result['result']['isError'])
        event = await self.event(status='completed', thread='b', turn='tb2')
        self.assertEqual(event['requestId'], 'rb2')
        self.assertTrue(await self.broker.revoke_turn(b_new))

    async def test_connection_limit_returns_busy_without_starting_http(self):
        cap = await self.broker.bind_turn(WebTurnGrant('thread', 'request', 'turn', True, True))
        first, second = await self.client(cap), await self.client(cap)
        with patch('devwisp.web_tools_mcp.MAX_CONNECTIONS', 1):
            await first.send(2, 'tools/call', {'name': 'web_fetch', 'arguments': {'url': self.base + '/slow-limit'}})
            self.assertEqual(await asyncio.wait_for(self.slow_opened.get(), 5), '/slow-limit')
            response = await second.call(2, 'web_search', {'queries': ['over-limit']})
            self.assertEqual(tool_data(response)['error']['code'], 'busy')
            self.assertFalse(any('over-limit' in path for path in self.requests))
            await first.notify('notifications/cancelled', {'requestId': 2})
            await first.read()
            self.assertEqual(await asyncio.wait_for(self.slow_closed.get(), 5), '/slow-limit')

    async def test_stdio_pending_limit_and_eof_cleanup(self):
        class WaitingService:
            async def search(self, queries):
                await asyncio.Event().wait()
        await self.broker.close()
        self.broker = await self.new_broker(WaitingService())
        cap = await self.broker.bind_turn(WebTurnGrant('thread', 'request', 'turn', True, False))
        client = await self.client(cap)
        for identifier in range(2, 35):
            await client.send(identifier, 'tools/call', {'name': 'web_search', 'arguments': {'queries': ['wait']}})
        rejected = await client.read()
        self.assertEqual(rejected['id'], 34)
        self.assertEqual(tool_data(rejected)['error']['code'], 'busy')
        await client.close()
        self.clients.remove(client)
        await self.broker.close()
        self.assertFalse(self.broker._handlers)
        self.assertFalse(self.broker._active)

    async def test_delayed_cancelled_result_does_not_rebind(self):
        class LateService:
            def __init__(self):
                self.started, self.cancelled, self.release = asyncio.Event(), asyncio.Event(), asyncio.Event()
            async def search(self, queries):
                self.started.set()
                try:
                    await asyncio.Event().wait()
                except asyncio.CancelledError:
                    self.cancelled.set()
                    await self.release.wait()
                return {'webActivity': {'kind': 'search', 'sources': [{'url': 'https://example.org/late'}]}}
        await self.broker.close()
        service = LateService()
        self.broker = await self.new_broker(service)
        thread = self.broker.thread_capability('late')
        old = await self.broker.bind_turn(WebTurnGrant('late', 'r1', 't1', True, False))
        self.broker.arm_thread_capability(thread, old)
        client = await self.client(thread)
        await client.send(2, 'tools/call', {'name': 'web_search', 'arguments': {'queries': ['old']}})
        await asyncio.wait_for(service.started.wait(), 5)
        rotating = asyncio.create_task(self.broker.bind_turn(WebTurnGrant('late', 'r2', 't2', True, False)))
        await asyncio.wait_for(service.cancelled.wait(), 5)
        self.assertFalse(rotating.done())
        service.release.set()
        new = await asyncio.wait_for(rotating, 5)
        result = await client.read()
        self.assertEqual(tool_data(result)['error']['code'], 'cancelled')
        self.assertFalse(any(event['status'] == 'completed' for event in self.events))
        cancelled = next(event for event in self.events if event['status'] == 'cancelled')
        self.assertEqual(cancelled['webActivity']['sources'], [])
        self.assertEqual((cancelled['requestId'], cancelled['turnId']), ('r1', 't1'))
        self.assertFalse(await self.broker.revoke_turn(old))
        self.assertTrue(await self.broker.revoke_turn(new))

    async def test_concurrent_close_waits_for_cancelled_work_to_finish(self):
        class SlowCleanup:
            def __init__(self):
                self.started, self.cancelled, self.release = asyncio.Event(), asyncio.Event(), asyncio.Event()
            async def search(self, queries):
                self.started.set()
                try:
                    await asyncio.Event().wait()
                except asyncio.CancelledError:
                    self.cancelled.set()
                    await self.release.wait()
                    raise
        await self.broker.close()
        service = SlowCleanup()
        self.broker = await self.new_broker(service)
        cap = await self.broker.bind_turn(WebTurnGrant('thread', 'request', 'turn', True, False))
        client = await self.client(cap)
        await client.send(2, 'tools/call', {'name': 'web_search', 'arguments': {'queries': ['wait']}})
        await asyncio.wait_for(service.started.wait(), 5)
        try:
            first = asyncio.create_task(self.broker.close())
            await asyncio.wait_for(service.cancelled.wait(), 5)
            second_started = asyncio.Event()
            async def second_close():
                second_started.set()
                await self.broker.close()
            second = asyncio.create_task(second_close())
            await asyncio.wait_for(second_started.wait(), 5)
            self.assertFalse(first.done())
            self.assertFalse(second.done())
            first.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await first
            self.assertFalse(second.done())
        finally:
            service.release.set()
        await asyncio.wait_for(second, 5)
        self.assertFalse(self.broker._handlers)
        self.assertTrue((await client.read())['result']['isError'])

    async def test_callback_can_revoke_its_own_turn_without_deadlock(self):
        cap = await self.broker.bind_turn(WebTurnGrant('thread', 'request', 'turn', True, False))
        async def callback(event):
            if event['status'] == 'queued':
                await self.broker.revoke_turn(cap)
        self.broker.on_activity = callback
        client = await self.client(cap)
        response = await client.call(2, 'web_search', {'queries': ['never-sent']})
        self.assertEqual(tool_data(response)['error']['code'], 'cancelled')
        self.assertEqual(self.requests, [])
        self.assertFalse(await self.broker.revoke_turn(cap))

    async def test_revoke_after_search_preserves_verified_partial_sources_and_scope(self):
        grant = WebTurnGrant('thread', 'request-old', 'turn-old', True, True)
        cap = await self.broker.bind_turn(grant)
        record = self.broker.on_activity
        async def callback(event):
            record(copy.deepcopy(event))
            if event['status'] == 'completed' and event['turnId'] == 'turn-old':
                # A consumer may mutate its event; broker state must remain intact.
                event['webActivity']['sources'].clear()
                self.assertTrue(await self.broker.revoke_turn(cap))
        self.broker.on_activity = callback
        client = await self.client(cap)
        response = await client.call(2, 'web_search', {'queries': ['many', 'bad']})
        self.assertTrue(response['result']['isError'])
        result = tool_data(response)
        self.assertEqual(result['error']['code'], 'cancelled')
        events = [event for event in self.events if event['callId'] == result['callId']]
        self.assertEqual([event['status'] for event in events], ['queued', 'started', 'completed', 'cancelled'])
        completed, cancelled = events[-2:]
        self.assertEqual(completed['webActivity'], cancelled['webActivity'])
        self.assertEqual(len(cancelled['webActivity']['sources']), 16)
        self.assertTrue(cancelled['webActivity']['truncated'])
        self.assertIn('503', cancelled['webActivity']['error'])
        for event in events:
            self.assertEqual((event['threadId'], event['requestId'], event['turnId']),
                             ('thread', 'request-old', 'turn-old'))
            self.assertNotIn('content', json.dumps(event))
        new_cap = await self.broker.bind_turn(WebTurnGrant('thread', 'request-new', 'turn-new', True, True))
        new_client = await self.client(new_cap)
        new_result = tool_data(await new_client.call(2, 'web_search', {'queries': ['new']}))
        self.assertNotEqual(new_result['callId'], result['callId'])
        self.assertEqual(new_result['webActivity']['sources'][0]['url'], 'https://example.org/new')
        self.assertFalse(any(event['turnId'] == 'turn-new' and event['callId'] == result['callId'] for event in self.events))

    async def test_cancel_during_completed_callback_keeps_fetch_source_and_waits_for_cleanup(self):
        cap = await self.broker.bind_turn(WebTurnGrant('thread', 'request', 'turn', True, True))
        record = self.broker.on_activity
        entered, interrupted, release = asyncio.Event(), asyncio.Event(), asyncio.Event()
        async def callback(event):
            record(event)
            if event['status'] == 'completed' and event['webActivity']['kind'] == 'fetch':
                entered.set()
                try:
                    await asyncio.Event().wait()
                finally:
                    interrupted.set()
                    await release.wait()
        self.broker.on_activity = callback
        client = await self.client(cap)
        await client.send(2, 'tools/call', {'name': 'web_fetch', 'arguments': {'url': self.base + '/page'}})
        await asyncio.wait_for(entered.wait(), 5)
        await client.notify('notifications/cancelled', {'requestId': 2})
        try:
            await asyncio.wait_for(interrupted.wait(), 5)
            read_started = asyncio.Event()
            async def read_result():
                read_started.set()
                return await client.read()
            reading = asyncio.create_task(read_result())
            await asyncio.wait_for(read_started.wait(), 5)
            self.assertFalse(reading.done())
        finally:
            release.set()
        response = await asyncio.wait_for(reading, 5)
        self.assertEqual(response['error']['code'], -32800)
        completed = next(event for event in self.events if event['status'] == 'completed')
        cancelled = next(event for event in self.events if event['status'] == 'cancelled')
        self.assertEqual(completed['callId'], cancelled['callId'])
        self.assertEqual(completed['webActivity'], cancelled['webActivity'])
        self.assertEqual(cancelled['webActivity']['sources'][0]['fetchStatus'], 200)
        self.assertEqual(cancelled['webActivity']['sources'][0]['fetchedUrl'], self.base + '/page')
        self.assertEqual((cancelled['threadId'], cancelled['requestId'], cancelled['turnId']),
                         ('thread', 'request', 'turn'))
        self.assertNotIn('REAL PAGE TEXT', json.dumps(self.events))
        self.assertNotIn('REAL PAGE TEXT', json.dumps(response))
        other = tool_data(await client.call(3, 'web_search', {'queries': ['other']}))
        self.assertNotEqual(other['callId'], cancelled['callId'])

    async def test_other_failed_or_cancelled_calls_do_not_clear_successful_source(self):
        cap = await self.broker.bind_turn(WebTurnGrant('thread', 'request', 'turn', True, True))
        client = await self.client(cap)
        success = tool_data(await client.call(2, 'web_search', {'queries': ['good']}))
        failure = tool_data(await client.call(3, 'web_search', {'queries': ['bad']}))
        self.assertEqual(failure['error']['code'], 'http_error')
        await client.send(4, 'tools/call', {'name': 'web_fetch', 'arguments': {'url': self.base + '/slow-other'}})
        self.assertEqual(await asyncio.wait_for(self.slow_opened.get(), 5), '/slow-other')
        await client.notify('notifications/cancelled', {'requestId': 4})
        self.assertEqual((await client.read())['error']['code'], -32800)
        self.assertEqual(await asyncio.wait_for(self.slow_closed.get(), 5), '/slow-other')
        latest = {event['callId']: event for event in self.events}
        self.assertEqual(latest[success['callId']]['status'], 'completed')
        self.assertEqual(latest[success['callId']]['webActivity'], success['webActivity'])
        self.assertEqual(latest[failure['callId']]['status'], 'failed')
        self.assertIn('503', latest[failure['callId']]['webActivity']['error'])
        cancelled = next(event for event in self.events if event['status'] == 'cancelled')
        self.assertNotIn(cancelled['callId'], {success['callId'], failure['callId']})
        self.assertEqual(len(latest), 3)
        self.assertTrue(all((event['threadId'], event['requestId'], event['turnId']) ==
                            ('thread', 'request', 'turn') for event in self.events))
        self.assertNotIn('REAL PAGE TEXT', json.dumps(self.events))

    async def test_cancel_interrupted_failure_callback_preserves_actual_error(self):
        cap = await self.broker.bind_turn(WebTurnGrant('thread', 'request', 'turn', True, True))
        record, entered = self.broker.on_activity, asyncio.Event()
        async def callback(event):
            record(event)
            if event['status'] == 'failed':
                entered.set()
                await asyncio.Event().wait()
        self.broker.on_activity = callback
        client = await self.client(cap)
        await client.send(2, 'tools/call', {'name': 'web_fetch', 'arguments': {'url': self.base + '/missing'}})
        await asyncio.wait_for(entered.wait(), 5)
        await client.notify('notifications/cancelled', {'requestId': 2})
        self.assertEqual((await client.read())['error']['code'], -32800)
        failed = next(event for event in self.events if event['status'] == 'failed')
        cancelled = next(event for event in self.events if event['status'] == 'cancelled')
        self.assertEqual(failed['callId'], cancelled['callId'])
        self.assertEqual(failed['webActivity'], cancelled['webActivity'])
        self.assertIn('404', cancelled['webActivity']['error'])
        self.assertEqual(cancelled['webActivity']['sources'], [])
        self.assertFalse(any(event['status'] == 'completed' for event in self.events))

    async def test_revoke_during_oversize_failure_keeps_partial_metadata(self):
        class LargeService:
            async def search(self, queries):
                return {'webActivity': {'kind': 'search', 'sources': [{'url': 'https://example.org/kept'}],
                                        'error': 'Upstream HTTP 503', 'truncated': True}, 'extra': 'X' * 1_100_000}
        await self.broker.close()
        self.broker = await self.new_broker(LargeService())
        cap = await self.broker.bind_turn(WebTurnGrant('thread', 'request', 'turn', True, False))
        record = self.broker.on_activity
        async def callback(event):
            record(event)
            if event['status'] == 'failed':
                await self.broker.revoke_turn(cap)
        self.broker.on_activity = callback
        client = await self.client(cap)
        response = await client.call(2, 'web_search', {'queries': ['query']})
        self.assertEqual(tool_data(response)['error']['code'], 'cancelled')
        failed = next(event for event in self.events if event['status'] == 'failed')
        cancelled = next(event for event in self.events if event['status'] == 'cancelled')
        self.assertEqual(failed['callId'], cancelled['callId'])
        self.assertEqual(failed['webActivity'], cancelled['webActivity'])
        self.assertEqual(cancelled['webActivity']['sources'][0]['url'], 'https://example.org/kept')
        self.assertTrue(cancelled['webActivity']['truncated'])
        self.assertIn('Upstream HTTP 503', cancelled['webActivity']['error'])
        self.assertIn('exceeds', cancelled['webActivity']['error'])
        self.assertFalse(any(event['status'] == 'completed' for event in self.events))

    async def test_cancel_notification_waits_for_broker_cleanup_before_reply(self):
        class SlowCleanup:
            def __init__(self):
                self.started, self.cancelled, self.release = asyncio.Event(), asyncio.Event(), asyncio.Event()
            async def search(self, queries):
                self.started.set()
                try:
                    await asyncio.Event().wait()
                except asyncio.CancelledError:
                    self.cancelled.set()
                    await self.release.wait()
                    raise
        await self.broker.close()
        service = SlowCleanup()
        self.broker = await self.new_broker(service)
        cap = await self.broker.bind_turn(WebTurnGrant('thread', 'request', 'turn', True, False))
        client = await self.client(cap)
        await client.send(2, 'tools/call', {'name': 'web_search', 'arguments': {'queries': ['wait']}})
        await asyncio.wait_for(service.started.wait(), 5)
        await client.notify('notifications/cancelled', {'requestId': 2})
        try:
            await asyncio.wait_for(service.cancelled.wait(), 5)
            read_started = asyncio.Event()
            async def read_result():
                read_started.set()
                return await client.read()
            reading = asyncio.create_task(read_result())
            await asyncio.wait_for(read_started.wait(), 5)
            self.assertFalse(reading.done())
        finally:
            service.release.set()
        result = await asyncio.wait_for(reading, 5)
        self.assertEqual(result['error']['code'], -32800)

    async def test_request_and_response_size_are_valid_json_errors(self):
        class LargeService:
            async def search(self, queries):
                return {'webActivity': {'kind': 'search', 'sources': [{'url': 'https://example.org/kept'}],
                                        'error': 'Upstream HTTP 503', 'truncated': True}, 'extra': 'X' * 1_100_000}
        await self.broker.close()
        self.broker = await self.new_broker(LargeService())
        cap = await self.broker.bind_turn(WebTurnGrant('large', 'req', 'turn', True, False))
        client = await self.client(cap)
        result = await client.call(2, 'web_search', {'queries': ['valid']})
        self.assertEqual(tool_data(result)['error']['code'], 'response_too_large')
        failure = await self.event(status='failed', thread='large')
        self.assertEqual(failure['webActivity']['sources'][0]['url'], 'https://example.org/kept')
        self.assertIn('Upstream HTTP 503', failure['webActivity']['error'])
        self.assertIn('exceeds', failure['webActivity']['error'])
        self.assertTrue(failure['webActivity']['truncated'])
        await client.send(3, 'ping', {})
        self.assertEqual((await client.read())['result'], {})
        client.process.stdin.write(b'{' + b'x' * MAX_REQUEST_BYTES + b'}\n')
        await client.process.stdin.drain()
        result = await client.read()
        self.assertEqual(result['error']['code'], -32600)
        await client.close()
        self.clients.remove(client)

    async def test_grant_validation_rejects_invalid_scope(self):
        for args in [('', 'r', 't', True, True), ('t', '', 't', True, True), ('t', 'r', '', True, True),
                     ('t', 'r', 't', 1, True)]:
            with self.assertRaises(ValueError):
                WebTurnGrant(*args)
        with self.assertRaises(ValueError):
            self.broker.thread_capability('')
        with self.assertRaises(ValueError):
            self.broker.stdio_config('bad')
        reader, writer = await asyncio.open_connection('127.0.0.1', self.broker.port)
        writer.write(json.dumps({'token': 'guessed-token', 'name': 'web_search', 'arguments': {'queries': ['x']}}).encode() + b'\n')
        await writer.drain()
        denial = json.loads(await reader.readline())
        self.assertEqual(denial['code'], 'unauthorized')
        self.assertEqual(self.requests, [])
        writer.close()
        await writer.wait_closed()
        reader, writer = await asyncio.open_connection('127.0.0.1', self.broker.port)
        writer.write(b'{' + b'x' * MAX_REQUEST_BYTES + b'}\n')
        await writer.drain()
        denial = json.loads(await reader.readline())
        self.assertEqual(denial['code'], 'invalid_request')
        writer.close()
        await writer.wait_closed()

    async def test_existing_mcp_sdk_can_use_real_stdio_server(self):
        workspace = Path(__file__).resolve().parents[3]
        matches = sorted(workspace.glob('node_modules/.pnpm/@modelcontextprotocol+sdk@*/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'))
        node = shutil.which('node')
        if not matches or not node:
            self.skipTest('Existing Node MCP SDK is unavailable; no dependency is installed by this test.')
        sdk_client = matches[0]
        sdk_stdio = sdk_client.with_name('stdio.js')
        cap = await self.broker.bind_turn(WebTurnGrant('sdk', 'request', 'turn', True, True))
        config = self.broker.stdio_config(cap)
        # Dynamic imports allow using the already installed workspace SDK.
        source = '''
            const { Client } = await import(process.env.SDK_CLIENT);
            const { StdioClientTransport } = await import(process.env.SDK_STDIO);
            let input = '';
            for await (const chunk of process.stdin) input += chunk;
            const spec = JSON.parse(input);
            const client = new Client({name: 'devwisp-test', version: '1.0.0'}, {capabilities: {}});
            const transport = new StdioClientTransport({...spec, stderr: 'pipe'});
            try {
              await client.connect(transport);
              const list = await client.listTools();
              const search = await client.callTool({name: 'web_search', arguments: {queries: ['sdk']}});
              const fetch = await client.callTool({name: 'web_fetch', arguments: {url: process.env.TEST_URL}});
              process.stdout.write(JSON.stringify({names: list.tools.map(item => item.name), search, fetch}));
            } finally { await client.close(); }
        '''
        env = {'SDK_CLIENT': sdk_client.as_uri(), 'SDK_STDIO': sdk_stdio.as_uri(), 'TEST_URL': self.base + '/page'}
        if os.name == 'nt' and os.environ.get('SystemRoot'):
            env['SystemRoot'] = os.environ['SystemRoot']
        process = await asyncio.create_subprocess_exec(node, '--input-type=module', '-e', source, env=env,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        try:
            stdout, stderr = await asyncio.wait_for(process.communicate(json.dumps(config).encode()), 10)
        finally:
            if process.returncode is None:
                process.kill()
                await process.wait()
        self.assertEqual(process.returncode, 0, stderr.decode())
        result = json.loads(stdout)
        self.assertEqual(result['names'], ['web_search', 'web_fetch'])
        self.assertFalse(result['search']['isError'])
        self.assertEqual(json.loads(result['search']['content'][0]['text'])['webActivity']['sources'][0]['title'], 'sdk')
        self.assertIn('REAL PAGE TEXT', json.loads(result['fetch']['content'][0]['text'])['content'])


if __name__ == '__main__':
    unittest.main()
