from __future__ import annotations

import asyncio
import json
import shutil
import sqlite3
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import AsyncMock, patch

from devwisp.collaboration import CollaborationService, CollaborationStore
from devwisp import collaboration_workspace as workspace


class IntegrationRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.source = Path(self.directory.name)
        self.base = ''.join(f'line {n}\n' for n in range(12))
        (self.source / 'a.txt').write_text(self.base)
        (self.source / 'b.txt').write_text('original b\n')
        self.context = workspace.prepare(str(self.source), ['a.txt', 'b.txt'])
        self.addCleanup(workspace.cleanup, self.context)
        self.work = Path(self.context['cwd'])

    def test_nonoverlapping_text_changes_merge_once_and_preserve_source_permissions(self):
        (self.work / 'a.txt').write_text(self.base.replace('line 1\n', 'worker line\n'))
        external = self.base.replace('line 10\n', 'external line\n')
        (self.source / 'a.txt').write_text(external)
        (self.source / 'a.txt').chmod(0o600)
        self.assertEqual(workspace.integrate(self.context, ['a.txt']), ['a.txt'])
        expected = external.replace('line 1\n', 'worker line\n')
        self.assertEqual((self.source / 'a.txt').read_text(), expected)
        self.assertEqual((self.source / 'a.txt').stat().st_mode & 0o777, 0o600)
        self.assertEqual(workspace.integrate(self.context, ['a.txt']), ['a.txt'])
        self.assertEqual((self.source / 'a.txt').read_text(), expected)

    def test_overlapping_conflicts_preserve_both_versions_and_prevent_all_writes(self):
        (self.work / 'a.txt').write_text(self.base.replace('line 1\n', 'worker line\n'))
        external = self.base.replace('line 1\n', 'external line\n')
        (self.source / 'a.txt').write_text(external)
        (self.work / 'b.txt').write_text('worker b\n')
        with self.assertRaises(workspace.IntegrationConflict) as caught:
            workspace.integrate(self.context, ['a.txt', 'b.txt'])
        self.assertEqual(caught.exception.files, ['a.txt'])
        self.assertEqual((self.source / 'a.txt').read_text(), external)
        self.assertEqual((self.source / 'b.txt').read_text(), 'original b\n')
        self.assertIn('worker line', (self.work / 'a.txt').read_text())

    def test_old_snapshots_without_base_are_not_guessed_or_overwritten(self):
        shutil.rmtree(Path(self.context['root']) / 'base')
        (self.work / 'a.txt').write_text('worker\n')
        (self.source / 'a.txt').write_text('external\n')
        with self.assertRaises(workspace.IntegrationConflict):
            workspace.integrate(self.context, ['a.txt'])
        self.assertEqual((self.source / 'a.txt').read_text(), 'external\n')

    def test_untrusted_base_copy_cannot_enable_a_merge(self):
        (Path(self.context['root']) / 'base/a.txt').write_text('forged base\n')
        (self.work / 'a.txt').write_text('worker\n')
        (self.source / 'a.txt').write_text('external\n')
        with self.assertRaises(workspace.IntegrationConflict):
            workspace.integrate(self.context, ['a.txt'])
        self.assertEqual((self.source / 'a.txt').read_text(), 'external\n')

    def test_partial_failure_rolls_back_to_the_latest_external_version(self):
        (self.work / 'a.txt').write_text(self.base.replace('line 1\n', 'worker line\n'))
        external = self.base.replace('line 10\n', 'external line\n')
        (self.source / 'a.txt').write_text(external)
        (self.work / 'b.txt').write_text('worker b\n')
        original = workspace.replace_file

        def fail_second(target, value):
            if target == self.source / 'b.txt':
                raise OSError('disk failure')
            return original(target, value)

        with patch.object(workspace, 'replace_file', side_effect=fail_second):
            with self.assertRaisesRegex(OSError, 'disk failure'):
                workspace.integrate(self.context, ['a.txt', 'b.txt'])
        self.assertEqual((self.source / 'a.txt').read_text(), external)
        self.assertEqual((self.source / 'b.txt').read_text(), 'original b\n')
        workspace.integrate(self.context, ['a.txt', 'b.txt'])
        self.assertIn('external line', (self.source / 'a.txt').read_text())
        self.assertIn('worker line', (self.source / 'a.txt').read_text())

    def test_binary_and_deletion_conflicts_never_get_text_merged(self):
        (self.work / 'a.txt').write_bytes(b'worker\x00binary')
        (self.source / 'a.txt').write_bytes(b'external\x00binary')
        with self.assertRaises(workspace.IntegrationConflict):
            workspace.integrate(self.context, ['a.txt'])
        self.assertEqual((self.source / 'a.txt').read_bytes(), b'external\x00binary')
        (self.work / 'a.txt').unlink()
        with self.assertRaises(workspace.IntegrationConflict):
            workspace.integrate(self.context, ['a.txt'])
        self.assertTrue((self.source / 'a.txt').exists())

    def test_source_change_during_writes_is_not_clobbered_by_rollback(self):
        (self.work / 'a.txt').write_text(self.base.replace('line 1\n', 'worker line\n'))
        (self.work / 'b.txt').write_text('worker b\n')
        original = workspace.replace_file

        def race(target, value):
            result = original(target, value)
            if target == self.source / 'a.txt':
                (self.source / 'b.txt').write_text('late external b\n')
            return result

        with patch.object(workspace, 'replace_file', side_effect=race):
            with self.assertRaises(workspace.IntegrationConflict):
                workspace.integrate(self.context, ['a.txt', 'b.txt'])
        self.assertEqual((self.source / 'b.txt').read_text(), 'late external b\n')
        self.assertEqual((self.source / 'a.txt').read_text(), self.base)


class WorkflowConflictRecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.source = Path(self.directory.name)
        (self.source / 'a.txt').write_text('base\n')
        (self.source / 'b.txt').write_text('original b\n')
        self.connection = sqlite3.connect(':memory:', isolation_level=None)
        self.addCleanup(self.connection.close)
        self.store = CollaborationStore(self.connection)
        self.service = CollaborationService(self.store, AsyncMock(side_effect=lambda *args: str(uuid.uuid4())),
                                            self.send, self.read, AsyncMock())
        self.addAsyncCleanup(self.service.close)
        self.group = self.service.create_group({'requestId': str(uuid.uuid4()), 'cwd': str(self.source), 'member': None})
        for member in ['m1', 'm2']:
            self.service.add_group_member(self.group['id'], member, {'engine': 'codex', 'model': ''})
        self.native = {}
        self.development = []
        self.recovery_complete = True
        self.old_workspaces = []
        self.plan = {'action': 'develop', 'summary': 'First fix then dependent work', 'tasks': [
            {'id': 'first', 'member': 'm1', 'goal': 'Change a and verify', 'files': ['a.txt'], 'dependsOn': []},
            {'id': 'next', 'member': 'm2', 'goal': 'Use integrated a', 'files': ['b.txt'], 'dependsOn': ['first']},
        ]}

    async def asyncTearDown(self):
        await self.service.close()
        group = self.store.get(self.group['id'])
        contexts = [job['workspace'] for job in (group.get('run') or {}).get('jobs', {}).values()]
        for context in [*contexts, *self.old_workspaces]:
            if Path(context['root']).exists():
                workspace.cleanup(context)

    async def send(self, member, prompt, readonly):
        group = self.store.get(self.group['id'])
        stage = group['run']['stage']
        if stage == 'planning':
            text = json.dumps(self.plan)
        elif stage == 'developing':
            job_id = next(key for key, job in group['run']['jobs'].items()
                          if job['workspace']['cwd'] == member['groupCwd'])
            self.development.append((job_id, member['groupCwd']))
            target = Path(member['groupCwd'])
            job = group['run']['jobs'][job_id]
            if job_id == 'first' and len([key for key, _ in self.development if key == 'first']) == 1:
                self.old_workspaces.append(job['workspace'])
                # Emulate the older retained workspace format from the screenshot.
                shutil.rmtree(Path(job['workspace']['root']) / 'base', ignore_errors=True)
                (target / 'a.txt').write_text('worker result\n')
                (self.source / 'a.txt').write_text('external result\n')
            elif job_id == 'first':
                self.assertEqual((target / 'a.txt').read_text(), 'external result\n')
                self.assertIn('恢复材料', prompt)
                recovery = Path(job['workspace']['root']) / 'recovery/a.txt'
                self.assertEqual(recovery.read_text(), 'worker result\n')
                (target / 'a.txt').write_text('external result\nworker result adapted\n')
            else:
                self.assertEqual((target / 'a.txt').read_text(), 'external result\nworker result adapted\n')
                (target / 'b.txt').write_text('dependent complete\n')
            complete = self.recovery_complete or len(self.development) == 1
            text = 'Implemented and verified' + ('\n<devwisp:task-complete/>' if complete else '')
        elif stage == 'summarizing':
            text = 'All dependent tasks verified'
        else:
            text = 'Discuss and implement\n<devwisp:develop/>'
        turn_id = str(uuid.uuid4())
        self.native[member['threadId']] = {'turns': [{'id': turn_id, 'status': 'completed',
                                                   'items': [{'type': 'agentMessage', 'text': text}]}]}
        return turn_id

    async def read(self, member):
        return self.native[member['threadId']]

    async def start(self):
        await self.service.group_message(self.group['id'], str(uuid.uuid4()), 'Implement and verify the two tasks')
        await asyncio.wait_for(self.service._workers[self.group['id']], 8)
        return self.store.get(self.group['id'])

    async def test_continue_recovers_legacy_merging_job_then_runs_the_dependent_member(self):
        # Recreate a persisted pause from versions without automatic repair.
        with patch('devwisp.collaboration_recovery.MAX_INTEGRATION_RECOVERIES', 0):
            paused = await self.start()
        self.assertEqual(paused['status'], 'paused')
        self.assertEqual([key for key, _ in self.development], ['first'])
        self.assertTrue(Path(self.old_workspaces[0]['cwd']).exists())
        paused['run']['jobs']['first']['status'] = 'merging'
        self.store.save(paused)
        await asyncio.gather(self.service.resume(paused['id']), self.service.resume(paused['id']))
        await asyncio.wait_for(self.service._workers[paused['id']], 8)
        finished = self.store.get(paused['id'])
        self.assertEqual(finished['status'], 'idle', finished['reason'])
        self.assertEqual([key for key, _ in self.development], ['first', 'first', 'next'])
        self.assertNotEqual(self.development[0][1], self.development[1][1])
        self.assertEqual((self.source / 'b.txt').read_text(), 'dependent complete\n')
        self.assertTrue(Path(self.old_workspaces[0]['cwd']).exists())
        self.assertIn('worker result', (Path(self.old_workspaces[0]['cwd']) / 'a.txt').read_text())
        self.assertTrue(finished.get('retainedWorkspaces'))

    async def test_unverified_recovery_never_runs_dependencies_or_overwrites_external_work(self):
        with patch('devwisp.collaboration_recovery.MAX_INTEGRATION_RECOVERIES', 0):
            paused = await self.start()
        self.recovery_complete = False
        await self.service.resume(paused['id'])
        await asyncio.wait_for(self.service._workers[paused['id']], 8)
        stopped = self.store.get(paused['id'])
        self.assertEqual(stopped['status'], 'paused')
        self.assertEqual([key for key, _ in self.development], ['first', 'first'])
        self.assertEqual((self.source / 'a.txt').read_text(), 'external result\n')
        self.assertEqual((self.source / 'b.txt').read_text(), 'original b\n')
        self.assertTrue(Path(self.old_workspaces[0]['cwd']).exists())
