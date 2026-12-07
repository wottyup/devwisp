"""Production S0 mounting, identity, authoritative history and execution bindings."""
import asyncio
import copy
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import WebSocketDisconnect
from devwisp.app import create_app
from devwisp.features.navigation.index import Access, Message, MessageIndex, Source, IndexConflict
from devwisp.workbench import canonical_messages


class WorkbenchTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix='devwisp-s0-api-')
        self.root = Path(self.directory.name)
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(self.root/'auth.json'), 'DEVWISP_STATE_FILE': str(self.root/'state.sqlite3')}):
            self.app = create_app(self.root)
        self.service = self.app.state.workbench
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url='http://test:19887')
        self.token = self.app.state.auth.pair(self.app.state.auth.code)
        self.headers = {'Authorization': 'Bearer '+self.token}
        self.thread = {'id': 'native-one', 'cwd': str(self.root), 'status': {'type': 'idle'}, 'turns': [
            {'id': 't'+str(i), 'status': 'completed', 'items': [{'id': 'u'+str(i), 'type': 'userMessage', 'content': [{'type': 'text', 'text': 'question '+str(i)}]},
                {'id': 'a'+str(i), 'type': 'agentMessage', 'text': 'answer '+str(i)}]} for i in range(100)]}
        self.app.state.codex.read_thread = AsyncMock(side_effect=lambda *a, **k: copy.deepcopy(self.thread))
        self.app.state.codex.list_threads = AsyncMock(return_value=[{k:v for k,v in self.thread.items() if k != 'turns'}])
        self.app.state.claude_code.schedule_native_refresh = lambda: None
        self.app.state.claude_code.list_threads = lambda: []
        self.app.state.deepseek.list_threads = lambda: []
        self.app.state.antigravity.list_threads = lambda: []

    async def asyncTearDown(self):
        await self.service.close()
        await self.client.aclose()
        for engine in ('deepseek', 'antigravity', 'claude_code', 'codex'):
            await getattr(self.app.state, engine).close()
        self.app.state.shared_state.close()
        self.directory.cleanup()

    async def target(self, **overrides):
        response = await self.client.post('/api/v1/workbench/target', headers=self.headers,
            json={'threadId': self.thread['id'], 'cwd': '/wrong-untrusted-cwd', 'windowId': 'pane-one', **overrides})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    async def test_authenticated_stable_opaque_identity_and_authoritative_cwd(self):
        denied = await self.client.get('/api/v1/workbench/context')
        self.assertEqual(denied.status_code, 401)
        context = (await self.client.get('/api/v1/workbench/context', headers=self.headers)).json()
        self.assertNotIn(self.token, str(context))
        target = await self.target()
        self.assertEqual(target['cwd'], str(self.root))
        self.assertEqual(target['machineId'], context['machineId'])
        self.assertEqual(target['connectionId'], context['connectionId'])
        self.assertEqual(target['targetVersion'], (await self.target())['targetVersion'])
        second = self.app.state.auth.pair(self.app.state.auth.code)
        other = (await self.client.get('/api/v1/workbench/context', headers={'Authorization':'Bearer '+second})).json()
        self.assertEqual(other['machineId'], context['machineId'])
        self.assertNotEqual(other['ownerId'], context['ownerId'])
        self.assertNotEqual(other['connectionId'], context['connectionId'])

    async def test_sync_execution_handler_receives_verified_async_binding_and_deduplicates(self):
        target = await self.target()
        action = {'id': 'once', 'name': 'Once', 'command': "printf 'executed\\n' >> count.txt", 'cwd': '.', 'platform': 'any', 'environmentRef': None}
        saved = await self.client.put('/api/v1/execution/actions', headers=self.headers, json={'target':target, 'revision':0,'actions':[action]})
        self.assertEqual(saved.status_code, 200, saved.text)
        body = {'target': target, 'actionId':'once','requestId':'same-stable-request'}
        first = await self.client.post('/api/v1/execution/runs',headers=self.headers,json=body)
        second = await self.client.post('/api/v1/execution/runs',headers=self.headers,json=body)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(first.json()['runId'], second.json()['runId'])
        for _ in range(200):
            result = await self.client.post('/api/v1/execution/runs/'+first.json()['runId']+'/read',headers=self.headers,json={'target':target})
            if result.json()['state'] in {'succeeded','failed'}:
                break
            await asyncio.sleep(.01)
        self.assertEqual(result.json()['state'],'succeeded',result.text)
        self.assertEqual((self.root/'count.txt').read_text(),'executed\n')
        changed = {**target, 'workspaceId':'unverified'}
        response = await self.client.post('/api/v1/execution/actions/read',headers=self.headers,json={'target':changed})
        self.assertEqual(response.status_code,409,response.text)
        self.app.state.auth.revoke(self.token)
        self.assertEqual((await self.client.post('/api/v1/execution/actions/read',headers=self.headers,json={'target':target})).status_code,401)

    async def test_directory_change_invalidates_an_existing_project_action_target(self):
        target = await self.target()
        other = self.root/'other-project'; other.mkdir()
        self.thread['cwd'] = str(other)
        response = await self.client.post('/api/v1/execution/actions/read', headers=self.headers, json={'target':target})
        self.assertEqual(response.status_code,409,response.text)
        actual = await self.target()
        self.assertNotEqual(actual['workspaceId'],target['workspaceId'])
        self.assertNotEqual(actual['targetVersion'],target['targetVersion'])

    async def test_search_and_bounded_window_use_real_ids_and_changed_content_is_rejected(self):
        await self.service.build_index()
        self.assertEqual(self.service.progress['state'], 'complete')
        search = await self.client.get('/api/v1/navigation/messages/search', headers=self.headers, params={'q':'answer 50','project':'current','cwd':str(self.root)})
        self.assertEqual(search.status_code,200,search.text)
        hit = search.json()['hits'][0]
        self.assertEqual(hit['messageId'],'a50')
        params={'thread_id':self.thread['id'],'message_id':hit['messageId'],'revision':hit['revision']}
        window = await self.client.get('/api/v1/workbench/messages/window',headers=self.headers,params=params)
        self.assertEqual(window.status_code,200,window.text)
        value=window.json()
        self.assertEqual(len(value['messages']),41)
        self.assertTrue(value['thread']['historyPartial'])
        self.assertEqual(value['sourceId'],hit['source']['sourceId'])
        self.assertIn({'id':'a50','revision':hit['revision']},value['messages'])
        self.assertNotIn('u0',str(value['thread']))
        self.thread['turns'][50]['items'][1]['text']='changed'
        self.assertEqual((await self.client.get('/api/v1/workbench/messages/window',headers=self.headers,params=params)).status_code,409)

    async def test_persisted_user_translation_search_keeps_the_same_source(self):
        self.app.state.shared_state.record_translated_user_message(self.thread['id'],'r50','t50','question 50','原始中文问题')
        await self.service.build_index()
        for query,variant in [('原始中文问题','original'),('question 50','translation')]:
            response=await self.client.get('/api/v1/navigation/messages/search',headers=self.headers,params={'q':query,'project':'all'})
            hit=response.json()['hits'][0]
            self.assertEqual(hit['messageId'],'u50')
            self.assertEqual(hit['variant'],variant)
            response=await self.client.get('/api/v1/workbench/messages/window',headers=self.headers,params={'thread_id':self.thread['id'],'message_id':'u50','revision':hit['revision']})
            self.assertEqual(response.status_code,200,response.text)
            texts=[item.get('content') for turn in response.json()['thread']['turns'] for item in turn['items'] if item['id']=='u50']
            self.assertEqual(texts,[[{'type':'text','text':'question 50'}]])

    async def test_catalog_refresh_waits_for_an_inflight_history_snapshot(self):
        entered, release = threading.Event(), threading.Event()
        listed = asyncio.Event()
        original = self.service.index_thread

        def hold_snapshot(thread, translated):
            entered.set()
            if not release.wait(5):
                raise TimeoutError('Snapshot was not released')
            return original(thread, translated)

        async def catalog():
            listed.set()
            return [{k:v for k,v in self.thread.items() if k != 'turns'}]

        self.service.index_thread = hold_snapshot
        self.service.list_threads = catalog
        reader = asyncio.create_task(self.service.read_and_index(self.thread['id']))
        scanner = None
        try:
            self.assertTrue(await asyncio.to_thread(entered.wait, 5))
            with patch.object(self.service.index, 'declare', wraps=self.service.index.declare) as declare:
                scanner = asyncio.create_task(self.service.build_index())
                await asyncio.wait_for(listed.wait(), 5)
                # Refresh reached its catalog phase, but the active snapshot owns it.
                self.assertEqual(declare.call_count, 0)
                release.set()
                await asyncio.gather(reader, scanner)
            self.assertEqual(self.service.progress['state'], 'complete')
        finally:
            release.set()
            await asyncio.gather(reader, *([scanner] if scanner else []), return_exceptions=True)

    async def test_failed_authoritative_catalog_does_not_remove_native_sources(self):
        await self.service.build_index()
        from devwisp.codex_app_server import CodexRuntimeError
        self.app.state.codex.list_threads=AsyncMock(side_effect=CodexRuntimeError('unavailable'))
        await self.service.build_index()
        self.assertEqual(self.service.progress['state'],'failed')
        self.assertEqual(len(self.service.catalog_sources()),1)

    async def test_deleted_sources_disappear_after_authoritative_catalog_refresh(self):
        await self.service.build_index()
        self.app.state.codex.list_threads=AsyncMock(return_value=[])
        await self.service.build_index()
        response=await self.client.get('/api/v1/navigation/messages/search',headers=self.headers,params={'q':'answer','project':'all'})
        self.assertEqual(response.json()['hits'],[])

    async def test_real_preview_mount_resource_grants_and_pairing_revocation(self):
        denied=await self.client.post('/api/v1/preview/sessions',json={})
        self.assertEqual(denied.status_code,401)
        context=(await self.client.get('/api/v1/workbench/context',headers=self.headers)).json()
        response=await self.client.post('/api/v1/preview/sessions',headers=self.headers,json={'address':'http://127.0.0.1:19888','connectionId':context['connectionId'],'targetRevision':'actual-target','requestId':'preview-test'})
        self.assertEqual(response.status_code,200,response.text)
        session=response.json()
        self.assertIn(19887,self.service.preview.blocked_ports)
        self.app.state.auth.revoke(self.token)
        # This request deliberately has no bearer; only the resource capability is exempt.
        resource=await self.client.get(session['resourcePath'])
        self.assertIn(resource.status_code,(401,403,410),resource.text)
        self.assertEqual((await self.client.get('/api/v1/preview/sessions/'+session['id'],headers=self.headers)).status_code,401)

    async def test_live_event_marks_index_stale_and_shutdown_releases_subscription(self):
        await self.service.start(self.app.state.codex)
        await self.service.build_index()
        await self.app.state.codex._emit({'method':'turn/completed','params':{'threadId':self.thread['id'],'turn':{'id':'t99'}}})
        for _ in range(100):
            await asyncio.sleep(.01)
            response=await self.client.get('/api/v1/navigation/messages/search',headers=self.headers,params={'q':'answer 50','project':'all'})
            if response.json()['hits'][0]['stale']:
                break
        self.assertTrue(response.json()['hits'][0]['stale'])

    async def test_slow_index_notifications_do_not_block_health_or_repeated_socket_handshakes(self):
        await self.service.start(self.app.state.codex)
        await self.service.build_index()
        entered, release = threading.Event(), threading.Event()
        original = self.service.index.invalidate
        loop_thread = threading.get_ident()
        worker_threads = []

        def slow_invalidation(*args, **kwargs):
            worker_threads.append(threading.get_ident())
            entered.set()
            release.wait(3)
            return original(*args, **kwargs)

        endpoint = next(route.endpoint for route in self.app.routes if getattr(route, 'path', '') == '/api/v1/codex/ws')
        self.app.state.codex.connect = AsyncMock(return_value={'connected': True, 'available': True})
        sockets = []

        class Socket:
            def __init__(inner):
                inner.incoming, inner.outgoing = asyncio.Queue(), asyncio.Queue()
                inner.incoming.put_nowait({'type': 'codex.client.hello', 'protocol_version': 1, 'token': self.token})
            async def accept(inner): pass
            async def close(inner, **kwargs): pass
            async def send_json(inner, event): await inner.outgoing.put(event)
            async def receive_json(inner):
                event = await inner.incoming.get()
                if event is None: raise WebSocketDisconnect()
                return event

        with patch.object(self.service.index, 'invalidate', side_effect=slow_invalidation):
            await self.app.state.codex._emit({'type': 'threads.changed'})
            self.assertTrue(await asyncio.to_thread(entered.wait, 2))
            try:
                self.assertNotEqual(worker_threads, [loop_thread], 'Index persistence must not run on the HTTP/WebSocket event loop')
                for _ in range(6):
                    response = await asyncio.wait_for(self.client.get('/health'), .5)
                    self.assertEqual(response.status_code, 200)
                    socket = Socket()
                    task = asyncio.create_task(endpoint(socket))
                    sockets.append((socket, task))
                    event = await asyncio.wait_for(socket.outgoing.get(), .5)
                    self.assertEqual(event['type'], 'connection')
                    self.assertTrue(event['connected'])
                    await socket.incoming.put({'type': 'ping', 'id': 'responsive'})
                    self.assertEqual((await asyncio.wait_for(socket.outgoing.get(), .5))['id'], 'responsive')
                    await socket.incoming.put(None)
                    await asyncio.wait_for(task, .5)
            finally:
                release.set()
                for socket, task in sockets:
                    task.cancel()
                await asyncio.gather(*(task for _, task in sockets), return_exceptions=True)
                await self.service.close()

    async def test_cancelled_index_reader_keeps_lock_until_worker_finishes(self):
        entered, release = threading.Event(), threading.Event()
        original = self.service.index_thread

        def slow_snapshot(*args):
            entered.set()
            release.wait(3)
            return original(*args)

        with patch.object(self.service, 'index_thread', side_effect=slow_snapshot):
            reader = asyncio.create_task(self.service.read_and_index(self.thread['id']))
            try:
                self.assertTrue(await asyncio.to_thread(entered.wait, 2))
                reader.cancel()
                await asyncio.sleep(0)
                self.assertTrue(self.service.index_lock.locked())
                self.assertFalse(reader.done())
            finally:
                release.set()
                await asyncio.gather(reader, return_exceptions=True)
        self.assertFalse(self.service.index_lock.locked())
        self.assertTrue(reader.cancelled())

    async def test_catalog_persistence_runs_outside_event_loop(self):
        thread_ids = []
        original = self.service.reconcile_catalog

        def reconcile(*args):
            thread_ids.append(threading.get_ident())
            return original(*args)

        with patch.object(self.service, 'reconcile_catalog', side_effect=reconcile):
            await self.service.build_index()
        self.assertEqual(self.service.progress['state'], 'complete')
        self.assertEqual(len(thread_ids), 1)
        self.assertNotEqual(thread_ids[0], threading.get_ident())


class IndexInvalidationTests(unittest.TestCase):
    def test_batch_invalidation_is_scoped_idempotent_and_discards_only_staged_content(self):
        with tempfile.TemporaryDirectory() as directory:
            index = MessageIndex(Path(directory) / 'index.sqlite3')
            one, two, other = [Source(machine, 'codex', thread) for machine, thread in [('local', 'one'), ('local', 'two'), ('remote', 'one')]]
            for source in (one, two, other):
                version = index.declare(source, cwd=directory, title=source.thread_id)
                token = index.begin(source, 'first', expected_version=version, expected_count=1)
                index.append(token, 0, [Message('message', 'turn', 'assistant', 'stable searchable answer')])
                index.finish(token, last_page=0)
            index.set_catalog_complete('local', True)
            version = index.declare(one, cwd=directory, title='one')
            staged = index.begin(one, 'second', expected_version=version, expected_count=1)
            index.append(staged, 0, [Message('draft', 'turn', 'assistant', 'unpublished draft')])
            index.invalidate('local', thread_id='one')
            with index._connection() as db:
                states = dict(db.execute('SELECT key,state FROM sources'))
                self.assertEqual(states, {one.key(): 'stale', two.key(): 'ready', other.key(): 'ready'})
                self.assertEqual(db.execute('SELECT COUNT(*) FROM pages WHERE token=?', (staged,)).fetchone()[0], 0)
                self.assertEqual(db.execute('SELECT COUNT(*) FROM messages WHERE generation=?', (staged,)).fetchone()[0], 0)
                self.assertEqual(db.execute('SELECT COUNT(*) FROM messages').fetchone()[0], 3)
            with self.assertRaises(IndexConflict):
                index.finish(staged, last_page=0)
            index.invalidate('local', catalog_changed=True)
            with index._connection() as db:
                revision = db.execute("SELECT value FROM settings WHERE key='revision'").fetchone()[0]
                self.assertEqual(db.execute("SELECT catalog_complete FROM machines WHERE id='local'").fetchone()[0], 0)
            for _ in range(20):
                index.invalidate('local', catalog_changed=True)
                index.invalidate('local', thread_id='one')
            with index._connection() as db:
                self.assertEqual(db.execute("SELECT value FROM settings WHERE key='revision'").fetchone()[0], revision)
            self.assertEqual(len(index.search(Access('local'), 'searchable', project='all')['hits']), 2)
            index.invalidate('local', thread_id='one', deleted=True)
            self.assertEqual(len(index.search(Access('local'), 'searchable', project='all')['hits']), 1)
            self.assertEqual(len(index.search(Access('remote'), 'searchable', project='all')['hits']), 1)
            with self.assertRaises(ValueError):
                index.invalidate('local', deleted=True)


class CanonicalTests(unittest.TestCase):
    def test_null_content_questions_and_assistant_grouping(self):
        thread={'turns':[{'id':'turn','items':[{'id':'skip','type':'userMessage','content':None},
            {'id':'first','type':'agentMessage','questions':[{'title':' Which? ','options':[{'label':' One '}]}]},
            {'id':'second','type':'agentMessage','text':'Follow up'}]}]}
        messages=canonical_messages(thread)
        self.assertEqual(len(messages),1)
        self.assertEqual(messages[0].message_id,'first')
        self.assertEqual(messages[0].original,'Which?\n- One\n\nFollow up')

if __name__=='__main__':
    unittest.main()
