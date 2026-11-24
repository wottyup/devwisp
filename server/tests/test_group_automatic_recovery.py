from __future__ import annotations

import asyncio
import json
import sqlite3
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import AsyncMock

from devwisp.collaboration import CollaborationService, CollaborationStore
from devwisp import collaboration_workflow as workflow
from devwisp import collaboration_workspace as workspace


class GroupAutomaticRecoveryTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        for name in ['a.txt', 'b.txt', 'contract.md']:
            (self.root / name).write_text('original')
        database = sqlite3.connect(':memory:', isolation_level=None)
        self.addCleanup(database.close)
        self.store = CollaborationStore(database)
        self.native, self.calls = {}, []
        self.attempts, self.mode = {}, 'once'
        self.service = CollaborationService(self.store, AsyncMock(side_effect=lambda *args: str(uuid.uuid4())),
                                            self.send, self.read, AsyncMock())
        self.addAsyncCleanup(self.service.close)
        self.group_id = str(uuid.uuid4())
        self.service.create_group({'requestId': self.group_id, 'cwd': str(self.root), 'member': None})
        self.service.add_group_member(self.group_id, 'm1', {'engine': 'codex', 'model': ''})
        self.service.add_group_member(self.group_id, 'm2', {'engine': 'claude-code', 'model': ''})
        group = self.service.group(self.group_id)
        for role, member in group['members'].items():
            member['threadId'] = 'member-' + role
        plan = {'action': 'develop', 'summary': 'Implement approved tasks', 'tasks': [
            {'id': 't1', 'member': 'm1', 'goal': 'Update the contract and verify', 'files': ['docs/contract.md'], 'dependsOn': []},
            {'id': 't2', 'member': 'm1', 'goal': 'Implement after the contract', 'files': ['b.txt'], 'dependsOn': ['t1']}]}
        group.update(status='running', managerMemberId='m2', activeTurns={}, run={
            'version': 2, 'requestId': 'authorized', 'stage': 'developing', 'text': 'Implement both tasks',
            'snapshot': 'Approved implementation', 'memberIds': ['m1', 'm2'], 'input': {},
            'plan': plan, 'jobs': {}, 'turns': {}, 'acceptance': {'status': 'pending', 'managerMemberId': 'm2',
                'independentReview': True, 'criteria': ['Both tasks verified'], 'reworkRounds': 0,
                'maxReworkRounds': 2, 'findings': [], 'history': []}})
        self.store.save(group)
        self.service._wakes[self.group_id] = asyncio.Event()

    async def asyncTearDown(self):
        group = self.service.group(self.group_id)
        contexts = [job['workspace'] for job in (group.get('run') or {}).get('jobs', {}).values()]
        contexts += [entry['workspace'] for entry in group.get('retainedWorkspaces', [])]
        for context in contexts:
            if Path(context['root']).exists():
                workspace.cleanup(context)

    async def read(self, member):
        return self.native.get(member['threadId'], {'turns': []})

    async def send(self, member, prompt, readonly):
        group = self.service.group(self.group_id)
        stage = group['run']['stage']
        self.calls.append((stage, readonly, member['threadId']))
        if stage == 'developing':
            self.assertFalse(readonly)
            job_id = next(key for key, job in group['run']['jobs'].items()
                          if group['workerMembers'][job['workerKey']]['threadId'] == member['threadId'])
            count = self.attempts[job_id] = self.attempts.get(job_id, 0) + 1
            target = Path(member['groupCwd'])
            if self.mode == 'conflict':
                (target / 'a.txt').write_text('adapted' if count > 1 else 'worker first')
                if count == 1:
                    (self.root / 'a.txt').write_text('source changed')
            elif job_id == 't1':
                if count == 1 or self.mode == 'always':
                    (target / 'contract.md').write_text('out of scope result')
                else:
                    self.assertIn('docs/contract.md', prompt)
                    self.assertIn('超出分工范围', prompt)
                    (target / 'docs').mkdir(exist_ok=True)
                    (target / 'docs/contract.md').write_text('verified contract')
            else:
                self.assertEqual((target / 'docs/contract.md').read_text(), 'verified contract')
                (target / 'b.txt').write_text('implementation verified')
            text = 'Implemented and verified\n<devwisp:task-complete/>'
        elif stage == 'reviewing':
            self.assertTrue(readonly)
            text = json.dumps({'status': 'passed', 'verificationSummary': 'Checked actual integrated files', 'findings': []})
        else:
            self.assertEqual(stage, 'summarizing')
            self.assertTrue(readonly)
            text = 'Verified integrated implementation'
        turn_id = str(uuid.uuid4())
        self.native[member['threadId']] = {'turns': [{'id': turn_id, 'status': 'completed',
            'items': [{'type': 'agentMessage', 'text': text}]}]}
        return turn_id

    def active_turn(self):
        return {'id': 'accepted', 'role': 'm1', 'member': self.service.group(self.group_id)['members']['m1']}

    async def test_failed_snapshots_reconcile_only_the_accepted_turn_without_resending(self):
        for status in ['failed', 'interrupted', 'cancelled', 'error']:
            with self.subTest(status=status):
                self.service.read = AsyncMock(side_effect=[{'turns': [{'id': 'accepted', 'status': status}]},
                    {'turns': [{'id': 'accepted', 'status': 'completed', 'items': [{'type': 'agentMessage', 'text': 'Saved reply'}]}]}])
                actual = await self.service._wait_turn(self.group_id, self.active_turn())
                self.assertEqual(actual['status'], 'completed')
                self.assertEqual(self.service.read.await_count, 2)
        self.assertFalse(self.calls)

    async def test_a_newer_success_cannot_replace_a_genuine_failure(self):
        self.service.read = AsyncMock(return_value={'turns': [
            {'id': 'accepted', 'status': 'failed'}, {'id': 'unrelated', 'status': 'completed'}]})
        actual = await self.service._wait_turn(self.group_id, self.active_turn())
        self.assertEqual(actual['id'], 'accepted')
        self.assertEqual(actual['status'], 'failed')
        self.assertEqual(self.service.read.await_count, 3)
        self.assertFalse(self.calls)

    async def test_user_pause_during_confirmation_never_advances(self):
        async def read(member):
            group = self.service.group(self.group_id)
            group['status'] = 'paused'
            self.store.save(group)
            return {'turns': [{'id': 'accepted', 'status': 'interrupted'}]}
        self.service.read = AsyncMock(side_effect=read)
        self.assertIsNone(await self.service._wait_turn(self.group_id, self.active_turn()))
        self.assertEqual(self.service.read.await_count, 1)
        self.assertFalse(self.calls)

    async def test_scope_error_repairs_once_then_finishes_dependencies_without_another_confirmation(self):
        await workflow.drive(self.service, self.group_id)
        group = self.service.group(self.group_id)
        self.assertEqual(group['status'], 'idle', group['reason'])
        self.assertEqual(group['lastRoundCompletedTasks'], 2)
        self.assertEqual(self.attempts, {'t1': 2, 't2': 1})
        self.assertEqual((self.root / 'contract.md').read_text(), 'original')
        self.assertEqual((self.root / 'docs/contract.md').read_text(), 'verified contract')
        self.assertEqual((self.root / 'b.txt').read_text(), 'implementation verified')
        retained = group['retainedWorkspaces'][0]['workspace']
        self.assertEqual((Path(retained['cwd']) / 'contract.md').read_text(), 'out of scope result')
        self.assertNotIn('discussion', [stage for stage, *_ in self.calls])

    async def test_repeated_scope_errors_stop_at_the_persisted_limit_and_never_start_dependents(self):
        self.mode = 'always'
        await workflow.drive(self.service, self.group_id)
        group = self.service.group(self.group_id)
        self.assertEqual(group['status'], 'paused')
        self.assertEqual(self.attempts, {'t1': 2})
        self.assertEqual(group['run']['jobs']['t1']['integrationRecoveries'], 1)
        self.assertEqual(group['run']['jobs']['t1']['status'], 'blocked')
        self.assertIn('超出分工范围', group['reason'])
        self.assertNotIn('t2', group['run']['jobs'])
        self.assertEqual((self.root / 'contract.md').read_text(), 'original')

    async def test_source_conflict_adapts_on_a_new_snapshot_without_losing_either_result(self):
        self.mode = 'conflict'
        group = self.service.group(self.group_id)
        group['run']['plan']['tasks'] = [{**group['run']['plan']['tasks'][0], 'files': ['a.txt']}]
        self.store.save(group)
        await workflow.drive(self.service, self.group_id)
        group = self.service.group(self.group_id)
        self.assertEqual(group['status'], 'idle', group['reason'])
        self.assertEqual(self.attempts, {'t1': 2})
        self.assertEqual((self.root / 'a.txt').read_text(), 'adapted')
        previous = group['retainedWorkspaces'][0]['workspace']
        self.assertEqual((Path(previous['cwd']) / 'a.txt').read_text(), 'worker first')

    async def test_a_lost_snapshot_rebuilds_from_source_without_claiming_old_files_were_retained(self):
        group = self.service.group(self.group_id)
        task = group['run']['plan']['tasks'][0]
        worker = await workflow.prepare_job(self.service, self.group_id, task)
        group = self.service.group(self.group_id)
        job = group['run']['jobs']['t1']
        group['run']['turns']['job:t1'] = {'id': 'saved', 'role': 'm1', 'member': worker,
            'status': 'completed', 'text': 'Old report\n<devwisp:task-complete/>'}
        job['status'] = 'merging'
        workspace.cleanup(job['workspace'])
        self.store.save(group)
        await workflow.drive(self.service, self.group_id)
        group = self.service.group(self.group_id)
        self.assertEqual(group['status'], 'idle', group['reason'])
        self.assertEqual(group['lastRoundCompletedTasks'], 2)
        self.assertFalse(group['retainedWorkspaces'][0]['available'])
        self.assertTrue(any('原临时目录已失效' in event['text'] for event in self.store.events(self.group_id)))
        self.assertEqual((self.root / 'docs/contract.md').read_text(), 'verified contract')

    async def test_lost_snapshot_with_an_unconfirmed_turn_never_replays_the_dispatch(self):
        group = self.service.group(self.group_id)
        task = group['run']['plan']['tasks'][0]
        worker = await workflow.prepare_job(self.service, self.group_id, task)
        group = self.service.group(self.group_id)
        job = group['run']['jobs']['t1']
        group['run']['turns']['job:t1'] = {'id': None, 'role': 'm1', 'member': worker, 'status': 'dispatching'}
        workspace.cleanup(job['workspace'])
        self.store.save(group)
        await workflow.drive(self.service, self.group_id)
        group = self.service.group(self.group_id)
        self.assertEqual(group['status'], 'paused')
        self.assertIn('尚未确认结束', group['reason'])
        self.assertFalse(self.calls)


if __name__ == '__main__':
    unittest.main()
