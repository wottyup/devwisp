from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from devwisp.antigravity import AntigravityServer, CPU_ERROR, REPLY_STYLE_GUIDANCE, is_antigravity_thread_id
from devwisp.antigravity_acp import model_catalog
from devwisp.claude_code import ClaudeCodeError
from devwisp.codex_app_server import snapshot_workspace
from devwisp.permission_prompt import PermissionPromptBroker
from devwisp.local_usage import LocalUsageStore
from devwisp.shared_state import SharedQueueService, SharedStateStore


@unittest.skipUnless(os.name == 'posix', 'test peer uses an executable script')
class AntigravityTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.workspace = self.root / 'project'
        self.workspace.mkdir()
        cli = self.root / 'agy'
        fixture = Path(__file__).parent / 'fixtures/antigravity_acp.py'
        cli.write_text(f'#!{sys.executable}\n' + fixture.read_text())
        cli.chmod(0o755)
        self.events = []
        async def emit(event):
            self.events.append(event)
        self.server = AntigravityServer(self.workspace, self.root / 'history.sqlite3', emit, str(cli))
        self.broker = PermissionPromptBroker(self.root / 'permissions.sock', emit)
        self.server.enable_permission_prompt(self.broker)
        self.addAsyncCleanup(self.server.close)
        self.addAsyncCleanup(self.broker.close)

    def rpc(self):
        return [json.loads(line) for line in (self.root / 'rpc.jsonl').read_text().splitlines()]

    async def finish(self):
        await asyncio.wait_for(asyncio.gather(*tuple(self.server._tasks.values())), 5)

    async def turn(self, thread, command=None, **options):
        turn_id = await self.server.start_turn(thread['id'], json.dumps(command or {}), **options)
        await self.finish()
        return turn_id, (await self.server.read_thread(thread['id']))['turns'][-1]

    async def wait_for(self, condition):
        async def wait():
            while not condition():
                await asyncio.sleep(.01)
        await asyncio.wait_for(wait(), 5)

    async def test_discovers_native_models_and_caches_check_without_creating_repeat_sessions(self):
        state = await self.server.check()
        self.assertTrue(state['available'])
        self.assertTrue(state['authenticated'])
        self.assertEqual(state['version'], '1.5.16')
        self.assertEqual(state['models'][0]['model'], 'gemini-test')
        self.assertEqual(state['models'][0]['inputModalities'], ['text', 'image'])
        self.assertEqual(await self.server.check(), state)
        self.assertEqual(len([r for r in self.rpc() if r.get('method') == 'session/new']), 1)
        init = self.rpc()[0]
        self.assertEqual(init['params']['clientInfo']['name'], 'devwisp')
        self.assertFalse(init['params']['clientCapabilities']['terminal'])

    async def test_auth_failure_never_leaks_diagnostics_and_can_be_checked_after_login(self):
        (self.root / 'auth-error').touch()
        state = await self.server.check()
        self.assertTrue(state['available'])
        self.assertFalse(state['authenticated'])
        self.assertIn('登录', state['error'])
        self.assertNotIn('private', json.dumps(state))
        thread = await self.server.create_thread()
        with self.assertRaises(ClaudeCodeError):
            await self.server.start_turn(thread['id'], 'hello')
        self.assertEqual((await self.server.read_thread(thread['id']))['turns'], [])
        (self.root / 'auth-error').unlink()
        self.assertTrue((await self.server.check(force=True))['authenticated'])

    async def test_missing_cpu_instruction_has_actionable_status_before_creating_thread(self):
        (self.root / 'cpu-error').touch()
        state = await self.server.check()
        self.assertFalse(state['available'])
        self.assertEqual(state['error'], CPU_ERROR)
        with self.assertRaises(ClaudeCodeError):
            await self.server.create_thread()

    async def test_streaming_resume_file_changes_and_tool_history(self):
        thread = await self.server.create_thread()
        self.assertEqual(thread['engine'], 'antigravity')
        self.assertTrue(is_antigravity_thread_id(thread['id']))
        _, first = await self.turn(thread, {'writes': {'test.txt': 'hello\n'}}, model='gemini-test', effort='high')
        self.assertEqual(first['status'], 'completed')
        replies = [item['text'] for item in first['items'] if item['type'] == 'agentMessage']
        self.assertEqual(replies, ['Hello world'])
        self.assertEqual(len([i for i in first['items'] if i['type'] == 'commandExecution']), 1)
        self.assertEqual([i for i in first['items'] if i['type'] == 'commandExecution'][0]['status'], 'completed')
        self.assertEqual([i for i in first['items'] if i['type'] == 'fileChange'][0]['changes'][0]['path'], 'test.txt')
        _, second = await self.turn(thread)
        self.assertEqual([i['text'] for i in second['items'] if i['type'] == 'agentMessage'], ['Hello world'])
        calls = self.rpc()
        self.assertEqual(len([r for r in calls if r.get('method') == 'session/load']), 1)
        self.assertEqual(len([r for r in calls if r.get('method') == 'session/set_config_option']), 2)
        snapshot = await self.server.read_thread(thread['id'])
        self.assertEqual(len(snapshot['turns']), 2)

    async def test_reply_preferences_reach_new_and_resumed_sessions_without_rewriting_content(self):
        thread = await self.server.create_thread()
        image = self.workspace / 'example.png'
        image.write_bytes(b'\x89PNG\r\n\x1a\n')
        document = self.workspace / 'notes.txt'
        document.write_text('保留附件原文')
        replies = [
            '验证失败，请检查 styles.css 的 `.message-stream`。\n\n```css\n.message-stream { overflow: auto; }\n```\n'
            '[下载日志](./report.zip)',
            '{"file":"styles.css","selector":".message-stream","verified":false}',
        ]
        prompts = []
        for index, reply in enumerate(replies):
            prompt = json.dumps({'request': '请保留精确名称与代码' if index == 0 else '只返回指定 JSON', 'reply': reply}, ensure_ascii=False)
            prompts.append(prompt)
            await self.server.start_turn(thread['id'], prompt,
                **({'image_paths': [image], 'attachment_paths': [document]} if index == 0 else {}))
            await self.finish()
            turn = (await self.server.read_thread(thread['id']))['turns'][-1]
            self.assertEqual(turn['status'], 'completed', turn)
            self.assertEqual([item['text'] for item in turn['items'] if item['type'] == 'agentMessage'], [reply])
        calls = self.rpc()
        sent = [call['params']['prompt'] for call in calls if call.get('method') == 'session/prompt']
        self.assertEqual(len(sent), 2)
        for blocks, original in zip(sent, prompts):
            self.assertEqual(blocks[0], {'type': 'text', 'text': original})
            self.assertEqual(sum(block == {'type': 'text', 'text': REPLY_STYLE_GUIDANCE} for block in blocks), 1)
            self.assertTrue(any('ask_user_question' in block.get('text', '') for block in blocks[1:]))
        self.assertEqual([block['type'] for block in sent[0]], ['text', 'text', 'text', 'image', 'resource_link'])
        self.assertEqual(sent[0][-1]['uri'], document.resolve().as_uri())
        self.assertEqual(len([call for call in calls if call.get('method') == 'session/load']), 1)
        snapshot = await self.server.read_thread(thread['id'])
        displayed = [part['text'] for turn in snapshot['turns'] for item in turn['items']
                     if item['type'] == 'userMessage' for part in item['content'] if part['type'] == 'text']
        self.assertEqual(displayed, prompts)
        self.assertNotIn(REPLY_STYLE_GUIDANCE, json.dumps(snapshot, ensure_ascii=False))

    async def test_web_approval_really_unblocks_native_tool_and_grants_only_once(self):
        thread = await self.server.create_thread()
        await self.server.start_turn(thread['id'], json.dumps({'permission': True, 'writes': {'allowed.txt': 'ok'}}))
        await self.wait_for(lambda: self.broker.pending_requests())
        self.assertFalse((self.workspace / 'allowed.txt').exists())
        approval = self.broker.pending_requests()[0]
        self.assertEqual(approval['filePath'], 'test.txt')
        self.assertEqual(approval['command'], 'echo test')
        await self.broker.respond(approval['permissionId'], thread['id'], True)
        await self.finish()
        self.assertEqual((self.workspace / 'allowed.txt').read_text(), 'ok')
        decision = json.loads((self.root / 'decisions.jsonl').read_text())
        self.assertEqual(decision['result']['outcome'], {'outcome': 'selected', 'optionId': 'once'})
        self.assertEqual(self.broker.pending_requests(), [])

    async def test_live_diffs_thought_plan_and_late_tool_output_are_shared_and_durable(self):
        thread = await self.server.create_thread()
        (self.workspace/'test.txt').write_text('old\n')
        turn_id = await self.server.start_turn(thread['id'], json.dumps({'thought': True, 'lateOutput': True,
            'edits': [{'path': 'test.txt', 'oldText': 'old\n', 'newText': 'new\n'}], 'wait': True}))
        await self.wait_for(lambda: any(e.get('method') == 'item/fileChange/patchUpdated' for e in self.events))
        patch = next(e['params'] for e in self.events if e.get('method') == 'item/fileChange/patchUpdated')
        self.assertEqual(patch['itemId'], 'workspace-change-' + turn_id)
        self.assertIn('+new', patch['changes'][0]['diff'])
        live = (await self.server.read_thread(thread['id']))['turns'][-1]
        live_changes = [i for i in live['items'] if i['type'] == 'fileChange']
        self.assertEqual(len(live_changes), 1, 'reconnecting during an edit must recover its file summary')
        self.assertEqual(live_changes[0]['id'], patch['itemId'])
        self.assertTrue(any(e.get('method') == 'item/reasoning/textDelta' for e in self.events))
        self.assertTrue(any(e.get('method') == 'turn/plan/updated' for e in self.events))
        await self.wait_for(lambda: any(e.get('params', {}).get('item', {}).get('aggregatedOutput') == 'Final output' for e in self.events))
        await self.server.interrupt(thread['id'], turn_id)
        await self.finish()
        turn = (await self.server.read_thread(thread['id']))['turns'][-1]
        commands = [i for i in turn['items'] if i['type'] == 'commandExecution']
        self.assertEqual(len(commands), 1)
        self.assertEqual(commands[0]['aggregatedOutput'], 'Final output')
        changes = [i for i in turn['items'] if i['type'] == 'fileChange']
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]['id'], 'workspace-change-' + turn_id)

    async def test_native_edits_persist_without_a_workspace_baseline(self):
        thread = await self.server.create_thread()
        (self.workspace / 'test.txt').write_text('old\n')
        with patch('devwisp.claude_code.snapshot_workspace', side_effect=OSError('unavailable snapshot')):
            with self.assertLogs('devwisp.claude_code', level='WARNING'):
                turn_id, turn = await self.turn(thread, {'edits': [
                    {'path': 'test.txt', 'oldText': 'old\n', 'newText': 'new\n'},
                ]})
        self.assertEqual(turn['status'], 'completed')
        changes = [i for i in turn['items'] if i['type'] == 'fileChange']
        self.assertEqual(len(changes), 1, 'native edits must survive a failed directory snapshot')
        self.assertEqual(changes[0]['id'], 'workspace-change-' + turn_id)
        self.assertEqual(changes[0]['status'], 'completed')
        self.assertIn('-old\n+new\n', changes[0]['changes'][0]['diff'])
        reopened = AntigravityServer(self.workspace, self.server.database_path, self.server.emit, self.server.command)
        try:
            restored = (await reopened.read_thread(thread['id']))['turns'][-1]
            self.assertEqual([i for i in restored['items'] if i['type'] == 'fileChange'], changes)
        finally:
            await reopened.close()

    async def test_native_edits_survive_failed_final_scan_without_replaying_late_diffs(self):
        thread = await self.server.create_thread()
        (self.workspace / 'test.txt').write_text('old\n')
        baseline = snapshot_workspace(self.workspace)
        with patch('devwisp.claude_code.snapshot_workspace', side_effect=[baseline, OSError('final scan failed')]):
            with self.assertLogs('devwisp.claude_code', level='WARNING'):
                turn_id, turn = await self.turn(thread, {'edits': [
                    {'path': 'test.txt', 'oldText': 'old\n', 'newText': 'middle\n'},
                    {'path': 'test.txt', 'oldText': 'middle\n', 'newText': 'final\n'},
                ], 'lateEditOutput': True})
        changes = [i for i in turn['items'] if i['type'] == 'fileChange']
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]['status'], 'completed')
        self.assertIn('-old\n+final\n', changes[0]['changes'][0]['diff'])
        methods = [e.get('method') for e in self.events if e.get('params', {}).get('turnId') == turn_id
                   or e.get('params', {}).get('turn', {}).get('id') == turn_id]
        self.assertEqual(methods[-1], 'turn/completed')
        self.assertEqual(self.server._native_edits, {})

    async def test_path_only_success_is_retained_without_inventing_diffs_or_failed_edits(self):
        thread = await self.server.create_thread()
        with patch('devwisp.claude_code.snapshot_workspace', side_effect=OSError('unavailable snapshot')):
            with self.assertLogs('devwisp.claude_code', level='WARNING'):
                _, turn = await self.turn(thread, {'edits': [
                    {'path': 'written.txt', 'newText': 'saved', 'pathOnly': True},
                    {'path': 'denied.txt', 'newText': 'not saved', 'status': 'failed', 'pathOnly': True},
                ]})
        changes = [i for i in turn['items'] if i['type'] == 'fileChange']
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]['status'], 'completed')
        self.assertEqual(changes[0]['changes'], [{'path': 'written.txt', 'kind': 'update'}])
        self.assertFalse((self.workspace / 'denied.txt').exists())

    async def test_partial_workspace_capture_merges_native_and_command_changes_once(self):
        thread = await self.server.create_thread()
        external = self.root / 'outside.txt'
        paths = ['scanned.txt', 'unscanned.txt', 'command.txt', str(external)]
        for path in paths:
            (self.workspace / path).write_text('old\n')
        def partial_snapshot(*args, **kwargs):
            snapshot = snapshot_workspace(*args, **kwargs)
            snapshot.paths = snapshot.paths - {'unscanned.txt'}
            snapshot.text_files.pop('unscanned.txt', None)
            snapshot.metadata.pop('unscanned.txt', None)
            snapshot.complete = False
            return snapshot
        with patch('devwisp.claude_code.snapshot_workspace', side_effect=partial_snapshot):
            turn_id, turn = await self.turn(thread, {'edits': [
                {'path': path, 'oldText': 'old\n', 'newText': 'new\n'} for path in paths if path != 'command.txt'
            ], 'writes': {'command.txt': 'from command\n', 'scanned.txt': 'final command edit\n'}})
        changes = [i for i in turn['items'] if i['type'] == 'fileChange']
        self.assertEqual(len(changes), 1)
        entries = {entry['path']: entry for entry in changes[0]['changes']}
        self.assertEqual(set(entries), set(paths))
        self.assertIn('+final command edit', entries['scanned.txt']['diff'])
        self.assertIn('+from command', entries['command.txt']['diff'])
        self.assertIn('+new', entries['unscanned.txt']['diff'])
        self.assertIn('+new', entries[str(external)]['diff'])
        self.assertEqual(changes[0]['id'], 'workspace-change-' + turn_id)

    async def test_failed_noop_and_reverted_edits_do_not_leave_a_completed_file_card(self):
        thread = await self.server.create_thread()
        for path in ['failed.txt', 'reverted.txt', 'noop.txt']:
            (self.workspace / path).write_text('old\n')
        _, turn = await self.turn(thread, {'edits': [
            {'path': 'failed.txt', 'oldText': 'old\n', 'newText': 'not applied\n', 'status': 'failed'},
            {'path': 'noop.txt', 'oldText': 'old\n', 'newText': 'old\n'},
            {'path': 'reverted.txt', 'oldText': 'old\n', 'newText': 'temporary\n'},
        ], 'writes': {'reverted.txt': 'old\n'}})
        self.assertEqual((self.workspace / 'failed.txt').read_text(), 'old\n')
        self.assertEqual(turn['status'], 'completed')
        changes = [i for i in turn['items'] if i['type'] == 'fileChange']
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]['status'], 'completed')
        self.assertEqual(changes[0]['changes'], [])
        final = [e['params']['item'] for e in self.events if e.get('method') == 'item/completed'
                 and e.get('params', {}).get('item', {}).get('type') == 'fileChange']
        self.assertEqual(final, changes)

    async def test_stdio_question_blocks_for_valid_answer_and_records_user_bubble(self):
        thread = await self.server.create_thread()
        prompt = {'questions': [{'question': 'Choose a color', 'options': [{'label': 'Green'}, {'label': 'Blue'}]}]}
        await self.server.start_turn(thread['id'], json.dumps(prompt))
        await self.wait_for(lambda: self.server.questions.requests())
        request = self.server.questions.requests()[0]
        self.assertEqual(request['threadId'], thread['id'])
        self.assertFalse((self.root/'question-result.json').exists())
        with self.assertRaises(ClaudeCodeError):
            self.server.questions.respond(thread['id'], request['questionId'], {'answers': [{'id': '0', 'selected': ['Red']}]})
        self.server.questions.respond(thread['id'], request['questionId'], {'answers': [{'id': '0', 'selected': ['Green']}]})
        await self.finish()
        result = json.loads(json.loads((self.root/'question-result.json').read_text())['result']['content'][0]['text'])
        self.assertEqual(result['answers'][0]['selected'], ['Green'])
        history = await self.server.read_thread(thread['id'])
        self.assertIn('答：Green', json.dumps(history, ensure_ascii=False))
        self.assertTrue(any(e.get('type') == 'agent/question/resolved' for e in self.events))
        self.assertEqual(self.server.questions.requests(), [])

    async def test_stop_clears_real_stdio_question_and_question_cancel_is_not_permission(self):
        thread = await self.server.create_thread()
        prompt = {'questions': [{'question': 'Describe the change'}]}
        turn_id = await self.server.start_turn(thread['id'], json.dumps(prompt))
        await self.wait_for(lambda: self.server.questions.requests())
        await self.server.interrupt(thread['id'], turn_id)
        await self.finish()
        self.assertEqual(self.server.questions.requests(), [])
        self.assertEqual(self.server._processes, {})
        await self.server.start_turn(thread['id'], json.dumps(prompt))
        await self.wait_for(lambda: self.server.questions.requests())
        question = self.server.questions.requests()[0]
        self.server.questions.respond(thread['id'], question['questionId'], {'cancelled': True})
        await self.finish()
        result = json.loads(json.loads((self.root/'question-result.json').read_text())['result']['content'][0]['text'])
        self.assertEqual(result, {'cancelled': True})
        self.assertFalse(self.broker.pending_requests())

    async def test_workspace_can_change_before_native_session_but_never_discards_context(self):
        thread = await self.server.create_thread()
        target = self.root / 'another-project'
        target.mkdir()
        await self.server.set_workspace(thread['id'], target)
        await self.turn(thread)
        self.assertEqual((await self.server.set_workspace(thread['id'], target))['cwd'], str(target))
        with self.assertRaisesRegex(ClaudeCodeError, '新建对话'):
            await self.server.set_workspace(thread['id'], self.workspace)
        await self.turn(thread)
        loaded = [call for call in self.rpc() if call.get('method') == 'session/load']
        self.assertEqual(len(loaded), 1)
        self.assertEqual(loaded[0]['params']['cwd'], str(target))

    async def test_web_denial_prevents_tool_execution(self):
        thread = await self.server.create_thread()
        await self.server.start_turn(thread['id'], json.dumps({'permission': True, 'writes': {'denied.txt': 'bad'}}))
        await self.wait_for(lambda: self.broker.pending_requests())
        approval = self.broker.pending_requests()[0]
        await self.broker.respond(approval['permissionId'], thread['id'], False)
        await self.finish()
        self.assertFalse((self.workspace / 'denied.txt').exists())

    async def test_bypass_and_dontask_have_distinct_native_outcomes(self):
        thread = await self.server.create_thread()
        await self.turn(thread, {'permission': True, 'writes': {'allowed.txt': 'ok'}}, permission_mode='bypassPermissions')
        await self.turn(thread, {'permission': True, 'writes': {'denied.txt': 'bad'}}, permission_mode='dontAsk')
        self.assertTrue((self.workspace / 'allowed.txt').exists())
        self.assertFalse((self.workspace / 'denied.txt').exists())
        self.assertFalse(any(e.get('type') == 'claude/permission/request' for e in self.events))

    async def test_stop_during_approval_cleans_pending_requests(self):
        thread = await self.server.create_thread()
        turn_id = await self.server.start_turn(thread['id'], json.dumps({'permission': True}))
        await self.wait_for(lambda: self.broker.pending_requests())
        await self.server.interrupt(thread['id'], turn_id)
        await self.finish()
        self.assertEqual(self.broker.pending_requests(), [])
        self.assertEqual((await self.server.read_thread(thread['id']))['turns'][-1]['status'], 'interrupted')
        self.assertEqual(self.server._processes, {})

    async def test_live_history_does_not_duplicate_stream_and_stop_preserves_partial_reply(self):
        thread = await self.server.create_thread()
        turn_id = await self.server.start_turn(thread['id'], json.dumps({'wait': True}))
        await self.wait_for(lambda: self.server._live_replies.get(thread['id'], {}).get('text') == 'Hello ')
        current = (await self.server.read_thread(thread['id']))['turns'][-1]
        self.assertEqual([i['text'] for i in current['items'] if i['type'] == 'agentMessage'], ['Hello '])
        await self.server.interrupt(thread['id'], turn_id)
        await self.finish()
        current = (await self.server.read_thread(thread['id']))['turns'][-1]
        self.assertEqual(current['status'], 'interrupted')
        self.assertEqual([i['text'] for i in current['items'] if i['type'] == 'agentMessage'], ['Hello '])

    async def test_native_exit_and_context_limit_never_look_successful(self):
        thread = await self.server.create_thread()
        _, crashed = await self.turn(thread, {'crash': True})
        self.assertEqual(crashed['status'], 'failed')
        self.assertNotIn('private-credential', json.dumps(self.events))
        _, limited = await self.turn(thread, {'stopReason': 'max_tokens'})
        self.assertEqual(limited['status'], 'failed')
        self.assertEqual(self.server._tasks, {})

    async def test_invalid_model_and_unsupported_readonly_mode_never_send_prompt(self):
        thread = await self.server.create_thread()
        _, failed = await self.turn(thread, model='invented-model')
        self.assertEqual(failed['status'], 'failed')
        _, failed = await self.turn(thread, permission_mode='plan')
        self.assertEqual(failed['status'], 'failed')
        self.assertFalse(any(r.get('method') == 'session/prompt' for r in self.rpc()))

    async def test_queue_uses_antigravity_journal_for_resume_and_delete(self):
        thread = await self.server.create_thread()
        store = SharedStateStore(self.root / 'queue.sqlite3')
        self.addCleanup(store.close)
        queue = SharedQueueService(store, object(), None, antigravity=self.server)
        self.assertIs(queue._local_engine(thread['id']), self.server)
        await self.turn(thread)
        await self.server.delete_thread(thread['id'])
        self.assertEqual(self.server.list_threads(), [])
        self.assertEqual(self.server._connection.execute('SELECT COUNT(*) FROM antigravity_sessions').fetchone()[0], 0)

    def usage_store(self):
        store = LocalUsageStore(self.root / 'usage.sqlite3')
        self.server._usage_store = store
        self.addCleanup(store.close)
        return store

    async def test_prompt_usage_updates_shared_ledger_with_native_default_model(self):
        store = self.usage_store()
        published = []
        async def changed(engine, thread_id):
            published.append(store.query(engine=engine, thread_id=thread_id))
        store.on_change = changed
        thread = await self.server.create_thread()
        await self.turn(thread, {'usage': {'inputTokens': 125, 'outputTokens': 150,
            'cachedReadTokens': 800, 'cachedWriteTokens': 75, 'thoughtTokens': 70, 'totalTokens': 1150}})
        result = store.query(engine='antigravity', thread_id=thread['id'])
        self.assertEqual(result['totals']['totalTokens'], 1150)
        self.assertEqual(result['totals']['inputTokens'], 1000)
        self.assertEqual(result['totals']['outputTokens'], 150)
        self.assertEqual(result['totals']['cacheReadTokens'], 800)
        self.assertEqual(result['totals']['cacheWriteTokens'], 75)
        self.assertEqual(result['totals']['reasoningTokens'], 70)
        self.assertEqual(result['models'][0]['model'], 'gemini-test')
        self.assertEqual(result['turns'][0]['samples'], 1)
        self.assertEqual(published[-1]['totals']['totalTokens'], 1150)
        self.assertEqual(published[-1]['totals']['activeTurns'], 0)

    async def test_usage_sums_prompts_on_resume_without_counting_context_or_replay(self):
        store = self.usage_store()
        thread = await self.server.create_thread()
        await self.turn(thread, {'contextUsed': [100000, 100000],
            'usage': {'inputTokens': 120, 'outputTokens': 20}}, model='gemini-test')
        await self.turn(thread, {'contextUsed': [90000, 90000],
            'usage': {'inputTokens': 200, 'outputTokens': 30}}, model='gemini-test')
        result = store.query(engine='antigravity', thread_id=thread['id'])
        self.assertEqual(result['totals']['turns'], 2)
        self.assertEqual(result['totals']['reportedTurns'], 2)
        self.assertEqual(result['totals']['totalTokens'], 370)
        self.assertEqual([turn['samples'] for turn in result['turns']], [1, 1])
        self.assertEqual(len([rpc for rpc in self.rpc() if rpc.get('method') == 'session/load']), 1)
        store.close()
        store = LocalUsageStore(self.root / 'usage.sqlite3')
        try:
            self.assertEqual(store.query()['totals']['totalTokens'], 370)
        finally:
            store.close()

    async def test_missing_invalid_and_context_only_usage_remain_unknown(self):
        store = self.usage_store()
        thread = await self.server.create_thread()
        for raw in [None, {}, [], {'inputTokens': 0, 'outputTokens': 0},
                    {'inputTokens': True, 'outputTokens': -2, 'totalTokens': 2**60}]:
            _, turn = await self.turn(thread, {'contextUsed': [90000], 'usage': raw})
            self.assertEqual(turn['status'], 'completed')
        result = store.query(engine='antigravity', thread_id=thread['id'])
        self.assertIsNone(result['totals']['totalTokens'])
        self.assertEqual(result['totals']['missingTurns'], 5)
        self.assertFalse(result['models'])

    async def test_reported_usage_survives_early_end_and_accounting_failure_does_not_break_reply(self):
        store = self.usage_store()
        thread = await self.server.create_thread()
        _, turn = await self.turn(thread, {'stopReason': 'max_tokens',
            'usage': {'inputTokens': 10, 'outputTokens': 2}})
        self.assertEqual(turn['status'], 'failed')
        self.assertEqual(store.query()['totals']['totalTokens'], 12)
        _, turn = await self.turn(thread, {'stopReason': 'cancelled',
            'usage': {'inputTokens': 3, 'outputTokens': 1}})
        self.assertEqual(turn['status'], 'interrupted')
        self.assertEqual(store.query()['totals']['totalTokens'], 16)
        with patch.object(store, 'record', side_effect=OSError('fixture')), self.assertLogs('devwisp.local_usage', level='ERROR'):
            _, turn = await self.turn(thread, {'usage': {'inputTokens': 8, 'outputTokens': 1}})
        self.assertEqual(turn['status'], 'completed')
        self.assertEqual(store.query()['totals']['totalTokens'], 16)

    def test_grouped_models_preserve_native_values_and_do_not_invent_usage(self):
        models = model_catalog([{'id': 'model', 'category': 'model', 'currentValue': 'native-id',
            'options': [{'group': 'Google', 'options': [{'value': 'native-id', 'name': 'Gemini'}]}]}], images=False)
        self.assertEqual(models[0]['model'], 'native-id')
        self.assertEqual(models[0]['supportedReasoningEfforts'], [])
        self.assertEqual(models[0]['inputModalities'], ['text'])
        self.assertFalse(is_antigravity_thread_id('antigravity:not-a-uuid'))


class AntigravityApiTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        from devwisp.app import create_app
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = Path(self.directory.name)
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(root / 'auth.json'),
                                     'DEVWISP_STATE_FILE': str(root / 'state.sqlite3')}):
            self.app = create_app(root)
        self.app.state.auth.accepts = lambda token: token == 'fixture-token'
        self.engine = self.app.state.antigravity
        self.engine._readiness = {'available': True, 'authenticated': True, 'models': []}
        self.app.state.codex.list_threads = AsyncMock(return_value=[])
        self.addCleanup(self.app.state.shared_state.close)
        self.addCleanup(self.app.state.local_usage.close)
        self.app.state.claude_code.schedule_native_refresh = lambda: None
        for engine in (self.app.state.claude_code, self.app.state.deepseek, self.engine):
            self.addAsyncCleanup(engine.close)

    async def test_quota_is_authenticated_read_only_and_refresh_is_explicit(self):
        from api_fixture import request
        self.engine.quota.get = AsyncMock(return_value={'status': 'ok', 'groups': []})
        for method, path in [('GET', '/api/v1/antigravity/quota'), ('POST', '/api/v1/antigravity/quota/refresh')]:
            code, _ = await request(self.app, method, path, authorized=False)
            self.assertEqual(code, 401)
        self.engine.quota.get.assert_not_awaited()
        code, _ = await request(self.app, 'GET', '/api/v1/antigravity/quota')
        self.assertEqual(code, 200)
        self.engine.quota.get.assert_awaited_with()
        code, _ = await request(self.app, 'POST', '/api/v1/antigravity/quota/refresh')
        self.assertEqual(code, 200)
        self.engine.quota.get.assert_awaited_with(force=True)

    async def test_shared_question_recovery_auth_validation_and_thread_ownership(self):
        import threading
        from api_fixture import request
        thread = await self.engine.create_thread()
        task = asyncio.create_task(self.engine.questions.ask(thread['id'], 'test-turn',
            [{'id': '0', 'question': 'Color?', 'options': [{'label': 'Green'}]}], threading.Event()))
        try:
            await asyncio.sleep(0)
            code, _ = await request(self.app, 'GET', '/api/v1/questions', authorized=False)
            self.assertEqual(code, 401)
            code, data = await request(self.app, 'GET', '/api/v1/questions')
            self.assertEqual(code, 200)
            question = data['requests'][0]
            path = f"/api/v1/questions/{thread['id']}/{question['questionId']}"
            body = {'answers': [{'id': '0', 'selected': ['Green']}]}
            code, _ = await request(self.app, 'POST', path, body, authorized=False)
            self.assertEqual(code, 401)
            code, _ = await request(self.app, 'POST', path.replace(thread['id'], 'antigravity:00000000-0000-0000-0000-000000000001'), body)
            self.assertEqual(code, 409)
            code, _ = await request(self.app, 'POST', path, {'answers': []})
            self.assertEqual(code, 409)
            self.assertFalse(task.done())
            code, data = await request(self.app, 'POST', path, body)
            self.assertEqual((code, data['answered']), (200, True))
            self.assertEqual(await asyncio.wait_for(task, 2), body)
            code, _ = await request(self.app, 'POST', path, body)
            self.assertEqual(code, 409)
        finally:
            task.cancel();await asyncio.gather(task, return_exceptions=True)

    async def test_authenticated_status_and_fourth_engine_lifecycle_are_routed_locally(self):
        from api_fixture import request
        self.engine.check = AsyncMock(return_value=self.engine._readiness)
        code, _ = await request(self.app, 'GET', '/api/v1/antigravity/status', authorized=False)
        self.assertEqual(code, 401)
        self.engine.check.assert_not_awaited()
        code, status = await request(self.app, 'GET', '/api/v1/antigravity/status')
        self.assertEqual(code, 200)
        self.assertTrue(status['authenticated'])
        code, _ = await request(self.app, 'POST', '/api/v1/antigravity/check')
        self.assertEqual(code, 200)
        self.engine.check.assert_awaited_with(force=True)
        code, thread = await request(self.app, 'POST', '/api/v1/codex/threads', {'engine': 'antigravity'})
        self.assertEqual(code, 201, thread)
        thread_id = thread['id']
        self.assertEqual(thread['engine'], 'antigravity')
        code, threads = await request(self.app, 'GET', '/api/v1/codex/threads')
        self.assertEqual(code, 200)
        self.assertIn(thread_id, [t['id'] for t in threads])
        code, history = await request(self.app, 'GET', f'/api/v1/codex/threads/{thread_id}')
        self.assertEqual(code, 200)
        self.assertEqual(history['turns'], [])
        self.engine.start_turn = AsyncMock(return_value='turn-id')
        code, body = await request(self.app, 'POST', f'/api/v1/codex/threads/{thread_id}/turns', {
            'prompt': 'hello', 'model': 'native-model', 'effort': 'high', 'approval_policy': 'never'})
        self.assertEqual(code, 200, body)
        kwargs = self.engine.start_turn.await_args.kwargs
        self.assertEqual(kwargs['model'], 'native-model')
        self.assertEqual(kwargs['effort'], 'high')
        self.assertEqual(kwargs['permission_mode'], 'bypassPermissions')
        self.assertNotIn('deepseek_permission_mode', kwargs)
        code, _ = await request(self.app, 'DELETE', f'/api/v1/codex/threads/{thread_id}')
        self.assertEqual(code, 200)
        self.assertEqual(self.engine.list_threads(), [])
