from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx

from devwisp.antigravity import AntigravityServer
from devwisp.app import create_app
from devwisp.claude_code import ClaudeCodeError
from devwisp.shared_state import QueueConflictError
from test_web_tools_turn_policy import assert_turn_projection


@unittest.skipUnless(os.name == 'posix', 'ACP integration peer uses an executable script')
class AntigravityWebToolsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.workspace = self.root / 'project'
        self.workspace.mkdir()
        peer = self.root / 'agy'
        peer.write_text(f'#!{sys.executable}\n' + (Path(__file__).parent / 'fixtures/test_antigravity_web_tools_acp.py').read_text())
        peer.chmod(0o755)
        self.paths = []
        self.slow_opened, self.slow_closed = asyncio.Event(), asyncio.Event()
        self.http = await asyncio.start_server(self.handle_http, '127.0.0.1', 0)
        self.base = 'http://127.0.0.1:' + str(self.http.sockets[0].getsockname()[1])
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(self.root / 'auth.json'),
                                    'DEVWISP_STATE_FILE': str(self.root / 'state.sqlite3'),
                                    'DEVWISP_ANTIGRAVITY_COMMAND': str(peer),
                                    'CLAUDE_CONFIG_DIR': str(self.root / 'claude')}):
            self.app = create_app(self.workspace)
        self.server = self.app.state.antigravity
        self.events = []
        async def emit(event):
            self.events.append(event)
        self.server.emit = emit
        self.app.state.auth.token_hashes.add(self.app.state.auth._token_hash('paired-token'))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url='http://test',
                                        headers={'Authorization': 'Bearer paired-token'})
        self.app.state.web_tools_settings.update({'provider': 'searxng', 'endpoint': self.base + '/search',
                                                   'allowPrivateNetwork': True})
        await self.app.state.web_tools_broker.start()
        self.closed = False

    async def asyncTearDown(self):
        await self.client.aclose()
        if not self.closed:
            await self.server.close()
        await self.app.state.deepseek.close()
        await self.app.state.claude_code.close()
        await self.app.state.web_tools_broker.close()
        await self.app.state.terminal_handoff.close()
        await self.app.state.permission_broker.close()
        await self.app.state.codex.close()
        self.app.state.local_usage.close()
        self.app.state.shared_state.close()
        self.http.close()
        await self.http.wait_closed()
        self.temp.cleanup()

    async def handle_http(self, reader, writer):
        try:
            raw = await reader.readuntil(b'\r\n\r\n')
            path = raw.decode('latin1').split('\r\n', 1)[0].split(' ')[1]
            self.paths.append(path)
            route = urlsplit(path).path
            if route == '/slow':
                self.slow_opened.set()
                await reader.read()
                self.slow_closed.set()
                return
            if route == '/search':
                query = parse_qs(urlsplit(path).query)['q'][0]
                if query == 'bad':
                    status, mime, body = '503 Unavailable', 'text/plain', b'private error'
                else:
                    status, mime = '200 OK', 'application/json'
                    body = json.dumps({'results': [{'url': 'https://example.org/' + query,
                                                     'title': query, 'content': 'summary'}]}).encode()
            elif route == '/missing':
                status, mime, body = '404 Not Found', 'text/plain', b'private error'
            else:
                status, mime, body = '200 OK', 'text/html', b'<title>Example</title><p>PRIVATE PAGE BODY</p>'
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

    async def finish(self, thread):
        task = self.server._tasks.get(thread)
        if task:
            await asyncio.wait_for(asyncio.gather(task, return_exceptions=True), 15)
        return await self.server.read_thread(thread)

    async def new_thread(self):
        return (await self.server.create_thread())['id']

    async def start(self, thread, command, policy=None, request_id=None):
        body = {'prompt': json.dumps(command), 'request_id': request_id or str(uuid4())}
        if policy is not None:
            body['web_tools'] = policy
        response = await self.client.post(f'/api/v1/codex/threads/{thread}/turns', json=body)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()['turn_id']

    @staticmethod
    def shared(history):
        return [(turn['id'], item) for turn in history['turns'] for item in turn['items']
                if item.get('server') == 'devwisp_web']

    @staticmethod
    def search(*queries):
        return {'name': 'web_search', 'arguments': {'queries': list(queries)}}

    def fetch(self, path):
        return {'name': 'web_fetch', 'arguments': {'url': self.base + path}}

    async def denied(self, token):
        reader, writer = await asyncio.open_connection('127.0.0.1', self.app.state.web_tools_broker.port)
        try:
            writer.write((json.dumps({'token': token, 'name': 'web_search', 'arguments': {'queries': ['stale']}}) + '\n').encode())
            await writer.drain()
            return json.loads(await asyncio.wait_for(reader.readline(), 5))
        finally:
            writer.close()
            await writer.wait_closed()

    async def test_stdio_calls_partial_failure_and_reopen(self):
        thread = await self.new_thread()
        turn = await self.start(thread, {'calls': [self.search('good', 'bad'), self.fetch('/page')], 'ordinary': True},
                                {'search': True, 'fetch': True})
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, turn, {'search': True, 'fetch': True}, self.events)
        for params in ({}, {'tail_turns': 1}):
            response = await self.client.get(f'/api/v1/codex/threads/{thread}', params=params)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()['turns'][-1]['webTools'], {'search': True, 'fetch': True})
        self.assertEqual(history['turns'][-1]['status'], 'completed', history)
        shared = self.shared(history)
        self.assertEqual([(tid, item['tool']) for tid, item in shared], [(turn, 'web_search'), (turn, 'web_fetch')])
        self.assertEqual(shared[0][1]['webActivity']['sources'][0]['title'], 'good')
        self.assertIn('503', shared[0][1]['webActivity']['error'])
        self.assertEqual(shared[1][1]['webActivity']['sources'][0]['fetchStatus'], 200)
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(history))
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(self.events))
        self.assertFalse(any(item.get('id', '').startswith('acp-') for item in history['turns'][-1]['items']))
        self.assertTrue(any(item.get('type') == 'commandExecution' for item in history['turns'][-1]['items']))
        self.assertEqual(json.loads(next(self.root.glob('web-acp-tools-*.json')).read_text()), ['web_search', 'web_fetch'])
        fresh = AntigravityServer(self.workspace, self.server.database_path, self.server.emit, self.server.command)
        try:
            fresh_history = await fresh.read_thread(thread)
            self.assertEqual(self.shared(fresh_history), shared)
            self.assertEqual(fresh_history['turns'][-1]['webTools'], {'search': True, 'fetch': True})
        finally:
            await fresh.close()
        turn2 = await self.start(thread, {'calls': [self.search('second')]}, {'search': True, 'fetch': False})
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, turn2, {'search': True, 'fetch': False}, self.events)
        self.assertEqual(self.shared(history)[-1][0], turn2)
        methods = [json.loads(line) for line in (self.root / 'web-acp-methods.jsonl').read_text().splitlines()]
        self.assertTrue(any(entry['method'] == 'session/load' and 'devwisp_web' in entry['servers'] for entry in methods))
        self.assertFalse(self.app.state.web_tools_broker._active)

    async def test_permissions_no_provider_and_two_threads(self):
        first, second = await self.new_thread(), await self.new_thread()
        ta, tb = await asyncio.gather(
            self.start(first, {'calls': [self.search('first'), self.fetch('/denied')]}, {'search': True, 'fetch': False}),
            self.start(second, {'calls': [self.search('denied'), self.fetch('/page')]}, {'search': False, 'fetch': True}))
        a, b = await asyncio.gather(self.finish(first), self.finish(second))
        self.assertEqual([(turn, item['tool']) for turn, item in self.shared(a)], [(ta, 'web_search')])
        self.assertEqual([(turn, item['tool']) for turn, item in self.shared(b)], [(tb, 'web_fetch')])
        self.assertFalse(any('/denied' in path or 'q=denied' in path for path in self.paths))
        self.assertNotEqual(self.shared(a)[0][1]['id'], self.shared(b)[0][1]['id'])
        self.app.state.web_tools_settings.update({'provider': 'none', 'endpoint': ''})
        await self.start(first, {'calls': [self.search('unconfigured')]}, {'search': True, 'fetch': False})
        failed = self.shared(await self.finish(first))[-1][1]
        self.assertEqual(failed['status'], 'failed')
        self.assertIn('尚未配置', failed['webActivity']['error'])
        await self.start(second, {'calls': [self.fetch('/missing')]}, {'search': False, 'fetch': True})
        self.assertIn('404', self.shared(await self.finish(second))[-1][1]['webActivity']['error'])
        await self.start(first, {}, {'search': False, 'fetch': False})
        history = await self.finish(first)
        self.assertEqual(history['turns'][-1]['status'], 'completed')
        methods = [json.loads(line) for line in (self.root / 'web-acp-methods.jsonl').read_text().splitlines()]
        self.assertNotIn('devwisp_web', [entry for entry in methods if entry['method'] == 'session/load'][-1]['servers'])

    async def test_stale_grant_stop_and_isolated_mcp_environment(self):
        thread = await self.new_thread()
        capabilities = []
        broker = self.app.state.web_tools_broker
        bind = broker.bind_turn
        async def capture(grant):
            token = await bind(grant)
            capabilities.append(token)
            return token
        with patch.object(broker, 'bind_turn', side_effect=capture):
            await self.start(thread, {'calls': [self.search('previous')]}, {'search': True, 'fetch': False})
            await self.finish(thread)
            with patch.dict(os.environ, {'DEVWISP_TEST_PAIR_SECRET': 'pair-sentinel', 'TAVILY_API_KEY': 'provider-sentinel',
                                         'GEMINI_API_KEY': 'model-sentinel'}):
                turn = await self.start(thread, {'calls': [self.fetch('/slow')]}, {'search': False, 'fetch': True})
                await asyncio.wait_for(self.slow_opened.wait(), 10)
                other = await self.new_thread()
                other_turn = await self.start(other, {})
                await self.finish(other)
                await assert_turn_projection(self, self.server, other, other_turn,
                                             {'search': False, 'fetch': False}, self.events)
                self.assertEqual((await self.server.read_thread(thread, tail_turns=1))['turns'][0]['webTools'],
                                 {'search': False, 'fetch': True})
                self.assertEqual((await self.denied(capabilities[0]))['code'], 'unauthorized')
                self.assertNotEqual(capabilities[0], capabilities[1])
                if Path('/proc/self/environ').is_file():
                    pid = self.server._processes[thread].pid
                    children = Path(f'/proc/{pid}/task/{pid}/children').read_text().split()
                    mcp = [child for child in children if b'web_tools_mcp_stdio.py' in Path(f'/proc/{child}/cmdline').read_bytes()]
                    self.assertEqual(len(mcp), 1, children)
                    env = Path(f'/proc/{mcp[0]}/environ').read_bytes()
                    names = {part.split(b'=', 1)[0] for part in env.split(b'\0') if b'=' in part}
                    self.assertEqual(names, {b'DEVWISP_WEB_BROKER_PORT', b'DEVWISP_WEB_CAPABILITY',
                                             b'DEVWISP_WEB_REQUIRE_READY', b'PYTHONIOENCODING'})
                    for secret in (b'pair-sentinel', b'provider-sentinel', b'model-sentinel'):
                        self.assertNotIn(secret, env)
                self.assertTrue(await self.server.interrupt(thread, turn))
                await asyncio.wait_for(self.slow_closed.wait(), 10)
                history = await self.finish(thread)
                await assert_turn_projection(self, self.server, thread, turn, {'search': False, 'fetch': True}, self.events)
        self.assertEqual(history['turns'][-1]['status'], 'interrupted')
        self.assertEqual(self.shared(history)[-1][1]['status'], 'cancelled')
        self.assertFalse(broker._active)

    async def test_failed_mcp_start_fails_before_prompt_then_retries_session(self):
        thread = await self.new_thread()
        marker = self.root / 'web-acp-no-start'
        marker.touch()
        failed_turn = await self.start(thread, {'calls': [self.search('never')]}, {'search': True, 'fetch': False})
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, failed_turn, {'search': True, 'fetch': False}, self.events)
        self.assertEqual(history['turns'][-1]['status'], 'failed')
        self.assertIn('共享网页工具启动失败', json.dumps(history, ensure_ascii=False))
        self.assertFalse(self.paths)
        self.assertFalse(self.app.state.web_tools_broker._active)
        methods = [json.loads(line)['method'] for line in (self.root / 'web-acp-methods.jsonl').read_text().splitlines()]
        self.assertNotIn('session/prompt', methods)
        marker.unlink()
        await self.start(thread, {'calls': [self.search('retry')]}, {'search': True, 'fetch': False})
        history = await self.finish(thread)
        self.assertEqual(history['turns'][-1]['status'], 'completed', history)
        self.assertEqual(self.shared(history)[-1][1]['webActivity']['sources'][0]['title'], 'retry')

    async def test_empty_success_retains_the_accepted_policy(self):
        peer = Path(self.server.command)
        source = peer.read_text()
        original = "        update(session, {'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': 'local reply'}})"
        self.assertEqual(source.count(original), 1)
        peer.write_text(source.replace(original, "        if not command.get('empty'):\n    " + original))
        thread = await self.new_thread()
        turn = await self.start(thread, {'empty': True}, {'search': True, 'fetch': False})
        history = await self.finish(thread)
        self.assertEqual(history['turns'][-1]['status'], 'completed')
        self.assertEqual([item['type'] for item in history['turns'][-1]['items']], ['userMessage'])
        await assert_turn_projection(self, self.server, thread, turn, {'search': True, 'fetch': False}, self.events)

    async def test_mcp_exit_after_tools_list_is_not_ready(self):
        thread = await self.new_thread()
        (self.root / 'web-acp-kill-after-list').touch()
        await self.start(thread, {'calls': [self.search('never')]}, {'search': True, 'fetch': False})
        history = await self.finish(thread)
        self.assertEqual(history['turns'][-1]['status'], 'failed', history)
        self.assertIn('共享网页工具启动失败', json.dumps(history, ensure_ascii=False))
        methods = [json.loads(line)['method'] for line in (self.root / 'web-acp-methods.jsonl').read_text().splitlines()]
        self.assertNotIn('session/prompt', methods)
        self.assertFalse(self.app.state.web_tools_broker._active)

    async def test_unverified_version_and_missing_tool_identity_fail_closed(self):
        thread = await self.new_thread()
        self.server._readiness['version'] = '9.0.0'
        with self.assertRaisesRegex(ClaudeCodeError, '版本.*尚未验证'):
            await self.server.start_turn(thread, '{}', web_tools={'search': True, 'fetch': False})
        await self.server.start_turn(thread, '{}')
        self.assertEqual((await self.finish(thread))['turns'][-1]['status'], 'completed')
        self.server._readiness['version'] = '1.5.16'
        marker = self.root / 'web-acp-wrong-version'
        marker.touch()
        await self.start(thread, {}, {'search': True, 'fetch': False})
        mismatch = await self.finish(thread)
        self.assertEqual(mismatch['turns'][-1]['status'], 'failed')
        self.assertIn('身份尚未验证', json.dumps(mismatch, ensure_ascii=False))
        marker.unlink()
        await self.start(thread, {'unidentified': True}, {'search': True, 'fetch': False})
        history = await self.finish(thread)
        self.assertEqual(history['turns'][-1]['status'], 'failed')
        self.assertIn('未提供可信工具身份', json.dumps(history, ensure_ascii=False))
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(history))
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(self.events))
        self.assertFalse(self.app.state.web_tools_broker._active)

    async def test_api_queue_pause_continue_schedule_and_idempotency(self):
        self.assertEqual((await self.client.get('/api/v1/web-tools/capabilities', headers={'Authorization': ''})).status_code, 401)
        capabilities = (await self.client.get('/api/v1/web-tools/capabilities')).json()
        self.assertEqual(capabilities['engines']['antigravity'], {'search': True, 'fetch': True})
        self.assertEqual(capabilities['engines']['claude-code'], {'search': True, 'fetch': True})
        self.assertEqual(capabilities['engines']['deepseek-harness'], {'search': True, 'fetch': True})
        self.assertEqual(capabilities['engines']['codex'], {'search': False, 'fetch': False})
        self.assertNotIn('group', capabilities)
        thread = await self.new_thread()
        endpoint = f'/api/v1/codex/threads/{thread}'
        queue_url = f'/api/v1/codex/queue/{thread}'
        for invalid in (None, {'search': True}, {'search': 1, 'fetch': False},
                        {'search': False, 'fetch': False, 'extra': True}):
            response = await self.client.post(endpoint + '/turns', json={'prompt': '{}', 'web_tools': invalid})
            self.assertEqual(response.status_code, 422, response.text)
        body = {'prompt': json.dumps({'calls': [self.fetch('/slow')]}), 'request_id': str(uuid4()),
                'web_tools': {'search': False, 'fetch': True}}
        first = await self.client.post(endpoint + '/turns', json=body)
        self.assertEqual(first.status_code, 200, first.text)
        retry = await self.client.post(endpoint + '/turns', json=body)
        self.assertEqual(retry.json(), first.json())
        conflict = await self.client.post(endpoint + '/turns', json={**body, 'web_tools': {'search': True, 'fetch': False}})
        self.assertEqual(conflict.status_code, 409, conflict.text)
        turn = first.json()['turn_id']
        await asyncio.wait_for(self.slow_opened.wait(), 10)
        active_token = self.server._turn_inputs[thread].web_capability
        steer = await self.client.post(endpoint + '/steer', json={'prompt': '{}', 'web_tools': {'search': True, 'fetch': False}})
        self.assertEqual(steer.status_code, 503)
        self.assertIn('发送队列', steer.text)
        next_text = json.dumps({'calls': [self.search('queued')]})
        queued = {'id': 'antigravity-queue-01', 'text': next_text, 'requestText': next_text,
                  'createdAt': datetime.now(timezone.utc).isoformat(), 'webTools': {'search': True, 'fetch': False}}
        response = await self.client.post(queue_url + '/enqueue', json=queued)
        self.assertEqual(response.status_code, 200, response.text)
        sent = await self.client.post(queue_url + '/send-now', json={'message_id': queued['id']})
        self.assertFalse(sent.json()['sent'])
        self.assertEqual(sent.json()['queue'][0]['webTools'], queued['webTools'])
        self.assertEqual(self.server._turn_inputs[thread].web_capability, active_token)
        stopped = await self.client.post(endpoint + '/interrupt', json={'turn_id': turn})
        self.assertTrue(stopped.json()['interrupted'])
        await asyncio.wait_for(self.slow_closed.wait(), 10)
        await self.finish(thread)
        text = json.dumps({'calls': [self.fetch('/page')]})
        continuation = {'id': 'antigravity-continue-01', 'text': text, 'requestText': text,
                        'createdAt': datetime.now(timezone.utc).isoformat(), 'interrupted_turn_id': turn}
        conflict = await self.client.post(endpoint + '/continue', json={**continuation, 'webTools': {'search': True, 'fetch': False}})
        self.assertEqual(conflict.status_code, 409, conflict.text)
        continued = await self.client.post(endpoint + '/continue', json=continuation)
        self.assertEqual(continued.status_code, 200, continued.text)
        resumed = continued.json()['turn_id']
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, turn,
                                     {'search': False, 'fetch': True}, self.events, latest=False)
        await assert_turn_projection(self, self.server, thread, resumed,
                                     {'search': False, 'fetch': True}, self.events)
        self.assertEqual(self.server.turn_web_tools(thread, resumed), {'search': False, 'fetch': True})
        self.assertEqual([item['status'] for _, item in self.shared(history)], ['cancelled', 'completed'])
        await self.app.state.shared_queue.advance(thread)
        history = await self.finish(thread)
        self.assertEqual(self.shared(history)[-1][1]['webActivity']['sources'][0]['title'], 'queued')
        self.assertEqual(self.app.state.shared_state.queue(thread), [])
        submit_text = json.dumps({'calls': [self.search('submitted')]})
        submitted = {'id': 'antigravity-submitted-01', 'text': submit_text, 'requestText': submit_text,
                     'createdAt': datetime.now(timezone.utc).isoformat(), 'webTools': {'search': True, 'fetch': False}}
        response = await self.client.post(queue_url + '/submit', json=submitted)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()['sent'])
        history = await self.finish(thread)
        self.assertEqual(self.shared(history)[-1][1]['webActivity']['sources'][0]['title'], 'submitted')
        repeated = await self.client.post(queue_url + '/submit', json=submitted)
        self.assertTrue(repeated.json()['sent'])
        self.assertEqual(len((await self.finish(thread))['turns']), len(history['turns']))
        scheduled_text = json.dumps({'calls': [self.search('scheduled')]})
        scheduled = {'id': 'antigravity-scheduled-01', 'text': scheduled_text, 'requestText': scheduled_text,
                     'createdAt': datetime.now(timezone.utc).isoformat(),
                     'scheduledAt': (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
                     'webTools': {'search': True, 'fetch': False}}
        response = await self.client.post(queue_url + '/schedule', json=scheduled)
        self.assertEqual(response.status_code, 200, response.text)
        await self.app.state.shared_queue.advance(thread)
        self.assertEqual(self.app.state.shared_state.queue(thread)[0]['webTools'], scheduled['webTools'])
        with patch('devwisp.shared_state._scheduled_datetime', return_value=datetime.now(timezone.utc) - timedelta(seconds=1)):
            await self.app.state.shared_queue.advance(thread)
        history = await self.finish(thread)
        self.assertEqual(self.shared(history)[-1][1]['webActivity']['sources'][0]['title'], 'scheduled')
        self.assertEqual(self.app.state.shared_state.queue(thread), [])

    async def test_translation_retry_and_receipt_preserve_policy(self):
        thread = await self.new_thread()
        store = self.app.state.shared_state
        policy = {'search': True, 'fetch': False}
        translation = {'provider': 'google', 'style': 'natural'}
        payload = {'id': 'antigravity-translation-01', 'text': 'hello', 'requestText': 'hello',
                   'images': [], 'documents': [], 'createdAt': datetime.now(timezone.utc).isoformat(),
                   'webTools': policy, 'translation': translation, 'translationStatus': 'pending'}
        route = f'/api/v1/codex/queue/{thread}/enqueue-translating'
        response = await self.client.post(route, json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['queue'][0]['webTools'], policy)
        self.assertFalse(store.enqueue_translating(thread, payload))
        self.assertTrue(store.resolve_translation(thread, payload['id'], 'hello', translation, error='temporary'))
        store.retry_translation(thread, payload['id'])
        self.assertEqual(store.queue(thread)[0]['webTools'], policy)
        self.assertTrue(store.resolve_translation(thread, payload['id'], 'hello', translation, translated_text='你好'))
        store.delivered(thread, payload['id'], 'turn-id', new_turn=True)
        self.assertFalse(store.enqueue_translating(thread, payload))
        with self.assertRaisesRegex(QueueConflictError, '编号已用于'):
            store.enqueue_translating(thread, {**payload, 'webTools': {'search': False, 'fetch': True}})

    async def test_peer_exit_and_application_close_revoke(self):
        thread = await self.new_thread()
        await self.start(thread, {'calls': [self.search('before-crash')], 'crash': True}, {'search': True, 'fetch': False})
        history = await self.finish(thread)
        self.assertEqual(history['turns'][-1]['status'], 'failed')
        self.assertEqual(self.shared(history)[-1][1]['webActivity']['sources'][0]['title'], 'before-crash')
        self.assertFalse(self.app.state.web_tools_broker._active)
        await self.start(thread, {'calls': [self.fetch('/slow')]}, {'search': False, 'fetch': True})
        await asyncio.wait_for(self.slow_opened.wait(), 10)
        await self.server.close()
        self.closed = True
        await asyncio.wait_for(self.slow_closed.wait(), 10)
        self.assertFalse(self.app.state.web_tools_broker._active)

    async def test_immediate_stop_finalizes_started_turn(self):
        thread = await self.new_thread()
        turn = await self.server.start_turn(thread, '{}', web_tools={'search': True, 'fetch': False})
        self.assertTrue(await self.server.interrupt(thread, turn))
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, turn, {'search': True, 'fetch': False}, self.events)
        self.assertIsNone(await self.server.active_turn_id(thread))
        self.assertEqual(history['turns'][-1]['status'], 'interrupted')
        self.assertNotIn(thread, self.server._tasks)
        self.assertNotIn(thread, self.server._turn_inputs)
        self.assertNotIn(thread, self.server._processes)
        self.assertNotIn(thread, self.server._clients)
        self.assertNotIn(thread, self.server._sessions)
        self.assertNotIn(thread, self.server._live_replies)
        self.assertNotIn(thread, self.server._live_terminal_items)
        self.assertFalse(self.app.state.web_tools_broker._active)
        self.assertFalse(self.app.state.web_tools_broker._turn_tokens)
        self.assertEqual(len([event for event in self.events if event.get('method') == 'turn/completed'
                              and event['params']['turn']['id'] == turn]), 1)
        queue_url = f'/api/v1/codex/queue/{thread}'
        queued = {'id': 'after-return-stop-' + uuid4().hex, 'text': '{}', 'requestText': '{}',
                  'createdAt': datetime.now(timezone.utc).isoformat()}
        self.assertEqual((await self.client.post(queue_url + '/enqueue', json=queued)).status_code, 200)
        sent = await self.client.post(queue_url + '/send-now', json={'message_id': queued['id']})
        self.assertTrue(sent.json()['sent'], sent.text)
        history = await self.finish(thread)
        self.assertEqual([value['status'] for value in history['turns'][-2:]], ['interrupted', 'completed'])
        self.assertEqual(self.app.state.shared_state.queue(thread), [])

    async def test_started_event_stop_finalizes_and_queued_turn_runs(self):
        for policy in ({'search': True, 'fetch': False}, {'search': False, 'fetch': False}, None):
            with self.subTest(policy=policy):
                thread = await self.new_thread()
                queue_url = f'/api/v1/codex/queue/{thread}'
                queued = {'id': 'after-stop-' + uuid4().hex, 'text': '{}', 'requestText': '{}',
                          'createdAt': datetime.now(timezone.utc).isoformat()}
                self.assertEqual((await self.client.post(queue_url + '/enqueue', json=queued)).status_code, 200)
                stops = []
                async def emit(event):
                    self.events.append(event)
                    if (event.get('method') == 'turn/started' and
                            event['params']['threadId'] == thread and not stops):
                        stops.append(asyncio.create_task(self.server.interrupt(thread, event['params']['turn']['id'])))
                self.server.emit = emit
                options = {} if policy is None else {'web_tools': policy}
                turn = await self.server.start_turn(thread, '{}', **options)
                self.assertEqual(await asyncio.gather(*stops), [True])
                history = await self.finish(thread)
                await assert_turn_projection(self, self.server, thread, turn,
                                             policy or {'search': False, 'fetch': False}, self.events)
                self.assertIsNone(await self.server.active_turn_id(thread))
                self.assertEqual(history['turns'][-1]['status'], 'interrupted', history)
                self.assertEqual(len([item for item in history['turns'][-1]['items']
                                      if item['type'] == 'agentMessage']), 1)
                self.assertNotIn(thread, self.server._tasks)
                self.assertNotIn(thread, self.server._turn_inputs)
                self.assertNotIn(thread, self.server._processes)
                self.assertNotIn(thread, self.server._clients)
                self.assertNotIn(thread, self.server._sessions)
                self.assertNotIn(thread, self.server._live_replies)
                self.assertNotIn(thread, self.server._live_terminal_items)
                self.assertNotIn(thread, self.app.state.web_tools_broker._active)
                self.assertFalse(self.app.state.web_tools_broker._turn_tokens)
                completions = [event for event in self.events if event.get('method') == 'turn/completed'
                               and event['params']['turn']['id'] == turn]
                self.assertEqual(len(completions), 1, completions)
                self.assertEqual(completions[0]['params']['turn']['status'], 'interrupted')
                sent = await self.client.post(queue_url + '/send-now', json={'message_id': queued['id']})
                self.assertTrue(sent.json()['sent'], sent.text)
                history = await self.finish(thread)
                self.assertEqual([value['status'] for value in history['turns'][-2:]], ['interrupted', 'completed'])
                self.assertEqual(self.app.state.shared_state.queue(thread), [])

    async def assert_started_event_shutdown_finishes(self, policy):
        thread = await self.new_thread()
        closures = []
        async def emit(event):
            self.events.append(event)
            if event.get('method') == 'turn/started' and not closures:
                closures.append(asyncio.create_task(self.server.close()))
        self.server.emit = emit
        turn = await self.server.start_turn(thread, '{}', web_tools=policy)
        await asyncio.wait_for(asyncio.gather(*closures), 10)
        await self.server.close()
        self.closed = True
        self.assertNotIn(thread, self.server._tasks)
        self.assertNotIn(thread, self.server._turn_inputs)
        self.assertNotIn(thread, self.server._processes)
        self.assertNotIn(thread, self.server._clients)
        self.assertNotIn(thread, self.server._sessions)
        self.assertNotIn(thread, self.server._live_replies)
        self.assertNotIn(thread, self.server._live_terminal_items)
        self.assertFalse(self.app.state.web_tools_broker._active)
        self.assertFalse(self.app.state.web_tools_broker._turn_tokens)
        completions = [event for event in self.events if event.get('method') == 'turn/completed'
                       and event['params']['turn']['id'] == turn]
        self.assertEqual(len(completions), 1, completions)
        self.assertEqual(completions[0]['params']['turn']['status'], 'interrupted')
        reopened = AntigravityServer(self.workspace, self.server.database_path, self.server.emit, self.server.command)
        try:
            self.assertIsNone(await reopened.active_turn_id(thread))
            history = await reopened.read_thread(thread)
            self.assertEqual(history['turns'][-1]['status'], 'interrupted')
            next_turn = await reopened.start_turn(thread, '{}')
            task = reopened._tasks.get(thread)
            if task:
                await asyncio.wait_for(asyncio.gather(task), 10)
            history = await reopened.read_thread(thread)
            self.assertEqual(history['turns'][-1]['id'], next_turn)
            self.assertEqual([value['status'] for value in history['turns'][-2:]], ['interrupted', 'completed'])
        finally:
            await reopened.close()

    async def test_started_event_shutdown_finishes_before_database_close(self):
        await self.assert_started_event_shutdown_finishes({'search': True, 'fetch': False})

    async def test_started_event_shutdown_with_tools_disabled(self):
        await self.assert_started_event_shutdown_finishes({'search': False, 'fetch': False})

    async def test_cancelled_admission_shutdown_finishes_persisted_turn(self):
        thread = await self.new_thread()
        emitted, release = asyncio.Event(), asyncio.Event()
        turns = []
        async def emit(event):
            self.events.append(event)
            if event.get('method') == 'turn/started':
                turns.append(event['params']['turn']['id'])
                emitted.set()
                await release.wait()
        self.server.emit = emit
        starting = asyncio.create_task(self.server.start_turn(thread, '{}', web_tools={'search': True, 'fetch': False}))
        await asyncio.wait_for(emitted.wait(), 5)
        starting.cancel()
        closing = asyncio.create_task(self.server.close())
        release.set()
        result = await asyncio.gather(starting, return_exceptions=True)
        self.assertIsInstance(result[0], asyncio.CancelledError)
        await asyncio.wait_for(closing, 10)
        self.closed = True
        self.assertEqual(len(turns), 1)
        self.assertNotIn(thread, self.server._tasks)
        self.assertNotIn(thread, self.server._turn_inputs)
        self.assertNotIn(thread, self.server._processes)
        self.assertFalse(self.app.state.web_tools_broker._active)
        with sqlite3.connect(self.server.database_path) as connection:
            running, raw = connection.execute('SELECT running_turn_id, messages_json FROM claude_threads WHERE thread_id = ?',
                                              (thread,)).fetchone()
        self.assertIsNone(running)
        assistant = [entry for entry in json.loads(raw) if entry.get('role') == 'assistant' and entry.get('turnId') == turns[0]]
        self.assertEqual([entry['status'] for entry in assistant], ['interrupted'])
        completions = [event for event in self.events if event.get('method') == 'turn/completed'
                       and event['params']['turn']['id'] == turns[0]]
        self.assertEqual(len(completions), 1)
        self.assertEqual(completions[0]['params']['turn']['status'], 'interrupted')

    async def test_cancelled_admission_without_shutdown_still_finishes(self):
        thread = await self.new_thread()
        emitted, release = asyncio.Event(), asyncio.Event()
        turns = []
        async def emit(event):
            self.events.append(event)
            if event.get('method') == 'turn/started':
                turns.append(event['params']['turn']['id'])
                emitted.set()
                await release.wait()
        self.server.emit = emit
        starting = asyncio.create_task(self.server.start_turn(thread, '{}'))
        await asyncio.wait_for(emitted.wait(), 5)
        starting.cancel()
        release.set()
        result = await asyncio.gather(starting, return_exceptions=True)
        self.assertIsInstance(result[0], asyncio.CancelledError)
        history = await self.finish(thread)
        self.assertEqual(len(turns), 1)
        self.assertEqual(history['turns'][-1]['id'], turns[0])
        self.assertEqual(history['turns'][-1]['status'], 'completed')
        self.assertIsNone(await self.server.active_turn_id(thread))
        completions = [event for event in self.events if event.get('method') == 'turn/completed'
                       and event['params']['turn']['id'] == turns[0]]
        self.assertEqual(len(completions), 1)
