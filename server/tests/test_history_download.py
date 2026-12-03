from __future__ import annotations

import base64
import gzip
import json
import os
import random
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx

from devwisp.app import create_app
from devwisp.history_download import CHUNK_BYTES, HistoryDownloads, encode_history


class HistoryDownloadCacheTests(unittest.IsolatedAsyncioTestCase):
    async def test_chunks_reassemble_an_immutable_unicode_and_image_snapshot(self):
        payload = {'id': 'thread', 'text': '旧对话 🙂',
                   'image': base64.b64encode(random.Random(7).randbytes(400_000)).decode()}
        cache = HistoryDownloads()
        manifest = await cache.create('thread', payload)
        expected = dict(payload)
        payload['text'] = 'later edit'
        self.assertGreater(manifest['totalBytes'], CHUNK_BYTES * 2)
        pieces = []
        for offset in range(0, manifest['totalBytes'], CHUNK_BYTES):
            chunk, total = cache.chunk('thread', manifest['downloadId'], offset)
            self.assertEqual(total, manifest['totalBytes'])
            self.assertEqual(len(chunk), min(CHUNK_BYTES, total - offset))
            pieces.append(chunk)
        decoded = gzip.decompress(b''.join(pieces))
        self.assertEqual(len(decoded), manifest['decodedBytes'])
        self.assertEqual(json.loads(decoded), expected)
        self.assertEqual(cache.chunk('thread', manifest['downloadId'], 0)[0], pieces[0])

    async def test_wrong_thread_and_invalid_offsets_cannot_read_snapshot(self):
        cache = HistoryDownloads()
        manifest = await cache.create('first', {'text': 'hello'})
        with self.assertRaises(KeyError):
            cache.chunk('second', manifest['downloadId'], 0)
        for offset in (-1, 1, CHUNK_BYTES):
            with self.assertRaises(ValueError):
                cache.chunk('first', manifest['downloadId'], offset)

    async def test_expiry_is_not_extended_by_reading(self):
        cache = HistoryDownloads(ttl=5)
        with patch('devwisp.history_download.time') as clock:
            clock.monotonic.return_value = 10
            manifest = await cache.create('thread', {'text': 'hello'})
        with patch('devwisp.history_download.time') as clock:
            clock.monotonic.return_value = 14
            cache.chunk('thread', manifest['downloadId'], 0)
        with patch('devwisp.history_download.time') as clock:
            clock.monotonic.return_value = 15
            with self.assertRaises(KeyError):
                cache.chunk('thread', manifest['downloadId'], 0)
        self.assertFalse(cache.entries)

    async def test_count_and_byte_budgets_evict_old_snapshots(self):
        body, _ = encode_history({'text': 'hello'})
        for cache in (HistoryDownloads(max_entries=1), HistoryDownloads(max_bytes=len(body))):
            first = await cache.create('thread', {'text': 'hello'})
            second = await cache.create('thread', {'text': 'hello'})
            self.assertNotEqual(first['downloadId'], second['downloadId'])
            with self.assertRaises(KeyError):
                cache.chunk('thread', first['downloadId'], 0)
            self.assertEqual(cache.chunk('thread', second['downloadId'], 0)[0], body)

    async def test_oversized_history_is_rejected_without_caching(self):
        cache = HistoryDownloads(max_bytes=1)
        with self.assertRaises(ValueError):
            await cache.create('thread', {'text': 'hello'})
        self.assertFalse(cache.entries)
        with patch('devwisp.history_download.MAX_JSON_BYTES', 1):
            with self.assertRaises(ValueError):
                encode_history({'text': 'hello'})


class HistoryDownloadEndpointTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(self.root / 'auth.json'),
                                    'DEVWISP_SHARED_STATE_FILE': str(self.root / 'shared.sqlite3')}):
            self.app = create_app(self.root)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url='http://test')
        self.headers = {'Authorization': 'Bearer ' + self.app.state.auth.pair(self.app.state.auth.code)}
        self.path = '/api/v1/codex/threads/thread/history-download'
        self.payload = {'id': 'thread', 'turns': [{'id': 'turn', 'status': 'completed', 'items': [
            {'id': 'user', 'type': 'userMessage', 'content': [{'type': 'text', 'text': '旧问题 🙂'},
                {'type': 'localImage', 'data': 'aW1hZ2U=', 'mediaType': 'image/png'}]},
            {'id': 'command', 'type': 'commandExecution', 'command': 'echo hello', 'stdout': 'not browser content'},
            {'id': 'reply', 'type': 'agentMessage', 'text': '完整回答'},
        ]}]}
        self.app.state.codex.read_thread = AsyncMock(return_value=self.payload)

    async def asyncTearDown(self):
        await self.client.aclose()
        await self.app.state.deepseek.close()
        await self.app.state.claude_code.close()
        self.app.state.shared_state.close()
        self.directory.cleanup()

    async def manifest(self, **params):
        response = await self.client.get(self.path, params=params, headers=self.headers)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers['cache-control'], 'private, no-store')
        return response.json()

    async def download(self, manifest):
        parts = []
        for offset in range(0, manifest['totalBytes'], manifest['chunkBytes']):
            response = await self.client.get(self.path, headers={**self.headers, 'Accept-Encoding': 'gzip'},
                params={'download_id': manifest['downloadId'], 'offset': offset})
            self.assertEqual(response.status_code, 206)
            self.assertEqual(response.headers['content-encoding'], 'identity')
            self.assertEqual(int(response.headers['content-length']), len(response.content))
            self.assertEqual(response.headers['content-range'],
                             f"bytes {offset}-{offset + len(response.content) - 1}/{manifest['totalBytes']}")
            self.assertEqual(response.headers['cache-control'], 'private, no-store')
            parts.append(response.content)
        decoded = gzip.decompress(b''.join(parts))
        self.assertEqual(len(decoded), manifest['decodedBytes'])
        return json.loads(decoded)

    async def test_manifest_and_chunks_require_pairing_even_with_known_download_id(self):
        denied = await self.client.get(self.path)
        self.assertEqual(denied.status_code, 401)
        self.app.state.codex.read_thread.assert_not_awaited()
        manifest = await self.manifest()
        denied = await self.client.get(self.path, params={'download_id': manifest['downloadId'], 'offset': 0})
        self.assertEqual(denied.status_code, 401)

    async def test_download_matches_existing_projection_and_preserves_images(self):
        full = await self.client.get('/api/v1/codex/threads/thread', headers=self.headers)
        self.assertEqual(full.status_code, 200)
        result = await self.download(await self.manifest())
        self.assertEqual(result, full.json())
        items = result['turns'][0]['items']
        self.assertEqual(items[0]['content'][1]['data'], 'aW1hZ2U=')
        self.assertNotIn('stdout', items[1])
        self.assertEqual(items[-1]['text'], '完整回答')
        self.app.state.codex.read_thread.assert_awaited_with('thread', tail_turns=None, compact=True)

    async def test_snapshot_cannot_mix_in_later_edits_and_new_manifest_supports_delta(self):
        first = await self.manifest()
        before = await self.download(first)
        self.payload['turns'][0]['items'][-1]['text'] = '后续修改'
        self.assertEqual(await self.download(first), before)
        delta = await self.download(await self.manifest(since=before['historySync']['revision']))
        self.assertEqual(delta['historySync']['baseRevision'], before['historySync']['revision'])
        self.assertEqual(delta['turns'][0]['items'], [{'id': 'reply', 'type': 'agentMessage', 'text': '后续修改'}])

    async def test_large_chunks_are_not_transparently_gzipped_by_http_middleware(self):
        text = base64.b64encode(random.Random(8).randbytes(300_000)).decode()
        self.payload['turns'][0]['items'][-1]['text'] = text
        manifest = await self.manifest()
        self.assertGreater(manifest['totalBytes'], CHUNK_BYTES * 2)
        result = await self.download(manifest)
        self.assertEqual(result['turns'][0]['items'][-1]['text'], text)

    async def test_missing_download_and_invalid_offset_return_explicit_errors(self):
        missing = await self.client.get(self.path, headers=self.headers, params={'download_id': '0' * 32})
        self.assertEqual(missing.status_code, 410)
        manifest = await self.manifest()
        invalid = await self.client.get(self.path, headers=self.headers,
                                        params={'download_id': manifest['downloadId'], 'offset': 1})
        self.assertEqual(invalid.status_code, 422)

    async def test_excessive_history_returns_413(self):
        with patch('devwisp.history_download.MAX_JSON_BYTES', 1):
            response = await self.client.get(self.path, headers=self.headers)
        self.assertEqual(response.status_code, 413)


if __name__ == '__main__':
    unittest.main()
