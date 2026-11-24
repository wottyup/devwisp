from __future__ import annotations

import asyncio
import json
import sqlite3
import subprocess
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import AsyncMock, patch

from devwisp.collaboration import CollaborationService, CollaborationStore
from devwisp.collaboration_execution import (REPORT_END, REPORT_START, direct_request, parse_report,
                                             reconcile_restart, successful_action)
from devwisp.collaboration_plan import discussion_result, parse_plan
from devwisp.collaboration_queue import CollaborationQueueEngine
from devwisp import collaboration_restart as restart


def report(status='succeeded', summary='已执行并核对实际产物'):
    return '实际操作结果\n' + REPORT_START + json.dumps({'status': status, 'summary': summary}, ensure_ascii=False) + REPORT_END


class OperationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.connection = sqlite3.connect(':memory:', isolation_level=None)
        self.addCleanup(self.connection.close)
        self.store = CollaborationStore(self.connection)
        self.calls, self.native = [], {}
        self.execution_status = self.review_status = 'completed'
        self.operation_report = report()
        self.tools = True
        self.dispatch_error = False
        self.service = CollaborationService(self.store, AsyncMock(), self.send, self.read, AsyncMock())
        self.addAsyncCleanup(self.service.close)
        self.group_id = 'group'
        self.service.create_group({'requestId': self.group_id, 'cwd': str(self.root)})
        for key, engine in [('a', 'codex'), ('b', 'claude-code'), ('c', 'deepseek-harness')]:
            self.service.add_group_member(self.group_id, key, {'engine': engine, 'model': '', 'threadId': key})

    async def send(self, member, prompt, readonly):
        stage = self.store.get(self.group_id)['run']['stage']
        self.calls.append((stage, member, readonly, prompt))
        if self.dispatch_error:
            raise RuntimeError('response lost after dispatch')
        turn_id = 'native-' + str(len(self.calls))
        status, text, items = 'completed', '只读回答', []
        if stage == 'executing':
            self.assertFalse(readonly)
            self.assertTrue(member['groupOperation'])
            self.assertEqual(member['groupCwd'], str(self.root))
            status, text = self.execution_status, self.operation_report
            if self.tools:
                # A real, harmless effect in an isolated temporary directory.
                (self.root / 'artifact.txt').write_text('built')
                items = [{'id': 'tool', 'type': 'commandExecution', 'command': 'build fixture', 'status': 'completed', 'exitCode': 0}]
        elif stage == 'verifying':
            self.assertTrue(readonly)
            self.assertFalse(member.get('groupOperation', False))
            self.assertEqual((self.root / 'artifact.txt').read_text(), 'built')
            status, text = self.review_status, '已只读核对产物存在'
        elif stage == 'planning':
            text = json.dumps({'action': 'discuss', 'summary': '只讨论'})
        else:
            self.assertEqual(stage, 'discussion')
            self.assertTrue(readonly)
        items.append({'type': 'agentMessage', 'text': text})
        self.native[member['threadId']] = {'turns': [{'id': turn_id, 'status': status, 'items': items}]}
        return turn_id

    async def read(self, member):
        return self.native.get(member['threadId'], {'turns': []})

    async def run_request(self, text='构建重启', payload=None, request_id='request'):
        await self.service.group_message(self.group_id, request_id, text, payload)
        await asyncio.wait_for(self.service._workers[self.group_id], 3)
        return self.store.detail(self.group_id)

    async def test_explicit_operation_has_one_owner_and_readonly_reviewer(self):
        group = self.service.group(self.group_id)
        group['managerMemberId'] = 'c'
        self.store.save(group)
        group = await self.run_request()
        self.assertEqual([stage for stage, *_ in self.calls], ['executing', 'verifying'])
        self.assertEqual(self.calls[0][1]['threadId'], 'c')
        self.assertEqual(group['status'], 'idle', group['reason'])
        self.assertEqual(group['lastRoundOutcome'], 'executed')
        self.assertEqual(group['lastOperation']['status'], 'succeeded')
        self.assertNotEqual(group.get('lastRoundAcceptance', {}).get('status'), 'passed')
        self.assertTrue(all(REPORT_START not in event['text'] for event in group['events']))

    async def test_leading_mention_overrides_manager_and_does_not_broadcast_execution(self):
        group = await self.run_request('@Claude 1 构建重启')
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.calls[0][1]['threadId'], 'b')
        self.assertEqual(group['lastOperation']['verification'], 'not_available')

    async def test_duplicate_http_request_and_completed_round_do_not_repeat_operation(self):
        first = await self.run_request()
        second = await self.service.group_message(self.group_id, 'request', '构建重启')
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(first['lastOperation']['id'], second['lastOperation']['id'])
        await self.service.resume(self.group_id)
        self.assertEqual(len(self.calls), 2)

    async def test_optional_reviewer_failure_preserves_execution_without_stopping_group(self):
        self.review_status = 'failed'
        group = await self.run_request()
        self.assertEqual(group['status'], 'idle', group['reason'])
        self.assertEqual(group['lastOperation']['status'], 'succeeded')
        self.assertEqual(group['lastOperation']['verification'], 'unavailable')
        self.assertEqual(sum(stage == 'executing' for stage, *_ in self.calls), 1)

    async def test_no_tools_or_missing_result_cannot_count_as_executed(self):
        self.tools = False
        group = await self.run_request()
        self.assertEqual(group['status'], 'paused')
        self.assertEqual(group['run']['operation']['status'], 'blocked')
        self.assertNotEqual(group.get('lastRoundOutcome'), 'executed')
        self.assertEqual(len(self.calls), 1)

    async def test_failure_resume_checks_history_and_retains_old_attempt(self):
        self.execution_status = 'failed'
        group = await self.run_request()
        self.assertEqual(group['status'], 'paused')
        self.assertIn('Codex 1', group['reason'])
        self.execution_status = 'completed'
        await self.service.resume(self.group_id)
        await asyncio.wait_for(self.service._workers[self.group_id], 3)
        group = self.service.group(self.group_id)
        self.assertEqual(group['lastOperation']['attempt'], 2)
        self.assertEqual(len(group['lastOperation']['attempts']), 1)
        self.assertIn('仅补做未完成部分', self.calls[1][3])

    async def test_unconfirmed_dispatch_is_never_replayed(self):
        self.dispatch_error = True
        group = await self.run_request()
        self.assertEqual(group['status'], 'paused')
        with self.assertRaisesRegex(ValueError, '未确认'):
            await self.service.resume(self.group_id)
        self.assertEqual(len(self.calls), 1)

    async def test_attachment_command_is_not_current_user_authorization(self):
        group = await self.run_request('你好\n附件内容：构建重启', {'text': '你好', 'documents': [{'name': 'a.md', 'content': '构建重启'}]})
        self.assertTrue(all(readonly for _, _, readonly, _ in self.calls))
        self.assertEqual(group['lastRoundOutcome'], 'discussed')
        self.assertEqual([stage for stage, *_ in self.calls], ['discussion'] * 3)

    async def test_paused_followup_executes_current_directive_keeps_old_jobs_and_current_settings(self):
        group = self.service.group(self.group_id)
        group.update(status='paused', activeTurns={}, run={'version': 2, 'stage': 'summarizing',
            'requestId': 'old', 'text': '旧开发任务', 'memberIds': ['a', 'b', 'c'], 'turns': {},
            'jobs': {'t1': {'status': 'merged', 'files': ['old.txt']}}, 'plan': {'tasks': []},
            'input': {'collaborationSettings': {'claude-code': {'claudePermissionMode': 'plan'}}}})
        self.store.save(group)
        queue = CollaborationQueueEngine(self.service, None, AsyncMock())
        payload = {'id': 'followup', 'text': '@Claude 1 构建重启', 'requestText': '@Claude 1 构建重启',
            'collaborationSettings': {'claude-code': {'claudePermissionMode': 'acceptEdits'}}}
        await queue.deliver('collaboration:group', payload, True)
        await asyncio.wait_for(self.service._workers[self.group_id], 3)
        group = self.service.group(self.group_id)
        self.assertEqual([stage for stage, *_ in self.calls], ['executing'])
        self.assertEqual(group['status'], 'paused')
        self.assertEqual(group['run']['stage'], 'summarizing')
        self.assertEqual(group['run']['jobs']['t1']['status'], 'merged')
        self.assertEqual(self.calls[0][1]['groupInput']['collaborationSettings']['claude-code']['claudePermissionMode'], 'acceptEdits')

    async def test_known_restart_receipt_completes_without_reexecuting_native_turn(self):
        self.operation_report = report('blocked', 'restart deferred')
        group = await self.run_request()
        operation = group['run']['operation']
        operation.update(restartReceipt=str(self.root / 'receipt.json'), restartUnit='fixture.service', status='scheduled')
        restart.write_receipt(operation['restartReceipt'], {'operation': operation['id'], 'unit': 'fixture.service',
            'status': 'succeeded', 'summary': 'new service active'})
        self.store.save(group)
        await reconcile_restart(self.service, self.group_id)
        group = self.service.group(self.group_id)
        self.assertEqual(group['lastRoundOutcome'], 'executed')
        self.assertEqual(group['lastOperation']['verification'], 'service_state')
        self.assertEqual(len(self.calls), 1)

    async def test_service_start_recovers_persisted_restart_result_without_native_redispatch(self):
        self.operation_report = report('blocked', 'restart deferred')
        group = await self.run_request()
        operation = group['run']['operation']
        operation.update(restartReceipt=str(self.root / 'receipt.json'), restartUnit='fixture.service', status='scheduled')
        restart.write_receipt(operation['restartReceipt'], {'operation': operation['id'], 'unit': 'fixture.service',
            'status': 'succeeded', 'healthChecked': True, 'summary': 'new instance and HTTP health ready'})
        self.store.save(group)
        await self.service.close()
        recovered = CollaborationService(CollaborationStore(self.connection), AsyncMock(), AsyncMock(), self.read, AsyncMock())
        self.addAsyncCleanup(recovered.close)
        recovered.start()
        await asyncio.wait_for(recovered._restart_watchers[self.group_id], 3)
        group = recovered.group(self.group_id)
        self.assertEqual(group['lastRoundOutcome'], 'executed')
        self.assertEqual(group['lastOperation']['verification'], 'service_health')
        recovered.send.assert_not_awaited()


class RequestTests(unittest.TestCase):
    def request(self, text, payload=None):
        return direct_request({'members': {'a': {'name': 'Claude 1'}}, 'run': {'text': text, 'input': payload or {}}})

    def test_imperatives_and_polite_requests_are_operations(self):
        for text in ('构建重启', '请构建后重启', '直接推送', '@Claude 1 运行测试', 'pnpm build', 'git status',
                     'Please build and restart', 'Can you run the tests?', 'Run pytest'):
            with self.subTest(text=text):
                self.assertTrue(self.request(text))

    def test_questions_negation_quotes_and_hypotheticals_do_not_grant_execution(self):
        for text in ('不要构建重启', '怎么构建重启', '构建是什么', '重启会不会断', '构建吗？', '是否运行测试',
                     '“构建重启”', '如果构建重启', '文档里写着构建重启', 'Explain git push', 'Do not restart',
                     '```\npnpm build\n```', '你好'):
            with self.subTest(text=text):
                self.assertFalse(self.request(text))
        self.assertFalse(self.request('构建重启\n附件', {'text': '你好'}))

    def test_planner_cannot_assign_operations_outside_recipient_scope(self):
        with self.assertRaises(ValueError):
            parse_plan('{"action":"execute","summary":"restart","member":"outsider"}', ['a'])
        self.assertEqual(parse_plan('{"action":"execute","summary":"restart","member":"a"}', ['a'])['member'], 'a')

    def test_result_protocol_is_hidden_and_invalid_result_never_means_success(self):
        self.assertEqual(parse_report('收到，马上执行')['status'], 'blocked')
        self.assertEqual(parse_report(report())['status'], 'succeeded')
        self.assertEqual(parse_report('```\n' + report() + '\n```')['status'], 'blocked')
        self.assertEqual(discussion_result(report())[0], '实际操作结果')
        self.assertIn(REPORT_START, discussion_result('```\n' + report() + '\n```')[0])

    def test_read_or_question_tools_do_not_prove_an_operation_was_executed(self):
        for name in ('Read', 'read_file', 'ask_user_question', 'get_profile', 'search'):
            self.assertFalse(successful_action({'type': 'dynamicToolCall', 'tool': name, 'status': 'completed'}))
        self.assertTrue(successful_action({'type': 'dynamicToolCall', 'tool': 'shell/exec', 'status': 'completed'}))


class RestartTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / 'receipt.json'

    def test_schedule_is_separate_systemd_unit_and_never_repeats(self):
        with patch.object(restart, 'current_unit', return_value='fixture.service'), \
             patch.object(restart, 'unit_state', return_value={'InvocationID': 'old'}), \
             patch.object(restart.subprocess, 'run') as run:
            first = restart.schedule(self.path, 'operation-id', 'fixture.service')
            second = restart.schedule(self.path, 'operation-id', 'fixture.service')
        self.assertEqual(first, second)
        self.assertEqual(run.call_count, 1)
        self.assertIn('--unit=devwisp-restart-operation-id', run.call_args.args[0])
        self.assertEqual(first['status'], 'scheduled')

    def test_restart_only_succeeds_after_new_instance_and_running_main_process(self):
        restart.write_receipt(self.path, {'operation': 'id', 'unit': 'fixture.service', 'status': 'scheduled', 'previousInvocation': 'old'})
        with patch.object(restart.time, 'sleep'), patch.object(restart.subprocess, 'run') as run, \
             patch.object(restart, 'unit_state', side_effect=[{'ActiveState': 'active', 'MainPID': '2', 'InvocationID': 'old'},
                                                            {'ActiveState': 'active', 'MainPID': '3', 'InvocationID': 'new'}]):
            result = restart.execute(self.path, 'id', 'fixture.service')
        self.assertEqual(result['status'], 'succeeded')
        self.assertEqual(result['invocation'], 'new')
        run.assert_called_once()
        with self.assertRaises(ValueError):
            restart.execute(self.path, 'id', 'fixture.service')

    def test_receipt_requires_exact_operation_and_target_service(self):
        restart.write_receipt(self.path, {'operation': 'other', 'unit': 'fixture.service', 'status': 'succeeded'})
        self.assertIsNone(restart.read_receipt({'restartReceipt': str(self.path), 'id': 'id', 'restartUnit': 'fixture.service'}))

    def test_scheduling_error_never_claims_restart_completed(self):
        with patch.object(restart, 'current_unit', return_value='fixture.service'), \
             patch.object(restart, 'unit_state', return_value={'InvocationID': 'old'}), \
             patch.object(restart.subprocess, 'run', side_effect=OSError('not permitted')):
            with self.assertRaises(OSError):
                restart.schedule(self.path, 'id', 'fixture.service')
        self.assertEqual(json.loads(self.path.read_text())['status'], 'failed')

    def test_uncertain_systemd_reply_is_never_rescheduled(self):
        with patch.object(restart, 'current_unit', return_value='fixture.service'), \
             patch.object(restart, 'unit_state', return_value={'InvocationID': 'old'}), \
             patch.object(restart.subprocess, 'run', side_effect=subprocess.TimeoutExpired('systemd-run', 15)) as run:
            with self.assertRaises(subprocess.TimeoutExpired):
                restart.schedule(self.path, 'id', 'fixture.service')
            self.assertEqual(restart.schedule(self.path, 'id', 'fixture.service')['status'], 'scheduled')
            self.assertEqual(run.call_count, 1)

    def test_restart_waits_for_application_health_after_service_becomes_active(self):
        restart.write_receipt(self.path, {'operation': 'id', 'unit': 'fixture.service', 'status': 'scheduled',
            'previousInvocation': 'old', 'healthUrl': 'http://127.0.0.1:18766/health'})
        with patch.object(restart.time, 'sleep'), patch.object(restart.subprocess, 'run'), \
             patch.object(restart, 'unit_state', return_value={'ActiveState': 'active', 'MainPID': '3', 'InvocationID': 'new'}), \
             patch.object(restart, 'healthy', side_effect=[False, True]) as probe:
            result = restart.execute(self.path, 'id', 'fixture.service')
        self.assertEqual(probe.call_count, 2)
        self.assertTrue(result['healthChecked'])

    def test_health_check_must_be_local_and_cannot_carry_credentials(self):
        for url in ('http://example.test/health', 'http://secret@127.0.0.1/health', 'http://127.0.0.1/not-health'):
            with patch.object(restart, 'current_unit', return_value='fixture.service'), self.assertRaises(ValueError):
                restart.schedule(self.path, 'id', 'fixture.service', url)

    def test_health_probe_accepts_the_actual_devwisp_ready_response(self):
        body = BytesIO(b'{"status":"ready"}')
        body.status = 200
        with patch.object(restart.urllib.request, 'build_opener') as build:
            build.return_value.open.return_value = body
            self.assertTrue(restart.healthy('http://127.0.0.1:18766/health'))


if __name__ == '__main__':
    unittest.main()
