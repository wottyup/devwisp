from __future__ import annotations

import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock

from devwisp.agent_questions_mcp import QuestionBridge, normalize_questions
from devwisp.antigravity_events import NativeEdits, tool_command, tool_item


class NativeEventsTests(unittest.TestCase):
    def test_command_case_variants_and_partial_output_keep_native_status(self):
        tool = {'kind': 'execute', 'rawInput': {'CommandLine': 'echo ok', 'Cwd': '/project'},
                'status': 'completed', 'rawOutput': 'ok'}
        item = tool_item(tool, 'one', '/other')
        self.assertEqual(item['type'], 'commandExecution')
        self.assertEqual((item['command'], item['cwd'], item['aggregatedOutput']), ('echo ok', '/project', 'ok'))
        self.assertEqual(tool_item({'kind': 'execute', 'status': 'failed'}, 'two', '/')['status'], 'failed')
        self.assertEqual(tool_command({'rawInput': None}), '')

    def test_read_edit_search_fetch_and_unknown_tools_preserve_shared_metadata(self):
        for kind in ['read', 'edit', 'search', 'fetch', 'think', 'other']:
            item = tool_item({'kind': kind, 'title': 'Native tool', 'rawInput': {'path': 'sample.txt'},
                'content': [{'type': 'content', 'content': {'type': 'text', 'text': 'result'}}, None]}, 'call', '/')
            self.assertEqual(item['nativeKind'], kind)
            self.assertEqual(item['arguments']['path'], 'sample.txt')
            self.assertEqual(item['result']['content'][0]['text'], 'result')

    def test_diff_accumulates_from_first_old_text_and_keeps_path_only_updates(self):
        with tempfile.TemporaryDirectory() as directory:
            edits = NativeEdits(directory)
            for old, new in [('a\n', 'b\n'), ('b\n', 'c\n')]:
                self.assertTrue(edits.update({'kind': 'edit', 'content': [{'type': 'diff',
                    'path': str(Path(directory)/'sample.txt'), 'oldText': old, 'newText': new}]}))
            self.assertEqual(edits.changes()[0]['path'], 'sample.txt')
            self.assertIn('-a\n+c\n', edits.changes()[0]['diff'])
            self.assertNotIn('-b\n', edits.changes()[0]['diff'])
            self.assertTrue(edits.update({'kind': 'edit', 'locations': [{'path': 'other.txt'}]}))
            self.assertNotIn('diff', edits.changes()[1])
            self.assertFalse(edits.update({'kind': 'read', 'locations': [{'path': 'ignored.txt'}]}))
            self.assertFalse(edits.update({'kind': 'edit', 'content': [None, {'type': 'diff', 'path': '\x00', 'newText': 3}]}))

    def test_path_notification_before_diff_does_not_turn_update_into_new_file(self):
        with tempfile.TemporaryDirectory() as directory:
            edits = NativeEdits(directory)
            edits.update({'kind': 'edit', 'locations': [{'path': 'sample.txt'}]})
            edits.update({'kind': 'edit', 'content': [{'type': 'diff', 'path': 'sample.txt',
                'oldText': 'before\n', 'newText': 'after\n'}]})
            change = edits.changes()[0]
            self.assertEqual(change['kind'], 'update')
            self.assertIn('-before\n+after\n', change['diff'])

    def test_native_paths_and_unterminated_lines_keep_one_reliable_diff(self):
        with tempfile.TemporaryDirectory() as directory:
            edits = NativeEdits(directory)
            edits.update({'kind': 'edit', 'content': [{'type': 'diff', 'path': './sample.txt',
                'oldText': 'old', 'newText': 'middle'}]})
            edits.update({'kind': 'edit', 'content': [{'type': 'diff', 'path': str(Path(directory) / 'sample.txt'),
                'oldText': 'middle', 'newText': 'final'}]})
            self.assertEqual(len(edits.changes()), 1)
            self.assertIn('-old\n+final\n', edits.changes()[0]['diff'])
            edits.update({'kind': 'edit', 'content': [{'type': 'diff', 'path': 'sample.txt',
                'oldText': 'final', 'newText': 'old'}]})
            self.assertEqual(edits.changes(), [])


class QuestionValidationTests(unittest.TestCase):
    def test_single_multi_and_text_questions_are_supported_without_permission_intents(self):
        parsed = normalize_questions([{'id': 'external', 'question': 'Select', 'options': [{'label': 'One'}],
            'multiSelect': True, 'intent': {'kind': 'approval'}}, {'question': 'Describe'}])
        self.assertEqual(parsed[0]['id'], '0')
        self.assertTrue(parsed[0]['multiSelect'])
        self.assertNotIn('intent', parsed[0])
        self.assertEqual(parsed[1]['options'], [])

    def test_invalid_and_oversized_questions_are_rejected_before_ui(self):
        for value in [None, [], [{}], [{'question': ''}], [{'question': 'q', 'options': [None]}],
                      [{'question': 'q', 'options': [{'label': 'a'}, {'label': ' a '}]}],
                      [{'question': 'x'*8001}], [{'question': 'q'}]*9]:
            with self.assertRaises(ValueError): normalize_questions(value)


class QuestionTransportTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.ask = AsyncMock(return_value={'answers': [{'id': '0', 'selected': ['One']}]})
        self.bridge = QuestionBridge(self.ask)
        self.config = await self.bridge.start()
        self.port = int(self.config['env'][0]['value'])
        self.addAsyncCleanup(self.bridge.close)

    async def send(self, payload):
        reader, writer = await asyncio.open_connection('127.0.0.1', self.port)
        writer.write(json.dumps(payload).encode()+b'\n');await writer.drain()
        result = await asyncio.wait_for(reader.readline(), 2)
        writer.close();await writer.wait_closed()
        return result

    async def test_private_turn_token_is_required_and_never_returned(self):
        self.assertEqual(await self.send({'token': 'wrong', 'questions': [{'question': 'q'}]}), b'')
        self.ask.assert_not_awaited()
        raw = await self.send({'token': self.bridge.secret, 'questions': [{'question': 'q'}]})
        self.assertNotIn(self.bridge.secret.encode(), raw)
        self.assertEqual(json.loads(raw)['answers'][0]['selected'], ['One'])

    async def test_client_disconnect_cancels_question_callback(self):
        entered, finished = asyncio.Event(), asyncio.Event()
        async def wait(_):
            entered.set()
            try: await asyncio.Event().wait()
            finally: finished.set()
        self.ask.side_effect = wait
        reader, writer = await asyncio.open_connection('127.0.0.1', self.port)
        writer.write(json.dumps({'token': self.bridge.secret, 'questions': [{'question': 'q'}]}).encode()+b'\n')
        await writer.drain();await asyncio.wait_for(entered.wait(), 2)
        writer.close();await writer.wait_closed()
        await asyncio.wait_for(finished.wait(), 2)

    async def test_invalid_question_returns_safe_error_without_calling_broker(self):
        raw = await self.send({'token': self.bridge.secret, 'questions': [{}]})
        self.assertIn('error', json.loads(raw))
        self.ask.assert_not_awaited()
