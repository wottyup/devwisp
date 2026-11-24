from __future__ import annotations

import asyncio
import json
import sqlite3
import subprocess
import tempfile
import threading
import unittest
import uuid
from pathlib import Path
from unittest.mock import AsyncMock, patch

from devwisp.collaboration import CollaborationService, CollaborationStore
from devwisp.collaboration_plan import next_batch
from devwisp.collaboration_workflow import register_job
from devwisp import collaboration_workspace as workspace


def task(key, name, deps=()):
    return {'id': key, 'member': 'member', 'goal': 'Implement and verify ' + name,
            'files': [name], 'dependsOn': list(deps)}


class ExplicitSnapshotTests(unittest.TestCase):
    def test_ignored_accepted_artifact_is_available_to_the_next_task(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory)
            (source / '.gitignore').write_text('releases/\n')
            subprocess.run(['git', 'init', '-q', directory], check=True)
            (source / 'code.txt').write_text('source')
            (source / 'releases').mkdir()
            artifact = source / 'releases/test.apk'
            artifact.write_bytes(b'APK accepted from a previous task')
            (source / 'releases/unrelated.apk').write_bytes(b'Not assigned')
            context = workspace.prepare(directory, ['code.txt', 'releases/test.apk'])
            self.addCleanup(workspace.cleanup, context)
            copied = Path(context['cwd'])
            self.assertEqual((copied / 'releases/test.apk').read_bytes(), artifact.read_bytes())
            self.assertFalse((copied / 'releases/unrelated.apk').exists())
            (copied / 'code.txt').write_text('updated source')
            self.assertEqual(workspace.integrate(context, ['code.txt']), ['code.txt'])
            self.assertEqual(artifact.read_bytes(), b'APK accepted from a previous task')

    def test_blocked_member_does_not_reserve_an_independent_task_but_dependencies_and_files_still_wait(self):
        tasks = [task('blocked', 'a.txt'), task('independent', 'b.txt'),
                 task('dependent', 'c.txt', ['blocked']), task('overlap', 'a.txt')]
        self.assertEqual([entry['id'] for entry in next_batch(tasks, set(), {'blocked'})], ['independent'])


class BlockedProgressTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.source = Path(self.directory.name)
        for name in ['a.txt', 'b.txt', 'c.txt']:
            (self.source / name).write_text('original ' + name)
        self.db = sqlite3.connect(':memory:', isolation_level=None)
        self.addCleanup(self.db.close)
        self.store = CollaborationStore(self.db)
        self.native, self.calls, self.contexts = {}, [], []
        self.behavior = None
        self.service = CollaborationService(self.store, AsyncMock(side_effect=lambda *args: str(uuid.uuid4())),
                                            self.send, self.read, AsyncMock())
        group = self.service.create_group({'requestId': 'group', 'cwd': str(self.source), 'member': None})
        self.service.add_group_member(group['id'], 'member', {'engine': 'codex', 'threadId': 'main'})
        group = self.store.get('group')
        group.update(status='running', activeTurns={}, run={'version': 2, 'requestId': 'request',
                     'memberIds': ['member'], 'stage': 'developing', 'text': 'Implement the agreed tasks',
                     'turns': {}, 'jobs': {}, 'plan': {'action': 'develop', 'summary': 'Agreed work',
                                                   'tasks': [task('first', 'a.txt'), task('next', 'b.txt')]}})
        self.store.save(group)
        original = workspace.prepare

        def prepare(*args, **kwargs):
            context = original(*args, **kwargs)
            self.contexts.append(context)
            return context

        patcher = patch.object(workspace, 'prepare', side_effect=prepare)
        patcher.start()
        self.addCleanup(patcher.stop)

    async def asyncTearDown(self):
        await self.service.close()
        for context in self.contexts:
            if Path(context['root']).exists():
                workspace.cleanup(context)

    async def send(self, member, prompt, readonly):
        group = self.store.get('group')
        if readonly:
            text = 'All integrated work verified'
        else:
            key = next(key for key, job in group['run']['jobs'].items() if job['workspace']['cwd'] == member['groupCwd'])
            work = Path(member['groupCwd'])
            self.calls.append((key, work, prompt))
            text = self.behavior(key, work, prompt)
        native_id = str(uuid.uuid4())
        self.native[member['threadId']] = {'turns': [{'id': native_id, 'status': 'completed',
                                         'items': [{'type': 'agentMessage', 'text': text}]}]}
        return native_id

    async def read(self, member):
        return self.native[member['threadId']]

    async def run_group(self):
        self.service._launch('group')
        await asyncio.wait_for(self.service._workers['group'], 5)
        return self.store.get('group')

    async def test_same_member_finishes_independent_work_then_retries_once_with_the_new_source(self):
        def behave(key, work, prompt):
            if key == 'first' and (work / 'b.txt').read_text() != 'ready for testing':
                (work / 'a.txt').write_text('partial evidence')
                return 'Cannot verify: the testing entry from the next task is missing.'
            if key == 'first':
                self.assertEqual((work.parent / 'recovery/a.txt').read_text(), 'partial evidence')
                (work / 'a.txt').write_text('verified with testing entry')
            else:
                (work / 'b.txt').write_text('ready for testing')
            return 'Implemented and verified\n<devwisp:task-complete/>'

        self.behavior = behave
        group = await self.run_group()
        self.assertEqual(group['status'], 'idle', group['reason'])
        self.assertEqual([key for key, *_ in self.calls], ['first', 'next', 'first'])
        self.assertEqual((self.source / 'a.txt').read_text(), 'verified with testing entry')
        self.assertTrue(self.calls[0][1].exists(), 'unmerged evidence must remain recoverable')

    async def test_real_blocker_retries_at_most_once_and_reports_the_actual_missing_condition(self):
        def behave(key, work, prompt):
            if key == 'first':
                return 'Cannot test: no device is connected.'
            (work / 'b.txt').write_text('independent work complete')
            return 'Verified\n<devwisp:task-complete/>'

        self.behavior = behave
        group = await self.run_group()
        self.assertEqual(group['status'], 'paused')
        self.assertEqual([key for key, *_ in self.calls], ['first', 'next', 'first'])
        self.assertEqual(group['run']['jobs']['next']['status'], 'merged')
        self.assertEqual(group['run']['jobs']['first']['status'], 'blocked')
        self.assertIn('no device is connected', group['reason'])
        self.assertIn('first', group['reason'])

    async def test_no_progress_never_causes_an_automatic_retry_or_sends_a_true_dependency(self):
        group = self.store.get('group')
        group['run']['plan']['tasks'][1]['dependsOn'] = ['first']
        self.store.save(group)
        self.behavior = lambda *args: 'Cannot complete: missing a required credential.'
        stopped = await self.run_group()
        self.assertEqual([key for key, *_ in self.calls], ['first'])
        self.assertEqual(stopped['status'], 'paused')
        self.assertEqual((self.source / 'a.txt').read_text(), 'original a.txt')
        self.assertEqual((self.source / 'b.txt').read_text(), 'original b.txt')

    async def test_repeated_continue_uses_a_fresh_snapshot_and_keeps_already_merged_work(self):
        self.behavior = lambda key, work, prompt: 'Cannot complete: external dependency is unavailable.'
        group = await self.run_group()
        original_paths = {key: job['workspace']['cwd'] for key, job in group['run']['jobs'].items()}
        (self.source / 'c.txt').write_text('new source from outside this group')

        def complete(key, work, prompt):
            self.assertEqual((work / 'c.txt').read_text(), 'new source from outside this group')
            self.assertNotEqual(str(work), original_paths[key])
            (work / ('a.txt' if key == 'first' else 'b.txt')).write_text('verified')
            return 'Verified\n<devwisp:task-complete/>'

        self.behavior = complete
        await asyncio.gather(self.service.resume('group'), self.service.resume('group'))
        await asyncio.wait_for(self.service._workers['group'], 5)
        self.assertEqual(self.store.get('group')['status'], 'idle')
        self.assertEqual([key for key, *_ in self.calls], ['first', 'next', 'first', 'next'])
        self.assertTrue(all(Path(path).exists() for path in original_paths.values()))

    async def test_legacy_pending_snapshot_refreshes_accepted_artifacts_without_repeating_merged_tasks(self):
        subprocess.run(['git', 'init', '-q', str(self.source)], check=True)
        (self.source / '.gitignore').write_text('releases/\n')
        group = self.store.get('group')
        tasks = group['run']['plan']['tasks']
        tasks[0]['files'].append('releases/accepted.apk')
        tasks[1]['dependsOn'] = ['first']
        context = workspace.prepare(str(self.source), [name for task in tasks for name in task['files']])
        register_job(group, tasks[1], context)
        group['run']['jobs']['next'].pop('baseJobs')  # Snapshot created by an older server.
        group['run']['jobs']['first'] = {'status': 'merged', 'files': tasks[0]['files']}
        self.store.save(group)
        (self.source / 'a.txt').write_text('already integrated')
        (self.source / 'releases').mkdir()
        (self.source / 'releases/accepted.apk').write_bytes(b'accepted APK')

        def complete(key, work, prompt):
            self.assertEqual(key, 'next')
            self.assertNotEqual(str(work), context['cwd'])
            self.assertEqual((work / 'a.txt').read_text(), 'already integrated')
            self.assertEqual((work / 'releases/accepted.apk').read_bytes(), b'accepted APK')
            (work / 'b.txt').write_text('verified with the accepted artifact')
            return 'Verified\n<devwisp:task-complete/>'

        self.behavior = complete
        group = await self.run_group()
        self.assertEqual(group['status'], 'idle', group['reason'])
        self.assertEqual([key for key, *_ in self.calls], ['next'])
        self.assertEqual((self.source / 'a.txt').read_text(), 'already integrated')

    async def test_one_blocked_reply_does_not_discard_other_completed_replies_in_the_same_batch(self):
        group = self.store.get('group')
        group['members']['other'] = {'engine': 'codex', 'threadId': 'other-main', 'name': 'Codex 2'}
        group['run']['plan']['tasks'][1]['member'] = 'other'
        self.store.save(group)

        def complete(key, work, prompt):
            if key == 'first':
                return 'Cannot verify: the device is offline.'
            (work / 'b.txt').write_text('completed in parallel')
            return 'Verified\n<devwisp:task-complete/>'

        self.behavior = complete
        group = await self.run_group()
        self.assertEqual(group['status'], 'paused')
        self.assertEqual(group['run']['jobs']['next']['status'], 'merged')
        self.assertEqual((self.source / 'b.txt').read_text(), 'completed in parallel')
        self.assertEqual([key for key, *_ in self.calls].count('next'), 1)

    async def test_pausing_during_recovery_keeps_the_accepted_report_and_never_dispatches_a_retry(self):
        self.behavior = lambda *args: 'Cannot verify: external service is unavailable.'
        group = await self.run_group()
        original_job = group['run']['jobs']['first'].copy()
        original_record = group['run']['turns']['job:first'].copy()
        accepted_calls = len(self.calls)
        started, release = asyncio.Event(), threading.Event()
        loop = asyncio.get_running_loop()
        original = workspace.recovery_material

        def hold_recovery(*args):
            loop.call_soon_threadsafe(started.set)
            if not release.wait(5):
                raise TimeoutError('test did not release recovery copy')
            return original(*args)

        try:
            with patch.object(workspace, 'recovery_material', side_effect=hold_recovery):
                await self.service.resume('group')
                await asyncio.wait_for(started.wait(), 3)
                pausing = asyncio.create_task(self.service.pause('group'))

                async def paused():
                    while self.store.get('group')['status'] != 'paused':
                        await asyncio.sleep(0)

                await asyncio.wait_for(paused(), 3)
                release.set()
                await asyncio.wait_for(pausing, 3)
                await asyncio.wait_for(self.service._workers['group'], 3)
        finally:
            release.set()
        group = self.store.get('group')
        self.assertEqual(len(self.calls), accepted_calls)
        self.assertEqual(group['run']['turns']['job:first'], original_record)
        self.assertEqual(group['run']['jobs']['first']['workspace'], original_job['workspace'])
        self.assertEqual(group['run']['jobs']['first']['workerKey'], original_job['workerKey'])
        self.assertTrue(Path(original_job['workspace']['cwd']).exists())
        self.assertFalse(Path(self.contexts[-1]['root']).exists(), 'discarded fresh copy must be cleaned')
