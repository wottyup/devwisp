from __future__ import annotations

import asyncio
import contextlib
import io
import json
import os
import sqlite3
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

import httpx

from devwisp.app import create_app
from devwisp.claude_code import ClaudeCodeServer
from devwisp.claude_native_history import read_native_session
from devwisp.shared_state import QueueConflictError, SharedStateStore
from devwisp.thread_activity import thread_activity
from test_web_tools_turn_policy import assert_turn_projection


class ClaudeWebToolsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.http_calls = []
        self.slow_opened, self.slow_closed = asyncio.Event(), asyncio.Event()
        self.http = await asyncio.start_server(self.handle_http, '127.0.0.1', 0)
        self.base = 'http://127.0.0.1:' + str(self.http.sockets[0].getsockname()[1])
        self.fixture = Path(__file__).with_name('fixtures') / 'claude_web_cli.py'
        startup_hooks = self.root / 'startup-hooks'
        startup_hooks.mkdir()
        (startup_hooks / 'sitecustomize.py').write_text(
            "import os\nfrom pathlib import Path\nPath(os.environ['DEVWISP_TEST_SITECUSTOMIZE_MARKER']).touch()\n")
        self.startup_marker = self.root / 'startup-hook-ran'
        self.environment = patch.dict(os.environ, {
            'DEVWISP_AUTH_FILE': str(self.root / 'auth.json'), 'DEVWISP_STATE_FILE': str(self.root / 'state.sqlite3'),
            'CLAUDE_CONFIG_DIR': str(self.root / 'native'), 'DEVWISP_CLAUDE_COMMAND': str(self.fixture),
            'DEVWISP_TEST_PAGE_URL': self.base, 'DEVWISP_TEST_PAIR_SECRET': 'pair-sentinel',
            'TAVILY_API_KEY': 'provider-sentinel', 'ANTHROPIC_API_KEY': 'model-sentinel',
            'DEVWISP_TEST_SITECUSTOMIZE_DIR': str(startup_hooks),
            'DEVWISP_TEST_SITECUSTOMIZE_MARKER': str(self.startup_marker),
        })
        self.environment.start()
        self.app = create_app(self.root)
        self.server = self.app.state.claude_code
        self.events = []
        async def emit(event):
            self.events.append(event)
        self.server.emit = emit
        self.app.state.auth.token_hashes.add(self.app.state.auth._token_hash('paired-token'))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url='http://test',
                                        headers={'Authorization': 'Bearer paired-token'})
        self.app.state.web_tools_settings.update({'provider': 'searxng', 'endpoint': self.base + '/search',
                                                   'allowPrivateNetwork': True, 'apiKey': 'secret-fixture'})
        await self.app.state.web_tools_broker.start()

    async def asyncTearDown(self):
        await self.client.aclose()
        await self.server.close()
        await self.app.state.web_tools_broker.close()
        self.app.state.local_usage.close()
        self.app.state.shared_state.close()
        self.http.close()
        await self.http.wait_closed()
        self.environment.stop()
        self.temp.cleanup()

    async def handle_http(self, reader, writer):
        try:
            raw = await reader.readuntil(b'\r\n\r\n')
            path = raw.decode('latin1').split('\r\n', 1)[0].split(' ')[1]
            self.http_calls.append(path)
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
                    body = json.dumps({'results': [{'url': 'https://example.org/source', 'title': 'Example', 'content': 'summary'}]}).encode()
            else:
                status, mime, body = '200 OK', 'text/html', b'<title>Test</title><p>PRIVATE PAGE BODY</p>'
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

    async def new_thread(self):
        return (await self.server.create_thread())['id']

    async def start(self, thread, prompt, policy=None, request_id=None):
        body = {'prompt': prompt, 'request_id': request_id or str(uuid.uuid4())}
        if policy is not None:
            body['web_tools'] = policy
        response = await self.client.post(f'/api/v1/codex/threads/{thread}/turns', json=body)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()['turn_id']

    async def finish(self, thread):
        task = self.server._tasks.get(thread)
        if task:
            await asyncio.wait_for(asyncio.gather(task, return_exceptions=True), 10)
        return await self.server.read_thread(thread)

    @staticmethod
    def web_items(thread):
        return [(turn['id'], item) for turn in thread['turns'] for item in turn['items']
                if item.get('server') == 'devwisp_web']

    async def test_search_sources_environment_history_and_native_import(self):
        thread = await self.new_thread()
        turn = await self.start(thread, 'partial search', {'search': True, 'fetch': False})
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, turn, {'search': True, 'fetch': False}, self.events)
        for params in ({}, {'tail_turns': 1}):
            response = await self.client.get(f'/api/v1/codex/threads/{thread}', params=params)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()['turns'][-1]['webTools'], {'search': True, 'fetch': False})
        web = self.web_items(history)
        self.assertEqual(len(web), 1)
        self.assertEqual(web[0][0], turn)
        item = web[0][1]
        self.assertEqual(item['webActivity']['sources'][0]['title'], 'Example')
        self.assertIn('503', item['webActivity']['error'])
        env_status = 'env=clean' if Path('/proc/self/environ').is_file() else 'env=unknown'
        self.assertTrue(any(env_status in entry.get('text', '') for entry in history['turns'][0]['items']))
        self.assertFalse(self.startup_marker.exists())
        self.assertTrue(any('allowed=mcp__devwisp_web__web_search' in entry.get('text', '')
                            and 'web_fetch' not in entry.get('text', '') for entry in history['turns'][0]['items']))
        self.assertNotIn('secret-fixture', json.dumps(self.events))
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(self.events))
        live = [e['params']['item'] for e in self.events if e.get('method') == 'item/completed'
                and e.get('params', {}).get('item', {}).get('server') == 'devwisp_web']
        self.assertEqual(live[-1]['webActivity'], item['webActivity'])
        self.assertEqual(thread_activity(history)['turns'][0]['items'][1]['webActivity'], item['webActivity'])
        reopened = ClaudeCodeServer(str(self.fixture), self.root, self.root / 'claude-code.sqlite3', self.server.emit)
        try:
            reopened_history = await reopened.read_thread(thread)
            self.assertEqual(self.web_items(reopened_history)[0][1], item)
            self.assertEqual(reopened_history['turns'][0]['webTools'], {'search': True, 'fetch': False})
        finally:
            await reopened.close()
        native = next((self.root / 'native' / 'projects' / 'fixture').glob('*.jsonl'))
        imported = read_native_session(native, self.root)
        imported_messages = json.loads(imported['messages_json'])
        imported_web = next(entry for entry in imported_messages if entry.get('role') == 'tool' and entry['id'] == item['id'])
        self.assertEqual(imported_web['item']['webActivity'], item['webActivity'])
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(imported_web))
        with self.server._connection:
            self.server._connection.execute('UPDATE claude_threads SET native_source = ?, native_mtime_ns = 0 WHERE thread_id = ?', (str(native), thread))
        self.server._next_native_scan_at = 0
        await self.server.refresh_native_threads()
        retained_history = await self.server.read_thread(thread)
        retained = self.web_items(retained_history)
        self.assertEqual(next(value for value in retained_history['turns'] if value['id'] == turn)['webTools'],
                         {'search': True, 'fetch': False})
        self.assertEqual(sum(entry[1]['id'] == item['id'] for entry in retained), 1)
        self.assertEqual(next(entry[1]['webActivity'] for entry in retained if entry[1]['id'] == item['id']), item['webActivity'])
        fresh = ClaudeCodeServer(str(self.fixture), self.root, self.root / 'fresh.sqlite3', self.server.emit)
        try:
            await fresh.refresh_native_threads()
            fresh_history = await fresh.read_thread(thread)
            fresh_turn, fresh_item = self.web_items(fresh_history)[0]
            self.assertEqual(fresh_item['id'], item['id'])
            self.assertEqual(fresh_item['webActivity'], item['webActivity'])
            containing_turn = next(value for value in fresh_history['turns'] if value['id'] == fresh_turn)
            self.assertNotIn('webTools', containing_turn)
            self.assertTrue(any(value['type'] == 'userMessage' for value in containing_turn['items']))
            self.assertTrue(any(value['type'] == 'agentMessage' for value in containing_turn['items']))
        finally:
            await fresh.close()

    async def test_individual_permissions_disabled_unconfigured_and_interrupted_http(self):
        thread = await self.new_thread()
        first_turn = await self.start(thread, 'no tools')
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, first_turn, {'search': False, 'fetch': False}, self.events)
        self.assertFalse(self.web_items(history))
        self.assertFalse(self.http_calls)
        fetch_turn = await self.start(thread, 'fetch', {'search': False, 'fetch': True})
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, fetch_turn, {'search': False, 'fetch': True}, self.events)
        self.assertEqual(self.web_items(history)[-1][1]['webActivity']['sources'][0]['fetchStatus'], 200)
        self.assertTrue(any('allowed=mcp__devwisp_web__web_fetch' in entry.get('text', '')
                            and 'web_search' not in entry.get('text', '') for entry in history['turns'][-1]['items']))
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(self.events))
        self.app.state.web_tools_settings.update({'provider': 'none', 'endpoint': '', 'allowPrivateNetwork': True})
        await self.start(thread, 'search', {'search': True, 'fetch': False})
        history = await self.finish(thread)
        failed_item = self.web_items(history)[-1][1]
        self.assertIn('尚未配置', failed_item['webActivity']['error'])
        native = next((self.root / 'native' / 'projects' / 'fixture').glob('*.jsonl'))
        imported = json.loads(read_native_session(native, self.root)['messages_json'])
        imported_failure = next(entry['item'] for entry in imported if entry.get('id') == failed_item['id'])
        self.assertEqual(imported_failure['status'], 'failed')
        self.assertEqual(imported_failure['webActivity'], failed_item['webActivity'])
        await self.start(thread, 'fetch', {'search': False, 'fetch': True})
        history = await self.finish(thread)
        self.assertEqual(self.web_items(history)[-1][1]['webActivity']['sources'][0]['fetchStatus'], 200)
        stopped_turn = await self.start(thread, 'slow', {'search': False, 'fetch': True})
        await asyncio.wait_for(self.slow_opened.wait(), 5)
        other = await self.new_thread()
        other_turn = await self.start(other, 'no tools')
        await self.finish(other)
        await assert_turn_projection(self, self.server, other, other_turn,
                                     {'search': False, 'fetch': False}, self.events)
        self.assertEqual((await self.server.read_thread(thread, tail_turns=1))['turns'][0]['webTools'],
                         {'search': False, 'fetch': True})
        response = await self.client.post(f'/api/v1/codex/threads/{thread}/interrupt', json={})
        self.assertEqual(response.status_code, 200, response.text)
        await asyncio.wait_for(self.slow_closed.wait(), 5)
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, stopped_turn, {'search': False, 'fetch': True}, self.events)
        self.assertEqual(history['turns'][-1]['status'], 'stopped')
        self.assertEqual(self.web_items(history)[-1][1]['status'], 'cancelled')
        self.assertFalse(self.app.state.web_tools_broker._active)

    async def test_denied_individual_tool_never_reaches_http(self):
        thread = await self.new_thread()
        await self.start(thread, 'fetch', {'search': True, 'fetch': False})
        history = await self.finish(thread)
        self.assertFalse(self.http_calls)
        self.assertFalse(self.web_items(history))
        self.assertTrue(any('error=true' in item.get('text', '') for item in history['turns'][-1]['items']))
        await self.start(thread, 'search', {'search': False, 'fetch': True})
        history = await self.finish(thread)
        self.assertFalse(self.http_calls)
        self.assertFalse(self.web_items(history))
        self.assertTrue(any('error=true' in item.get('text', '') for item in history['turns'][-1]['items']))

    async def test_failed_mcp_start_revokes_grant_and_next_turn_can_start(self):
        thread = await self.new_thread()
        failed_turn = await self.start(thread, 'startup-failure', {'search': True, 'fetch': False})
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, failed_turn, {'search': True, 'fetch': False}, self.events)
        self.assertEqual(history['turns'][-1]['status'], 'failed')
        self.assertFalse(self.app.state.web_tools_broker._active)
        self.assertFalse(self.http_calls)
        await self.start(thread, 'search', {'search': True, 'fetch': False})
        history = await self.finish(thread)
        self.assertEqual(history['turns'][-1]['status'], 'completed')
        self.assertEqual(self.web_items(history)[-1][1]['webActivity']['kind'], 'search')

    async def test_api_policy_validation_capabilities_other_engines(self):
        anonymous = await self.client.get('/api/v1/web-tools/capabilities', headers={'Authorization': ''})
        self.assertEqual(anonymous.status_code, 401)
        capabilities = (await self.client.get('/api/v1/web-tools/capabilities')).json()
        self.assertEqual(capabilities['engines']['claude-code'], {'search': True, 'fetch': True})
        self.assertEqual(capabilities['engines']['deepseek-harness'], {'search': True, 'fetch': True})
        self.assertNotIn('group', capabilities)
        thread = await self.new_thread()
        for bad in ({'search': 1, 'fetch': False}, {'search': True}, {'search': False, 'fetch': False, 'other': True}, None):
            response = await self.client.post(f'/api/v1/codex/threads/{thread}/turns', json={'prompt': 'x', 'web_tools': bad})
            self.assertEqual(response.status_code, 422, response.text)
            response = await self.client.post(f'/api/v1/codex/threads/{thread}/steer', json={'prompt': 'x', 'web_tools': bad})
            self.assertEqual(response.status_code, 422, response.text)
            response = await self.client.post(f'/api/v1/codex/queue/{thread}/enqueue', json={
                'id': 'invalid-policy-123', 'text': 'x', 'requestText': 'x',
                'createdAt': datetime.now(timezone.utc).isoformat(), 'webTools': bad})
            self.assertEqual(response.status_code, 422, response.text)
        for prefix in ('',):
            thread_id = prefix + str(uuid.uuid4())
            response = await self.client.post(f'/api/v1/codex/threads/{thread_id}/turns', json={
                'prompt': 'x', 'web_tools': {'search': True, 'fetch': False}})
            self.assertEqual(response.status_code, 422, response.text)
            response = await self.client.post(f'/api/v1/codex/threads/{thread_id}/steer', json={
                'prompt': 'x', 'web_tools': {'search': False, 'fetch': True}})
            self.assertEqual(response.status_code, 422, response.text)
            queued = await self.client.post(f'/api/v1/codex/queue/{thread_id}/enqueue', json={
                'id': 'unsupported-' + prefix.replace(':', '') + '-123', 'text': 'x', 'requestText': 'x',
                'createdAt': datetime.now(timezone.utc).isoformat(), 'webTools': {'search': True, 'fetch': False}})
            self.assertEqual(queued.status_code, 422, queued.text)
        self.assertFalse(self.http_calls)

    async def test_steer_policy_conflict_and_inheritance(self):
        thread = await self.new_thread()
        turn = await self.start(thread, 'hold search', {'search': True, 'fetch': False})
        await asyncio.wait_for(self.server._turn_inputs[thread].ready.wait(), 5)
        conflict = await self.client.post(f'/api/v1/codex/threads/{thread}/steer', json={
            'prompt': 'wrong', 'web_tools': {'search': False, 'fetch': True}, 'request_id': 'conflict-0001'})
        self.assertEqual(conflict.status_code, 409, conflict.text)
        self.assertEqual(self.server._turn_inputs[thread].web_tools, {'search': True, 'fetch': False})
        response = await self.client.post(f'/api/v1/codex/threads/{thread}/steer', json={
            'prompt': 'release', 'request_id': 'release-0001', 'web_tools': {'search': True, 'fetch': False}})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['turn_id'], turn)
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, turn, {'search': True, 'fetch': False}, self.events)
        self.assertEqual(self.web_items(history)[0][0], turn)
        self.assertEqual(len([path for path in self.http_calls if path.startswith('/search')]), 1)

    async def test_queue_snapshot_waits_for_next_turn_and_idempotency(self):
        thread = await self.new_thread()
        turn = await self.start(thread, 'hold search', {'search': True, 'fetch': False})
        await asyncio.wait_for(self.server._turn_inputs[thread].ready.wait(), 5)
        payload = {'id': 'queued-request-0001', 'text': 'fetch', 'requestText': 'fetch',
                   'createdAt': datetime.now(timezone.utc).isoformat(), 'webTools': {'search': False, 'fetch': True}}
        url = f'/api/v1/codex/queue/{thread}'
        self.assertEqual((await self.client.post(url + '/enqueue', json=payload)).status_code, 200)
        duplicate = await self.client.post(url + '/enqueue', json=payload)
        self.assertEqual(duplicate.status_code, 200)
        conflict = await self.client.post(url + '/enqueue', json={**payload, 'webTools': {'search': True, 'fetch': False}})
        self.assertEqual(conflict.status_code, 409)
        queued = await self.client.post(url + '/send-now', json={'message_id': payload['id']})
        self.assertFalse(queued.json()['sent'])
        self.assertEqual(queued.json()['queue'][0]['webTools'], payload['webTools'])
        self.assertEqual(self.server._turn_inputs[thread].web_tools, {'search': True, 'fetch': False})
        response = await self.client.post(f'/api/v1/codex/threads/{thread}/steer', json={'prompt': 'release', 'request_id': 'release-queue'})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['turn_id'], turn)
        await self.finish(thread)
        await self.app.state.shared_queue.advance(thread)
        history = await self.finish(thread)
        self.assertFalse(self.app.state.shared_state.queue(thread))
        self.assertEqual(len(history['turns']), 2)
        self.assertEqual([item['webActivity']['kind'] for _, item in self.web_items(history)], ['search', 'fetch'])
        self.assertNotEqual(self.web_items(history)[0][0], self.web_items(history)[1][0])

    async def test_pause_continue_inherits_snapshot_and_rejects_conflict(self):
        thread = await self.new_thread()
        original_policy = {'search': True, 'fetch': True}
        old_turn = await self.start(thread, 'slow', original_policy)
        await asyncio.wait_for(self.slow_opened.wait(), 5)
        response = await self.client.post(f'/api/v1/codex/threads/{thread}/interrupt', json={'turn_id': old_turn})
        self.assertTrue(response.json()['interrupted'])
        await asyncio.wait_for(self.slow_closed.wait(), 5)
        await self.finish(thread)
        payload = {'id': 'continue-request-01', 'text': 'search', 'requestText': 'search',
                   'createdAt': datetime.now(timezone.utc).isoformat(), 'interrupted_turn_id': old_turn}
        endpoint = f'/api/v1/codex/threads/{thread}/continue'
        conflict = await self.client.post(endpoint, json={**payload, 'webTools': {'search': False, 'fetch': False}})
        self.assertEqual(conflict.status_code, 409, conflict.text)
        continued = await self.client.post(endpoint, json=payload)
        self.assertEqual(continued.status_code, 200, continued.text)
        new_turn = continued.json()['turn_id']
        history = await self.finish(thread)
        self.assertNotEqual(old_turn, new_turn)
        await assert_turn_projection(self, self.server, thread, old_turn, original_policy, self.events, latest=False)
        await assert_turn_projection(self, self.server, thread, new_turn, original_policy, self.events)
        self.assertEqual(self.server.turn_web_tools(thread, new_turn), original_policy)
        self.assertEqual([item['webActivity']['kind'] for _, item in self.web_items(history)], ['fetch', 'search'])

    async def test_codex_continue_validates_explicit_policy_before_delivery(self):
        thread = 'manager-codex-fixture'
        endpoint = f'/api/v1/codex/threads/{thread}/continue'
        invalid = [None, {}, {'search': True}, {'search': False, 'fetch': False, 'extra': True},
                   {'search': 1, 'fetch': False}, {'search': False, 'fetch': 'true'}, [],
                   {'search': True, 'fetch': False}, {'search': False, 'fetch': True}]
        with patch.object(self.app.state.shared_queue, 'continue_paused', new_callable=AsyncMock,
                          return_value='next-turn') as deliver:
            anonymous = await self.client.post(endpoint, json={'webTools': {'search': True, 'fetch': False}},
                                               headers={'Authorization': ''})
            self.assertEqual(anonymous.status_code, 401)
            deliver.assert_not_awaited()
            for policy in invalid:
                with self.subTest(policy=policy):
                    response = await self.client.post(endpoint, json={'webTools': policy})
                    self.assertEqual(response.status_code, 422, response.text)
                    deliver.assert_not_awaited()
            cases = [(None, None), ({}, None), ({'interrupted_turn_id': 'old-turn'}, 'old-turn'),
                     ({'webTools': {'search': False, 'fetch': False}}, None),
                     ({'interrupted_turn_id': 'old-turn', 'webTools': {'search': False, 'fetch': False}}, 'old-turn')]
            for body, turn in cases:
                with self.subTest(body=body):
                    deliver.reset_mock()
                    response = await self.client.post(endpoint, **({} if body is None else {'json': body}))
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertEqual(response.json()['turn_id'], 'next-turn')
                    deliver.assert_awaited_once_with(thread, None, interrupted_turn_id=turn)
        self.assertFalse(self.http_calls)

    async def test_local_continue_rejects_invalid_or_unsupported_policy_before_delivery(self):
        payload = {'id': 'continue-policy-test', 'text': 'x', 'requestText': 'x',
                   'createdAt': datetime.now(timezone.utc).isoformat(), 'interrupted_turn_id': 'old-turn'}
        invalid = [None, {}, {'search': True}, {'search': False, 'fetch': False, 'extra': True},
                   {'search': 1, 'fetch': False}, {'search': False, 'fetch': 'true'}]
        with patch.object(self.app.state.shared_queue, 'continue_paused', new_callable=AsyncMock,
                          return_value='next-turn') as deliver:
            for prefix in ('claude:', 'deepseek:', 'antigravity:'):
                thread = prefix + str(uuid.uuid4())
                endpoint = f'/api/v1/codex/threads/{thread}/continue'
                for policy in invalid:
                    with self.subTest(prefix=prefix, policy=policy):
                        response = await self.client.post(endpoint, json={**payload, 'webTools': policy})
                        self.assertEqual(response.status_code, 422, response.text)
                        deliver.assert_not_awaited()
                cases = [None, {'search': False, 'fetch': False}]
                if prefix in {'claude:', 'deepseek:', 'antigravity:'}:
                    cases.append({'search': True, 'fetch': True})
                for policy in cases:
                    body = payload if policy is None else {**payload, 'webTools': policy}
                    response = await self.client.post(endpoint, json=body)
                    self.assertEqual(response.status_code, 200, response.text)
                    deliver.assert_awaited_once()
                    args, kwargs = deliver.await_args
                    self.assertEqual(args[0], thread)
                    self.assertEqual(args[1].get('webTools'), policy)
                    self.assertEqual(kwargs['interrupted_turn_id'], 'old-turn')
                    deliver.reset_mock()
        self.assertFalse(self.http_calls)

    async def test_all_queue_submission_routes_reject_unsupported_web_policy(self):
        thread = 'manager-codex-fixture'
        payload = {'id': 'queue-policy-test-01', 'text': 'x', 'requestText': 'x',
                   'createdAt': datetime.now(timezone.utc).isoformat(),
                   'scheduledAt': (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
                   'translation': {'provider': 'google'}, 'translationStatus': 'pending',
                   'webTools': {'search': True, 'fetch': False}}
        queue, store = self.app.state.shared_queue, self.app.state.shared_state
        with (patch.object(queue, 'submit', new_callable=AsyncMock) as submit,
              patch.object(store, 'enqueue') as enqueue,
              patch.object(store, 'enqueue_translating') as enqueue_translating,
              patch.object(store, 'update') as update):
            for operation in ('submit', 'enqueue', 'enqueue-translating', 'schedule', 'edit/update'):
                for policy in ({'search': True, 'fetch': False}, {'search': False, 'fetch': True},
                               None, {'search': 1, 'fetch': False}, {'search': False},
                               {'search': False, 'fetch': False, 'extra': True}):
                    with self.subTest(operation=operation, policy=policy):
                        response = await self.client.post(f'/api/v1/codex/queue/{thread}/{operation}',
                                                          json={**payload, 'webTools': policy})
                        self.assertEqual(response.status_code, 422, response.text)
                        submit.assert_not_awaited()
                        enqueue.assert_not_called()
                        enqueue_translating.assert_not_called()
                        update.assert_not_called()
            self.assertEqual(store.queue(thread), [])
        self.assertFalse(self.http_calls)

    async def test_scheduled_snapshot_and_legacy_queue_default(self):
        thread = await self.new_thread()
        future = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
        payload = {'id': 'scheduled-request-01', 'text': 'search', 'requestText': 'search',
                   'createdAt': datetime.now(timezone.utc).isoformat(), 'scheduledAt': future,
                   'webTools': {'search': True, 'fetch': False}}
        endpoint = f'/api/v1/codex/queue/{thread}'
        response = await self.client.post(endpoint + '/schedule', json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        await self.app.state.shared_queue.advance(thread)
        self.assertEqual(self.app.state.shared_state.queue(thread)[0]['webTools'], payload['webTools'])
        self.assertFalse(self.http_calls)
        with patch('devwisp.shared_state._scheduled_datetime', return_value=datetime.now(timezone.utc) - timedelta(seconds=1)):
            await self.app.state.shared_queue.advance(thread)
        history = await self.finish(thread)
        self.assertEqual(self.web_items(history)[0][1]['webActivity']['kind'], 'search')
        self.assertFalse(self.app.state.shared_state.queue(thread))
        legacy = {'id': 'legacy-request-0001', 'text': 'search', 'requestText': 'search', 'images': [], 'documents': [],
                  'createdAt': datetime.now(timezone.utc).isoformat()}
        self.app.state.shared_state.enqueue(thread, legacy)
        await self.app.state.shared_queue.advance(thread)
        history = await self.finish(thread)
        self.assertEqual(len(self.web_items(history)), 1)
        self.assertEqual(self.server.turn_web_tools(thread, history['turns'][-1]['id']), {'search': False, 'fetch': False})

    async def test_two_concurrent_threads_and_direct_idempotency(self):
        first, second = await self.new_thread(), await self.new_thread()
        request_id = str(uuid.uuid4())
        body = {'prompt': 'hold search', 'request_id': request_id, 'web_tools': {'search': True, 'fetch': False}}
        url = f'/api/v1/codex/threads/{first}/turns'
        initial = await self.client.post(url, json=body)
        retry = await self.client.post(url, json=body)
        self.assertEqual(initial.status_code, 200, initial.text)
        self.assertEqual(retry.json(), initial.json())
        conflict = await self.client.post(url, json={**body, 'web_tools': {'search': False, 'fetch': True}})
        self.assertEqual(conflict.status_code, 409)
        await self.start(second, 'hold fetch', {'search': False, 'fetch': True})
        await asyncio.gather(self.server._turn_inputs[first].ready.wait(), self.server._turn_inputs[second].ready.wait())
        first_release, second_release = await asyncio.gather(*[
            self.client.post(f'/api/v1/codex/threads/{thread}/steer', json={'prompt': 'release', 'request_id': 'release-' + thread[-8:]})
            for thread in (first, second)])
        self.assertEqual(first_release.status_code, 200)
        self.assertEqual(second_release.status_code, 200)
        first_history, second_history = await asyncio.gather(self.finish(first), self.finish(second))
        self.assertEqual([item['webActivity']['kind'] for _, item in self.web_items(first_history)], ['search'])
        self.assertEqual([item['webActivity']['kind'] for _, item in self.web_items(second_history)], ['fetch'])
        self.assertNotEqual(self.web_items(first_history)[0][1]['id'], self.web_items(second_history)[0][1]['id'])

    async def test_queue_edit_translation_retry_and_receipt_preserve_policy(self):
        store = self.app.state.shared_state
        thread = await self.new_thread()
        policy = {'search': True, 'fetch': False}
        base = {'id': 'edit-request-0001', 'text': 'hello', 'requestText': 'hello', 'images': [], 'documents': [],
                'createdAt': datetime.now(timezone.utc).isoformat(), 'webTools': policy}
        store.enqueue(thread, base)
        store.edit(thread, base['id'], True)
        store.update(thread, base['id'], {key: value for key, value in base.items() if key != 'webTools'})
        self.assertEqual(store.queue(thread)[0]['webTools'], policy)
        store.remove(thread, base['id'])
        translation = {'provider': 'google', 'style': 'natural'}
        payload = {**base, 'id': 'translated-request-1', 'translation': translation, 'translationStatus': 'pending'}
        self.assertTrue(store.enqueue_translating(thread, payload))
        self.assertFalse(store.enqueue_translating(thread, payload))
        with self.assertRaises(QueueConflictError):
            store.enqueue_translating(thread, {**payload, 'webTools': {'search': False, 'fetch': True}})
        self.assertTrue(store.resolve_translation(thread, payload['id'], 'hello', translation, error='temporary'))
        store.retry_translation(thread, payload['id'])
        self.assertEqual(store.queue(thread)[0]['webTools'], policy)
        self.assertTrue(store.resolve_translation(thread, payload['id'], 'hello', translation, translated_text='你好'))
        store.delivered(thread, payload['id'], 'translated-turn', new_turn=True)
        self.assertFalse(store.enqueue_translating(thread, payload))
        with self.assertRaises(QueueConflictError):
            store.enqueue_translating(thread, {**payload, 'webTools': {'search': False, 'fetch': True}})

    async def test_old_unsupported_queue_stays_pending_without_dispatch(self):
        store = self.app.state.shared_state
        unsupported = 'legacy-codex-thread'
        payload = {'id': 'legacy-unsupported-1', 'text': 'x', 'requestText': 'x', 'images': [], 'documents': [],
                   'createdAt': datetime.now(timezone.utc).isoformat(), 'webTools': {'search': True, 'fetch': False}}
        store.enqueue(unsupported, payload)
        await self.app.state.shared_queue.advance(unsupported)
        queued = store.queue(unsupported)
        self.assertEqual(queued[0]['deliveryState'], 'pending')
        self.assertIn('暂不支持', queued[0]['blockedReason'])
        self.assertFalse(self.http_calls)

    async def test_legacy_translated_receipt_migration_defaults_to_disabled(self):
        path = self.root / 'old-receipts.sqlite3'
        connection = sqlite3.connect(path)
        connection.execute('CREATE TABLE queue_receipts (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, '
                           'fingerprint TEXT NOT NULL, delivered_at TEXT NOT NULL)')
        connection.execute('INSERT INTO queue_receipts VALUES (?, ?, ?, ?)',
                           ('old-receipt-123', 'claude:old', 'fingerprint', '2026-01-01'))
        connection.commit()
        connection.close()
        store = SharedStateStore(path)
        try:
            store.connection.execute('INSERT INTO translated_user_messages VALUES (?, ?, ?, ?, ?, ?)',
                                     ('old-receipt-123', 'claude:old', 'turn', '你好', 'hello', '2026-01-01'))
            request = {'id': 'old-receipt-123', 'text': 'hello', 'translation': {'provider': 'google'}}
            self.assertFalse(store.enqueue_translating('claude:old', request))
            self.assertFalse(store.enqueue_translating('claude:old', {
                **request, 'webTools': {'search': False, 'fetch': False}}))
            with self.assertRaises(QueueConflictError):
                store.enqueue_translating('claude:old', {**request, 'webTools': {'search': True, 'fetch': False}})
        finally:
            store.close()

    async def test_app_lifespan_manages_broker(self):
        other_dir = self.root / 'lifespan'
        other_dir.mkdir()
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(other_dir / 'auth.json'),
                                     'DEVWISP_STATE_FILE': str(other_dir / 'state.sqlite3')}):
            other = create_app(other_dir)
        self.assertIsNone(other.state.web_tools_broker.port)
        other.state.web_tools_settings.update({'provider': 'searxng', 'endpoint': self.base + '/search',
                                               'allowPrivateNetwork': True})
        # The lifecycle test must not watch the user's Codex history or clean
        # their tmux sessions while exercising the broker startup/shutdown.
        with patch('devwisp.app.watch_codex_history'), patch('devwisp.app.cleanup_tmux_sessions'), contextlib.redirect_stdout(io.StringIO()):
            async with other.router.lifespan_context(other):
                self.assertIsNotNone(other.state.web_tools_broker.port)
                self.assertFalse(other.state.web_tools_broker._closed)
                thread = (await other.state.claude_code.create_thread())['id']
                await other.state.claude_code.start_turn(thread, 'slow', web_tools={'search': False, 'fetch': True})
                await asyncio.wait_for(self.slow_opened.wait(), 5)
        self.assertTrue(other.state.web_tools_broker._closed)
        await asyncio.wait_for(self.slow_closed.wait(), 5)
        self.assertFalse(other.state.web_tools_broker._active)


if __name__ == '__main__':
    unittest.main()
