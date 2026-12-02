from __future__ import annotations

import asyncio
import json
import os
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx

from devwisp.app import create_app
from devwisp.deepseek_harness import DeepSeekHarnessServer, HarnessWebToolsUnsupported
from devwisp.shared_state import QueueConflictError
from devwisp.web_tools import WebToolsService
from devwisp.web_tools_mcp import WebToolsBroker
from devwisp.web_tools_settings import WebToolsSettingsStore
from test_deepseek_harness import _RealHarnessFixture
from test_web_tools_turn_policy import assert_turn_projection


class _HarnessWebFixture(_RealHarnessFixture):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.web_requests = []
        self.slow_opened, self.slow_closed = asyncio.Event(), asyncio.Event()
        self.web_server = await asyncio.start_server(self.handle_web, '127.0.0.1', 0)
        self.web_base = 'http://127.0.0.1:' + str(self.web_server.sockets[0].getsockname()[1])
        settings = WebToolsSettingsStore(self.root / 'web-settings')
        settings.update({'provider': 'searxng', 'endpoint': self.web_base + '/search', 'allowPrivateNetwork': True})
        self.settings = settings
        self.broker = WebToolsBroker(WebToolsService(settings), on_activity=self.server.record_web_tool_activity)
        await self.broker.start()
        self.server.enable_web_tools(self.broker)
        self.addAsyncCleanup(self.close_web)

    async def close_web(self):
        await self.broker.close()
        self.web_server.close()
        await self.web_server.wait_closed()

    async def handle_web(self, reader, writer):
        try:
            raw = await reader.readuntil(b'\r\n\r\n')
            path = raw.decode('latin1').split('\r\n', 1)[0].split(' ')[1]
            self.web_requests.append(path)
            route = urlsplit(path).path
            if route == '/slow':
                self.slow_opened.set()
                await reader.read()
                self.slow_closed.set()
                return
            if route == '/search':
                query = parse_qs(urlsplit(path).query)['q'][0]
                if query == 'bad':
                    status, mime, body = '503 Unavailable', 'text/plain', b'private failure'
                else:
                    status, mime = '200 OK', 'application/json'
                    body = json.dumps({'results': [{'url': 'https://example.org/' + query,
                                                     'title': query, 'content': 'summary'}]}).encode()
            elif route == '/missing':
                status, mime, body = '404 Not Found', 'text/plain', b'private failure'
            else:
                status, mime, body = '200 OK', 'text/html', b'<title>Fixture page</title><p>PRIVATE PAGE BODY</p>'
            writer.write(f'HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n'.encode() + body)
            await writer.drain()
        except (ConnectionError, asyncio.IncompleteReadError):
            pass
        finally:
            writer.close()
            try:
                await writer.wait_closed()
            except ConnectionError:
                pass

    @staticmethod
    def shared_items(history):
        return [(turn['id'], item) for turn in history['turns'] for item in turn['items']
                if item.get('server') == 'devwisp_web']

    async def finish(self, thread):
        task = self.server._tasks.get(thread)
        if task:
            await asyncio.wait_for(asyncio.gather(task, return_exceptions=True), 60)
        return await self.server.read_thread(thread)

    def calls(self, *calls):
        self.http.tool_batch_tag = 'web-' + uuid4().hex
        self.http.tool_batches = [list(calls)]

    async def rejected_capability(self, capability):
        reader, writer = await asyncio.open_connection('127.0.0.1', self.broker.port)
        try:
            writer.write((json.dumps({'token': capability, 'name': 'web_search',
                                      'arguments': {'queries': ['stale']}}) + '\n').encode())
            await writer.drain()
            return json.loads(await asyncio.wait_for(reader.readline(), 5))
        finally:
            writer.close()
            await writer.wait_closed()


class HarnessWebToolsTests(_HarnessWebFixture):

    async def test_real_sdk_search_fetch_and_activity(self):
        thread = (await self.server.create_thread())['id']
        self.http.tool_batch_tag = 'web-' + uuid4().hex
        self.http.tool_batches = [[('mcp__devwisp_web__web_search', {'queries': ['good', 'bad']}),
                                   ('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/page'})]]
        turn = await self.server.start_turn(thread, 'Use the shared web tools',
                                            web_tools={'search': True, 'fetch': True})
        history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, turn, {'search': True, 'fetch': True}, self.events)
        self.assertEqual(history['turns'][-1]['status'], 'completed', history)
        names = {tool['name'] for tool in self.http.requests[0]['tools']}
        self.assertIn('mcp__devwisp_web__web_search', names)
        self.assertIn('mcp__devwisp_web__web_fetch', names)
        shared = self.shared_items(history)
        self.assertEqual(len(shared), 2, history)
        self.assertTrue(all(item_turn == turn for item_turn, _ in shared))
        search = next(item for _, item in shared if item['tool'] == 'web_search')
        fetch = next(item for _, item in shared if item['tool'] == 'web_fetch')
        self.assertEqual(search['webActivity']['sources'][0]['title'], 'good')
        self.assertIn('503', search['webActivity']['error'])
        self.assertEqual(fetch['webActivity']['sources'][0]['fetchStatus'], 200)
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(history))
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(self.events))
        self.assertFalse(self.broker._active)
        self.assertNotIn(thread, self.server._runtimes)
        expected = {item['id']: item['webActivity'] for _, item in shared}
        fresh = DeepSeekHarnessServer(self.root, self.root / 'fresh.sqlite3', self.server.emit)
        fresh.home = self.server.home
        try:
            self.assertEqual((await fresh.import_native())['imported'], 1)
            imported = await fresh.read_thread(thread)
            imported_shared = self.shared_items(imported)
            self.assertEqual({item['id']: item['webActivity'] for _, item in imported_shared}, expected)
            for imported_turn, _ in imported_shared:
                containing = next(value for value in imported['turns'] if value['id'] == imported_turn)
                self.assertNotIn('webTools', containing)
                self.assertTrue(any(item['type'] == 'userMessage' for item in containing['items']))
                self.assertTrue(any(item['type'] == 'agentMessage' for item in containing['items']))
            self.assertNotIn('PRIVATE PAGE BODY', json.dumps(imported))
        finally:
            await fresh.close()
        await self.server.handoff_native(thread, True)
        await self.server.handoff_native(thread, False)
        returned = await self.server.read_thread(thread)
        returned_shared = self.shared_items(returned)
        self.assertEqual({item['id']: item['webActivity'] for _, item in returned_shared}, expected)
        returned_turn = returned_shared[0][0]
        self.assertEqual(self.server.turn_web_tools(thread, returned_turn), {'search': True, 'fetch': True})
        self.assertEqual(next(value for value in returned['turns'] if value['id'] == returned_turn)['webTools'],
                         {'search': True, 'fetch': True})
        self.calls(('mcp__devwisp_web__web_search', {'queries': ['after-handoff']}))
        new_turn = await self.server.start_turn(thread, 'Resume after desktop handoff',
                                                web_tools={'search': True, 'fetch': False})
        history = await self.finish(thread)
        self.assertEqual(history['turns'][-1]['status'], 'completed', history)
        self.assertEqual(next(item for item_turn, item in self.shared_items(history) if item_turn == new_turn)
                         ['webActivity']['sources'][0]['title'], 'after-handoff')
        self.assertTrue(self.server._connection.execute('SELECT 1 FROM harness_native_turn_map WHERE thread_id=?', (thread,)).fetchone())
        await self.server.delete_thread(thread)
        self.assertFalse(self.server._connection.execute('SELECT 1 FROM harness_native_turn_map WHERE thread_id=?', (thread,)).fetchone())

    async def test_runtime_rotation_per_tool_permissions_and_stale_grants(self):
        thread = (await self.server.create_thread())['id']
        first_turn = await self.server.start_turn(thread, 'Shared tools are disabled')
        first = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, first_turn, {'search': False, 'fetch': False}, self.events)
        self.assertEqual(first['turns'][-1]['status'], 'completed', first)
        self.assertFalse(self.shared_items(first))
        self.assertFalse(any(tool['name'].startswith('mcp__devwisp_web__') for tool in self.http.requests[-1]['tools']))
        original_runtime = self.server._runtimes[thread]
        capabilities = []
        bind = self.broker.bind_turn

        async def capture(grant):
            token = await bind(grant)
            capabilities.append(token)
            return token

        with patch.object(self.broker, 'bind_turn', side_effect=capture):
            self.calls(('mcp__devwisp_web__web_search', {'queries': ['first']}),
                       ('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/page'}))
            search_turn = await self.server.start_turn(thread, 'Search only', web_tools={'search': True, 'fetch': False})
            history = await self.finish(thread)
            await assert_turn_projection(self, self.server, thread, search_turn, {'search': True, 'fetch': False}, self.events)
            self.assertEqual(history['turns'][-1]['status'], 'completed', history)
            self.assertTrue(original_runtime.closed.is_set())
            self.assertEqual([item['tool'] for item_turn, item in self.shared_items(history) if item_turn == search_turn], ['web_search'])
            self.assertFalse(any(path.startswith('/page') for path in self.web_requests))
            self.assertEqual((await self.rejected_capability(capabilities[0]))['code'], 'unauthorized')
            self.calls(('mcp__devwisp_web__web_search', {'queries': ['denied']}),
                       ('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/page'}))
            fetch_turn = await self.server.start_turn(thread, 'Fetch only', web_tools={'search': False, 'fetch': True})
            history = await self.finish(thread)
            await assert_turn_projection(self, self.server, thread, fetch_turn, {'search': False, 'fetch': True}, self.events)
            self.assertEqual(history['turns'][-1]['status'], 'completed', history)
            self.assertNotEqual(capabilities[0], capabilities[1])
            self.assertEqual([item['tool'] for item_turn, item in self.shared_items(history) if item_turn == fetch_turn], ['web_fetch'])
            self.assertFalse(any('q=denied' in path for path in self.web_requests))
            self.assertEqual((await self.rejected_capability(capabilities[0]))['code'], 'unauthorized')
        del self.http.tool_batches
        await self.server.start_turn(thread, 'Disable shared tools again')
        await self.finish(thread)
        resumed_runtime = self.server._runtimes[thread]
        await self.server.start_turn(thread, 'Reuse the disabled runtime')
        history = await self.finish(thread)
        self.assertIs(self.server._runtimes[thread], resumed_runtime)
        self.assertEqual(history['turns'][-1]['status'], 'completed', history)
        self.assertEqual(len(self.shared_items(history)), 2)
        reopened = DeepSeekHarnessServer(self.root, self.server.database_path, self.server.emit)
        try:
            saved = await reopened.read_thread(thread)
            policies = {value['id']: value.get('webTools') for value in saved['turns']}
            self.assertEqual(policies[first_turn], {'search': False, 'fetch': False})
            self.assertEqual(policies[search_turn], {'search': True, 'fetch': False})
            self.assertEqual(policies[fetch_turn], {'search': False, 'fetch': True})
        finally:
            await reopened.close()

    async def test_stop_closes_real_http_and_scrubs_final_mcp_environment(self):
        thread = (await self.server.create_thread())['id']
        old_capabilities = []
        bind = self.broker.bind_turn

        async def capture(grant):
            token = await bind(grant)
            old_capabilities.append(token)
            return token

        self.calls(('mcp__devwisp_web__web_search', {'queries': ['old-turn']}))
        with patch.object(self.broker, 'bind_turn', side_effect=capture):
            old_turn = await self.server.start_turn(thread, 'Previous turn', web_tools={'search': True, 'fetch': False})
            await self.finish(thread)
        self.calls(('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/slow'}))
        hooks = self.root / 'startup-hooks'
        hooks.mkdir()
        marker = self.root / 'startup-hook-ran'
        (hooks / 'sitecustomize.py').write_text(
            "import os\nfrom pathlib import Path\nPath(os.environ['DEVWISP_TEST_HOOK_MARKER']).touch()\n")
        sentinels = {'DEVWISP_TEST_PAIR_SECRET': 'pair-sentinel', 'TAVILY_API_KEY': 'provider-sentinel',
                     'DEVWISP_AUTH_FILE': str(self.root / 'pairing-sentinel'),
                     'DEVWISP_HARNESS_API_KEY': 'harness-model-sentinel', 'DEEPSEEK_API_KEY': 'deepseek-model-sentinel',
                     'ANTHROPIC_API_KEY': 'model-sentinel', 'PYTHONPATH': str(hooks),
                     'DEVWISP_TEST_HOOK_MARKER': str(marker)}
        with patch.dict(os.environ, sentinels):
            turn = await self.server.start_turn(thread, 'Read the slow page', web_tools={'search': False, 'fetch': True})
            await asyncio.wait_for(self.slow_opened.wait(), 20)
            other = (await self.server.create_thread())['id']
            del self.http.tool_batches
            other_turn = await self.server.start_turn(other, 'No shared tools')
            await self.finish(other)
            await assert_turn_projection(self, self.server, other, other_turn,
                                         {'search': False, 'fetch': False}, self.events)
            self.assertEqual((await self.server.read_thread(thread, tail_turns=1))['turns'][0]['webTools'],
                             {'search': False, 'fetch': True})
            self.assertNotEqual(turn, old_turn)
            self.assertEqual((await self.rejected_capability(old_capabilities[0]))['code'], 'unauthorized')
            self.assertFalse(any('q=stale' in path for path in self.web_requests))
            if Path('/proc/self/environ').is_file():
                root_pid = self.server._runtimes[thread].runtime.client._proc.pid
                pending, descendants = [root_pid], set()
                while pending:
                    pid = pending.pop()
                    if pid in descendants:
                        continue
                    descendants.add(pid)
                    try:
                        pending.extend(int(child) for child in Path(f'/proc/{pid}/task/{pid}/children').read_text().split())
                    except (FileNotFoundError, ProcessLookupError):
                        pass
                mcp_pids = []
                for pid in descendants:
                    try:
                        if b'web_tools_mcp_stdio.py' in Path(f'/proc/{pid}/cmdline').read_bytes():
                            mcp_pids.append(pid)
                    except (FileNotFoundError, ProcessLookupError):
                        pass
                self.assertEqual(len(mcp_pids), 1, descendants)
                environment = Path(f'/proc/{mcp_pids[0]}/environ').read_bytes().split(b'\0')
                keys = {entry.split(b'=', 1)[0] for entry in environment if b'=' in entry}
                self.assertIn(b'DEVWISP_WEB_CAPABILITY', keys)
                self.assertFalse(keys.intersection(key.encode() for key in sentinels))
            self.assertFalse(marker.exists())
            self.assertTrue(await self.server.interrupt(thread, turn))
            await asyncio.wait_for(self.slow_closed.wait(), 10)
            history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, turn, {'search': False, 'fetch': True}, self.events)
        self.assertEqual(history['turns'][-1]['status'], 'stopped', history)
        shared = [(item_turn, item) for item_turn, item in self.shared_items(history) if item_turn == turn]
        self.assertEqual(len(shared), 1, history)
        self.assertEqual(shared[0][1]['status'], 'cancelled')
        self.assertFalse(self.broker._active)
        self.assertNotIn(thread, self.server._runtimes)

    async def test_sdk_exit_cancels_active_web_connection(self):
        thread = (await self.server.create_thread())['id']
        self.calls(('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/slow'}))
        await self.server.start_turn(thread, 'Read until SDK exits', web_tools={'search': False, 'fetch': True})
        await asyncio.wait_for(self.slow_opened.wait(), 20)
        process = self.server._runtimes[thread].runtime.client._proc
        process.terminate()
        await asyncio.wait_for(self.slow_closed.wait(), 15)
        history = await self.finish(thread)
        self.assertIn(history['turns'][-1]['status'], {'failed', 'stopped'})
        self.assertEqual(self.shared_items(history)[-1][1]['status'], 'cancelled')
        self.assertFalse(self.broker._active)

    async def test_failed_mcp_start_revokes_grant_before_retry(self):
        thread = (await self.server.create_thread())['id']
        configuration = self.broker.stdio_config

        def broken(capability):
            config = configuration(capability)
            config['command'] = str(self.root / 'missing-executable')
            return config

        with patch.object(self.broker, 'stdio_config', side_effect=broken):
            failed_turn = await self.server.start_turn(thread, 'Start without MCP', web_tools={'search': True, 'fetch': False})
            history = await self.finish(thread)
        await assert_turn_projection(self, self.server, thread, failed_turn, {'search': True, 'fetch': False}, self.events)
        self.assertEqual(history['turns'][-1]['status'], 'failed', history)
        self.assertIn('共享网页工具启动失败', json.dumps(history, ensure_ascii=False))
        self.assertFalse(self.broker._active)
        self.assertNotIn(thread, self.server._runtimes)
        self.assertFalse(self.http.requests)
        self.assertFalse(self.web_requests)
        self.calls(('mcp__devwisp_web__web_search', {'queries': ['after-failure']}))
        await self.server.start_turn(thread, 'Retry search', web_tools={'search': True, 'fetch': False})
        history = await self.finish(thread)
        self.assertEqual(history['turns'][-1]['status'], 'completed', history)
        self.assertEqual(self.shared_items(history)[-1][1]['webActivity']['sources'][0]['title'], 'after-failure')

    async def test_handoff_preserves_verified_source_missing_from_native_result(self):
        thread = (await self.server.create_thread())['id']
        statuses = []

        async def stop_after_result(event):
            await self.server.record_web_tool_activity(event)
            statuses.append(event['status'])
            if event['status'] == 'completed':
                await self.broker.revoke_turn(self.broker._active[thread].capability)

        self.broker.on_activity = stop_after_result
        self.calls(('mcp__devwisp_web__web_search', {'queries': ['retained']}))
        turn = await self.server.start_turn(thread, 'Search then revoke', web_tools={'search': True, 'fetch': False})
        history = await self.finish(thread)
        shared = self.shared_items(history)
        self.assertEqual(len(shared), 1, history)
        self.assertEqual(shared[0][0], turn)
        self.assertEqual(shared[0][1]['status'], 'cancelled')
        self.assertEqual(shared[0][1]['webActivity']['sources'][0]['title'], 'retained')
        self.assertEqual(statuses[-2:], ['completed', 'cancelled'])
        fresh = DeepSeekHarnessServer(self.root, self.root / 'cancel-fresh.sqlite3', self.server.emit)
        fresh.home = self.server.home
        try:
            await fresh.import_native()
            self.assertFalse(self.shared_items(await fresh.read_thread(thread)))
        finally:
            await fresh.close()
        await self.server.handoff_native(thread, True)
        await self.server.handoff_native(thread, False)
        returned = await self.server.read_thread(thread)
        retained = self.shared_items(returned)
        self.assertEqual(len(retained), 1, returned)
        self.assertEqual(retained[0][1], shared[0][1])
        self.assertTrue(retained[0][0].startswith('native-'))
        self.assertEqual(self.server.turn_web_tools(thread, retained[0][0]), {'search': True, 'fetch': False})
        await self.server.handoff_native(thread, True)
        await self.server.handoff_native(thread, False)
        returned_again = await self.server.read_thread(thread)
        retained_again = self.shared_items(returned_again)
        self.assertEqual(len(retained_again), 1, returned_again)
        self.assertEqual(retained_again[0], retained[0])
        self.assertEqual(self.server.turn_web_tools(thread, retained_again[0][0]), {'search': True, 'fetch': False})

    async def test_two_threads_and_missing_search_provider(self):
        first, second = [(await self.server.create_thread())['id'] for _ in range(2)]
        self.calls(('mcp__devwisp_web__web_search', {'queries': ['thread-a']}),
                   ('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/page'}))
        turn_a, turn_b = await asyncio.gather(
            self.server.start_turn(first, 'Search only', web_tools={'search': True, 'fetch': False}),
            self.server.start_turn(second, 'Fetch only', web_tools={'search': False, 'fetch': True}))
        history_a, history_b = await asyncio.gather(self.finish(first), self.finish(second))
        self.assertEqual(history_a['turns'][-1]['status'], 'completed', history_a)
        self.assertEqual(history_b['turns'][-1]['status'], 'completed', history_b)
        a, b = self.shared_items(history_a), self.shared_items(history_b)
        self.assertEqual([(turn, item['tool']) for turn, item in a], [(turn_a, 'web_search')])
        self.assertEqual([(turn, item['tool']) for turn, item in b], [(turn_b, 'web_fetch')])
        self.assertNotEqual(a[0][1]['id'], b[0][1]['id'])
        self.settings.update({'provider': 'none', 'endpoint': ''})
        self.calls(('mcp__devwisp_web__web_search', {'queries': ['unconfigured']}))
        failed_turn = await self.server.start_turn(first, 'Unconfigured search', web_tools={'search': True, 'fetch': False})
        history_a = await self.finish(first)
        failed = next(item for turn, item in self.shared_items(history_a) if turn == failed_turn)
        self.assertEqual(failed['status'], 'failed')
        self.assertIn('尚未配置', failed['webActivity']['error'])
        self.assertEqual(failed['webActivity']['sources'], [])
        self.assertEqual(len(self.shared_items(await self.server.read_thread(second))), 1)
        self.calls(('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/missing'}))
        missing_turn = await self.server.start_turn(second, 'Missing page', web_tools={'search': False, 'fetch': True})
        history_b = await self.finish(second)
        missing = next(item for turn, item in self.shared_items(history_b) if turn == missing_turn)
        self.assertEqual(missing['status'], 'failed')
        self.assertIn('404', missing['webActivity']['error'])
        self.assertEqual(missing['webActivity']['sources'], [])
        fresh = DeepSeekHarnessServer(self.root, self.root / 'failed-fresh.sqlite3', self.server.emit)
        fresh.home = self.server.home
        try:
            await fresh.import_native()
            recovered = next(item for _, item in self.shared_items(await fresh.read_thread(first)) if item['id'] == failed['id'])
            self.assertEqual(recovered['status'], 'failed')
            self.assertEqual(recovered['webActivity'], failed['webActivity'])
            recovered_missing = next(item for _, item in self.shared_items(await fresh.read_thread(second)) if item['id'] == missing['id'])
            self.assertEqual(recovered_missing['webActivity'], missing['webActivity'])
        finally:
            await fresh.close()

    async def test_native_scan_only_projects_exact_shared_tool_results(self):
        session = str(uuid4())
        now = int(datetime.now(timezone.utc).timestamp() * 1000)
        path = self.server.home / 'sessions' / 'fixture' / session / 'session.v4.jsonl.zstd'
        path.parent.mkdir(parents=True)
        value = {'callId': 'a' * 32, 'content': 'PRIVATE PAGE BODY',
                 'webActivity': {'kind': 'search', 'sources': [{'url': 'https://example.org/good',
                                 'title': 'Source', 'secret': 'PRIVATE PAGE BODY'}], 'queries': ['q']}}
        rows = [
            {'type': 'session', 'version': 4, 'id': session, 'cwd': str(self.root), 'createdAt': now},
            {'type': 'agent-preset/selected', 'data': {'agentPreset': 'standard'}},
            {'type': 'turn/start', 'data': {'turn': 1}},
            {'type': 'user/message', 'data': {'message': {'content': [{'type': 'text', 'text': 'test'}]}}},
        ]
        for call_id, name, result in (
            ('ordinary', 'bash', value), ('spoof', 'mcp__devwisp_web__web_search_extra', value),
            ('invalid', 'mcp__devwisp_web__web_search', {**value, 'callId': 'invalid'}),
            ('actual', 'mcp__devwisp_web__web_search', value),
        ):
            rows.extend([
                {'type': 'tool/call', 'data': {'turn': 1, 'callId': call_id, 'name': name, 'arguments': '{}'}},
                {'type': 'tool/result', 'data': {'turn': 1, 'message': {'toolCallId': call_id,
                    'content': [{'type': 'text', 'text': json.dumps(result)}], 'isError': False}}},
            ])
        rows.extend([
            {'type': 'assistant/message', 'data': {'message': {'content': [{'type': 'text', 'text': 'done'}]}}},
            {'type': 'turn/end', 'data': {'turn': 1, 'reason': {'kind': 'completed'}}},
        ])
        for seq, row in enumerate(rows):
            row.update(seq=seq, time=now + seq)
        data = ('\n'.join(json.dumps(row) for row in rows) + '\n').encode()
        script = ("const fs=require('node:fs'),z=require('node:zlib');let b=[];"
                  "process.stdin.on('data',x=>b.push(x));process.stdin.on('end',()=>"
                  "fs.writeFileSync(process.argv[1],z.zstdCompressSync(Buffer.concat(b))));")
        process = await asyncio.create_subprocess_exec('node', '-e', script, str(path), stdin=asyncio.subprocess.PIPE,
                                                       stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
        _, stderr = await process.communicate(data)
        self.assertEqual(process.returncode, 0, stderr.decode())
        self.assertEqual((await self.server.import_native())['imported'], 1)
        history = await self.server.read_thread('deepseek:' + session)
        shared = self.shared_items(history)
        self.assertEqual(len(shared), 1, history)
        self.assertEqual(shared[0][1]['id'], 'web-' + 'a' * 32)
        self.assertEqual(shared[0][1]['webActivity']['sources'][0]['title'], 'Source')
        self.assertNotIn('PRIVATE PAGE BODY', json.dumps(history))

    async def test_each_agent_preset_exposes_and_calls_shared_search(self):
        for preset in ('standard', 'minimal', 'cordis'):
            with self.subTest(preset=preset):
                thread = (await self.server.create_thread())['id']
                self.calls(('mcp__devwisp_web__web_search', {'queries': [preset]}))
                request_index = len(self.http.requests)
                turn = await self.server.start_turn(thread, 'Search with this preset', deepseek_agent_preset=preset,
                                                    web_tools={'search': True, 'fetch': False})
                history = await self.finish(thread)
                self.assertEqual(history['turns'][-1]['status'], 'completed', history)
                names = {tool['name'] for tool in self.http.requests[request_index]['tools']}
                self.assertIn('mcp__devwisp_web__web_search', names)
                self.assertEqual([(item_turn, item['webActivity']['sources'][0]['title'])
                                  for item_turn, item in self.shared_items(history)], [(turn, preset)])

    async def test_ptc_and_legacy_reject_shared_tools_without_changing_disabled_behavior(self):
        for preset in ('ptc', 'legacy'):
            with self.subTest(preset=preset):
                thread = (await self.server.create_thread())['id']
                if preset == 'legacy':
                    with self.server._connection:
                        self.server._connection.execute('UPDATE claude_threads SET agent_preset=? WHERE thread_id=?', (preset, thread))
                before = len(self.http.requests)
                with self.assertRaisesRegex(HarnessWebToolsUnsupported, '原生记录无法安全恢复'):
                    await self.server.start_turn(thread, 'Unsupported', deepseek_agent_preset=preset,
                                                 web_tools={'search': True, 'fetch': False})
                self.assertEqual(len(self.http.requests), before)
                self.assertNotIn(thread, self.server._tasks)
                self.assertNotIn(thread, self.broker._active)
                await self.server.start_turn(thread, 'Existing behavior', deepseek_agent_preset=preset)
                history = await self.finish(thread)
                self.assertEqual(history['turns'][-1]['status'], 'completed', history)
                self.assertFalse(self.shared_items(history))


class HarnessWebToolsApiTests(_HarnessWebFixture):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        app_dir = self.root / 'app'
        app_dir.mkdir()
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(app_dir / 'auth.json'),
                                     'DEVWISP_STATE_FILE': str(app_dir / 'state.sqlite3'),
                                     'DSH_HOME': str(app_dir / 'native'),
                                     'CLAUDE_CONFIG_DIR': str(app_dir / 'claude')}):
            self.app = create_app(self.root)
        self.app.state.deepseek.save_settings('deepseek-v4-flash', f'http://127.0.0.1:{self.http.server_port}', 'local-test-placeholder')
        self.app.state.deepseek.emit = self.server.emit
        self.app.state.web_tools_settings.update({'provider': 'searxng', 'endpoint': self.web_base + '/search',
                                                   'allowPrivateNetwork': True})
        self.app.state.auth.token_hashes.add(self.app.state.auth._token_hash('paired-token'))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url='http://test',
                                        headers={'Authorization': 'Bearer paired-token'})
        await self.app.state.web_tools_broker.start()
        await self.app.state.terminal_handoff.start()
        await self.app.state.permission_broker.start()
        self.app_deepseek_closed = False
        self.addAsyncCleanup(self.close_app)

    async def close_app(self):
        await self.client.aclose()
        if not self.app_deepseek_closed:
            await self.app.state.deepseek.close()
        await self.app.state.claude_code.close()
        await self.app.state.antigravity.close()
        await self.app.state.web_tools_broker.close()
        await self.app.state.terminal_handoff.close()
        await self.app.state.permission_broker.close()
        await self.app.state.codex.close()
        self.app.state.local_usage.close()
        self.app.state.shared_state.close()

    async def finish_app(self, thread):
        task = self.app.state.deepseek._tasks.get(thread)
        if task:
            await asyncio.wait_for(asyncio.gather(task, return_exceptions=True), 60)
        return await self.app.state.deepseek.read_thread(thread)

    async def test_api_live_steer_and_queued_policy_snapshots(self):
        anonymous = await self.client.get('/api/v1/web-tools/capabilities', headers={'Authorization': ''})
        self.assertEqual(anonymous.status_code, 401)
        capabilities = (await self.client.get('/api/v1/web-tools/capabilities')).json()
        self.assertEqual(capabilities['engines']['deepseek-harness'], {'search': True, 'fetch': True})
        self.assertEqual(capabilities['engines']['claude-code'], {'search': True, 'fetch': True})
        self.assertEqual(capabilities['engines']['codex'], {'search': False, 'fetch': False})
        self.assertEqual(capabilities['engines']['antigravity'], {'search': True, 'fetch': True})
        self.assertNotIn('group', capabilities)
        thread = (await self.app.state.deepseek.create_thread())['id']
        endpoint = f'/api/v1/codex/threads/{thread}'
        for policy in (None, {'search': 1, 'fetch': False}, {'search': True},
                       {'search': False, 'fetch': False, 'extra': True}):
            response = await self.client.post(endpoint + '/turns', json={'prompt': 'x', 'web_tools': policy})
            self.assertEqual(response.status_code, 422, response.text)
        self.assertFalse(self.http.requests)
        self.http.hold_first = threading.Event()
        self.addCleanup(self.http.hold_first.set)
        self.calls(('mcp__devwisp_web__web_search', {'queries': ['initial']}))
        body = {'prompt': 'Initial search', 'request_id': str(uuid4()), 'web_tools': {'search': True, 'fetch': False}}
        started = await self.client.post(endpoint + '/turns', json=body)
        self.assertEqual(started.status_code, 200, started.text)
        retry = await self.client.post(endpoint + '/turns', json=body)
        self.assertEqual(retry.json(), started.json())
        conflict = await self.client.post(endpoint + '/turns', json={**body, 'web_tools': {'search': False, 'fetch': True}})
        self.assertEqual(conflict.status_code, 409)
        turn = started.json()['turn_id']
        await asyncio.wait_for(self.app.state.deepseek._turn_inputs[thread].ready.wait(), 20)
        capability = self.app.state.deepseek._turn_inputs[thread].web_capability
        conflict = await self.client.post(endpoint + '/steer', json={
            'prompt': 'Incorrect permissions', 'request_id': 'conflict-1234', 'web_tools': {'search': False, 'fetch': True}})
        self.assertEqual(conflict.status_code, 409, conflict.text)
        inherited = await self.client.post(endpoint + '/steer', json={'prompt': 'Keep searching', 'request_id': 'inherit-1234'})
        self.assertEqual(inherited.status_code, 200, inherited.text)
        self.assertEqual(inherited.json()['turn_id'], turn)
        queue_url = f'/api/v1/codex/queue/{thread}'
        queued = {'id': 'different-policy-01', 'text': 'Fetch next', 'requestText': 'Fetch next',
                  'createdAt': datetime.now(timezone.utc).isoformat(), 'webTools': {'search': False, 'fetch': True}}
        self.assertEqual((await self.client.post(queue_url + '/enqueue', json=queued)).status_code, 200)
        pending = await self.client.post(queue_url + '/send-now', json={'message_id': queued['id']})
        self.assertFalse(pending.json()['sent'])
        self.assertEqual(pending.json()['queue'][0]['webTools'], queued['webTools'])
        same = {**queued, 'id': 'same-policy-0001', 'text': 'More search', 'requestText': 'More search',
                'webTools': {'search': True, 'fetch': False}}
        self.assertEqual((await self.client.post(queue_url + '/enqueue', json=same)).status_code, 200)
        sent = await self.client.post(queue_url + '/send-now', json={'message_id': same['id']})
        self.assertTrue(sent.json()['sent'], sent.text)
        self.assertEqual(self.app.state.deepseek._turn_inputs[thread].web_capability, capability)
        self.http.hold_first.set()
        history = await self.finish_app(thread)
        self.assertEqual(history['turns'][-1]['status'], 'completed', history)
        await assert_turn_projection(self, self.app.state.deepseek, thread, turn,
                                     {'search': True, 'fetch': False}, self.events)
        self.calls(('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/page'}))
        await self.app.state.shared_queue.advance(thread)
        history = await self.finish_app(thread)
        self.assertEqual([item['tool'] for _, item in self.shared_items(history)], ['web_search', 'web_fetch'])
        self.assertEqual(len(history['turns']), 2, history)
        self.assertEqual(self.app.state.shared_state.queue(thread), [])

    async def test_api_stopped_continue_and_scheduled_snapshot(self):
        thread = (await self.app.state.deepseek.create_thread())['id']
        endpoint = f'/api/v1/codex/threads/{thread}'
        self.calls(('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/slow'}))
        response = await self.client.post(endpoint + '/turns', json={
            'prompt': 'Read slow page', 'request_id': 'slow-turn-1234', 'web_tools': {'search': False, 'fetch': True}})
        self.assertEqual(response.status_code, 200, response.text)
        old_turn = response.json()['turn_id']
        await asyncio.wait_for(self.slow_opened.wait(), 20)
        interrupted = await self.client.post(endpoint + '/interrupt', json={'turn_id': old_turn})
        self.assertTrue(interrupted.json()['interrupted'])
        await asyncio.wait_for(self.slow_closed.wait(), 10)
        await self.finish_app(thread)
        payload = {'id': 'continue-harness-01', 'text': 'Fetch', 'requestText': 'Fetch',
                   'createdAt': datetime.now(timezone.utc).isoformat(), 'interrupted_turn_id': old_turn}
        conflict = await self.client.post(endpoint + '/continue', json={**payload, 'webTools': {'search': True, 'fetch': False}})
        self.assertEqual(conflict.status_code, 409, conflict.text)
        self.calls(('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/page'}))
        continued = await self.client.post(endpoint + '/continue', json=payload)
        self.assertEqual(continued.status_code, 200, continued.text)
        resumed_turn = continued.json()['turn_id']
        history = await self.finish_app(thread)
        await assert_turn_projection(self, self.app.state.deepseek, thread, old_turn,
                                     {'search': False, 'fetch': True}, self.events, latest=False)
        await assert_turn_projection(self, self.app.state.deepseek, thread, resumed_turn,
                                     {'search': False, 'fetch': True}, self.events)
        for params in ({}, {'tail_turns': 1}):
            response = await self.client.get(endpoint, params=params)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()['turns'][-1]['webTools'], {'search': False, 'fetch': True})
        self.assertEqual(self.app.state.deepseek.turn_web_tools(thread, resumed_turn), {'search': False, 'fetch': True})
        self.assertEqual([item['status'] for _, item in self.shared_items(history)], ['cancelled', 'completed'])
        queue_url = f'/api/v1/codex/queue/{thread}'
        scheduled = {'id': 'scheduled-harness-01', 'text': 'Search', 'requestText': 'Search',
                     'createdAt': datetime.now(timezone.utc).isoformat(),
                     'scheduledAt': (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
                     'webTools': {'search': True, 'fetch': False}}
        response = await self.client.post(queue_url + '/schedule', json=scheduled)
        self.assertEqual(response.status_code, 200, response.text)
        await self.app.state.shared_queue.advance(thread)
        self.assertEqual(self.app.state.shared_state.queue(thread)[0]['webTools'], scheduled['webTools'])
        self.calls(('mcp__devwisp_web__web_search', {'queries': ['scheduled']}))
        with patch('devwisp.shared_state._scheduled_datetime', return_value=datetime.now(timezone.utc) - timedelta(seconds=1)):
            await self.app.state.shared_queue.advance(thread)
        history = await self.finish_app(thread)
        self.assertEqual(self.shared_items(history)[-1][1]['webActivity']['sources'][0]['title'], 'scheduled')
        self.assertEqual(self.app.state.shared_state.queue(thread), [])

    async def test_unsupported_presets_reject_and_old_queue_stays_pending(self):
        for preset in ('ptc', 'legacy'):
            with self.subTest(preset=preset):
                thread = (await self.app.state.deepseek.create_thread())['id']
                if preset == 'legacy':
                    with self.app.state.deepseek._connection:
                        self.app.state.deepseek._connection.execute(
                            'UPDATE claude_threads SET agent_preset=? WHERE thread_id=?', (preset, thread))
                endpoint = f'/api/v1/codex/threads/{thread}'
                body = {'prompt': 'x', 'deepseek_agent_preset': preset,
                        'web_tools': {'search': True, 'fetch': False}}
                response = await self.client.post(endpoint + '/turns', json=body)
                self.assertEqual(response.status_code, 422, response.text)
                self.assertIn('原生记录无法安全恢复', response.text)
                queue_body = {'id': f'old-{preset}-queue-01', 'text': 'x', 'requestText': 'x',
                              'createdAt': datetime.now(timezone.utc).isoformat(), 'deepseekAgentPreset': preset,
                              'webTools': {'search': True, 'fetch': False}}
                queue_url = f'/api/v1/codex/queue/{thread}'
                queued = await self.client.post(queue_url + '/enqueue', json=queue_body)
                self.assertEqual(queued.status_code, 422, queued.text)
                self.app.state.shared_state.enqueue(thread, {**queue_body, 'images': [], 'documents': []})
                await self.app.state.shared_queue.advance(thread)
                pending = self.app.state.shared_state.queue(thread)
                self.assertEqual(pending[0]['deliveryState'], 'pending')
                self.assertIn('原生记录无法安全恢复', pending[0]['blockedReason'])
                self.assertFalse(self.http.requests)

    async def test_translation_retry_and_idempotent_receipt_keep_harness_snapshot(self):
        thread = (await self.app.state.deepseek.create_thread())['id']
        store = self.app.state.shared_state
        policy = {'search': True, 'fetch': False}
        translation = {'provider': 'google', 'style': 'natural'}
        payload = {'id': 'harness-translation-01', 'text': 'hello', 'requestText': 'hello',
                   'images': [], 'documents': [], 'createdAt': datetime.now(timezone.utc).isoformat(),
                   'webTools': policy, 'translation': translation, 'translationStatus': 'pending'}
        self.assertTrue(store.enqueue_translating(thread, payload))
        self.assertFalse(store.enqueue_translating(thread, payload))
        self.assertTrue(store.resolve_translation(thread, payload['id'], 'hello', translation, error='temporary'))
        store.retry_translation(thread, payload['id'])
        self.assertEqual(store.queue(thread)[0]['webTools'], policy)
        self.assertTrue(store.resolve_translation(thread, payload['id'], 'hello', translation, translated_text='你好'))
        store.delivered(thread, payload['id'], 'turn-id', new_turn=True)
        self.assertFalse(store.enqueue_translating(thread, payload))
        with self.assertRaisesRegex(QueueConflictError, '编号已用于'):
            store.enqueue_translating(thread, {**payload, 'webTools': {'search': False, 'fetch': True}})

    async def test_app_server_close_cancels_active_web_connection(self):
        thread = (await self.app.state.deepseek.create_thread())['id']
        self.calls(('mcp__devwisp_web__web_fetch', {'url': self.web_base + '/slow'}))
        response = await self.client.post(f'/api/v1/codex/threads/{thread}/turns', json={
            'prompt': 'Shutdown while fetching', 'web_tools': {'search': False, 'fetch': True}})
        self.assertEqual(response.status_code, 200, response.text)
        await asyncio.wait_for(self.slow_opened.wait(), 20)
        await self.app.state.deepseek.close()
        self.app_deepseek_closed = True
        await asyncio.wait_for(self.slow_closed.wait(), 10)
        self.assertFalse(self.app.state.web_tools_broker._active)
