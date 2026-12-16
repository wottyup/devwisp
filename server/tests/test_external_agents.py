"""External protocol transport, durability, authorization and group delivery contracts."""
from __future__ import annotations

import asyncio
import copy
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx

from api_fixture import request
from devwisp.app import create_app
from devwisp.features.agent_providers.service import AgentError, AgentProviders, PROTOCOL, now
from examples.external_agent import create_example
from devwisp.features.workgroups import workflow
from devwisp.features.workgroups.external import execute as execute_external


class ExternalAgentsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.db = sqlite3.connect(self.root / 'state.db', isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.addCleanup(self.db.close)
        self.remote = create_example(self.root / 'remote.db', 'test-service-token')
        self.addCleanup(self.remote.state.db.close)
        self.transport = httpx.ASGITransport(app=self.remote)
        self.service = AgentProviders(self.db, self.root / 'credentials', self.transport)
        self.addAsyncCleanup(self.service.close)
        self.addAsyncCleanup(self.stop_remote)
        self.provider = self.service.save_provider({'name': 'Echo', 'endpoint': 'http://example.test/agent/v1',
            'token': 'test-service-token', 'allowedCapabilities': ['example.echo'],
            'resourceScope': {'machineIds': '*', 'projects': '*', 'resourceIds': '*'}})
        self.pid = self.provider['providerId']
        await self.service.probe(self.pid)

    async def stop_remote(self):
        tasks = list(self.remote.state.workers.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    def payload(self, instruction='Hello'):
        return {'protocolVersion': '1.0', 'instruction': instruction, 'requiredCapabilities': ['example.echo'],
                'scope': {'operations': ['example.echo'], 'writePaths': []}, 'target': {}, 'inputs': []}

    async def complete(self, task_id):
        async def poll():
            while True:
                result = await self.service.sync(task_id)
                if result.get('snapshot', {}).get('state') == 'succeeded':
                    return result
                await asyncio.sleep(.02)
        return await asyncio.wait_for(poll(), 5)

    async def test_secrets_hidden_and_configuration_revision_checked(self):
        public = self.service.provider(self.pid)
        self.assertNotIn('credentialFile', public)
        self.assertNotIn('test-service-token', json.dumps(public))
        secret = next((self.root / 'credentials').glob('*.secret'))
        self.assertEqual(secret.stat().st_mode & 0o777, 0o600)
        with self.assertRaises(AgentError) as error:
            self.service.save_provider({'revision': 50, 'enabled': False}, self.pid)
        self.assertEqual(error.exception.code, 'revision_conflict')

    async def test_idempotence_events_and_restart_reuse_original_task(self):
        task_id = str(uuid4())
        payload = self.payload()
        self.service.prepare(self.pid, task_id, payload)
        result = await self.complete(task_id)
        self.assertEqual(result['snapshot']['state'], 'succeeded')
        self.service.prepare(self.pid, task_id, payload)
        replacement = AgentProviders(self.db, self.root / 'credentials', self.transport)
        await replacement.sync(task_id)
        events = replacement.events(task_id)['events']
        self.assertEqual(len(events), 3)
        self.assertEqual([e['sequence'] for e in events], [1, 2, 3])
        self.assertEqual(self.remote.state.db.execute('SELECT COUNT(*) FROM tasks').fetchone()[0], 1)
        with self.assertRaises(AgentError) as error:
            replacement.prepare(self.pid, task_id, self.payload('different'))
        self.assertEqual(error.exception.code, 'idempotency_conflict')

    async def test_lost_receipt_queries_same_id_without_reexecuting(self):
        task_id = str(uuid4())
        self.service.prepare(self.pid, task_id, self.payload())
        original = self.service.request
        lost = False

        async def lose_receipt(connection, method, path, body=None, **kwargs):
            nonlocal lost
            response = await original(connection, method, path, body, **kwargs)
            if method == 'PUT' and not lost:
                lost = True
                raise AgentError(503, 'agent_unavailable', 'Lost receipt', retryable=True)
            return response

        with patch.object(self.service, 'request', side_effect=lose_receipt):
            with self.assertRaises(AgentError):
                await self.service.sync(task_id)
        self.assertEqual(self.service.task(task_id)['observation'], 'unknown')
        result = await self.complete(task_id)
        self.assertEqual(result['snapshot']['state'], 'succeeded')
        self.assertEqual(self.remote.state.db.execute('SELECT COUNT(*) FROM tasks').fetchone()[0], 1)

    async def test_cancel_before_delivery_creates_remote_tombstone(self):
        task_id = str(uuid4())
        self.service.prepare(self.pid, task_id, self.payload())
        result = await self.service.cancel(task_id)
        self.assertEqual(result['snapshot']['state'], 'cancelled')
        connection = self.service.provider(self.pid, private=True)
        late = await self.service.request(connection, 'PUT', '/tasks/' + task_id, self.payload())
        self.assertEqual(late['state'], 'cancelled')
        self.assertFalse(self.remote.state.workers)

    async def test_disable_preserves_running_task_credentials_and_result(self):
        task_id = str(uuid4())
        self.service.prepare(self.pid, task_id, self.payload())
        self.service.save_provider({'revision': 1, 'enabled': False}, self.pid)
        with self.assertRaises(AgentError) as error:
            self.service.prepare(self.pid, str(uuid4()), self.payload())
        self.assertEqual(error.exception.code, 'provider_disabled')
        self.assertEqual((await self.complete(task_id))['snapshot']['state'], 'succeeded')

    async def test_scopes_concurrency_and_code_delivery_fail_closed(self):
        with self.assertRaises(AgentError) as error:
            self.service.prepare(self.pid, str(uuid4()), {**self.payload(), 'requiredCapabilities': ['project.deploy']})
        self.assertEqual(error.exception.code, 'scope_denied')
        with self.assertRaises(AgentError) as error:
            self.service.prepare(self.pid, str(uuid4()), {**self.payload(), 'scope': {'operations': ['example.echo'], 'writePaths': ['app.py']}})
        self.assertEqual(error.exception.code, 'unsupported_capability')
        self.service.prepare(self.pid, str(uuid4()), self.payload())
        with self.assertRaises(AgentError) as error:
            self.service.prepare(self.pid, str(uuid4()), self.payload())
        self.assertEqual(error.exception.code, 'capacity_exceeded')

    async def test_malformed_event_does_not_advance_cursor_or_partially_commit(self):
        task_id = str(uuid4())
        self.service.prepare(self.pid, task_id, self.payload())
        original = self.service.request

        async def corrupt(connection, method, path, body=None, **kwargs):
            result = await original(connection, method, path, body, **kwargs)
            if '/events?' in path:
                result['events'].append({'eventId': 'bad', 'sequence': 0})
            return result

        with patch.object(self.service, 'request', side_effect=corrupt):
            with self.assertRaises(AgentError):
                await self.service.sync(task_id)
        self.assertIsNone(self.service.task(task_id)['cursor'])
        self.assertEqual(self.service.events(task_id)['events'], [])
        await self.complete(task_id)
        self.assertEqual(len(self.service.events(task_id)['events']), 3)

    async def test_terminal_snapshot_is_not_rewritten_by_late_running_reply(self):
        task_id = str(uuid4())
        self.service.prepare(self.pid, task_id, self.payload())
        result = await self.complete(task_id)
        snapshot = result['snapshot']
        private = self.service.task(task_id, private=True)
        late = {**snapshot, 'state': 'running', 'revision': snapshot['revision'] + 1}
        self.assertEqual(self.service.validate_snapshot(private, late), snapshot)

    async def test_event_and_cursor_transaction_rolls_back_on_storage_failure(self):
        task_id = str(uuid4())
        self.service.prepare(self.pid, task_id, self.payload())
        self.db.execute("CREATE TRIGGER reject_snapshot BEFORE INSERT ON external_agent_tasks WHEN NEW.state != 'unknown' BEGIN SELECT RAISE(ABORT,'fixture disk failure'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            await self.service.sync(task_id)
        self.assertEqual(self.service.events(task_id)['events'], [])
        self.assertIsNone(self.service.task(task_id)['cursor'])
        self.db.execute('DROP TRIGGER reject_snapshot')
        await self.complete(task_id)
        self.assertEqual(len(self.service.events(task_id)['events']), 3)

    async def test_narrow_resource_scope_requires_an_explicit_authorized_target(self):
        self.service.save_provider({'revision': 1, 'resourceScope': {'machineIds': '*', 'projects': '*', 'resourceIds': ['site-1']}}, self.pid)
        for target in ({}, {'resourceIds': ['site-2']}):
            with self.assertRaises(AgentError) as error:
                self.service.prepare(self.pid, str(uuid4()), {**self.payload(), 'target': target})
            self.assertEqual(error.exception.code, 'scope_denied')
        self.service.prepare(self.pid, str(uuid4()), {**self.payload(), 'target': {'resourceIds': ['site-1']}})

    async def test_different_connectors_cannot_write_the_same_resource(self):
        self.service.prepare(self.pid, str(uuid4()), {**self.payload(), 'target': {'machineId': 'machine-1', 'resourceIds': ['site-1']}})
        other = self.service.save_provider({'name': 'Other', 'endpoint': 'http://other.test/agent/v1', 'token': 'test-service-token',
            'allowedCapabilities': ['example.echo'], 'resourceScope': {'machineIds': '*', 'projects': '*', 'resourceIds': '*'}})
        await self.service.probe(other['providerId'])
        connection = self.service.provider(other['providerId'], private=True)
        connection['manifest']['agentId'] = 'different-agent'
        self.db.execute('UPDATE agent_providers SET data=? WHERE id=?', (json.dumps(connection), other['providerId']))
        with self.assertRaises(AgentError) as error:
            self.service.prepare(other['providerId'], str(uuid4()), {**self.payload(), 'target': {'machineId': 'machine-1', 'resourceIds': ['site-1']}})
        self.assertEqual(error.exception.code, 'resource_busy')

    async def test_decision_and_artifact_proxy_validate_scope_ownership_and_bytes(self):
        task_id = str(uuid4())
        self.service.prepare(self.pid, task_id, self.payload())
        private = self.service.task(task_id, private=True)
        private['connection']['manifest']['features'].update(decisions=True, artifacts=True)
        snapshot = {'taskId': task_id, 'agentId': 'example-echo', 'revision': 1, 'state': 'waiting_input',
            'createdAt': now(), 'updatedAt': now(), 'lastHeartbeatAt': now(), 'lastEventCursor': None,
            'pendingDecisions': [{'decisionId': 'question', 'kind': 'question', 'title': 'Choose',
                'schema': {'type': 'object', 'required': ['service'], 'additionalProperties': False, 'properties': {'service': {'type': 'string', 'enum': ['app', 'worker']}}}}],
            'result': None, 'error': None}
        private['snapshot'] = snapshot
        self.service.save_task(private)
        calls = []
        async def respond(req):
            self.assertEqual(req.headers['authorization'], 'Bearer test-service-token')
            calls.append(req.url.path)
            if '/artifacts/' in req.url.path:
                return httpx.Response(200, content=b'log')
            return httpx.Response(200, json={**snapshot, 'state': 'succeeded', 'revision': 2, 'pendingDecisions': [],
                'result': {'outcome': 'success', 'summary': 'Done', 'artifacts': [{'artifactId': 'file', 'name': 'log.txt', 'mediaType': 'text/plain', 'bytes': 3}]}})
        self.service.transport = httpx.MockTransport(respond)
        with self.assertRaises(AgentError):
            await self.service.decide(task_id, 'question', {'requestId': str(uuid4()), 'expectedRevision': 1, 'answer': {'service': 'forbidden'}})
        self.assertEqual(calls, [])
        await self.service.decide(task_id, 'question', {'requestId': str(uuid4()), 'expectedRevision': 1, 'answer': {'service': 'app'}})
        self.assertTrue(self.service.task(task_id)['eventsPending'])
        content, metadata = await self.service.artifact(task_id, 'file')
        self.assertEqual(content, b'log')
        self.assertEqual(metadata['bytes'], 3)
        with self.assertRaises(AgentError):
            await self.service.artifact(task_id, 'foreign-artifact')
        private = self.service.task(task_id, private=True)
        private['snapshot']['result']['artifacts'][0]['bytes'] = 100
        self.service.save_task(private)
        with self.assertRaises(AgentError) as error:
            await self.service.artifact(task_id, 'file')
        self.assertEqual(error.exception.code, 'artifact_changed')

    async def test_worker_recovers_prepared_task_after_restart(self):
        task_id = str(uuid4())
        self.service.prepare(self.pid, task_id, self.payload())
        await self.service.start()
        async def wait():
            while self.service.task(task_id).get('snapshot', {}).get('state') != 'succeeded':
                await asyncio.sleep(.02)
        await asyncio.wait_for(wait(), 5)

    async def test_endpoint_metadata_redirect_and_plaintext_public_blocked(self):
        for endpoint, expected in [('http://169.254.169.254/agent/v1', 'endpoint_denied'), ('http://8.8.8.8/agent/v1', 'https_required')]:
            connection = {**self.service.provider(self.pid, private=True), 'endpoint': endpoint}
            live = AgentProviders(self.db, self.root / 'credentials')
            with self.assertRaises(AgentError) as error:
                await live.request(connection, 'GET', '/manifest')
            self.assertEqual(error.exception.code, expected)


class ExternalGroupsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(self.root / 'auth.json'), 'DEVWISP_STATE_FILE': str(self.root / 'state.db')}):
            self.app = create_app(self.root)
        state = self.app.state
        state.auth.accepts = lambda token: token == 'fixture-token'
        self.addCleanup(state.shared_state.close)
        self.addCleanup(state.local_usage.close)
        self.group_service = state.workgroups
        self.addAsyncCleanup(self.group_service.close)
        self.addAsyncCleanup(state.agent_providers.close)
        self.remote = create_example(self.root / 'remote.db', 'service-token')
        self.addCleanup(self.remote.state.db.close)
        state.agent_providers.transport = httpx.ASGITransport(app=self.remote)
        self.agents = state.agent_providers
        for engine in (state.codex, state.claude_code, state.deepseek, state.antigravity):
            self.addAsyncCleanup(engine.close)
        self.tid = str(uuid4())
        self.mid = str(uuid4())
        self.active, self.turns = {}, []
        self.thread = {'id': self.tid, 'cwd': str(self.root), 'turns': self.turns, 'status': {'type': 'idle'}}
        state.codex.read_thread = AsyncMock(side_effect=lambda *args, **kwargs: copy.deepcopy(self.thread))
        state.codex._active_turn_id = AsyncMock(side_effect=self.active.get)

        async def send(tid, prompt, *args, **kwargs):
            turn = {'id': str(uuid4()), 'status': 'inProgress', 'items': []}
            self.turns.append(turn)
            self.active[tid] = turn['id']
            return {'turn': turn}
        state.codex.start_turn = AsyncMock(side_effect=send)
        await self.group_service.start()
        code, provider = await request(self.app, 'POST', '/api/v1/agent-providers', {'name': 'Echo', 'endpoint': 'http://example.test/agent/v1',
            'token': 'service-token', 'allowedCapabilities': ['example.echo'], 'resourceScope': {'machineIds': '*', 'projects': '*', 'resourceIds': '*'}})
        self.assertEqual(code, 201, provider)
        self.pid = provider['providerId']
        self.assertEqual((await request(self.app, 'POST', '/api/v1/agent-providers/' + self.pid + '/probe'))[0], 200)
        self.base = '/api/v1/workgroups/' + str(uuid4())
        self.config = {'revision': 0, 'name': 'Mixed group', 'leaderId': self.tid, 'supportsExternalAgents': True,
            'members': [{'threadId': self.tid, 'name': 'Leader'}, {'memberId': self.mid, 'kind': 'external_agent', 'providerId': self.pid, 'name': 'Echo'}]}
        code, self.group = await request(self.app, 'PUT', self.base, self.config)
        self.assertEqual(code, 200, self.group)

    async def wait(self, predicate):
        async def poll():
            while not predicate():
                await asyncio.sleep(.02)
        await asyncio.wait_for(poll(), 8)

    async def finish(self, report):
        turn = self.turns[-1]
        turn.update(status='completed', items=[{'type': 'agentMessage', 'id': 'answer', 'text': json.dumps(report)}])
        self.active.pop(self.tid, None)
        await self.app.state.codex._emit({'type': 'notification', 'method': 'turn/completed', 'params': {'threadId': self.tid, 'turnId': turn['id'], 'turn': turn}})

    async def test_external_delivery_requires_native_leader_review(self):
        self.assertNotIn('threadId', self.group['members'][1])
        body = {'id': str(uuid4()), 'revision': 1, 'mode': 'develop', 'text': 'Echo hello', 'targetId': self.mid}
        code, run = await request(self.app, 'POST', self.base + '/messages', body)
        self.assertEqual(code, 200, run)
        await self.wait(lambda: bool(self.active))
        await self.finish({'summary': 'Dispatch', 'tasks': [{'member': 2, 'task': 'Echo hello', 'scope': []}]})
        await self.wait(lambda: len(self.turns) == 2)
        current = self.group_service.store.read(self.group['id'], body['id'])
        self.assertEqual(current['status'], 'active')
        work = next(job for job in current['jobs'] if job['stage'] == 'work')
        self.assertEqual(work['status'], 'done')
        self.assertEqual(work['reviewSnapshot']['kind'], 'external')
        self.assertNotIn('turnId', work)
        await self.finish({'decision': 'accept', 'summary': 'Verified', 'evidence': 'Echo output matches request'})
        await self.wait(lambda: self.group_service.store.read(self.group['id'], body['id'])['status'] == 'complete')

    async def test_pairing_and_old_client_cannot_remove_external_members(self):
        code, _ = await request(self.app, 'GET', '/api/v1/agent-providers', authorized=False)
        self.assertEqual(code, 401)
        code, _ = await request(self.app, 'PUT', self.base, {**self.config, 'revision': 1, 'supportsExternalAgents': False, 'members': self.config['members'][:1]})
        self.assertEqual(code, 409)
        self.assertEqual(len(self.group_service.store.group(self.group['id'])['members']), 2)

    async def test_http_task_endpoints_redact_credentials_and_validate_types(self):
        task_id = str(uuid4())
        path = '/api/v1/agent-providers/' + self.pid + '/tasks/' + task_id
        body = {'instruction': 'hello', 'requiredCapabilities': ['example.echo'], 'scope': {'operations': ['example.echo']}}
        code, task = await request(self.app, 'PUT', path, body)
        self.assertEqual(code, 200, task)
        self.assertNotIn('connection', task)
        code, synced = await request(self.app, 'POST', '/api/v1/agent-tasks/' + task_id + '/sync')
        self.assertEqual(code, 200, synced)
        code, _ = await request(self.app, 'PUT', path, {**body, 'target': {'resourceIds': 'not-a-list'}})
        self.assertEqual(code, 422)

    async def test_project_discovery_filters_resources_capabilities_and_private_metadata(self):
        self.agents.save_provider({'revision': 1, 'resourceScope': {'machineIds': '*', 'projects': '*', 'containers': ['r1'], 'resourceIds': ['r1']}}, self.pid)
        async def projects(_request):
            return httpx.Response(200, json={'items': [{'projectId': 'p1', 'machineId': 'm1', 'name': 'Project',
                'workspace': '/project', 'revision': 'r1', 'environment': {'PASSWORD': 'private-value'},
                'allowedCapabilities': ['example.echo', 'project.deploy'], 'containers': [
                    {'resourceId': 'r1', 'name': 'Allowed', 'environment': {'PASSWORD': 'container-private'}},
                    {'resourceId': 'r2', 'name': 'Forbidden'}]}], 'nextCursor': None})
        self.agents.transport = httpx.MockTransport(projects)
        code, page = await request(self.app, 'GET', '/api/v1/agent-providers/' + self.pid + '/projects')
        self.assertEqual(code, 200, page)
        self.assertEqual(page['items'][0]['allowedCapabilities'], ['example.echo'])
        self.assertEqual([c['resourceId'] for c in page['items'][0]['containers']], ['r1'])
        self.assertNotIn('private', json.dumps(page))

    def prepared_branch(self):
        item = workflow.job('work', 2, 'Echo after recovery')
        run = {'id': str(uuid4()), 'groupId': self.group['id'], 'mode': 'develop', 'status': 'active', 'revision': 1,
               'workflowVersion': 4, 'members': self.group['members'], 'leader': 1, 'target': 2,
               'text': 'Recovery', 'createdAt': now(), 'settings': {}, 'context': [], 'jobs': [item],
               'fingerprint': str(uuid4()), 'attachments': {'images': [], 'documents': []}, 'reworks': 0}
        workflow.normalize(run)
        self.group_service.store.add(run)
        payload = {'protocolVersion': '1.0', 'instruction': item['instruction'], 'requiredCapabilities': ['example.echo'],
                   'scope': {'operations': ['example.echo'], 'writePaths': []}, 'target': {}, 'inputs': [],
                   'origin': {'jobId': item['id'], 'roundId': run['id'], 'groupId': run['groupId']}}
        self.agents.prepare(self.pid, item['id'], payload)
        return run, item

    async def test_group_recovers_task_saved_before_group_binding_even_when_provider_disabled(self):
        run, item = self.prepared_branch()
        self.agents.save_provider({'revision': 1, 'enabled': False}, self.pid)
        with patch.object(self.agents, 'prepare', side_effect=AssertionError('Must reuse persisted binding')):
            await execute_external(self.group_service, run, item, self.group['members'][1])
        self.assertEqual(item['status'], 'done', item)
        self.assertEqual(item['externalTaskId'], item['id'])
        self.assertNotIn('turnId', item)
        self.assertEqual(item['reviewSnapshot']['kind'], 'external')

    async def test_stop_recovers_unbound_task_and_sends_cancellation_before_creation(self):
        run, item = self.prepared_branch()
        await self.group_service.control(run['groupId'], run['id'], 'stop', run['revision'])
        await self.wait(lambda: self.group_service.store.read(run['groupId'], run['id'])['status'] == 'stopped')
        self.assertEqual(self.agents.task(item['id'])['snapshot']['state'], 'cancelled')
        self.assertEqual(self.remote.state.db.execute('SELECT COUNT(*) FROM tasks').fetchone()[0], 1)
