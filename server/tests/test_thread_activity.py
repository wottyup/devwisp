import copy
import unittest

from fastapi import HTTPException
from devwisp.thread_activity import LiveThreadActivity, thread_activity


class ThreadActivityTests(unittest.TestCase):
    def setUp(self):
        self.thread = {'id': 'worker', 'cwd': '/isolated', 'historySync': {'revision': 'full'}, 'turns': [
            {'id': 'first', 'status': 'completed', 'items': [{'id': 'tool', 'type': 'commandExecution', 'command': 'pnpm test', 'status': 'completed'}]},
            {'id': 'second', 'status': 'inProgress', 'items': [
                {'id': 'input', 'type': 'userMessage', 'content': ['private prompt']},
                {'id': 'reason', 'type': 'reasoning', 'summary': ['long reasoning']},
                {'id': 'output', 'type': 'agentMessage', 'text': 'long reply'},
                {'id': 'patch', 'type': 'fileChange', 'status': 'inProgress', 'changes': [{'path': 'src/a.ts', 'diff': '+actual diff'}]}]}],
            'devwispWorkspaceChanges': {'first': [{'path': 'a.txt'}], 'second': [{'path': 'b.txt'}]}}

    def test_requested_turn_and_workspace_changes_stay_together_without_mutating_history(self):
        before = copy.deepcopy(self.thread)
        result = thread_activity(self.thread, 'first')
        self.assertEqual([turn['id'] for turn in result['turns']], ['first'])
        self.assertEqual(result['devwispWorkspaceChanges'], {'first': [{'path': 'a.txt'}]})
        self.assertEqual(result['turns'][0]['items'][0]['command'], 'pnpm test')
        self.assertNotIn('historySync', result)
        self.assertEqual(self.thread, before)

    def test_latest_projection_excludes_prompt_reply_and_reasoning_bodies_but_preserves_diffs(self):
        result = thread_activity(self.thread)
        self.assertEqual(result['turns'][0]['id'], 'second')
        items = result['turns'][0]['items']
        self.assertEqual(items[0], {'id': 'input', 'type': 'userMessage'})
        self.assertNotIn('summary', items[1]); self.assertNotIn('text', items[2])
        self.assertEqual(items[3]['changes'][0]['diff'], '+actual diff')

    def test_missing_turn_does_not_substitute_another_turn_or_claim_empty_changes(self):
        with self.assertRaises(HTTPException) as caught:
            thread_activity(self.thread, 'missing')
        self.assertEqual(caught.exception.status_code, 404)

    def test_legacy_workspace_changes_remain_scoped(self):
        self.thread['codexRemoteWorkspaceChanges'] = self.thread.pop('devwispWorkspaceChanges')
        self.assertEqual(thread_activity(self.thread, 'first')['devwispWorkspaceChanges'], {'first': [{'path': 'a.txt'}]})

    def test_activity_keeps_reasoning_and_plan_markers_without_large_tool_results(self):
        self.thread['turns'][-1]['items'].extend([
            {'id': 'plan', 'type': 'plan', 'text': 'internal plan'},
            {'id': 'mcp', 'type': 'mcpToolCall', 'tool': 'read_file', 'result': 'x' * 100_000,
             'arguments': {'path': 'src/a.ts', 'content': 'private content'}},
        ])
        result = thread_activity(self.thread)
        items = result['turns'][0]['items']
        self.assertEqual(items[1]['type'], 'reasoning')
        self.assertEqual(items[-2], {'id': 'plan', 'type': 'plan'})
        self.assertNotIn('result', items[-1])
        self.assertEqual(items[-1]['arguments'], {'paths': [{'path': 'src/a.ts'}]})


class LiveThreadActivityTests(unittest.TestCase):
    def setUp(self):
        self.cache = LiveThreadActivity()
        self.native = {'id': 'worker', 'turns': [{'id': 'turn', 'status': 'inProgress', 'items': []}]}

    def event(self, method, **params):
        self.cache.observe({'type': 'notification', 'method': method,
                            'params': {'threadId': 'worker', 'turnId': 'turn', **params}}, 'turn')

    def test_live_tools_and_diffs_do_not_wait_for_rollout_completion(self):
        self.event('item/started', item={'id': 'tool', 'type': 'commandExecution', 'command': 'pnpm test'})
        result = thread_activity(self.cache.overlay(self.native))
        self.assertEqual(result['turns'][0]['items'][0]['status'], 'inProgress')
        self.event('item/completed', item={'id': 'tool', 'type': 'commandExecution', 'command': 'pnpm test'})
        self.event('item/reasoning/textDelta', delta='private reasoning')
        result = thread_activity(self.cache.overlay(self.native))
        self.assertEqual(result['turns'][0]['items'][-1]['type'], 'reasoning')
        self.assertNotIn('private reasoning', str(self.cache.threads))
        self.event('item/fileChange/patchUpdated', itemId='patch', changes=[{'path': 'a.ts', 'diff': '+change'}])
        result = thread_activity(self.cache.overlay(self.native))
        self.assertEqual(result['turns'][0]['items'][-1]['changes'][0]['diff'], '+change')
        self.assertEqual(self.native['turns'][0]['items'], [])

    def test_completed_native_status_wins_and_new_turns_reject_delayed_old_events(self):
        self.event('item/started', item={'id': 'tool', 'type': 'commandExecution'})
        self.native['turns'][0]['status'] = 'interrupted'
        self.assertEqual(self.cache.overlay(self.native)['turns'][0]['status'], 'interrupted')
        self.event('turn/started', turn={'id': 'new'})
        self.cache.observe({'type': 'notification', 'method': 'item/started', 'params': {
            'threadId': 'worker', 'turnId': 'turn', 'item': {'id': 'old', 'type': 'commandExecution'}}}, 'new')
        self.assertEqual(self.cache.threads['worker']['id'], 'new')
        self.assertEqual(len(self.cache.threads['worker']['items']), 0)

    def test_cache_bounds_and_message_bodies_are_never_retained(self):
        for index in range(150):
            self.cache.observe({'type': 'notification', 'method': 'turn/started', 'params': {
                'threadId': str(index), 'turn': {'id': 'turn'}}}, 'turn')
        self.assertEqual(len(self.cache.threads), 128)
        self.event('item/started', item={'id': 'reply', 'type': 'agentMessage', 'text': 'private reply'})
        self.assertNotIn('private reply', str(self.cache.threads))
        for index in range(100):
            self.event('item/started', item={'id': str(index), 'type': 'commandExecution'})
        self.assertEqual(len(self.cache.threads['worker']['items']), 80)

    def test_failed_completion_is_retained_without_changing_native_history_or_replies(self):
        self.cache.observe({'type': 'notification', 'method': 'turn/completed', 'params': {
            'threadId': 'worker', 'turn': {'id': 'turn', 'status': 'failed', 'completedAt': 123,
                                          'items': [{'type': 'agentMessage', 'text': 'private reply'}]}}}, None)
        restored = self.cache.reconcile(self.native)
        self.assertEqual(restored['turns'][0]['status'], 'failed')
        self.assertEqual(restored['turns'][0]['completedAt'], 123)
        self.assertEqual(self.native['turns'][0]['status'], 'inProgress')
        self.assertNotIn('private reply', str(self.cache.finished))
        self.native['turns'][0]['status'] = 'interrupted'
        self.assertEqual(self.cache.reconcile(self.native)['turns'][0]['status'], 'interrupted')

    def test_completion_cache_is_bounded_and_forgetting_a_thread_removes_its_facts(self):
        for index in range(2100):
            self.cache.observe({'type': 'notification', 'method': 'turn/completed', 'params': {
                'threadId': 'worker', 'turn': {'id': str(index), 'status': 'completed'}}}, None)
        self.assertEqual(len(self.cache.finished), 2048)
        self.cache.observe({'type': 'notification', 'method': 'turn/completed', 'params': {
            'threadId': 'other', 'turn': {'id': 'keep', 'status': 'completed'}}}, None)
        self.cache.forget('worker')
        self.assertEqual(list(self.cache.finished), [('other', 'keep')])

    def test_completed_overlay_does_not_hide_a_newer_restored_running_turn(self):
        self.event('turn/started', turn={'id': 'turn'})
        self.event('turn/completed', turn={'id': 'turn', 'status': 'completed'})
        self.native['status'] = {'type': 'active'}
        self.native['turns'].append({'id': 'new', 'status': 'inProgress', 'items': []})
        restored = self.cache.overlay(self.native)
        self.assertEqual([turn['status'] for turn in restored['turns']], ['completed', 'inProgress'])
        self.assertEqual(restored['status'], {'type': 'active'})

    def test_old_completed_overlay_does_not_clear_a_live_turn_missing_from_history(self):
        self.event('turn/started', turn={'id': 'turn'})
        self.event('turn/completed', turn={'id': 'turn', 'status': 'completed'})
        self.native['status'] = {'type': 'active'}
        restored = self.cache.overlay(self.native, active_turn_id='new')
        self.assertEqual(restored['turns'][0]['status'], 'completed')
        self.assertEqual(restored['status'], {'type': 'active'})
