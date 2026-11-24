from __future__ import annotations

import asyncio
import copy
import json
import os
import sqlite3
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import AsyncMock, patch

from devwisp.app import create_app
from devwisp.collaboration import CollaborationStore
from devwisp.claude_code import ClaudeCodeError
from test_collaboration_api import request


class GroupWorkspaceBindingTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.target = self.root / 'project'
        self.target.mkdir()
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(self.root / 'auth.json'),
                                     'DEVWISP_STATE_FILE': str(self.root / 'shared.sqlite3')}):
            self.app = create_app(self.root)
        self.app.state.auth.accepts = lambda token: token == 'fixture-token'
        self.service = self.app.state.collaboration
        self.codex = self.app.state.codex
        self.addCleanup(self.app.state.shared_state.close)
        self.addAsyncCleanup(self.app.state.claude_code.close)
        self.addAsyncCleanup(self.app.state.deepseek.close)
        self.addAsyncCleanup(self.service.close)
        self.group_id = str(uuid.uuid4())
        self.spec = {'requestId': self.group_id, 'cwd': str(self.root), 'member': None}
        self.service.create_group(self.spec)
        self.path = f'/api/v1/collaboration/groups/{self.group_id}/workspace'

    async def bind(self, cwd=None, **options):
        return await request(self.app, 'PUT', self.path, {'cwd': str(cwd or self.target)}, **options)

    async def test_updates_only_selected_group_and_preserves_identity_history_and_creation_retries(self):
        other_id = str(uuid.uuid4())
        self.service.create_group({'requestId': other_id, 'cwd': str(self.root), 'member': None})
        self.service.add_group_member(self.group_id, 'member', {'engine': 'codex', 'model': '', 'threadId': 'existing'})
        self.service.store.event(self.group_id, 'human', '保留原聊天记录')
        original = self.service.store.detail(self.group_id)
        code, group = await self.bind(self.target / '..' / 'project')
        self.assertEqual(code, 200, group)
        self.assertEqual(group['id'], self.group_id)
        self.assertEqual(group['cwd'], str(self.target))
        self.assertEqual(group['members'], original['members'])
        self.assertEqual(group['spec'], self.spec)
        self.assertEqual(group['events'][:-1], original['events'])
        self.assertEqual(self.service.group(other_id)['cwd'], str(self.root))
        self.assertEqual(self.codex.workspace, self.root)
        self.assertEqual(self.service.create_group(self.spec)['cwd'], str(self.target))
        self.assertEqual(self.service.store.owner('existing'), self.group_id)

    async def test_directory_is_persisted_and_binding_never_launches_a_model(self):
        with patch.object(self.service, '_launch') as launch:
            code, group = await self.bind()
        self.assertEqual(code, 200, group)
        launch.assert_not_called()
        database = sqlite3.connect(self.root / 'shared.sqlite3', isolation_level=None)
        self.addCleanup(database.close)
        reread = CollaborationStore(database).detail(self.group_id)
        self.assertEqual(reread['cwd'], str(self.target))
        self.assertTrue(reread['workspaceBound'])

    async def test_authentication_invalid_directories_and_missing_groups_preserve_existing_state(self):
        code, _ = await self.bind(authorized=False)
        self.assertEqual(code, 401)
        (self.root / 'file.txt').write_text('file')
        for cwd in [str(self.root / 'missing'), str(self.root / 'file.txt'), '', '  ', '\x00bad']:
            code, _ = await request(self.app, 'PUT', self.path, {'cwd': cwd})
            self.assertIn(code, {400, 404, 422})
            self.assertEqual(self.service.group(self.group_id)['cwd'], str(self.root))
        code, _ = await request(self.app, 'PUT', f'/api/v1/collaboration/groups/{uuid.uuid4()}/workspace', {'cwd': str(self.target)})
        self.assertEqual(code, 404)
        code, _ = await request(self.app, 'PUT', self.path, {'cwd': str(self.target), 'start': True})
        self.assertEqual(code, 422)

    async def test_running_waiting_and_unconfirmed_stops_cannot_move(self):
        for status, active in [('running', None), ('waiting', None), ('paused', {'role': 'member', 'id': 'still-stopping'})]:
            group = self.service.group(self.group_id)
            group.update(status=status, activeTurn=active)
            self.service.store.save(group)
            code, result = await self.bind()
            self.assertEqual(code, 409, result)
            self.assertEqual(self.service.group(self.group_id)['cwd'], str(self.root))
        group.update(status='idle', activeTurn=None)
        self.service.store.save(group)

    async def test_inflight_preparation_cannot_race_a_directory_update(self):
        worker = asyncio.create_task(asyncio.Event().wait())
        self.service._workers[self.group_id] = worker
        try:
            code, _ = await self.bind()
            self.assertEqual(code, 409)
            self.assertEqual(self.service.group(self.group_id)['cwd'], str(self.root))
        finally:
            worker.cancel()
            await asyncio.gather(worker, return_exceptions=True)
            self.service._workers.pop(self.group_id)

    def paused(self):
        group = self.service.group(self.group_id)
        group.update(status='paused', run={'version': 2, 'requestId': 'original-request', 'stage': 'developing',
            'text': '原始实施要求', 'input': {'images': [{'name': 'reference.png'}]}, 'memberIds': [],
            'snapshot': '原讨论', 'plan': {'tasks': [{'id': 't1', 'files': ['old/file.ts']}]},
            'jobs': {}, 'turns': {'_plan': {'status': 'completed', 'text': '旧目录分工'}},
            'acceptance': {'status': 'pending'}}, activeTurns={})
        self.service.store.save(group)
        return group

    async def test_unstarted_paused_round_keeps_inputs_but_replans_in_the_new_directory(self):
        original = self.paused()
        code, group = await self.bind()
        self.assertEqual(code, 200, group)
        self.assertEqual(group['status'], 'paused')
        self.assertEqual(group['run']['stage'], 'planning')
        self.assertEqual(group['workflowPhase'], 'planning')
        self.assertIsNone(group['run']['plan'])
        self.assertNotIn('_plan', group['run']['turns'])
        self.assertEqual(group['run']['input'], original['run']['input'])
        self.assertEqual(group['run']['text'], original['run']['text'])
        self.assertIn(str(self.target), group['run']['snapshot'])
        self.assertIn('只读重新核对分工', group['reason'])
        self.assertEqual(group['run']['jobs'], {})

    async def test_existing_work_operation_rework_and_pending_followup_never_migrate(self):
        for changes in [
            {'jobs': {'t1': {'status': 'merged', 'workspace': {'cwd': '/retained/work'}}}},
            {'turns': {'job:t1': {'status': 'completed'}}},
            {'stage': 'reviewing'}, {'stage': 'summarizing'},
            {'operation': {'status': 'blocked'}}, {'reworkAttempts': [{'taskIds': ['t1']}]},
            {'reworkInstructions': {'t1': 'preserve existing work'}},
            {'followup': {'status': 'pending', 'text': '新的补充要求'}},
        ]:
            with self.subTest(changes=changes):
                group = self.paused()
                group['run'].update(changes)
                self.service.store.save(group)
                original = copy.deepcopy(group)
                code, _ = await self.bind()
                self.assertEqual(code, 409)
                self.assertEqual(self.service.group(self.group_id), original)
        group['run'] = None
        self.service.store.save(group)

    async def test_resume_replaces_the_old_plan_before_developing_in_the_new_root(self):
        self.service.add_group_member(self.group_id, 'member', {'engine': 'codex', 'model': '', 'threadId': 'existing'})
        group = self.paused()
        group['run']['memberIds'] = ['member']
        self.service.store.save(group)
        code, _ = await self.bind()
        self.assertEqual(code, 200)
        phases, native = [], {}

        async def send(member, prompt, readonly):
            phase = self.service.group(self.group_id)['run']['stage']
            phases.append(phase)
            if phase == 'planning':
                self.assertTrue(readonly)
                self.assertIn(str(self.target), prompt)
                text = json.dumps({'action': 'develop', 'summary': 'New directory plan', 'tasks': [
                    {'id': 'new', 'member': 'member', 'goal': 'Create and verify', 'files': ['new.txt'], 'dependsOn': []}]})
            elif phase == 'developing':
                self.assertFalse(readonly)
                self.assertIn('new.txt', prompt)
                self.assertNotIn('old/file.ts', prompt)
                (Path(member['groupCwd']) / 'new.txt').write_text('verified')
                text = 'Verified\n<devwisp:task-complete/>'
            elif phase == 'reviewing':
                text = json.dumps({'status': 'passed', 'verificationSummary': 'Checked new.txt', 'findings': []})
            else:
                text = 'Verified in the new directory'
            turn_id = str(uuid.uuid4())
            native[member['threadId']] = {'turns': [{'id': turn_id, 'status': 'completed',
                'items': [{'type': 'agentMessage', 'text': text}]}]}
            return turn_id

        self.service.send = send
        self.service.read = AsyncMock(side_effect=lambda member: native[member['threadId']])
        self.service.create_member = AsyncMock(side_effect=lambda *args: str(uuid.uuid4()))
        await self.service.resume(self.group_id)
        await asyncio.wait_for(self.service._workers[self.group_id], 10)
        result = self.service.group(self.group_id)
        self.assertEqual(result['status'], 'idle', result['reason'])
        self.assertEqual(phases[:2], ['planning', 'developing'])
        self.assertEqual((self.target / 'new.txt').read_text(), 'verified')
        self.assertFalse((self.root / 'new.txt').exists())

    async def test_same_directory_retry_is_idempotent_even_during_a_running_round(self):
        code, original = await self.bind()
        self.assertEqual(code, 200)
        group = self.service.group(self.group_id)
        group['status'] = 'running'
        self.service.store.save(group)
        code, retried = await self.bind()
        self.assertEqual(code, 200)
        self.assertEqual(retried['events'], original['events'])
        group['status'] = 'idle'
        self.service.store.save(group)

    async def test_all_engines_apply_new_workspace_on_the_same_native_thread(self):
        for engine, attribute in [('codex', 'codex'), ('claude-code', 'claude_code'), ('deepseek-harness', 'deepseek')]:
            native = getattr(self.app.state, attribute)
            if engine == 'codex':
                thread_id = 'codex-existing'
                native.prepare_thread_for_turn = AsyncMock()
                native.start_turn = AsyncMock(return_value={'turn': {'id': 'next-turn'}})
            else:
                thread_id = (await native.create_thread(self.root))['id']
                native.start_turn = AsyncMock(return_value='next-turn')
            member_id = 'member-' + engine
            self.service.add_group_member(self.group_id, member_id, {'engine': engine, 'model': '', 'threadId': thread_id})
        code, _ = await self.bind()
        self.assertEqual(code, 200)
        for engine, attribute in [('codex', 'codex'), ('claude-code', 'claude_code'), ('deepseek-harness', 'deepseek')]:
            member = self.service.group(self.group_id)['members']['member-' + engine]
            native = getattr(self.app.state, attribute)
            result = await self.service.send({**member, 'groupCwd': str(self.target), 'groupInput': {}}, '只读核对目录', True)
            self.assertEqual(result, 'next-turn')
            self.assertEqual(native.start_turn.call_args.args[0], member['threadId'])
            if engine == 'codex':
                native.prepare_thread_for_turn.assert_awaited_once_with(member['threadId'], cwd=self.target)
                self.assertEqual(native.start_turn.call_args.kwargs['cwd'], self.target)
            else:
                actual = await native.read_thread(member['threadId'], include_turns=False)
                self.assertEqual(actual['cwd'], str(self.target))
            self.assertEqual(self.app.state.shared_state.thread_workspace(member['threadId']), str(self.target))
        self.assertFalse(self.service._workers)

    async def test_failed_native_directory_update_never_sends_the_message(self):
        native = self.app.state.claude_code
        thread_id = (await native.create_thread(self.root))['id']
        self.service.add_group_member(self.group_id, 'member', {'engine': 'claude-code', 'model': '', 'threadId': thread_id})
        code, _ = await self.bind()
        self.assertEqual(code, 200)
        native.set_workspace = AsyncMock(side_effect=ClaudeCodeError('unavailable'))
        native.start_turn = AsyncMock()
        member = self.service.group(self.group_id)['members']['member']
        with self.assertRaisesRegex(ValueError, '消息尚未发送'):
            await self.service.send({**member, 'groupCwd': str(self.target), 'groupInput': {}}, 'test', True)
        native.start_turn.assert_not_awaited()


if __name__ == '__main__':
    unittest.main()
