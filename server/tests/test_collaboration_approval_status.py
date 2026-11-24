from __future__ import annotations

import asyncio
import sqlite3
import unittest
from unittest.mock import AsyncMock, Mock

from devwisp.collaboration import CollaborationService, CollaborationStore, INPUT_WAIT_REASON


class ProcessedEvents:
    def __init__(self):
        self.queue = asyncio.Queue()
        self.processed = None

    async def get(self):
        if self.processed is not None:
            self.processed.set_result(None)
        event, self.processed = await self.queue.get()
        return event

    async def emit(self, event):
        processed = asyncio.get_running_loop().create_future()
        await self.queue.put((event, processed))
        await asyncio.wait_for(processed, 1)


class CollaborationApprovalStatusTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = sqlite3.connect(':memory:', isolation_level=None)
        self.addCleanup(self.db.close)
        self.store = CollaborationStore(self.db)
        self.events = ProcessedEvents()
        hub = AsyncMock()
        hub.subscribe.return_value = self.events
        hub.unsubscribe = Mock()
        self.service = CollaborationService(self.store, AsyncMock(), AsyncMock(), AsyncMock(), AsyncMock(), hub)
        self.addAsyncCleanup(self.service.close)
        self.store.save({'id': 'group', 'kind': 'group', 'status': 'running', 'reason': '', 'members': {
            'coder': {'threadId': 'codex-worker', 'engine': 'codex'},
            'claude': {'threadId': 'claude:worker', 'engine': 'claude-code'},
            'deepseek': {'threadId': 'deepseek:worker', 'engine': 'deepseek-harness'},
        }})
        self.service.start()

    async def test_repeated_automatic_approval_cycles_update_status_without_writing_messages(self):
        self.store.event('group', 'human', 'Implement the task')
        for index in range(50):
            await self.events.emit({'type': 'server_request', 'request_id': index, 'params': {'threadId': 'codex-worker'}})
            task = self.store.get('group')
            self.assertEqual((task['status'], task['reason']), ('waiting', INPUT_WAIT_REASON))
            await self.events.emit({'type': 'server_request.resolved', 'request_id': index, 'threadId': 'codex-worker'})
            task = self.store.get('group')
            self.assertEqual((task['status'], task['reason']), ('running', ''))
        self.assertEqual([entry['text'] for entry in self.store.events('group')], ['Implement the task'])
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM collaboration_events').fetchone()[0], 1)

    async def test_overlapping_member_permissions_and_questions_keep_waiting_until_all_resolve(self):
        pairs = [
            ({'type': 'server_request', 'request_id': 'codex', 'params': {'threadId': 'codex-worker'}},
             {'type': 'server_request.resolved', 'request_id': 'codex', 'threadId': 'codex-worker'}),
            ({'type': 'claude/permission/request', 'params': {'permissionId': 'claude', 'threadId': 'claude:worker'}},
             {'type': 'claude/permission/resolved', 'params': {'permissionId': 'claude', 'threadId': 'claude:worker'}}),
            ({'type': 'deepseek/question/request', 'params': {'questionId': 'question', 'threadId': 'deepseek:worker'}},
             {'type': 'deepseek/question/resolved', 'params': {'questionId': 'question', 'threadId': 'deepseek:worker'}}),
        ]
        for requested, _ in pairs:
            await self.events.emit(requested)
            await self.events.emit(requested)  # Subscription replay is harmless.
        self.assertEqual(len(self.service._pending_inputs), 3)
        for index, (_, resolved) in enumerate(pairs):
            await self.events.emit(resolved)
            self.assertEqual(self.store.get('group')['status'], 'running' if index == 2 else 'waiting')
        self.assertEqual(self.service._pending_inputs, {})
        self.assertEqual(self.store.events('group'), [])

    async def test_legacy_notices_are_hidden_without_deleting_or_reordering_real_history(self):
        old_notice = '成员需要你的回答或审批，请打开成员会话处理。'
        self.store.event('group', 'human', 'Original requirement')
        self.store.event('group', 'coder', 'Completed work')
        for index in range(50):
            self.store.event('group', 'system', old_notice if index % 2 else INPUT_WAIT_REASON)
        self.store.event('group', 'system', 'Task paused for a real conflict')
        self.store.event('group', 'human', old_notice)
        self.store.event('group', 'coder', INPUT_WAIT_REASON)
        self.store.event('group', 'system', old_notice, {'documents': [{'name': 'keep.txt', 'content': 'Evidence'}]})
        visible = self.store.detail('group')['events']
        self.assertEqual(len(visible), 6)
        self.assertEqual([entry['id'] for entry in visible], [1, 2, 53, 54, 55, 56])
        self.assertEqual(visible[-1]['documents'][0]['name'], 'keep.txt')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM collaboration_events').fetchone()[0], 56)
        self.assertIn('Original requirement', self.service._group_history(self.store.get('group')))
