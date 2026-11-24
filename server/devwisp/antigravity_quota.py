"""Read official account quota; credentials and native diagnostics stay server-side."""
from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
import re
import signal
import time
import urllib.error
import urllib.request
from contextlib import suppress
from datetime import datetime, timezone
from pathlib import Path


class QuotaError(Exception):
    def __init__(self, message: str, status: str = 'error', http_status: int | None = None):
        super().__init__(message)
        self.status = status
        self.http_status = http_status


SIGN_IN = '官方登录凭据不可用，请检查连接或重新登录后刷新额度。'
QUERY_FAILED = '额度查询失败，请稍后重试；聊天功能不受本次查询影响。'
LOCATION_ERROR = '官方额度服务提示当前地区不可用，请检查账户的服务可用地区。'


def _text(value, fallback=''):
    return (re.sub(r'[\x00-\x1f\x7f]', '', value).strip()[:240] or fallback) if isinstance(value, str) else fallback


def _reset_time(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        return parsed.astimezone(timezone.utc).isoformat() if parsed.tzinfo else None
    except (ValueError, OverflowError):
        return None


def parse_groups(data):
    """Accept API camelCase or the CLI's snake_case, without inventing quotas."""
    groups = data.get('groups') if isinstance(data, dict) else None
    result = []
    for index, group in enumerate(groups if isinstance(groups, list) else []):
        if not isinstance(group, dict):
            continue
        buckets = []
        raw_buckets = group.get('buckets')
        for bucket in raw_buckets if isinstance(raw_buckets, list) else []:
            if not isinstance(bucket, dict):
                continue
            bucket_id = _text(bucket.get('bucketId', bucket.get('id')))
            if not bucket_id:
                continue
            remaining = bucket.get('remainingFraction', bucket.get('remaining_fraction'))
            valid = (isinstance(remaining, (int, float)) and not isinstance(remaining, bool)
                     and 0 <= remaining <= 1 and math.isfinite(remaining))
            percent = round(remaining * 100, 6) if valid else None
            buckets.append({'id': bucket_id, 'name': _text(bucket.get('displayName', bucket.get('name')), bucket_id),
                'window': _text(bucket.get('window')), 'remainingPercent': percent,
                'usedPercent': round(100 - percent, 6) if percent is not None else None,
                'resetAt': _reset_time(bucket.get('resetTime', bucket.get('reset_time')))})
        if buckets:
            result.append({'id': str(index), 'name': _text(group.get('displayName', group.get('name')), 'Antigravity'),
                           'buckets': buckets})
    if not result:
        raise QuotaError('官方未返回可识别的额度数据，请更新 CLI 或稍后重试。')
    return result


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class AntigravityQuota:
    def __init__(self, executable, check, *, native_home: Path, timeout=35, cache_seconds=60):
        self._executable = executable
        self._check = check
        self.native_home = native_home
        self.timeout = timeout
        self.cache_seconds = cache_seconds
        self._lock = asyncio.Lock()
        self._cached = None
        self._last_success = None
        self._completed = 0.0
        self._identity = None

    def _credential(self):
        root = os.environ.get('ANTIGRAVITY_GEMINI_DIR', '').strip()
        paths = ([Path(root).expanduser() / 'antigravity-cli/antigravity-oauth-token',
                  Path(root).expanduser() / 'antigravity-oauth-token'] if root else
                 [self.native_home / 'antigravity-oauth-token'])
        for path in paths:
            try:
                if path.stat().st_size > 64 * 1024:
                    continue
                data = json.loads(path.read_text())
                token = data.get('token', data)
                access = token.get('access_token') if isinstance(token, dict) else None
                if not isinstance(access, str) or not access.strip():
                    continue
                identity = data.get('id_token_email') or token.get('refresh_token') or access
                return access, data.get('auth_method'), hashlib.sha256(str(identity).encode()).hexdigest()
            except (OSError, ValueError, AttributeError):
                continue
        return None

    async def _command(self, executable, args, timeout):
        env = os.environ.copy()
        for name in ('GEMINI_API_KEY', 'GOOGLE_GEMINI_BASE_URL', 'AGY_CLI_CDE_AUTH_ACTION'):
            env.pop(name, None)
        env['AGY_CLI_DISABLE_AUTO_UPDATE'] = 'true'
        process = await asyncio.create_subprocess_exec(executable, *args,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env=env, start_new_session=os.name != 'nt', cwd=Path.home())
        assert process.stdin
        process.stdin.close()  # A closed pipe, never /dev/null or a controlling TTY.
        async def read(stream):
            value = bytearray()
            while chunk := await stream.read(16384):
                value.extend(chunk)
                if len(value) > 1024 * 1024:
                    raise QuotaError(QUERY_FAILED)
            return bytes(value)
        readers = [asyncio.create_task(read(process.stdout)), asyncio.create_task(read(process.stderr))]
        try:
            stdout, _ = await asyncio.wait_for(asyncio.gather(*readers), timeout)
            await asyncio.wait_for(process.wait(), 2)
            if process.returncode:
                raise QuotaError(QUERY_FAILED)
            return stdout
        finally:
            if os.name != 'nt':
                with suppress(ProcessLookupError, PermissionError):
                    os.killpg(process.pid, signal.SIGKILL)
            elif process.returncode is None:
                process.kill()
            for task in readers:
                task.cancel()
            await asyncio.gather(*readers, return_exceptions=True)
            await process.wait()

    @staticmethod
    def _fetch(credential, version):
        access, method, _ = credential
        origin = 'cloudcode-pa' if method == 'gcp' else 'daily-cloudcode-pa'
        opener = urllib.request.build_opener(_NoRedirect())
        def post(action, body):
            request = urllib.request.Request(f'https://{origin}.googleapis.com/v1internal:{action}',
                data=json.dumps(body).encode(), headers={'Authorization': 'Bearer ' + access,
                    'Content-Type': 'application/json', 'User-Agent': f'devwisp (antigravity/cli/{version})'})
            try:
                with opener.open(request, timeout=10) as response:
                    raw = response.read(1024 * 1024 + 1)
                    if len(raw) > 1024 * 1024:
                        raise QuotaError(QUERY_FAILED)
                    data = json.loads(raw)
                    if not isinstance(data, dict):
                        raise QuotaError(QUERY_FAILED)
                    return data
            except urllib.error.HTTPError as error:
                error.close()
                if error.code == 401:
                    raise QuotaError(SIGN_IN, 'signInRequired', 401) from None
                if error.code == 403:
                    raise QuotaError('官方拒绝了额度查询，请检查账户资格与服务可用地区。', http_status=403) from None
                if error.code == 429:
                    raise QuotaError('额度查询过于频繁，请稍后再刷新。') from None
                raise QuotaError(QUERY_FAILED) from None
        account = post('loadCodeAssist', {'metadata': {'ideType': 'ANTIGRAVITY'}})
        project = account.get('cloudaicompanionProject')
        if isinstance(project, dict):
            project = project.get('id')
        try:
            data = post('retrieveUserQuotaSummary', {'project': project} if isinstance(project, str) and project else {})
        except QuotaError as error:
            ineligible = account.get('ineligibleTiers')
            if error.http_status == 403 and any(isinstance(tier, dict) and tier.get('reasonCode') == 'UNSUPPORTED_LOCATION'
                    for tier in (ineligible if isinstance(ineligible, list) else [])):
                raise QuotaError(LOCATION_ERROR) from None
            raise
        tier = account.get('paidTier') or account.get('currentTier')
        return {'groups': parse_groups(data), 'plan': _text(tier.get('name')) if isinstance(tier, dict) else None,
                'source': 'official-api'}

    async def _query(self, credential):
        executable = self._executable()
        if not executable:
            raise QuotaError('找不到 Antigravity CLI，请先安装官方 agy。', 'notInstalled')
        version_output = await self._command(executable, ['--version'], 5)
        match = re.search(rb'\b\d+\.\d+\.\d+\b', version_output)
        if not match:
            raise QuotaError('无法识别官方 CLI 版本，请更新 CLI 后重试。')
        version = match.group().decode()
        if credential:
            try:
                return await asyncio.to_thread(self._fetch, credential, version)
            except QuotaError as error:
                if error.status != 'signInRequired':
                    raise
                # Let the native CLI renew its own credential; never write OAuth state.
                await self._check(force=True)
                renewed = self._credential()
                if not renewed or renewed[0] == credential[0]:
                    raise
                return await asyncio.to_thread(self._fetch, renewed, version)
        state = await self._check(force=True)
        if state.get('authenticated') is not True:
            raise QuotaError(SIGN_IN, 'signInRequired')
        # Native keyring-only sign-ins can still use the official structured command.
        raw = await self._command(executable, ['--print', '/usage', '--output-format', 'json'], 25)
        output = json.loads(raw)
        command = output.get('command') or {}
        if output.get('status') != 'SUCCESS' or command.get('name') not in ('usage', 'quota'):
            raise QuotaError(QUERY_FAILED)
        return {'groups': parse_groups(command.get('data')), 'plan': None, 'source': 'official-cli'}

    async def get(self, *, force=False):
        requested = time.monotonic()
        async with self._lock:
            credential = self._credential()
            identity = credential[2] if credential else None
            if identity != self._identity:
                self._cached = self._last_success = None
                self._identity = identity
            if self._cached and (self._completed >= requested or
                    not force and time.monotonic() - self._completed < self.cache_seconds):
                return self._cached
            try:
                async with asyncio.timeout(self.timeout):
                    data = await self._query(credential)
                result = {**data, 'status': 'ok', 'updatedAt': int(time.time() * 1000), 'stale': False, 'error': None}
                self._last_success = result
            except (OSError, ValueError, TypeError, AttributeError, TimeoutError, QuotaError) as error:
                message = str(error) if isinstance(error, QuotaError) else QUERY_FAILED
                if isinstance(error, TimeoutError):
                    message = '额度查询超时，请稍后重试。'
                result = {**(self._last_success or {'groups': [], 'plan': None, 'source': None, 'updatedAt': None}),
                    'status': error.status if isinstance(error, QuotaError) else 'error',
                    'stale': self._last_success is not None, 'error': message}
            result['checkedAt'] = int(time.time() * 1000)
            self._cached = result
            self._completed = time.monotonic()
            return result
