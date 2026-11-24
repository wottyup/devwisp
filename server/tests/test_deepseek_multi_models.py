"""Multiple selectable models share one private API profile."""
from __future__ import annotations

import asyncio
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from devwisp.native_engine_config import NativeEngineConfigError
from devwisp.native_engine_connection import check_connection
from test_deepseek_harness import _HarnessFixture, _RealHarnessFixture


MODELS = [{'model': 'fast-model', 'displayName': 'Fast'}, {'model': 'smart-model', 'displayName': 'Smart'}]


class DeepSeekMultiModelTests(_HarnessFixture):
    def draft(self, **changes):
        return {'profileId': 'local', 'name': '本机当前配置', 'model': 'fast-model', 'models': MODELS,
                'baseUrl': 'https://gateway.example/v1', 'protocol': 'chat', 'apiKey': 'fixture-secret',
                'expectedRevision': self.server.profiles()['profilesRevision'], **changes}

    async def test_single_model_migration_is_read_only_in_both_formats(self):
        legacy = {'model': 'legacy-model', 'baseUrl': 'https://legacy.example', 'apiKey': 'fixture-secret'}
        for value in [legacy, {'version': 1, 'activeProfileId': 'local', 'active': legacy,
                             'profiles': [{**legacy, 'id': 'local', 'name': 'Legacy'}]}]:
            self.server.settings_path.write_text(json.dumps(value))
            before = self.server.settings_path.read_bytes()
            config = self.server.profiles()
            expected = [{'model': 'legacy-model', 'displayName': 'legacy-model'}]
            self.assertEqual(config['models'], expected)
            self.assertEqual(config['profiles'][0]['models'], expected)
            self.assertFalse(config['activeProfileModified'])
            self.assertEqual(self.server.settings_path.read_bytes(), before)
            self.assertNotIn('fixture-secret', json.dumps(config))

    async def test_catalog_snapshot_labels_default_persistence_and_legacy_clients(self):
        saved = self.server.save_profile(self.draft())
        self.assertEqual(saved['config']['models'], MODELS)
        self.assertEqual(set(saved['config']['reasoningEffortsByModel']), {'fast-model', 'smart-model'})
        edited_models = [{**MODELS[0], 'displayName': 'Quick'}, MODELS[1]]
        edited = self.server.save_profile(self.draft(models=edited_models, apiKey='', apply=False))
        self.assertTrue(edited['config']['activeProfileModified'])  # even a label-only edit is unapplied
        self.assertEqual(edited['config']['models'], MODELS)
        self.assertEqual(edited['config']['profiles'][0]['models'], edited_models)
        self.assertEqual(self.server._settings()['apiKey'], 'fixture-secret')
        before = self.server.settings_path.read_bytes()
        test = self.server.connection_draft(self.draft(models=edited_models, apiKey=''))
        self.assertEqual(list(test['models'].values()), edited_models)
        self.assertEqual(self.server.settings_path.read_bytes(), before)
        applied = self.server.save_profile(self.draft(model='smart-model', models=edited_models, apiKey=''))
        self.assertFalse(applied['config']['activeProfileModified'])
        self.assertEqual(applied['config']['model'], 'smart-model')
        self.assertNotIn('fixture-secret', json.dumps(applied))
        # Legacy single-model API preserves the catalog when changing the default.
        self.server.save_settings('fast-model', 'https://gateway.example/v1', None)
        self.assertEqual(self.server.status()['models'], edited_models)
        self.server.save_settings('extra-model', 'https://gateway.example/v1', None)
        self.assertEqual([m['model'] for m in self.server.status()['models']], ['fast-model', 'smart-model', 'extra-model'])
        self.assertEqual(self.server.profiles()['models'], self.server._settings()['models'])

    async def test_invalid_catalogs_do_not_write_or_replace_credentials(self):
        self.server.save_profile(self.draft())
        before = self.server.settings_path.read_bytes()
        for models, default in [([], 'fast-model'), (MODELS * 2, 'fast-model'),
                                ([{'model': ' fast-model '}, {'model': 'fast-model'}], 'fast-model'),
                                (MODELS, 'removed-default'), ([{'model': '  '}], 'fast-model'),
                                ([{'model': 'fast-model', 'displayName': 'bad\nlabel'}], 'fast-model'),
                                ([{'model': 'fast-model', 'displayName': 'x' * 81}], 'fast-model'),
                                ([{'model': 'fast-model', 'extra': 'bad'}], 'fast-model')]:
            with self.subTest(models=models, default=default):
                with self.assertRaises(NativeEngineConfigError):
                    self.server.save_profile(self.draft(models=models, model=default, apiKey='replacement-secret'))
                self.assertEqual(self.server.settings_path.read_bytes(), before)
        with self.assertRaises(NativeEngineConfigError):
            self.server.save_profile(self.draft(expectedRevision='stale'))

    async def test_trimmed_names_blank_labels_and_removing_default(self):
        saved = self.server.save_profile(self.draft(models=[{'model': ' fast-model ', 'displayName': ' '}, MODELS[1]]))
        self.assertEqual(saved['config']['models'][0], {'model': 'fast-model', 'displayName': 'fast-model'})
        removed = self.server.save_profile(self.draft(models=[MODELS[1]], model='smart-model', apiKey=''))
        self.assertEqual(removed['config']['models'], [MODELS[1]])
        self.assertEqual(removed['config']['model'], 'smart-model')
        long_id = 'model-' + 'x' * 180
        self.server.save_profile(self.draft(model=long_id, models=[{'model': long_id}], apiKey=''))
        self.assertEqual(self.server.profiles()['models'][0]['model'], long_id)

    async def test_real_http_diagnostics_request_each_id_and_report_partial_failure(self):
        class Endpoint(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                self.server.models.append(body['model'])
                if body['model'] == 'smart-model':
                    status, payload = 404, {'error': 'fixture-secret'}
                elif self.path.endswith('/messages'):
                    status, payload = 200, {'type': 'message', 'content': [{'type': 'text', 'text': 'OK'}]}
                elif self.path.endswith('/responses'):
                    status, payload = 200, {'status': 'completed', 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': 'OK'}]}]}
                else:
                    status, payload = 200, {'choices': [{'message': {'content': 'OK'}, 'finish_reason': 'stop'}]}
                data = json.dumps(payload).encode()
                self.send_response(status)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        http = ThreadingHTTPServer(('127.0.0.1', 0), Endpoint)
        thread = threading.Thread(target=http.serve_forever, daemon=True)
        thread.start()
        try:
            for protocol in ('anthropic', 'chat', 'responses'):
                http.models = []
                connection = self.server.connection_draft(self.draft(protocol=protocol, baseUrl=f'http://127.0.0.1:{http.server_port}'))
                result = await check_connection(connection, asyncio.Semaphore(2))
                self.assertFalse(result['ok'])
                self.assertCountEqual(http.models, ['fast-model', 'smart-model'])
                self.assertEqual([(r['model'], r['ok']) for r in result['results']], [('fast-model', True), ('smart-model', False)])
                self.assertNotIn('fixture-secret', json.dumps(result))
                self.assertFalse(self.server.settings_path.exists())
        finally:
            await asyncio.to_thread(http.shutdown)
            http.server_close()
            thread.join(2)


class RealMultiModelHarnessTests(_RealHarnessFixture):
    async def test_profile_models_switch_in_native_runtime_without_losing_history(self):
        self.http.expected_path = '/v1/chat/completions'
        config = self.server.profiles()
        self.server.save_profile({'profileId': 'local', 'name': 'Multiple', 'model': 'fast-model', 'models': MODELS,
            'baseUrl': f'http://127.0.0.1:{self.http.server_port}/v1', 'protocol': 'chat', 'apiKey': '',
            'expectedRevision': config['profilesRevision']})
        thread = await self.server.create_thread()
        for model in ('default', 'smart-model', 'fast-model'):
            await self.server.start_turn(thread['id'], 'Reply briefly', model=model)
            await asyncio.wait_for(asyncio.gather(*tuple(self.server._tasks.values())), 35)
            history = await self.server.read_thread(thread['id'])
            self.assertEqual(history['turns'][-1]['status'], 'completed', history)
        self.assertEqual([r['model'] for r in self.http.requests], ['fast-model', 'smart-model', 'fast-model'])
        self.assertEqual(len(history['turns']), 3)
