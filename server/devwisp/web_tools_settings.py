"""Private, persistent settings for the shared web tools."""
from __future__ import annotations

import json
import os
import tempfile
import threading
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from .web_activity import _url

DEEPSEEK_SEARCH_ENDPOINT = 'https://api.deepseek.com/v1/tools/search'


class WebToolsSettingsError(ValueError):
    pass


class WebToolsSettingsStore:
    def __init__(self, directory: Path) -> None:
        self.path = directory / 'web-tools.json'
        self._lock = threading.RLock()

    def _read(self) -> dict[str, Any]:
        if self.path.is_symlink():
            raise WebToolsSettingsError('网页工具配置不能通过符号链接读取。')
        try:
            data = json.loads(self.path.read_text(encoding='utf-8'))
        except FileNotFoundError:
            return {'provider': 'none', 'endpoint': '', 'allowPrivateNetwork': False, 'apiKey': ''}
        except (OSError, ValueError, RecursionError):
            raise WebToolsSettingsError('无法读取网页工具配置。') from None
        if not isinstance(data, dict):
            raise WebToolsSettingsError('网页工具配置格式无效。')
        return self._validate(data)

    @staticmethod
    def _validate(data: dict[str, Any]) -> dict[str, Any]:
        provider = data.get('provider', 'none')
        endpoint = data.get('endpoint', '')
        private = data.get('allowPrivateNetwork', False)
        key = data.get('apiKey', '')
        if provider not in ('none', 'searxng', 'tavily', 'deepseek') or not isinstance(endpoint, str) or not isinstance(key, str):
            raise WebToolsSettingsError('网页工具配置字段无效。')
        if provider == 'deepseek':
            if endpoint and endpoint != DEEPSEEK_SEARCH_ENDPOINT:
                raise WebToolsSettingsError('DeepSeek 搜索仅支持官方服务地址。')
            endpoint = DEEPSEEK_SEARCH_ENDPOINT
        if type(private) is not bool or len(key) > 4096 or any(not 33 <= ord(c) <= 126 for c in key):
            raise WebToolsSettingsError('网页工具配置字段无效。')
        if endpoint:
            try:
                parsed = urlsplit(endpoint)
            except ValueError:
                raise WebToolsSettingsError('搜索服务地址无效。') from None
            endpoint = _url(endpoint) or ''
            # Credentials belong in apiKey, never in a URL exposed to clients.
            if not endpoint or parsed.query or parsed.fragment or (key and key in unquote(endpoint)):
                raise WebToolsSettingsError('搜索服务地址无效；请勿在地址中包含凭据、查询参数或片段。')
        if provider != 'none' and not endpoint:
            raise WebToolsSettingsError('请填写搜索服务地址。')
        return {'provider': provider, 'endpoint': endpoint, 'allowPrivateNetwork': private, 'apiKey': key}

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return self._read()

    @staticmethod
    def _public(data: dict[str, Any]) -> dict[str, Any]:
        return {'provider': data['provider'], 'endpoint': data['endpoint'],
                'allowPrivateNetwork': data['allowPrivateNetwork'], 'hasApiKey': bool(data['apiKey']),
                'configured': data['provider'] != 'none' and bool(data['endpoint'])
                and (data['provider'] not in ('tavily', 'deepseek') or bool(data['apiKey']))}

    def public_settings(self) -> dict[str, Any]:
        return self._public(self.snapshot())

    def update(self, fields: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            current = self._read()
            candidate = dict(current)
            candidate.update(fields)
            if candidate['provider'] == 'deepseek' and ('endpoint' not in fields or fields['endpoint'] == ''):
                candidate['endpoint'] = DEEPSEEK_SEARCH_ENDPOINT
            elif current['provider'] == 'deepseek' and candidate['provider'] != 'deepseek' and 'endpoint' not in fields:
                candidate['endpoint'] = ''
            endpoint = candidate.get('endpoint')
            if isinstance(endpoint, str) and current['apiKey'] and current['apiKey'] in unquote(endpoint):
                raise WebToolsSettingsError('搜索服务地址不能包含 API 密钥。')
            # A key must never silently follow a change to its destination.
            comparison_endpoint = (_url(endpoint) or endpoint) if isinstance(endpoint, str) and endpoint else endpoint
            if 'apiKey' not in fields and (candidate['provider'], comparison_endpoint) != (current['provider'], current['endpoint']):
                candidate['apiKey'] = ''
            if candidate.get('apiKey') is None:
                candidate['apiKey'] = ''
            candidate = self._validate(candidate)
            try:
                self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                if self.path.is_symlink():
                    raise WebToolsSettingsError('网页工具配置不能通过符号链接保存。')
                fd, temporary = tempfile.mkstemp(prefix='.web-tools-', suffix='.tmp', dir=self.path.parent)
                try:
                    if os.name != 'nt':
                        os.fchmod(fd, 0o600)
                    with os.fdopen(fd, 'w', encoding='utf-8') as stream:
                        json.dump(candidate, stream, ensure_ascii=False)
                        stream.write('\n')
                        stream.flush()
                        os.fsync(stream.fileno())
                    os.replace(temporary, self.path)
                    if os.name == 'nt':
                        os.chmod(self.path, 0o600)
                finally:
                    if os.path.exists(temporary):
                        os.unlink(temporary)
            except OSError:
                raise WebToolsSettingsError('保存网页工具配置失败，请检查文件权限。') from None
            return self._public(candidate)
