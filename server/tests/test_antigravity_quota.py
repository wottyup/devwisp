from __future__ import annotations

import asyncio
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import AsyncMock, patch

from devwisp.antigravity_quota import AntigravityQuota, QuotaError, parse_groups, LOCATION_ERROR


def payload(remaining=.75):
    return {'groups': [{'displayName': 'Gemini Models', 'buckets': [
        {'bucketId': 'gemini-weekly', 'window': 'weekly', 'remainingFraction': remaining,
         'resetTime': '2026-12-01T08:05:57Z'},
        {'bucketId': 'gemini-5h', 'window': '5h', 'remainingFraction': 0},
        {'bucketId': 'future-window', 'displayName': 'A future allowance'}]}]}


class QuotaParserTests(unittest.TestCase):
    def test_zero_unknown_future_windows_and_fraction_are_distinct(self):
        buckets = parse_groups(payload())[0]['buckets']
        self.assertEqual(buckets[0]['remainingPercent'], 75)
        self.assertEqual(buckets[0]['usedPercent'], 25)
        self.assertEqual(buckets[0]['resetAt'], '2026-12-01T08:05:57+00:00')
        self.assertEqual(buckets[1]['remainingPercent'], 0)
        self.assertEqual(buckets[1]['usedPercent'], 100)
        self.assertIsNone(buckets[1]['resetAt'])
        self.assertIsNone(buckets[2]['remainingPercent'])
        self.assertEqual(buckets[2]['name'], 'A future allowance')

    def test_cli_snake_case_and_invalid_provider_values(self):
        result = parse_groups({'groups': [{'name': 'CLI group', 'buckets': [
            {'id': 'one', 'remaining_fraction': 1, 'reset_time': 'not a date'},
            *({'id': str(i), 'remaining_fraction': value} for i, value in enumerate([True, -1, 2, '1', float('nan'), 10**500]))]}]})
        self.assertEqual(result[0]['buckets'][0]['remainingPercent'], 100)
        self.assertIsNone(result[0]['buckets'][0]['resetAt'])
        self.assertTrue(all(b['remainingPercent'] is None for b in result[0]['buckets'][1:]))
        for bad in (None, {}, {'groups': []}, {'groups': [None, {'buckets': 'bad'}]}):
            with self.assertRaises(QuotaError): parse_groups(bad)


class Response:
    def __init__(self, data): self.data = json.dumps(data).encode()
    def __enter__(self): return self
    def __exit__(self, *_): pass
    def read(self, _): return self.data


class OfficialApiTests(unittest.TestCase):
    def query(self, account, quota):
        requests = []
        class Opener:
            def open(self, request, **kwargs):
                requests.append(request)
                value = account if len(requests) == 1 else quota
                if isinstance(value, Exception): raise value
                return Response(value)
        with patch('devwisp.antigravity_quota.urllib.request.build_opener', return_value=Opener()) as factory:
            result = AntigravityQuota._fetch(('private-access-token', 'consumer', 'id'), '1.5.16')
            self.assertEqual(factory.call_args.args[0].redirect_request(None, None, 302, '', {}, 'https://elsewhere'), None)
        return result, requests

    def test_current_allowed_tier_takes_quota_even_with_other_ineligible_tiers(self):
        result, requests = self.query({'cloudaicompanionProject': {'id': 'test-project'},
            'paidTier': {'name': 'Google AI Pro'}, 'allowedTiers': [{'id': 'standard-tier'}],
            'ineligibleTiers': [{'reasonCode': 'UNSUPPORTED_LOCATION'}]}, payload())
        self.assertEqual(result['plan'], 'Google AI Pro')
        self.assertNotIn('private-access-token', json.dumps(result))
        self.assertEqual(json.loads(requests[1].data), {'project': 'test-project'})
        self.assertIn('daily-cloudcode-pa', requests[1].full_url)
        self.assertIn('antigravity/cli/1.5.16', requests[1].get_header('User-agent'))

    def test_auth_forbidden_rate_limit_and_location_are_actionable_and_sanitized(self):
        for status in (401, 403, 429, 500, 302):
            error = urllib.error.HTTPError('https://private', status, 'secret-provider-body', {}, io.BytesIO(b'private-token'))
            with self.assertRaises(QuotaError) as caught:
                self.query({}, error)
            self.assertNotIn('private', str(caught.exception))
            self.assertNotIn('secret', str(caught.exception))
            if status == 401: self.assertEqual(caught.exception.status, 'signInRequired')
        error = urllib.error.HTTPError('https://private', 403, '', {}, io.BytesIO())
        with self.assertRaises(QuotaError) as caught:
            self.query({'ineligibleTiers': [{'reasonCode': 'UNSUPPORTED_LOCATION'}]}, error)
        self.assertEqual(str(caught.exception), LOCATION_ERROR)


class QuotaServiceTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.service = AntigravityQuota(lambda: sys.executable, AsyncMock(return_value={'authenticated': True}), native_home=self.root)
        self.service._credential = lambda: ('private-token', 'consumer', 'account-one')
        self.success = {'groups': parse_groups(payload()), 'source': 'official-api', 'plan': 'Pro'}

    async def test_cache_force_singleflight_and_account_switch(self):
        async def query(_):
            await asyncio.sleep(.02)
            return self.success
        self.service._query = AsyncMock(side_effect=query)
        a, b = await asyncio.gather(self.service.get(force=True), self.service.get(force=True))
        self.assertEqual(a, b)
        self.assertEqual(self.service._query.await_count, 1)
        await self.service.get()
        self.assertEqual(self.service._query.await_count, 1)
        await self.service.get(force=True)
        self.assertEqual(self.service._query.await_count, 2)
        self.service._credential = lambda: ('other-token', 'consumer', 'account-two')
        self.service._query.side_effect = QuotaError('unavailable')
        result = await self.service.get()
        self.assertEqual(result['groups'], [])
        self.assertIsNone(result['updatedAt'])

    async def test_failure_preserves_last_success_with_timestamp_and_stale_label(self):
        self.service._query = AsyncMock(return_value=self.success)
        good = await self.service.get()
        self.service._query.side_effect = QuotaError('official quota unavailable')
        failed = await self.service.get(force=True)
        self.assertEqual(failed['groups'], good['groups'])
        self.assertEqual(failed['updatedAt'], good['updatedAt'])
        self.assertTrue(failed['stale'])
        self.assertEqual(failed['status'], 'error')
        self.assertFalse(good['stale'])

    async def test_timeout_and_cancellation_are_bounded(self):
        self.service.timeout = .01
        async def wait(_): await asyncio.Event().wait()
        self.service._query = AsyncMock(side_effect=wait)
        result = await self.service.get()
        self.assertIn('超时', result['error'])
        task = asyncio.create_task(self.service.get(force=True))
        await asyncio.sleep(0)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError): await task

    async def test_native_token_renewal_retries_once_without_returning_credentials(self):
        self.service._credential = lambda: ('new-token', 'consumer', 'account-one')
        self.service._command = AsyncMock(return_value=b'1.5.16')
        with patch.object(self.service, '_fetch', side_effect=[QuotaError('expired', 'signInRequired'), self.success]) as fetch:
            result = await self.service._query(('old-token', 'consumer', 'account-one'))
        self.service._check.assert_awaited_once_with(force=True)
        self.assertEqual(fetch.call_count, 2)
        self.assertNotIn('token', json.dumps(result))

    async def test_signed_out_keyring_probe_never_runs_usage_command(self):
        self.service._command = AsyncMock(return_value=b'1.5.16')
        self.service._check.return_value = {'authenticated': False}
        with self.assertRaises(QuotaError): await self.service._query(None)
        self.service._command.assert_awaited_once_with(sys.executable, ['--version'], 5)

    async def test_cli_process_timeout_and_output_limit_clean_up_children(self):
        script = self.root/'peer.py'
        script.write_text('import os,time\nprint(os.getpid(),flush=True)\ntime.sleep(60)\n')
        with self.assertRaises(TimeoutError):
            await self.service._command(sys.executable, [str(script)], .05)
        script.write_text('print("x" * (1024*1024+100))\n')
        with self.assertRaises(QuotaError):
            await self.service._command(sys.executable, [str(script)], 2)

    def test_saved_credentials_are_bounded_and_not_returned_in_identity(self):
        service = AntigravityQuota(lambda: None, AsyncMock(), native_home=self.root)
        path = self.root/'antigravity-oauth-token'
        path.write_text(json.dumps({'id_token_email': 'private@example.test', 'auth_method': 'consumer', 'token': {'access_token': 'secret'}}))
        with patch.dict(os.environ, {'ANTIGRAVITY_GEMINI_DIR': ''}):
            credential = service._credential()
        self.assertEqual(credential[0], 'secret')
        self.assertNotIn('private', credential[2])
        self.assertNotIn('secret', credential[2])


if __name__ == '__main__': unittest.main()
