"""Agent Teams against the installed native runtime and a local model only."""
from __future__ import annotations

import asyncio
import json
import uuid
from unittest.mock import AsyncMock, patch

from devwisp.claude_code import ClaudeCodeError, ClaudeThreadBusyError
from devwisp.deepseek_harness import DeepSeekHarnessServer
from test_deepseek_harness import _HarnessFixture, _RealHarnessFixture


class TeamSelectionTests(_HarnessFixture):
    async def test_invalid_or_rejected_sends_do_not_change_selection(self):
        thread = await self.server.create_thread()
        for value in ('true', 1, [], {}):
            with self.assertRaises(ClaudeCodeError):
                await self.server.start_turn(thread['id'], 'Hello', deepseek_team_enabled=value)
        with self.assertRaisesRegex(ClaudeCodeError, 'Minimal'):
            await self.server.start_turn(thread['id'], 'Hello', deepseek_agent_preset='minimal', deepseek_team_enabled=True)
        with self.assertRaises(ClaudeCodeError):
            await self.server.start_turn(thread['id'], '', deepseek_team_enabled=True)
        summary = await self.server.read_thread(thread['id'])
        self.assertFalse(summary['deepseekTeamEnabled'])
        self.assertFalse(summary['deepseekAgentPresetLocked'])

    async def test_selection_survives_reopen_and_queue_snapshot(self):
        thread = await self.server.create_thread()
        with patch.object(self.server, 'status', return_value={'available': True}), \
             patch.object(self.server, '_run_turn', new_callable=AsyncMock):
            await self.server.start_turn(thread['id'], 'Hello', deepseek_team_enabled=True)
            await asyncio.gather(*tuple(self.server._tasks.values()))
        reopened = DeepSeekHarnessServer(self.root, self.root / 'threads.sqlite3', AsyncMock())
        try:
            self.assertTrue(reopened.list_threads()[0]['deepseekTeamEnabled'])
            self.assertTrue((await reopened.read_thread(thread['id'], include_turns=False))['deepseekTeamEnabled'])
            self.assertTrue((await reopened.queue_turn_snapshot(thread['id']))['deepseekTeamEnabled'])
        finally:
            await reopened.close()

    async def test_steering_cannot_change_running_team_mode(self):
        thread = await self.server.create_thread()
        with patch.object(self.server, 'status', return_value={'available': True}), \
             patch.object(self.server, '_run_turn', new_callable=AsyncMock):
            await self.server.start_turn(thread['id'], 'Hello', deepseek_team_enabled=True)
            with self.assertRaisesRegex(ClaudeThreadBusyError, '团队协作'):
                await self.server.steer_turn(thread['id'], 'Continue', deepseek_team_enabled=False)


class NativeTeamTests(_RealHarnessFixture):
    async def turn(self, thread, *, enabled=None, preset=None):
        await self.server.start_turn(thread['id'], 'Run the local Team fixture.',
            deepseek_agent_preset=preset, deepseek_team_enabled=enabled,
            deepseek_permission_mode='danger-full-access')
        await asyncio.wait_for(asyncio.gather(*tuple(self.server._tasks.values())), 40)
        history = await self.server.read_thread(thread['id'])
        self.assertEqual(history['turns'][-1]['status'], 'completed', history)
        return history

    def tools(self):
        return {tool['name'] for tool in self.http.requests[-1].get('tools', [])}

    def script(self, *batches):
        self.http.tool_batch_tag = uuid.uuid4().hex
        self.http.tool_batches = batches

    async def test_native_catalog_enable_resume_disable_and_isolate_conversations(self):
        thread = await self.server.create_thread()
        await self.turn(thread)
        self.assertNotIn('team_task_create', self.tools())
        await self.turn(thread, enabled=True)
        self.assertTrue({'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update'} <= self.tools())
        await self.turn(thread)
        self.assertIn('team_task_create', self.tools())
        other = await self.server.create_thread()
        await self.turn(other)
        self.assertNotIn('team_task_create', self.tools())
        await self.turn(thread, enabled=False)
        self.assertNotIn('team_task_create', self.tools())
        await self.server._release_runtime(thread['id'])
        await self.turn(thread)
        self.assertNotIn('team_task_create', self.tools())

    async def test_real_board_create_list_and_preserve_tasks_when_disabled(self):
        thread = await self.server.create_thread()
        self.script([('team_task_create', {'subject': 'Local shared task', 'description': 'Verify the native board', 'write_scopes': ['src/']})],
                    [('team_task_list', {})])
        history = await self.turn(thread, enabled=True)
        tools = [item for item in history['turns'][-1]['items'] if item['type'] == 'dynamicToolCall']
        self.assertEqual(len(tools), 2, history)
        self.assertTrue(all(item['status'] == 'completed' for item in tools), tools)
        self.assertIn('Local shared task', json.dumps(tools))
        self.script()
        await self.turn(thread, enabled=False)
        self.script([('team_task_list', {})])
        history = await self.turn(thread, enabled=True)
        self.assertIn('Local shared task', json.dumps(history['turns'][-1]))

    async def test_creator_and_legacy_have_team_tools_and_minimal_stays_off(self):
        for preset in ('cordis', 'legacy'):
            with self.subTest(preset=preset):
                thread = await self.server.create_thread()
                if preset == 'legacy':
                    with self.server._connection:
                        self.server._connection.execute("UPDATE claude_threads SET agent_preset='legacy' WHERE thread_id=?", (thread['id'],))
                await self.turn(thread, enabled=True, preset=preset)
                self.assertIn('team_task_create', self.tools())
        thread = await self.server.create_thread()
        await self.turn(thread, preset='minimal')
        self.assertNotIn('team_task_create', self.tools())

    async def test_ptc_can_call_native_team_board(self):
        thread = await self.server.create_thread()
        self.script([('run_code', {'description': 'Create a native shared task',
            'code': 'console.log(await tools.team_task_create({subject: "PTC board task", description: "Native PTC team board"}))'})])
        history = await self.turn(thread, enabled=True, preset='ptc')
        tools = [item for item in history['turns'][-1]['items'] if item['type'] == 'dynamicToolCall']
        self.assertTrue(tools, history)
        self.assertTrue(all(item['status'] == 'completed' for item in tools), tools)
        self.assertIn('PTC board task', json.dumps(tools))

    async def test_teammate_reads_the_same_board_and_its_output_stays_separate(self):
        thread = await self.server.create_thread()
        self.script([('team_task_create', {'subject': 'Shared root task', 'description': 'Visible to the teammate'})],
            [('subagent', {'description': 'Read shared task board', 'name': 'board-reader',
                'prompt': 'team-child-fixture: read the shared task board and report its tasks.'})],
            [('wait_agent', {'timeout_ms': 10000})])
        root_batches = self.http.tool_batches
        child_requests = []
        def batches(body):
            user_text = '\n'.join(block.get('text', '') for message in body.get('messages', [])
                if message.get('role') == 'user'
                for block in message.get('content', []) if isinstance(block, dict) and block.get('type') == 'text')
            if 'team-child-fixture:' in user_text:
                child_requests.append(body)
                return [[('team_task_list', {})]]
            return root_batches
        self.http.tool_batches_for_request = batches
        history = await self.turn(thread, enabled=True)
        telemetry = next(item for item in history['turns'][-1]['items'] if item['type'] == 'harnessTelemetry')
        self.assertEqual(len(telemetry['children']), 1, history)
        child = telemetry['children'][0]
        self.assertEqual(child['status'], 'completed', child)
        self.assertTrue(any(tool['name'] == 'team_task_list' and tool['status'] == 'completed' for tool in child['tools']), child)
        results = [block for body in child_requests for message in body.get('messages', [])
            for block in (message.get('content', []) if isinstance(message.get('content'), list) else [])
            if isinstance(block, dict) and block.get('type') == 'tool_result']
        self.assertTrue(any('Shared root task' in json.dumps(block) for block in results))
        self.assertFalse(any(item.get('tool') == 'team_task_list' for item in history['turns'][-1]['items']))

    async def test_team_tools_do_not_bypass_plan_approval(self):
        thread = await self.server.create_thread()
        self.script([('team_task_create', {'subject': 'Not approved', 'description': 'Must stay blocked'}),
                     ('subagent', {'description': 'Not approved', 'prompt': 'Must stay blocked'})])
        await self.server.start_turn(thread['id'], 'Run the plan guard fixture.',
            deepseek_team_enabled=True, deepseek_permission_mode='plan')
        await asyncio.wait_for(asyncio.gather(*tuple(self.server._tasks.values())), 40)
        history = await self.server.read_thread(thread['id'])
        tools = [item for item in history['turns'][-1]['items'] if item['type'] == 'dynamicToolCall']
        self.assertEqual(len(tools), 2, history)
        self.assertTrue(all(item['status'] == 'failed' and 'Plan mode:' in json.dumps(item) for item in tools), tools)
        self.script([('team_task_list', {})])
        history = await self.turn(thread)
        self.assertNotIn('Not approved', json.dumps(history['turns'][-1]))
