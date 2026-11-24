from __future__ import annotations

import asyncio
import copy
import json
import sqlite3
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import AsyncMock, patch

from devwisp import collaboration_workspace as workspace
from devwisp.collaboration import CollaborationService, CollaborationStore
from devwisp.collaboration_groups import CollaborationError


def write(root, name, text='original'):
    target = root / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text)
    return target


def workbench_plan():
    return {'action': 'develop', 'summary': 'Fix group status', 'tasks': [
        {'id': 'docs', 'member': 'worker', 'goal': 'Document the change',
         'files': ['docs/GROUP_STATUS_WORKBENCH_DEVELOPMENT.md'], 'dependsOn': []},
        {'id': 'code', 'member': 'worker', 'goal': 'Fix the workbench',
         'files': ['src/components/CollaborationWorkBoard.tsx'], 'dependsOn': ['docs']},
        {'id': 'verify', 'member': 'worker', 'goal': 'Verify the workbench',
         'files': ['tests/browser/groupStatusWorkbench.mjs', 'package.json', 'CHANGELOG.md'], 'dependsOn': ['code']},
    ]}


class ProjectPathRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.project = self.root / 'devwisp'
        write(self.project, 'package.json', '{}')
        write(self.project, 'src/components/CollaborationWorkBoard.tsx')
        write(self.project, 'CHANGELOG.md')
        (self.root / 'docs').mkdir()
        write(self.root / 'unrelated', 'pyproject.toml', '')
        for index in range(12):
            write(self.root / 'unrelated', f'file-{index}.py')

    def test_unique_project_repairs_every_task_and_only_snapshots_that_project(self):
        plan = workbench_plan()
        original = copy.deepcopy(plan)
        corrected = workspace.normalize_plan_paths(str(self.root), plan)
        self.assertEqual(plan, original)
        self.assertEqual(corrected['tasks'][0]['files'], ['devwisp/docs/GROUP_STATUS_WORKBENCH_DEVELOPMENT.md'])
        self.assertEqual(corrected['tasks'][2]['files'], [
            'devwisp/tests/browser/groupStatusWorkbench.mjs', 'devwisp/package.json', 'devwisp/CHANGELOG.md'])
        self.assertEqual(workspace.normalize_plan_paths(str(self.root), corrected), corrected)
        allowed = [name for task in corrected['tasks'] for name in task['files']]
        progress = []
        with patch.object(workspace, 'MAX_FILES', 6):
            context = workspace.prepare(str(self.root), allowed, progress=progress.append)
        self.addCleanup(workspace.cleanup, context)
        worker = Path(context['cwd'])
        self.assertFalse((worker / 'unrelated').exists())
        self.assertEqual(progress[0]['projects'], ['devwisp'])
        write(worker, allowed[0], 'new documentation')
        write(worker, 'devwisp/src/components/CollaborationWorkBoard.tsx', 'fixed')
        changed = workspace.integrate(context, allowed)
        self.assertEqual(set(changed), {allowed[0], 'devwisp/src/components/CollaborationWorkBoard.tsx'})
        self.assertEqual((self.project / 'src/components/CollaborationWorkBoard.tsx').read_text(), 'fixed')
        self.assertFalse((self.root / 'src').exists())
        self.assertFalse((self.root / 'docs/GROUP_STATUS_WORKBENCH_DEVELOPMENT.md').exists())

    def test_ambiguous_projects_fail_before_any_snapshot_is_created(self):
        write(self.root / 'second', 'package.json', '{}')
        write(self.root / 'second', 'src/components/CollaborationWorkBoard.tsx')
        with patch.object(workspace.tempfile, 'mkdtemp') as create:
            with self.assertRaisesRegex(CollaborationError, '匹配多个项目'):
                workspace.normalize_plan_paths(str(self.root), workbench_plan())
        create.assert_not_called()

    def test_existing_root_files_are_never_silently_relocated(self):
        write(self.root, 'CHANGELOG.md', 'workspace changelog')
        with self.assertRaisesRegex(CollaborationError, '上层目录已有文件'):
            workspace.normalize_plan_paths(str(self.root), workbench_plan())
        self.assertEqual((self.root / 'CHANGELOG.md').read_text(), 'workspace changelog')

    def test_a_real_project_root_keeps_new_directories_even_when_a_child_has_matching_files(self):
        write(self.root, 'package.json', '{}')
        plan = workbench_plan()
        self.assertEqual(workspace.normalize_plan_paths(str(self.root), plan), plan)

    def test_directories_and_generic_manifests_alone_do_not_select_a_project(self):
        plan = workbench_plan()
        plan['tasks'][1]['files'] = ['src/components/brandNew.tsx']
        with self.assertRaisesRegex(CollaborationError, '没有已有文件'):
            workspace.normalize_plan_paths(str(self.root), plan)
        manifests = {**plan, 'tasks': [{**plan['tasks'][0], 'files': ['package.json']}]}
        self.assertEqual(workspace.normalize_plan_paths(str(self.root), manifests), manifests)

    def test_symlink_in_a_corrected_new_file_path_is_rejected(self):
        outside = self.root / 'outside-docs'
        outside.mkdir()
        (self.project / 'docs').symlink_to(outside, target_is_directory=True)
        with self.assertRaisesRegex(CollaborationError, '符号链接'):
            workspace.normalize_plan_paths(str(self.root), workbench_plan())
        self.assertEqual(list(outside.iterdir()), [])

    def test_invalid_plan_paths_still_fail_the_original_security_checks(self):
        for name in ['../outside', '.git/config', 'node_modules/package/index.js']:
            plan = workbench_plan()
            plan['tasks'][0]['files'] = [name]
            with self.subTest(name=name), self.assertRaises(CollaborationError):
                workspace.normalize_plan_paths(str(self.root), plan)


class StartupWorkflowRecoveryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.project = self.root / 'devwisp'
        write(self.project, 'package.json', '{}')
        write(self.project, 'src/components/CollaborationWorkBoard.tsx')
        write(self.project, 'CHANGELOG.md')
        write(self.root / 'unrelated', 'pyproject.toml', '')
        for index in range(12):
            write(self.root / 'unrelated', f'file-{index}.py')
        self.connection = sqlite3.connect(':memory:', isolation_level=None)
        self.addCleanup(self.connection.close)
        self.store = CollaborationStore(self.connection)
        self.native, self.phases, self.dispatched = {}, [], []
        self.service = CollaborationService(self.store, AsyncMock(side_effect=lambda *args: str(uuid.uuid4())),
                                            self.send, self.read, AsyncMock())
        self.group = self.service.create_group({'requestId': str(uuid.uuid4()), 'cwd': str(self.root), 'member': None})
        self.service.add_group_member(self.group['id'], 'worker', {'engine': 'codex', 'model': ''})

    async def asyncTearDown(self):
        await self.service.close()
        group = self.store.get(self.group['id'])
        for job in (group.get('run') or {}).get('jobs', {}).values():
            if Path(job['workspace']['root']).exists():
                workspace.cleanup(job['workspace'])

    async def send(self, member, prompt, readonly):
        group = self.store.get(self.group['id'])
        phase = group['run']['stage']
        self.phases.append(phase)
        if phase == 'planning':
            self.assertIn(str(self.root), prompt)
            self.assertIn('子项目路径前缀', prompt)
            text = json.dumps(workbench_plan())
        elif phase == 'developing':
            self.assertFalse(readonly)
            task = next(task for task in group['run']['plan']['tasks']
                        if group['run']['jobs'].get(task['id'], {}).get('status') == 'pending')
            self.dispatched.append(task['id'])
            worker = Path(member['groupCwd'])
            self.assertFalse((worker / 'unrelated').exists())
            if task['id'] != 'docs':
                self.assertEqual((worker / 'devwisp/docs/GROUP_STATUS_WORKBENCH_DEVELOPMENT.md').read_text(), 'changed docs')
            for name in task['files']:
                self.assertTrue(name.startswith('devwisp/'))
                write(worker, name, 'changed ' + task['id'])
            text = 'Implemented and checked\n<devwisp:task-complete/>'
        elif phase == 'reviewing':
            self.assertTrue(readonly)
            text = json.dumps({'status': 'passed', 'verificationSummary': 'Verified all integrated files', 'findings': []})
        elif phase == 'summarizing':
            self.assertTrue(readonly)
            text = 'Verified the integrated result'
        else:
            self.assertTrue(readonly)
            text = 'Implement the agreed repair'  # No optional internal start marker.
        turn_id = str(uuid.uuid4())
        self.native[member['threadId']] = {'turns': [{'id': turn_id, 'status': 'completed',
            'items': [{'type': 'agentMessage', 'text': text}]}]}
        return turn_id

    async def read(self, member):
        return self.native.get(member['threadId'], {'turns': []})

    async def finish_worker(self):
        await asyncio.wait_for(self.service._workers[self.group['id']], 10)
        return self.store.get(self.group['id'])

    async def test_unmarked_request_starts_and_integrates_corrected_work(self):
        with patch.object(workspace, 'MAX_FILES', 6):
            await self.service.group_message(self.group['id'], str(uuid.uuid4()), '修复群里的任务状态显示并验证')
            result = await self.finish_worker()
        self.assertEqual(result['status'], 'idle', result['reason'])
        self.assertEqual(self.dispatched, ['docs', 'code', 'verify'])
        self.assertEqual(self.phases[:5], ['discussion', 'planning', 'developing', 'developing', 'developing'])
        self.assertEqual(self.phases[-1], 'summarizing')
        self.assertFalse((self.root / 'src').exists())
        self.assertEqual((self.project / 'src/components/CollaborationWorkBoard.tsx').read_text(), 'changed code')

    async def test_persisted_preparation_failure_resumes_development_without_replanning(self):
        # Reproduce the stored 0/3 state from a legacy run that scanned the parent.
        with patch.object(workspace, 'normalize_plan_paths', side_effect=lambda _cwd, plan: plan), \
                patch.object(workspace, 'MAX_FILES', 6):
            await self.service.group_message(self.group['id'], str(uuid.uuid4()), '修复群里的任务状态显示并验证')
            paused = await self.finish_worker()
        self.assertEqual(paused['status'], 'paused')
        self.assertEqual(paused['run']['stage'], 'developing')
        self.assertEqual(paused['run']['jobs'], {})
        self.assertIn('文件过多', paused['reason'])
        self.assertEqual(self.dispatched, [])
        before = len(self.phases)
        with patch.object(workspace, 'MAX_FILES', 6):
            await self.service.resume(self.group['id'])
            result = await self.finish_worker()
        self.assertEqual(result['status'], 'idle', result['reason'])
        self.assertEqual(self.phases[before:before + 3], ['developing', 'developing', 'developing'])
        self.assertEqual(self.phases[-1], 'summarizing')

    async def test_paths_are_not_rewritten_after_a_job_has_started(self):
        from devwisp import collaboration_workflow as workflow
        group = self.store.get(self.group['id'])
        group.update(status='running', run={'stage': 'developing', 'plan': workbench_plan(),
            'jobs': {'docs': {'status': 'pending'}}, 'turns': {}})
        self.store.save(group)
        with patch.object(workspace, 'normalize_plan_paths') as normalize, \
                patch.object(workflow, 'prepare_job', new=AsyncMock(return_value=None)):
            await workflow.develop(self.service, self.group['id'])
        normalize.assert_not_called()
        group['run']['jobs'] = {}
        self.store.save(group)


if __name__ == '__main__':
    unittest.main()
