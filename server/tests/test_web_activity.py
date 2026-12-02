from __future__ import annotations

import asyncio
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from devwisp.antigravity_events import tool_item
from devwisp.browser_history_sync import BrowserHistorySync
from devwisp.browser_payload import browser_event, browser_item, browser_thread
from devwisp.claude_native_history import read_native_session
from devwisp.codex_history import CodexHistoryStore
from devwisp.harness_observability import HarnessObservability
from devwisp.deepseek_harness import DeepSeekHarnessServer
from devwisp.thread_activity import LiveThreadActivity, thread_activity
from devwisp.web_activity import MAX_ACTIVITY_BYTES, MAX_SOURCES, claude_activity, harness_activity, normalize_activity
import test_antigravity as antigravity_fixture
import test_claude_streaming as claude_fixture
import test_deepseek_harness as harness_fixture


def activity_of(items, item_id):
    return next(item['webActivity'] for item in items if item.get('id') == item_id)


class WebActivityProjectionTests(unittest.TestCase):
    def test_urls_are_validated_and_source_identity_survives_deduplication(self):
        values = [
            {'url': 'HTTPS://Example.ORG:443/article?q=1#fragment', 'title': 'Title', 'sourceId': 'forged',
             'origin': 'fetch', 'fetchStatus': 200, 'fetchedUrl': 'https://example.org/forged'},
            {'url': 'https://example.org/article?q=1', 'snippet': 'Snippet'},
            *({'url': url} for url in [
                'javascript:alert(1)', 'data:text/html,hi', 'https://user:secret@example.org/x',
                'https://example.org:99999/x', 'https://not a host/x', 'https://example.org/\npath',
                'https://example.org/' + 'x' * 3000,
            ]),
        ]
        activity = normalize_activity({'kind': 'search', 'sources': values}, 'search')
        self.assertEqual(len(activity['sources']), 1)
        source = activity['sources'][0]
        self.assertEqual(source['url'], 'https://example.org/article?q=1#fragment')
        self.assertEqual((source['title'], source['snippet'], source['origin']), ('Title', 'Snippet', 'search'))
        self.assertNotEqual(source['sourceId'], 'forged')
        self.assertNotIn('fetchStatus', source)
        self.assertNotIn('fetchedUrl', source)
        again = normalize_activity(activity, 'search')
        self.assertEqual(again, activity)
        other = normalize_activity({'kind': 'fetch', 'sources': [{'url': 'https://example.org/article?q=1'}]}, 'fetch')
        self.assertEqual(other['sources'][0]['sourceId'], source['sourceId'])
        self.assertNotEqual(normalize_activity({'kind': 'search', 'sources': [{'url': 'https://example.org/article?q=2'}]},
                                               'search')['sources'][0]['sourceId'], source['sourceId'])

    def test_bounds_errors_partial_results_and_malformed_inputs(self):
        sources = [{'url': f'https://example.org/{index}', 'title': '长' * 5_000, 'snippet': '文' * 5_000,
                    'origin': [], 'private': 'never export'} for index in range(1_000)]
        raw = {'kind': 'search', 'queries': ['query' * 1_000] * 30, 'sources': sources,
               'error': 'partial failure', 'truncated': False}
        activity = normalize_activity(raw, 'search')
        self.assertEqual(activity['error'], 'partial failure')
        self.assertTrue(activity['truncated'])
        self.assertLessEqual(len(activity['sources']), MAX_SOURCES)
        self.assertLessEqual(len(json.dumps(activity, ensure_ascii=False).encode()), MAX_ACTIVITY_BYTES)
        self.assertNotIn('private', json.dumps(activity))
        self.assertEqual(normalize_activity(activity, 'search'), activity)
        redacted = normalize_activity({'kind': 'search', 'sources': [],
                                       'error': 'Failed at https://user:secret@example.org/'}, 'search')
        self.assertNotIn('user:secret', redacted['error'])
        for item in ({'type': 'dynamicToolCall', 'server': {}, 'tool': []},
                     {'type': 'webSearch', 'action': {'type': []}, 'results': [{'url': []}]}):
            browser_item(item)

    def test_codex_event_activity_and_compact_history_match(self):
        item = {'id': 'web-1', 'type': 'webSearch', 'query': 'release',
                'action': {'type': 'search', 'queries': ['release', 'notes']},
                'results': [{'url': 'https://example.org/a', 'title': 'Release', 'snippet': 'Notes',
                             'publishedAt': '2026-01-01', 'unrelated': 'private'}]}
        expected = browser_item(item)['webActivity']
        event = {'type': 'notification', 'method': 'item/completed',
                 'params': {'threadId': 'thread', 'turnId': 'turn', 'item': item}}
        self.assertEqual(browser_event(event)['params']['item']['webActivity'], expected)
        self.assertEqual(browser_item(browser_item(item)), browser_item(item))
        thread = {'id': 'thread', 'turns': [{'id': 'turn', 'items': [item]}]}
        self.assertEqual(activity_of(browser_thread(thread)['turns'][0]['items'], 'web-1'), expected)
        self.assertEqual(activity_of(thread_activity(thread)['turns'][0]['items'], 'web-1'), expected)
        cache = LiveThreadActivity()
        cache.observe(event, 'turn')
        self.assertEqual(activity_of(cache.overlay(thread)['turns'][0]['items'], 'web-1'), expected)
        with tempfile.TemporaryDirectory() as directory:
            sessions = Path(directory) / 'sessions'
            sessions.mkdir()
            events = [{'type': 'session_meta', 'payload': {'id': 'thread'}},
                      {'type': 'event_msg', 'payload': {'type': 'item_completed', 'turn_id': 'turn', 'item': item}}]
            (sessions / 'rollout-thread.jsonl').write_text(''.join(json.dumps(e) + '\n' for e in events))
            restored = CodexHistoryStore(Path(directory)).read_thread('thread', compact=True)
            self.assertEqual(activity_of(restored['turns'][0]['items'], 'web-1'), expected)

    def test_fetch_request_never_fabricates_a_successful_source(self):
        for action in ('openPage', 'findInPage'):
            item = {'id': 'open', 'type': 'webSearch', 'action': {'type': action, 'url': 'https://example.org/a'}}
            projected = browser_item(item)
            self.assertEqual(projected['webActivity'], {'kind': 'fetch', 'sources': [],
                                                         'requestedUrl': 'https://example.org/a', 'truncated': False})
            self.assertEqual(browser_item(projected), projected)

    def test_only_known_tools_and_typed_claude_results_create_sources(self):
        for item in [
            {'type': 'dynamicToolCall', 'server': 'files', 'tool': 'web_search', 'arguments': {'query': 'x'},
             'result': {'sources': [{'url': 'https://example.org/'}]}},
            {'type': 'mcpToolCall', 'server': 'antigravity', 'nativeKind': 'search', 'tool': 'Find files',
             'arguments': {'query': 'example.org'}},
            {'type': 'agentMessage', 'text': '[text](https://example.org)'},
        ]:
            self.assertNotIn('webActivity', browser_item(item))
        item = {'id': 'c', 'type': 'dynamicToolCall', 'server': 'Claude Code', 'tool': 'WebSearch',
                'arguments': {'query': 'a'}}
        block = {'is_error': True, 'content': [
            {'type': 'text', 'text': 'Error: one query failed\nhttps://untrusted.example/text'},
            {'type': 'web_search_result', 'title': 'Actual', 'url': 'https://example.org/a',
             'page_age': 'last updated, not a publication date', 'encrypted_content': 'private'},
        ]}
        activity = claude_activity(item, block)
        self.assertEqual(activity['error'], 'Error: one query failed')
        self.assertEqual(activity['sources'][0]['title'], 'Actual')
        self.assertNotIn('publishedAt', activity['sources'][0])
        self.assertNotIn('encrypted_content', json.dumps(activity))
        self.assertEqual(claude_activity(item, {'content': '[fake](https://example.org)'})['sources'], [])
        self.assertEqual(claude_activity(item, {'content': []}, {'results': [{'url': 'https://example.org'}]})['sources'], [])
        wrapped = {'results': [{'tool_use_id': 'native', 'content': [
            {'type': 'web_search_result', 'url': 'https://example.org/wrapped', 'title': 'Wrapped'}]}]}
        self.assertEqual(claude_activity(item, {'content': []}, wrapped)['sources'][0]['title'], 'Wrapped')
        error = {'type': 'web_search_tool_result', 'content': {
            'type': 'web_search_tool_result_error', 'error_code': 'max_uses_exceeded'}}
        self.assertEqual(claude_activity(item, {'content': [error]})['error'], 'max_uses_exceeded')
        wrapped_error = {'results': [{'tool_use_id': 'native', 'content': [error]}]}
        self.assertEqual(claude_activity(item, {'content': []}, wrapped_error)['error'], 'max_uses_exceeded')

    def test_harness_metadata_and_error_are_restricted_to_recognised_tools(self):
        item = {'id': 'h', 'type': 'dynamicToolCall', 'server': 'DeepSeek Harness', 'tool': 'web_search',
                'arguments': '{"queries":["one"]}'}
        activity = harness_activity(item, {'meta': {'sources': [{'url': 'https://example.org/', 'title': 'One'}],
                                                   'truncated': True},
                                           'message': {'isError': True, 'content': [{'type': 'text',
                                               'text': 'Error: partial failure\nfull output must not pass'}]}})
        self.assertEqual((activity['queries'], activity['error']), (['one'], 'Error: partial failure'))
        self.assertTrue(activity['truncated'])
        self.assertEqual(activity['sources'][0]['title'], 'One')
        self.assertIsNone(harness_activity({**item, 'tool': 'file_search'}, {'meta': {'sources': [{'url': 'https://example.org'}]}}))
        long_query = {**item, 'arguments': {'queries': ['q' * 301]}}
        self.assertTrue(harness_activity(long_query, {'meta': {'sources': [], 'truncated': False}})['truncated'])
        oversized = harness_activity(item, {'message': {'isError': True, 'content': [
            {'type': 'text', 'text': 'Error: ' + 'e' * 1_000_000}]}})
        self.assertEqual(len(oversized['error']), 500)
        self.assertTrue(oversized['truncated'])

    def test_claude_fetch_exposes_request_and_failure_without_claiming_page_text(self):
        item = {'id': 'fetch', 'type': 'dynamicToolCall', 'server': 'Claude Code', 'tool': 'WebFetch',
                'arguments': {'url': 'https://example.org/page', 'prompt': 'private prompt'}}
        activity = claude_activity(item, {'is_error': True, 'content': 'HTTP 403: denied\nprivate body'})
        self.assertEqual(activity['requestedUrl'], 'https://example.org/page')
        self.assertEqual(activity['error'], 'HTTP 403: denied')
        self.assertEqual(activity['sources'], [])
        item['webActivity'] = activity
        self.assertNotIn('private prompt', json.dumps(browser_item(item)))

    def test_acp_fetch_is_narrow_and_preserves_failures(self):
        tool = {'kind': 'fetch', 'title': 'Read', 'status': 'failed',
                'rawInput': {'url': 'https://example.org/page'}, 'rawOutput': 'Not available\nprivate output'}
        item = tool_item(tool, 'a', '/')
        self.assertEqual(item['webActivity']['requestedUrl'], 'https://example.org/page')
        self.assertEqual(item['webActivity']['error'], 'Not available')
        self.assertEqual(item['webActivity']['sources'], [])
        self.assertEqual(browser_item(browser_item(item)), browser_item(item))
        self.assertNotIn('webActivity', tool_item({**tool, 'kind': 'search'}, 'b', '/'))
        self.assertNotIn('webActivity', tool_item({**tool, 'rawInput': {'path': 'a.txt'}}, 'c', '/'))

    def test_claude_native_import_preserves_typed_results_without_importing_tool_text(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / f'{uuid4()}.jsonl'
            timestamp = '2026-01-01T00:00:00Z'
            records = [
                {'type': 'user', 'uuid': 'turn', 'timestamp': timestamp, 'message': {'content': 'Question'}},
                {'type': 'assistant', 'timestamp': timestamp, 'message': {'id': 'a', 'content': [
                    {'type': 'tool_use', 'id': 'web', 'name': 'WebSearch', 'input': {'query': 'question'}},
                    {'type': 'tool_use', 'id': 'file', 'name': 'Read', 'input': {'file_path': 'x'}},
                ]}},
                {'type': 'user', 'timestamp': timestamp, 'message': {'content': [
                    {'type': 'tool_result', 'tool_use_id': 'web', 'content': [
                        {'type': 'web_search_result', 'url': 'https://example.org/', 'title': 'Example'}]},
                    {'type': 'tool_result', 'tool_use_id': 'file', 'content': 'private file contents'},
                ]}},
                {'type': 'assistant', 'timestamp': timestamp, 'message': {'id': 'b', 'content': [{'type': 'text', 'text': 'Answer'}]}},
            ]
            path.write_text(''.join(json.dumps(record) + '\n' for record in records))
            result = read_native_session(path, root)
            messages = json.loads(result['messages_json'])
            self.assertEqual([message['role'] for message in messages], ['user', 'tool', 'assistant'])
            self.assertEqual(messages[1]['item']['webActivity']['sources'][0]['title'], 'Example')
            self.assertNotIn('private file contents', json.dumps(messages))


class ClaudeWebActivityTests(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = claude_fixture.ClaudeStreamingTests.asyncSetUp
    asyncTearDown = claude_fixture.ClaudeStreamingTests.asyncTearDown

    async def test_fake_cli_live_reconnect_and_history_match(self):
        await self.process.stdout.send({'type': 'assistant', 'message': {'id': 'm', 'content': [
            {'type': 'tool_use', 'id': 'search', 'name': 'WebSearch', 'input': {'query': 'latest'}}]}})
        started = next(e for e in self.events if e.get('method') == 'item/started' and e['params']['item']['id'] == 'search')
        self.assertEqual(browser_event(started)['params']['item']['webActivity']['queries'], ['latest'])
        active = await self.server.read_thread(self.thread['id'])
        self.assertEqual(activity_of(active['turns'][-1]['items'], 'search')['queries'], ['latest'])
        await self.process.stdout.send({'type': 'user', 'message': {'content': [
            {'type': 'tool_result', 'tool_use_id': 'search', 'content': [
                {'type': 'web_search_tool_result', 'content': [
                    {'type': 'web_search_result', 'url': 'https://example.org/', 'title': 'Example'}]},
                {'type': 'text', 'text': 'private raw output'}]}]}})
        completed = next(e for e in self.events if e.get('method') == 'item/completed' and e['params']['item']['id'] == 'search')
        expected = browser_event(completed)['params']['item']['webActivity']
        self.assertEqual(expected['sources'][0]['title'], 'Example')
        history = await self.server.read_thread(self.thread['id'])
        self.assertEqual(activity_of(history['turns'][-1]['items'], 'search'), expected)
        self.assertEqual(activity_of(thread_activity(history)['turns'][-1]['items'], 'search'), expected)
        self.assertNotIn('private raw output', json.dumps(history))
        sync = BrowserHistorySync()
        first = sync.response(history)
        self.assertEqual(activity_of(first['turns'][-1]['items'], 'search'), expected)
        self.assertEqual(sync.response(history, first['historySync']['revision'])['turns'], [])

    async def test_multi_tool_result_does_not_attach_unowned_record_metadata(self):
        await self.process.stdout.send({'type': 'assistant', 'message': {'id': 'm', 'content': [
            {'type': 'tool_use', 'id': 'first', 'name': 'WebSearch', 'input': {'query': 'first'}},
            {'type': 'tool_use', 'id': 'second', 'name': 'WebSearch', 'input': {'query': 'second'}},
        ]}})
        await self.process.stdout.send({'type': 'user', 'tool_use_result': {'results': [{
            'tool_use_id': 'opaque', 'content': [{'type': 'web_search_result',
                'url': 'https://example.org/unknown-owner', 'title': 'Unknown owner'}]}]},
            'message': {'content': [
                {'type': 'tool_result', 'tool_use_id': 'first', 'content': 'first result'},
                {'type': 'tool_result', 'tool_use_id': 'second', 'content': 'second result'},
            ]}})
        history = await self.server.read_thread(self.thread['id'])
        self.assertEqual(activity_of(history['turns'][-1]['items'], 'first')['sources'], [])
        self.assertEqual(activity_of(history['turns'][-1]['items'], 'second')['sources'], [])

    async def test_structured_search_error_marks_tool_failed(self):
        await self.process.stdout.send({'type': 'assistant', 'message': {'id': 'm', 'content': [
            {'type': 'tool_use', 'id': 'search-error', 'name': 'WebSearch', 'input': {'query': 'x'}}]}})
        await self.process.stdout.send({'type': 'user', 'message': {'content': [
            {'type': 'tool_result', 'tool_use_id': 'search-error', 'content': [
                {'type': 'web_search_tool_result', 'content': {
                    'type': 'web_search_tool_result_error', 'error_code': 'rate_limited'}}]}]}})
        history = await self.server.read_thread(self.thread['id'])
        item = next(item for item in history['turns'][-1]['items'] if item.get('id') == 'search-error')
        self.assertEqual(item['status'], 'failed')
        self.assertEqual(item['webActivity']['error'], 'rate_limited')


@unittest.skipUnless(os.name == 'posix', 'executable ACP fixture')
class AntigravityWebActivityTests(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = antigravity_fixture.AntigravityTests.asyncSetUp
    finish = antigravity_fixture.AntigravityTests.finish
    turn = antigravity_fixture.AntigravityTests.turn

    async def test_fake_acp_fetch_replay_and_file_search_isolation(self):
        thread = await self.server.create_thread()
        _, history = await self.turn(thread, {'webTools': [
            {'kind': 'fetch', 'rawInput': {'url': 'https://example.org/page'}, 'rawOutput': 'page body',
             'lateOutput': 'later body'},
            {'kind': 'search', 'rawInput': {'query': 'files'}, 'rawOutput': 'https://example.org/not-a-source'},
        ]})
        web = [item for item in history['items'] if item.get('id') == 'web-0']
        self.assertEqual(len(web), 1)
        self.assertEqual(web[0]['webActivity']['requestedUrl'], 'https://example.org/page')
        self.assertNotIn('result', web[0])
        self.assertNotIn('webActivity', next(item for item in history['items'] if item.get('id') == 'web-1'))
        completed = [event for event in self.events if event.get('method') == 'item/completed'
                     and event.get('params', {}).get('item', {}).get('id') == 'web-0'][-1]
        expected = browser_event(completed)['params']['item']['webActivity']
        self.assertEqual(web[0]['webActivity'], expected)
        self.assertEqual(activity_of(thread_activity({'id': thread['id'], 'turns': [history]})['turns'][0]['items'],
                                     'web-0'), expected)


class HarnessWebActivityTests(harness_fixture._RealHarnessFixture):
    async def test_actual_runtime_with_local_search_fixture_preserves_metadata(self):
        self.http.tool_enabled = True
        self.http.tool_name = 'web_search'
        self.http.tool_arguments = {'queries': ['fixture query']}
        original_post = harness_fixture._ModelEndpoint.do_POST
        original_observe = HarnessObservability.observe
        metadata = []
        paths = []

        def observe(observer, method, payload):
            event = payload.get('event')
            if method == 'session.event' and isinstance(event, dict) and event.get('type') == 'tool/result':
                metadata.append(event['data'].get('meta'))
            return original_observe(observer, method, payload)

        def post(handler):
            if handler.path.endswith('/tools/search'):
                paths.append(handler.path)
                handler.rfile.read(int(handler.headers.get('Content-Length', '0')))
                body = json.dumps({'results': [
                    {'url': 'https://example.org/article', 'title': 'Example',
                     'snippet': 'Snippet', 'summary': 'Summary', 'date': '2026-01-01'},
                    {'url': 'https://example.org/' + '😀' * 1_100, 'title': 'Unicode', 'snippet': 'Excerpt', 'date': None},
                    {'url': 'https://example.org/' + 'a' * 2_100, 'title': 'Oversized', 'snippet': '', 'date': None},
                ]}).encode()
                handler.send_response(200)
                handler.send_header('Content-Type', 'application/json')
                handler.end_headers()
                handler.wfile.write(body)
                return
            return original_post(handler)

        with patch.object(harness_fixture._ModelEndpoint, 'do_POST', post), patch.object(HarnessObservability, 'observe', observe):
            thread = await self.server.create_thread()
            await self.server.start_turn(thread['id'], 'Search local fixture', deepseek_permission_mode='danger-full-access')
            await asyncio.wait_for(asyncio.gather(*tuple(self.server._tasks.values())), 35)
        self.assertEqual(paths, ['/v1/tools/search'])
        self.assertEqual(metadata[0]['sources'][0]['snippet'], 'Snippet')
        event = next(e for e in self.events if e.get('method') == 'item/completed'
                     and e.get('params', {}).get('item', {}).get('tool') == 'web_search')
        projected = browser_event(event)['params']['item']
        source = projected['webActivity']['sources'][0]
        self.assertEqual((source['title'], source['snippet'], source['publishedAt']), ('Example', 'Snippet', '2026-01-01'))
        self.assertEqual(len(projected['webActivity']['sources']), 2)
        self.assertEqual(projected['webActivity']['sources'][1]['title'], 'Unicode')
        self.assertTrue(projected['webActivity']['truncated'])
        history = await self.server.read_thread(thread['id'])
        item_id = event['params']['item']['id']
        self.assertEqual(activity_of(history['turns'][-1]['items'], item_id), projected['webActivity'])
        self.assertEqual(activity_of(thread_activity(history)['turns'][-1]['items'], item_id), projected['webActivity'])
        self.assertNotIn('result', next(i for i in history['turns'][-1]['items'] if i.get('id') == item_id))
        reopened = DeepSeekHarnessServer(self.root, self.root / 'threads.sqlite3', self.server.emit)
        reopened.home = self.server.home
        try:
            restored = await reopened.read_thread(thread['id'])
            self.assertEqual(activity_of(restored['turns'][-1]['items'], item_id), projected['webActivity'])
        finally:
            await reopened.close()
        await self.server.handoff_native(thread['id'], True)
        await self.server.handoff_native(thread['id'], False)
        imported = await self.server.read_thread(thread['id'])
        imported_tool = next(i for turn in imported['turns'] for i in turn['items'] if i.get('tool') == 'web_search')
        self.assertEqual(imported_tool['webActivity'], projected['webActivity'])
        self.assertNotIn('result', imported_tool)
        fresh = DeepSeekHarnessServer(self.root, self.root / 'import-only.sqlite3', self.server.emit)
        fresh.home = self.server.home
        try:
            self.assertEqual((await fresh.import_native())['imported'], 1)
            discovered = await fresh.read_thread(thread['id'])
            discovered_tool = next(i for turn in discovered['turns'] for i in turn['items'] if i.get('tool') == 'web_search')
            self.assertEqual(discovered_tool['webActivity'], projected['webActivity'])
        finally:
            await fresh.close()

    async def test_actual_runtime_with_local_fetch_fixture_keeps_status_and_url(self):
        self.http.tool_enabled = True
        self.http.tool_name = 'web_fetch'
        self.http.tool_arguments = {'url': f'http://127.0.0.1:{self.http.server_port}/fixture'}
        thread = await self.server.create_thread()
        await self.server.start_turn(thread['id'], 'Fetch local fixture', deepseek_permission_mode='danger-full-access')
        await asyncio.wait_for(asyncio.gather(*tuple(self.server._tasks.values())), 35)
        event = next(e for e in self.events if e.get('method') == 'item/completed'
                     and e.get('params', {}).get('item', {}).get('tool') == 'web_fetch')
        projected = browser_event(event)['params']['item']
        activity = projected['webActivity']
        self.assertEqual(activity['sources'][0]['fetchStatus'], 200)
        self.assertEqual(activity['sources'][0]['fetchedUrl'], self.http.tool_arguments['url'])
        self.assertFalse(activity['sources'][0]['truncated'])
        history = await self.server.read_thread(thread['id'])
        self.assertEqual(activity_of(history['turns'][-1]['items'], projected['id']), activity)
        await self.server.handoff_native(thread['id'], True)
        await self.server.handoff_native(thread['id'], False)
        imported = await self.server.read_thread(thread['id'])
        imported_tool = next(i for turn in imported['turns'] for i in turn['items'] if i.get('tool') == 'web_fetch')
        self.assertEqual(imported_tool['webActivity'], activity)

    async def test_actual_runtime_with_local_search_failure_keeps_error(self):
        self.http.tool_enabled = True
        self.http.tool_name = 'web_search'
        self.http.tool_arguments = {'queries': ['fixture failure']}
        original_post = harness_fixture._ModelEndpoint.do_POST

        def post(handler):
            if handler.path.endswith('/tools/search'):
                handler.rfile.read(int(handler.headers.get('Content-Length', '0')))
                handler.send_response(503)
                handler.end_headers()
                handler.wfile.write(b'fixture offline')
                return
            return original_post(handler)

        with patch.object(harness_fixture._ModelEndpoint, 'do_POST', post):
            thread = await self.server.create_thread()
            await self.server.start_turn(thread['id'], 'Search local fixture', deepseek_permission_mode='danger-full-access')
            await asyncio.wait_for(asyncio.gather(*tuple(self.server._tasks.values())), 35)
        event = next(e for e in self.events if e.get('method') == 'item/completed'
                     and e.get('params', {}).get('item', {}).get('tool') == 'web_search')
        item = browser_event(event)['params']['item']
        self.assertEqual(item['status'], 'failed')
        self.assertIn('503', item['webActivity']['error'])
        self.assertEqual(item['webActivity']['sources'], [])
        history = await self.server.read_thread(thread['id'])
        self.assertEqual(activity_of(history['turns'][-1]['items'], item['id']), item['webActivity'])
        await self.server.handoff_native(thread['id'], True)
        await self.server.handoff_native(thread['id'], False)
        imported = await self.server.read_thread(thread['id'])
        imported_tool = next(i for turn in imported['turns'] for i in turn['items'] if i.get('tool') == 'web_search')
        self.assertEqual(imported_tool['webActivity'], item['webActivity'])
        self.assertEqual(imported_tool['status'], 'failed')


if __name__ == '__main__':
    unittest.main()
