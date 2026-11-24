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
from devwisp.collaboration_queue import CollaborationQueueEngine
from devwisp import collaboration_workspace as workspace


class FollowupDevelopmentTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        for name in ('old.txt', 'a.txt', 'b.txt', 'c.txt'):
            (self.root / name).write_text('original')
        self.db = sqlite3.connect(':memory:', isolation_level=None)
        self.addCleanup(self.db.close)
        self.store = CollaborationStore(self.db)
        self.native, self.calls, self.authorized = {}, [], True
        self.service = CollaborationService(self.store, AsyncMock(side_effect=self.create), self.send,
                                            self.read, AsyncMock())
        self.addAsyncCleanup(self.service.close)
        group = self.service.create_group({'requestId': str(uuid.uuid4()), 'cwd': str(self.root), 'member': None})
        self.group_id = group['id']
        for role, engine in [('m1', 'codex'), ('m2', 'claude-code'), ('m3', 'deepseek-harness')]:
            self.service.add_group_member(self.group_id, role, {'engine': engine, 'model': ''})
        group = self.service.group(self.group_id)
        for role, member in group['members'].items():
            member['threadId'] = 'member-' + role
        context = workspace.prepare(str(self.root), ['old.txt'])
        self.old_directory = Path(context['cwd'])
        (self.old_directory / 'old.txt').write_text('unmerged work')
        self.addCleanup(workspace.cleanup, context)
        worker = {**group['members']['m1'], 'role': 'm1', 'threadId': 'old-worker', 'cwd': context['cwd']}
        group.update(status='paused', activeTurns={}, workerMembers={'original:t1': worker}, run={
            'version': 2, 'requestId': 'original', 'memberIds': ['m1'], 'stage': 'developing',
            'text': 'Old documentation-only task', 'input': {},
            'plan': {'action': 'develop', 'summary': 'Original scope', 'tasks': [
                {'id': 't1', 'member': 'm1', 'goal': 'Update old document', 'files': ['old.txt'], 'dependsOn': []}]},
            'jobs': {'t1': {'status': 'blocked', 'workerKey': 'original:t1', 'workspace': context}},
            'turns': {'job:t1': {'id': 'old-turn', 'role': 'm1', 'member': worker,
                                'status': 'completed', 'text': 'Waiting for guidance'}}})
        self.store.save(group)
        self.original_run = self.service.group(self.group_id)['run']
        self.adapter = CollaborationQueueEngine(self.service, None, AsyncMock())
        self.plan = {'action': 'develop', 'summary': 'Latest confirmed assignments', 'tasks': [
            {'id': 't' + str(index), 'member': role, 'goal': 'Implement ' + name,
             'files': [name], 'dependsOn': []}
            for index, (role, name) in enumerate(zip(('m1', 'm2', 'm3'), ('a.txt', 'b.txt', 'c.txt')), 1)]}

    async def asyncTearDown(self):
        group = self.service.group(self.group_id)
        for entry in group.get('retainedWorkspaces', []):
            if Path(entry['workspace']['root']).exists():
                workspace.cleanup(entry['workspace'])
        for run in [group.get('run') or {}, *group.get('retainedRuns', [])]:
            for job in run.get('jobs', {}).values():
                if Path(job['workspace']['root']).exists():
                    workspace.cleanup(job['workspace'])

    async def create(self, member, cwd, title):
        return 'new-worker-' + str(uuid.uuid4())

    async def send(self, member, prompt, readonly):
        group = self.service.group(self.group_id)
        phase = group['workflowPhase']
        self.calls.append((phase, member.copy(), readonly, prompt))
        if phase == 'discussion':
            self.assertTrue(readonly)
            self.assertIn('<devwisp:develop/>', prompt)
            self.assertNotIn('请只读回答这条新的群消息，不要执行旧开发分工或修改文件', prompt)
            text = member['name'] + ' confirmed' + ('\n<devwisp:develop/>' if self.authorized else '')
        elif phase == 'planning':
            self.assertTrue(readonly)
            self.assertIn('Old documentation-only task', prompt)
            text = json.dumps(self.plan)
        elif phase == 'developing':
            self.assertFalse(readonly)
            task = next(task for task in group['run']['plan']['tasks'] if task['member'] == member['role'])
            target = Path(member['cwd'])
            self.assertNotEqual(target, self.root)
            for name in task['files']:
                (target / name).write_text('implemented by ' + member['name'])
            text = 'Implemented and validated\n<devwisp:task-complete/>'
        elif phase == 'reviewing':
            self.assertTrue(readonly)
            self.assertIn('只读验收', prompt)
            text = json.dumps({'status': 'passed', 'verificationSummary': 'Checked the integrated files', 'findings': []})
        else:
            self.assertEqual(phase, 'summarizing')
            self.assertTrue(readonly)
            self.assertIn('Implemented and validated', prompt)
            text = 'Checked the integrated implementation; old unfinished work is retained.'
        turn_id = str(uuid.uuid4())
        self.native[member['threadId']] = {'turns': [{'id': turn_id, 'status': 'completed',
            'items': [{'type': 'agentMessage', 'text': text}]}]}
        return turn_id

    async def read(self, member):
        return self.native.get(member['threadId'], {'turns': []})

    async def deliver(self, text='Start the latest confirmed assignments'):
        payload = {'id': str(uuid.uuid4()), 'text': text, 'requestText': text}
        await self.adapter.deliver('collaboration:' + self.group_id, payload, True)
        await asyncio.wait_for(self.service._workers[self.group_id], 8)
        return self.service.group(self.group_id)

    def assert_new_assignments_finished(self, group):
        self.assertEqual(group['status'], 'idle', group['reason'])
        for name in ('a.txt', 'b.txt', 'c.txt'):
            self.assertTrue((self.root / name).read_text().startswith('implemented by'))
        self.assertEqual((self.root / 'old.txt').read_text(), 'original')
        self.assertEqual((self.old_directory / 'old.txt').read_text(), 'unmerged work')
        self.assertEqual(group['retainedRuns'][0]['jobs'], self.original_run['jobs'])
        self.assertEqual(group['retainedRuns'][0]['plan'], self.original_run['plan'])
        self.assertEqual(self.store.owner('old-worker'), self.group_id)
        developers = [member for phase, member, _, _ in self.calls if phase == 'developing']
        self.assertEqual({member['role'] for member in developers}, {'m1', 'm2', 'm3'})
        self.assertEqual(len(developers), 3)
        self.assertTrue(all(member['threadId'] != 'old-worker' for member in developers))
        self.assertTrue(all(Path(member['cwd']) != self.old_directory for member in developers))
        for event in self.store.events(self.group_id):
            self.assertNotIn('<devwisp:', event['text'])

    async def test_confirmed_followup_replans_and_really_integrates_three_members_work(self):
        group = await self.deliver()
        self.assert_new_assignments_finished(group)
        self.assertEqual([phase for phase, *_ in self.calls if phase != 'reviewing'],
                         ['discussion'] * 3 + ['planning'] + ['developing'] * 3 + ['summarizing'])
        self.assertEqual(len(group['workerMembers']), 4)

    async def test_status_question_stays_readonly_and_retains_original_jobs(self):
        self.authorized = False
        self.plan = {'action': 'discuss', 'summary': 'Status only; original task remains paused'}
        group = await self.deliver('Did everyone receive this?')
        self.assertEqual(group['status'], 'paused')
        self.assertEqual(group['run']['jobs'], self.original_run['jobs'])
        self.assertEqual(group['run']['followup']['decision'], 'discuss')
        self.assertEqual([phase for phase, *_ in self.calls], ['discussion'] * 3 + ['planning'])
        self.assertNotIn('retainedRuns', group)
        self.assertEqual((self.root / 'a.txt').read_text(), 'original')

    async def test_natural_language_ready_replies_without_markers_reach_real_development(self):
        self.authorized = False  # Models omitted the optional marker, as in the incident.
        group = await self.deliver('可以开始了吗')
        self.assert_new_assignments_finished(group)
        self.assertEqual([phase for phase, *_ in self.calls if phase != 'reviewing'],
                         ['discussion'] * 3 + ['planning'] + ['developing'] * 3 + ['summarizing'])

    async def test_start_development_after_partial_discussion_preserves_explicit_intent(self):
        await self.seed_completed_followup()
        group = self.service.group(self.group_id)
        group['run']['followup']['status'] = 'pending'
        group['run']['followup']['text'] = '现在呢'
        for role in ('m2', 'm3'):
            group['run']['turns'].pop('followup:old-broadcast:' + role)
        self.store.save(group)
        self.authorized = False
        await self.service.resume(self.group_id, request_development=True)
        await asyncio.wait_for(self.service._workers[self.group_id], 8)
        self.assert_new_assignments_finished(self.service.group(self.group_id))
        self.assertEqual([phase for phase, *_ in self.calls].count('discussion'), 2)
        planner = next(prompt for phase, _, _, prompt in self.calls if phase == 'planning')
        self.assertIn('这是本次明确的开工授权', planner)


    async def test_continue_original_plan_refreshes_source_and_retains_unmerged_changes(self):
        self.plan = {'action': 'resume', 'summary': 'Continue the original task'}
        group = await self.deliver('Continue the original task')
        self.assertEqual(group['status'], 'idle', group['reason'])
        developers = [member for phase, member, _, _ in self.calls if phase == 'developing']
        self.assertEqual(len(developers), 1)
        self.assertNotEqual(developers[0]['threadId'], 'old-worker')
        self.assertEqual((self.old_directory / 'old.txt').read_text(), 'unmerged work')
        self.assertEqual(group['retainedWorkspaces'][0]['workspace']['cwd'], str(self.old_directory))
        # The new snapshot is cleaned after integration, but the retained
        # original and its complete report remain available for inspection.
        self.assertTrue(any('恢复材料' in prompt for phase, _, _, prompt in self.calls if phase == 'developing'))
        self.assertTrue((self.root / 'old.txt').read_text().startswith('implemented by'))
        self.assertNotIn('retainedRuns', group)
        self.assertEqual((self.root / 'a.txt').read_text(), 'original')

    async def seed_completed_followup(self, *, pending_plan=False):
        group = self.service.group(self.group_id)
        followup = {'id': 'old-broadcast', 'text': 'Can we start the agreed implementation?',
                    'recipients': list(group['members']), 'status': 'pending' if pending_plan else 'completed'}
        if pending_plan:
            followup['phase'] = 'planning'
        group['run']['followup'] = followup
        for role, member in group['members'].items():
            group['run']['turns']['followup:old-broadcast:' + role] = {
                'id': 'saved-' + role, 'role': role, 'member': member, 'status': 'completed',
                'text': member['name'] + ' confirmed'}
        self.store.save(group)

    async def test_continue_recovers_old_completed_readonly_followup_without_repeating_replies(self):
        await self.seed_completed_followup()
        await self.service.resume(self.group_id)
        await asyncio.wait_for(self.service._workers[self.group_id], 8)
        self.assert_new_assignments_finished(self.service.group(self.group_id))
        self.assertNotIn('discussion', [phase for phase, *_ in self.calls])
        self.assertIn('用户已点击继续', self.calls[0][3])

    async def test_restored_planning_turn_is_read_before_development_without_redispatch(self):
        await self.seed_completed_followup(pending_plan=True)
        group = self.service.group(self.group_id)
        active = {'id': 'saved-plan', 'role': 'm1', 'member': group['members']['m1'], 'status': 'running'}
        group['activeTurns']['followup:old-broadcast:plan'] = active
        group['run']['turns']['followup:old-broadcast:plan'] = active.copy()
        self.native['member-m1'] = {'turns': [{'id': 'saved-plan', 'status': 'completed',
            'items': [{'type': 'agentMessage', 'text': json.dumps(self.plan)}]}]}
        self.store.save(group)
        await self.service.resume(self.group_id)
        await asyncio.wait_for(self.service._workers[self.group_id], 8)
        self.assert_new_assignments_finished(self.service.group(self.group_id))
        self.assertNotIn('discussion', [phase for phase, *_ in self.calls])
        self.assertNotIn('planning', [phase for phase, *_ in self.calls])

    async def test_invalid_plan_pauses_without_writes_and_can_retry_only_planning(self):
        correct = self.plan
        self.plan = {'action': 'develop', 'summary': 'Invalid external scope', 'tasks': [
            {'id': 'unsafe', 'member': 'm1', 'goal': 'Bad scope', 'files': ['../outside.txt'], 'dependsOn': []}]}
        group = await self.deliver()
        self.assertEqual(group['status'], 'paused')
        self.assertEqual(group['run']['jobs'], self.original_run['jobs'])
        self.assertEqual(group['run']['followup']['phase'], 'planning')
        self.assertEqual([phase for phase, *_ in self.calls], ['discussion'] * 3 + ['planning'])
        self.assertEqual((self.root / 'a.txt').read_text(), 'original')
        self.plan = correct
        await self.service.resume(self.group_id)
        await asyncio.wait_for(self.service._workers[self.group_id], 8)
        self.assert_new_assignments_finished(self.service.group(self.group_id))
        self.assertEqual([phase for phase, *_ in self.calls].count('discussion'), 3)
        self.assertEqual([phase for phase, *_ in self.calls].count('planning'), 2)

    async def test_directed_followup_cannot_resume_unaddressed_worker(self):
        self.plan = {'action': 'resume', 'summary': 'Must not resume an unaddressed member'}
        group = await self.deliver('@Claude 1 Implement b.txt')
        self.assertEqual(group['status'], 'paused')
        self.assertEqual(group['run']['jobs'], self.original_run['jobs'])
        self.assertEqual([phase for phase, *_ in self.calls], ['discussion', 'planning'])
        self.assertTrue(all(member['engine'] == 'claude-code' for _, member, _, _ in self.calls))
        self.assertEqual((self.root / 'b.txt').read_text(), 'original')
