"""Removing team orchestration must retain native chats and inert saved records."""
from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch
from uuid import uuid4

from api_fixture import request
from devwisp.app import create_app
from devwisp.codex_app_server import CodexAppServer
from devwisp.shared_state import QueueConflictError


class RetiredTeamTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.database = self.root / 'shared.sqlite3'
        self.thread = 'claude:' + str(uuid4())
        self.saved = json.dumps({'id': 'old', 'status': 'running', 'members': {'a': {'threadId': self.thread}}})
        with sqlite3.connect(self.database) as database:
            database.executescript('''
                CREATE TABLE collaboration_tasks (id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
                CREATE TABLE collaboration_members (thread_id TEXT PRIMARY KEY, task_id TEXT NOT NULL);
                CREATE TABLE collaboration_events (id INTEGER PRIMARY KEY, task_id TEXT, role TEXT, text TEXT, created_at TEXT);
            ''')
            database.execute('INSERT INTO collaboration_tasks VALUES (?, ?, ?)', ('old', self.saved, '2026-12-01'))
            database.execute('INSERT INTO collaboration_members VALUES (?, ?)', (self.thread, 'old'))
            database.execute('INSERT INTO collaboration_events VALUES (?, ?, ?, ?, ?)', (1, 'old', 'a', 'Saved reply', '2026-12-01'))
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(self.root / 'auth.json'), 'DEVWISP_STATE_FILE': str(self.database)}):
            self.app = create_app(self.root)
        self.app.state.auth.accepts = lambda token: token == 'fixture-token'
        self.addCleanup(self.app.state.shared_state.close)
        self.addCleanup(self.app.state.local_usage.close)
        for engine in (self.app.state.codex, self.app.state.claude_code, self.app.state.deepseek, self.app.state.antigravity):
            self.addAsyncCleanup(engine.close)
        self.queue = self.app.state.shared_queue
        self.addAsyncCleanup(self.queue.close)

    async def test_retired_routes_cannot_create_send_recover_or_control_groups(self):
        self.assertFalse(hasattr(self.app.state, 'collaboration'))
        self.assertFalse(any('/collaboration/' in route.path for route in self.app.routes if hasattr(route, 'path')))
        for method, path in [('POST', '/api/v1/collaboration/groups'), ('GET', '/api/v1/collaboration/tasks'),
                             ('POST', '/api/v1/collaboration/groups/old/messages'),
                             ('POST', '/api/v1/collaboration/tasks/old/control/resume'),
                             ('POST', '/api/v1/codex/queue/collaboration:old/submit'),
                             ('GET', '/api/v1/codex/queue/collaboration:old'),
                             ('POST', '/api/v1/codex/threads/collaboration:old/turns')]:
            with self.subTest(method=method, path=path):
                code, _ = await request(self.app, method, path, {'text': 'x'})
                self.assertEqual(code, 410)
        self.assertEqual((await request(self.app, 'POST', '/api/v1/collaboration/groups', {}, authorized=False))[0], 401)

    async def test_removed_development_team_preserves_records_and_native_chats(self):
        with sqlite3.connect(self.database) as database:
            database.executescript('''
                CREATE TABLE gd_records (id TEXT PRIMARY KEY, mission_id TEXT, kind TEXT, data TEXT, created_at TEXT);
                CREATE TABLE gd_bindings (thread_id TEXT PRIMARY KEY, data TEXT);
            ''')
            database.execute('INSERT INTO gd_records VALUES (?, ?, ?, ?, ?)', ('mission-old', 'mission-old', 'mission', self.saved, '2026-12-04'))
            database.execute('INSERT INTO gd_bindings VALUES (?, ?)', (self.thread, 'saved binding'))
        self.assertFalse(hasattr(self.app.state, 'group_development'))
        for method, path in [('GET', '/api/v1/group-development/missions'),
                             ('POST', '/api/v1/group-development/missions'),
                             ('POST', '/api/v1/group-development/missions/mission-old/control')]:
            with self.subTest(method=method, path=path):
                self.assertEqual((await request(self.app, method, path, {}))[0], 404)
        native = self.app.state.claude_code
        native.start_turn = AsyncMock(return_value='native-turn')
        code, body = await request(self.app, 'POST', f'/api/v1/codex/threads/{self.thread}/turns', {'prompt': 'Continue this conversation'})
        self.assertEqual((code, body), (200, {'turn_id': 'native-turn'}))
        native.start_turn.assert_awaited_once()
        with sqlite3.connect(self.database) as database:
            self.assertEqual(database.execute('SELECT data FROM gd_records').fetchone()[0], self.saved)
            self.assertEqual(database.execute('SELECT data FROM gd_bindings').fetchone()[0], 'saved binding')

    async def test_former_members_appear_and_accept_normal_native_messages_without_history_loss(self):
        native = self.app.state.claude_code
        native.schedule_native_refresh = Mock()
        native.list_threads = Mock(return_value=[{'id': self.thread, 'engine': 'claude-code', 'cwd': str(self.root)}])
        self.app.state.codex.list_threads = AsyncMock(return_value=[])
        self.app.state.deepseek.list_threads = Mock(return_value=[])
        self.app.state.antigravity.list_threads = Mock(return_value=[])
        code, threads = await request(self.app, 'GET', '/api/v1/codex/threads')
        self.assertEqual(code, 200)
        self.assertIn(self.thread, [thread['id'] for thread in threads])
        native.start_turn = AsyncMock(return_value='native-turn')
        code, body = await request(self.app, 'POST', f'/api/v1/codex/threads/{self.thread}/turns', {'prompt': 'Continue my original chat'})
        self.assertEqual((code, body), (200, {'turn_id': 'native-turn'}))
        native.start_turn.assert_awaited_once()
        with sqlite3.connect(self.database) as database:
            self.assertEqual(database.execute('SELECT payload FROM collaboration_tasks').fetchone()[0], self.saved)
            self.assertEqual(database.execute('SELECT text FROM collaboration_events').fetchone()[0], 'Saved reply')
            self.assertEqual(database.execute('SELECT thread_id FROM collaboration_members').fetchone()[0], self.thread)

    async def test_stale_queue_cannot_dispatch_or_translate_and_saved_payload_is_untouched(self):
        payload = {'id': 'retired-payload', 'text': 'saved', 'requestText': 'saved', 'images': [], 'documents': [], 'createdAt': '2026-12-01T00:00:00Z'}
        self.queue.store.enqueue('collaboration:old', payload)
        saved_queue = self.queue.store.queue('collaboration:old')
        for action in (self.queue.submit('collaboration:old', payload), self.queue.advance('collaboration:old'), self.queue.send_now('collaboration:old', payload['id'])):
            with self.assertRaises(QueueConflictError):
                await action
        self.assertEqual(self.queue.store.queue('collaboration:old'), saved_queue)
        self.queue.store.enqueue('native-chat', {**payload, 'id': 'native-payload'})
        self.queue._advance_thread = AsyncMock()
        async def stop_after_pass():
            self.queue._closed = True
        self.queue._wake = Mock(clear=Mock(), wait=AsyncMock(side_effect=stop_after_pass), set=Mock())
        await self.queue._run()
        await asyncio.sleep(0)
        self.queue._advance_thread.assert_awaited_once_with('native-chat')
        self.assertEqual(self.queue.store.queue('collaboration:old'), saved_queue)

    async def test_codex_resumes_former_member_without_team_calls_and_preserves_other_mcp(self):
        codex = self.app.state.codex
        codex.resume_thread = AsyncMock(return_value={})
        await codex.prepare_thread_for_turn('old-native')
        codex.resume_thread.assert_awaited_once_with('old-native', cwd=None)
        self.assertFalse(hasattr(codex, 'enable_group_mailbox'))
        self.assertFalse(hasattr(codex, '_group_mailbox_ready'))
        codex._ssh_mcp_settings = Mock()
        codex._ssh_mcp_settings.codex_server_config.return_value = {'command': 'ssh-mcp', 'args': ['serve']}
        config = codex._thread_mcp_config(None)
        self.assertNotIn('devwisp_team', config['mcp_servers'])
        self.assertIn({'command': 'ssh-mcp', 'args': ['serve']}, config['mcp_servers'].values())
