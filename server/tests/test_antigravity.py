from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from devwisp.antigravity import AntigravityServer, CPU_ERROR, is_antigravity_thread_id
from devwisp.antigravity_acp import model_catalog
from devwisp.claude_code import ClaudeCodeError
from devwisp.permission_prompt import PermissionPromptBroker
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
        self.assertEqual(len([i for i in first['items'] if i['type'] == 'mcpToolCall']), 1)
        self.assertEqual([i for i in first['items'] if i['type'] == 'mcpToolCall'][0]['status'], 'completed')
        self.assertEqual([i for i in first['items'] if i['type'] == 'fileChange'][0]['changes'][0]['path'], 'test.txt')
        _, second = await self.turn(thread)
        self.assertEqual([i['text'] for i in second['items'] if i['type'] == 'agentMessage'], ['Hello world'])
        calls = self.rpc()
        self.assertEqual(len([r for r in calls if r.get('method') == 'session/load']), 1)
        self.assertEqual(len([r for r in calls if r.get('method') == 'session/set_config_option']), 2)
        snapshot = await self.server.read_thread(thread['id'])
        self.assertEqual(len(snapshot['turns']), 2)

    async def test_web_approval_really_unblocks_native_tool_and_grants_only_once(self):
        thread = await self.server.create_thread()
        await self.server.start_turn(thread['id'], json.dumps({'permission': True, 'writes': {'allowed.txt': 'ok'}}))
        await self.wait_for(lambda: self.broker.pending_requests())
        self.assertFalse((self.workspace / 'allowed.txt').exists())
        approval = self.broker.pending_requests()[0]
        await self.broker.respond(approval['permissionId'], thread['id'], True)
        await self.finish()
        self.assertEqual((self.workspace / 'allowed.txt').read_text(), 'ok')
        decision = json.loads((self.root / 'decisions.jsonl').read_text())
        self.assertEqual(decision['result']['outcome'], {'outcome': 'selected', 'optionId': 'once'})
        self.assertEqual(self.broker.pending_requests(), [])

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
        self.addAsyncCleanup(self.app.state.collaboration.close)

    async def test_quota_is_authenticated_read_only_and_refresh_is_explicit(self):
        from test_collaboration_api import request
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

    async def test_authenticated_status_and_fourth_engine_lifecycle_are_routed_locally(self):
        from test_collaboration_api import request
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
