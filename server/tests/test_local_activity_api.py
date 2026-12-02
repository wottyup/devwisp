"""Local-engine live events must reach the same snapshots polled by individual chats."""
from __future__ import annotations

import copy
import unittest
from unittest.mock import AsyncMock, Mock
from uuid import uuid4

import api_fixture as fixture
import os
import tempfile
from pathlib import Path
from unittest.mock import patch
from devwisp.app import create_app


class LocalActivityApiTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(self.root / 'auth.json'),
                                     'DEVWISP_STATE_FILE': str(self.root / 'state.sqlite3')}):
            self.app = create_app(self.root)
        self.app.state.auth.accepts = lambda token: token == 'fixture-token'
        self.addCleanup(self.app.state.shared_state.close)
        self.addCleanup(self.app.state.local_usage.close)
        self.claude = self.app.state.claude_code
        self.addAsyncCleanup(self.claude.close)
        self.addAsyncCleanup(self.app.state.deepseek.close)
        self.engines = [
            ('claude', self.claude),
            ('deepseek', self.app.state.deepseek),
            ('antigravity', self.app.state.antigravity),
        ]
        self.addAsyncCleanup(self.app.state.antigravity.close)
        self.native = {}
        for prefix, engine in self.engines:
            thread = prefix + ':' + str(uuid4())
            self.native[prefix] = {'id': thread, 'cwd': str(self.root), 'turns': [
                {'id': 'old', 'status': 'completed', 'items': [
                    {'id': 'old-tool', 'type': 'dynamicToolCall', 'tool': 'Read', 'status': 'completed'}]},
                {'id': 'current', 'status': 'inProgress', 'items': [
                    {'id': 'input', 'type': 'userMessage', 'content': [{'type': 'text', 'text': 'private task'}]}]},
            ]}
            engine.schedule_native_refresh = Mock()
            engine.read_thread = AsyncMock(side_effect=lambda thread_id, *, prefix=prefix, **options:
                                          copy.deepcopy(self.native[prefix]))
            engine.start_turn = AsyncMock()

    async def emit(self, engine, thread, method, **params):
        await engine.emit({'type': 'notification', 'method': method,
                           'params': {'threadId': thread, 'turnId': 'current', **params}})

    async def poll(self, thread, query='turn_id=current&activity_only=true', authorized=True):
        code, body = await fixture.request(self.app, 'GET', f'/api/v1/codex/threads/{thread}?{query}',
                                           authorized=authorized)
        self.assertEqual(code, 200 if authorized else 401, body)
        return body

    async def test_live_native_tools_are_visible_before_completion_across_local_engines(self):
        for prefix, engine in self.engines:
            with self.subTest(engine=prefix):
                thread = self.native[prefix]['id']
                await self.emit(engine, thread, 'turn/started', turn={'id': 'current', 'startedAt': '2026-12-01T08:19:49Z'})
                tool = {'id': 'read', 'type': 'dynamicToolCall', 'tool': 'Read',
                        'arguments': {'file_path': 'src/example.ts', 'content': 'private body'}}
                await self.emit(engine, thread, 'item/started', item=tool)
                snapshot = await self.poll(thread)
                tools = [item for item in snapshot['turns'][0]['items'] if item.get('id') == 'read']
                self.assertEqual(len(tools), 1, snapshot)
                self.assertEqual(tools[0]['status'], 'inProgress')
                self.assertEqual(tools[0]['arguments'], {'paths': [{'path': 'src/example.ts'}]})
                self.assertNotIn('private body', str(snapshot))
                self.assertNotIn('private task', str(snapshot))
                self.assertEqual(snapshot['turns'][0]['status'], 'inProgress')
                await self.emit(engine, thread, 'item/completed', item={**tool, 'status': 'completed', 'result': 'private result'})
                repeated = await self.poll(thread)
                self.assertEqual(next(item for item in repeated['turns'][0]['items'] if item['id'] == 'read')['status'], 'completed')
                self.assertNotIn('private result', str(repeated))
                self.assertEqual(repeated, await self.poll(thread), 'Polling must not manufacture activity')
                engine.start_turn.assert_not_awaited()

    async def test_failed_tools_and_current_activity_do_not_replace_requested_history_or_chat_bodies(self):
        for prefix, engine in self.engines:
            with self.subTest(engine=prefix):
                thread = self.native[prefix]['id']
                original = copy.deepcopy(self.native[prefix])
                await self.emit(engine, thread, 'turn/started', turn={'id': 'current'})
                await self.emit(engine, thread, 'item/completed', item={
                    'id': 'failed', 'type': 'commandExecution', 'command': 'pnpm test', 'status': 'failed'})
                current = await self.poll(thread)
                self.assertEqual(next(item for item in current['turns'][0]['items'] if item['id'] == 'failed')['status'], 'failed')
                old = await self.poll(thread, 'turn_id=old')
                self.assertEqual([turn['id'] for turn in old['turns']], ['old'])
                self.assertEqual([item['id'] for item in old['turns'][0]['items']], ['old-tool'])
                plain = await self.poll(thread, '')
                self.assertIn('private task', str(plain))
                self.assertNotIn('failed', str(plain))
                self.assertEqual(self.native[prefix], original)

    async def test_unauthorized_poll_cannot_read_live_member_activity(self):
        thread = self.native['claude']['id']
        await self.poll(thread, authorized=False)
        self.claude.read_thread.assert_not_awaited()


if __name__ == '__main__':
    unittest.main()
