from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from devwisp.browser_payload import browser_event, browser_thread, browser_turn
from devwisp.claude_code import ClaudeCodeServer


async def assert_turn_projection(test, server, thread_id, turn_id, policy, events, *, latest=True):
    """Check the actual service history and notification browser projections."""
    history = await server.read_thread(thread_id)
    turn = next(value for value in history['turns'] if value['id'] == turn_id)
    test.assertEqual(turn.get('webTools'), policy)
    projected = browser_thread(history)
    test.assertEqual(next(value for value in projected['turns'] if value['id'] == turn_id).get('webTools'), policy)
    if latest:
        tail = await server.read_thread(thread_id, tail_turns=1)
        test.assertEqual([value['id'] for value in tail['turns']], [turn_id])
        test.assertEqual(tail['turns'][0].get('webTools'), policy)
    for method in ('turn/started', 'turn/completed'):
        found = [event for event in events if event.get('method') == method
                 and event.get('params', {}).get('threadId') == thread_id
                 and event['params'].get('turn', {}).get('id') == turn_id]
        test.assertEqual(len(found), 1, (method, turn_id))
        test.assertEqual(found[0]['params']['turn'].get('webTools'), policy)
        projected_event = browser_event(found[0])
        test.assertEqual(projected_event['params']['turn'].get('webTools'), policy)
        test.assertEqual(browser_event(projected_event), projected_event)


class TurnPolicyProjectionTests(unittest.TestCase):
    def test_first_user_snapshot_is_authoritative_and_later_items_do_not_override_it(self):
        messages = [
            {'role': 'user', 'turnId': 'a', 'webTools': {'search': True, 'fetch': False}},
            {'role': 'user', 'turnId': 'b'},
            {'role': 'assistant', 'turnId': 'a', 'webTools': {'search': False, 'fetch': True}},
            {'role': 'user', 'turnId': 'a', 'webTools': {'search': False, 'fetch': True}},
            {'role': 'user', 'turnId': 'a'},
            {'role': 'user', 'turnId': 'b', 'webTools': {'search': True, 'fetch': True}},
            {'role': 'user', 'turnId': 'c', 'webTools': {'search': 1, 'fetch': False}},
            {'role': 'user', 'turnId': 'c', 'webTools': {'search': False, 'fetch': False}},
            {'role': 'tool', 'turnId': 'd', 'item': {'id': 'tool', 'webTools': {'search': True, 'fetch': True}}},
            {'role': 'user', 'turnId': 'd', 'webTools': {'search': False, 'fetch': True}},
            {'role': 'user', 'turnId': 'e', 'webTools': {'search': False, 'fetch': False}},
        ]
        turns = {turn['id']: turn for turn in ClaudeCodeServer._turns(messages)}
        self.assertEqual(turns['a']['webTools'], {'search': True, 'fetch': False})
        self.assertNotIn('webTools', turns['b'])
        self.assertNotIn('webTools', turns['c'])
        self.assertEqual(turns['d']['webTools'], {'search': False, 'fetch': True})
        self.assertEqual(turns['e']['webTools'], {'search': False, 'fetch': False})
        turns['a']['webTools']['search'] = False
        self.assertTrue(messages[0]['webTools']['search'])

    def test_browser_projection_is_strict_bounded_and_idempotent(self):
        invalid = (None, {}, {'search': True}, {'search': 1, 'fetch': False},
                   {'search': False, 'fetch': 'false'},
                   {'search': False, 'fetch': False, 'apiKey': 'private-key'}, ['search', 'fetch'])
        for value in invalid:
            with self.subTest(value=value):
                self.assertNotIn('webTools', browser_turn({'id': 't', 'webTools': value}, include_items=False))
        turn = {'id': 't', 'webTools': {'search': True, 'fetch': False}, 'items': [
            {'id': 'call', 'type': 'mcpToolCall', 'server': 'private', 'tool': 'read',
             'result': 'PRIVATE PAGE BODY', 'arguments': {'apiKey': 'private-key'}}]}
        projected = browser_turn(turn, include_items=True)
        self.assertEqual(projected['webTools'], {'search': True, 'fetch': False})
        self.assertEqual(browser_turn(projected, include_items=True), projected)
        for method in ('turn/started', 'turn/completed'):
            event = {'type': 'notification', 'method': method, 'params': {'threadId': 'thread', 'turn': turn}}
            safe = browser_event(event)
            self.assertEqual(safe['params']['turn']['webTools'], projected['webTools'])
            self.assertEqual(browser_event(safe), safe)
            self.assertNotIn('PRIVATE PAGE BODY', json.dumps(safe))
            self.assertNotIn('private-key', json.dumps(safe))
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(projected))
        self.assertNotIn('private-key', json.dumps(projected))


class EmptyTurnPolicyTests(unittest.IsolatedAsyncioTestCase):
    async def test_empty_success_preserves_snapshot_without_creating_an_assistant_item(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        events = []
        async def emit(event):
            events.append(event)
        server = ClaudeCodeServer('unused', root, root / 'threads.sqlite3', emit)
        self.addAsyncCleanup(server.close)
        with patch.object(server, 'status', return_value={'available': True, 'error': None}):
            thread = (await server.create_thread())['id']
        policy = {'search': False, 'fetch': True}
        messages = [{'id': 'user-t', 'role': 'user', 'turnId': 't', 'text': 'prompt', 'webTools': policy}]
        with server._connection:
            server._connection.execute('UPDATE claude_threads SET messages_json=?,running_turn_id=? WHERE thread_id=?',
                                       (json.dumps(messages), 't', thread))
        await server._finish_turn(thread, 't', 'assistant-t', '', 'now', 'completed', None, None)
        history = await server.read_thread(thread, tail_turns=1)
        self.assertEqual(history['turns'][0]['webTools'], policy)
        self.assertEqual([item['type'] for item in history['turns'][0]['items']], ['userMessage'])
        completed = next(event for event in events if event.get('method') == 'turn/completed')
        self.assertEqual(browser_event(completed)['params']['turn']['webTools'], policy)

    async def test_failed_completion_omits_missing_or_invalid_stored_policy(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        events = []
        async def emit(event):
            events.append(event)
        server = ClaudeCodeServer('unused', root, root / 'threads.sqlite3', emit)
        self.addAsyncCleanup(server.close)
        with patch.object(server, 'status', return_value={'available': True, 'error': None}):
            thread = (await server.create_thread())['id']
        for index, value in enumerate((None, {'search': 1, 'fetch': False},
                                       {'search': False, 'fetch': False, 'token': 'private'})):
            turn_id = f'old-{index}'
            first = {'id': 'u', 'role': 'user', 'turnId': turn_id, 'text': 'old prompt'}
            if value is not None:
                first['webTools'] = value
            messages = [first, {'id': 'later', 'role': 'user', 'turnId': turn_id, 'text': 'later',
                                'webTools': {'search': True, 'fetch': True}}]
            with server._connection:
                server._connection.execute('UPDATE claude_threads SET messages_json=?,running_turn_id=? WHERE thread_id=?',
                                           (json.dumps(messages), turn_id, thread))
            await server._finish_turn(thread, turn_id, 'assistant', 'error', 'now', 'failed', None, None)
            history = await server.read_thread(thread, tail_turns=1)
            self.assertNotIn('webTools', history['turns'][0])
            event = next(event for event in events if event.get('method') == 'turn/completed'
                         and event['params']['turn']['id'] == turn_id)
            self.assertNotIn('webTools', browser_event(event)['params']['turn'])
