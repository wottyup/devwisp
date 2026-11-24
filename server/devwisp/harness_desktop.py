"""Explicitly publish one app-owned provider, preserving native settings."""
import datetime
import json
from pathlib import Path
import yaml
import subprocess
import os
from .native_engine_config import NativeEngineConfigStore, NativeEngineConfigError


def publish_provider(home: Path, provider: dict, key: str) -> dict:
    require_desktop_closed()
    if not key:
        raise NativeEngineConfigError('当前配置没有可发布的 API 密钥。')
    paths = [home / 'profiles' / 'desktop' / 'cordis.patch.yml', home / '.credentials.yaml']
    originals = [NativeEngineConfigStore._read_bytes(p) for p in paths]
    documents = []
    # Preserve custom YAML tags/expressions in unrelated profile entries by
    # editing the selected entry's source span rather than dumping the tree.
    patch_text = originals[0].decode('utf-8') if originals[0] else ''
    try:
        tree = yaml.compose(patch_text, Loader=yaml.BaseLoader)
        if tree is not None and not isinstance(tree, yaml.SequenceNode):
            raise ValueError()
        entries = [] if tree is None else tree.value
        matches = [node for node in entries if isinstance(node, yaml.MappingNode) and
                   any(k.value == 'id' and v.value == 'llm-pi-ai' for k, v in node.value)]
        if len(matches) > 1:
            raise ValueError()
        selected = matches[0] if matches else None
        patch_entry = yaml.safe_load(patch_text[selected.start_mark.index:selected.end_mark.index]) if selected else {'id': 'llm-pi-ai'}
        if not isinstance(patch_entry, dict):
            raise ValueError()
        config = patch_entry.setdefault('config', {})
        if not isinstance(config, dict):
            raise ValueError()
    except (yaml.YAMLError, ValueError, UnicodeError):
        raise NativeEngineConfigError('桌面 profile 的模型条目无法安全合并，未修改。') from None
    for raw in originals[1:]:
        try:
            document = yaml.safe_load(raw) if raw else {}
        except yaml.YAMLError:
            raise NativeEngineConfigError('桌面配置包含无法安全合并的 YAML，请先在 Harness 中检查。') from None
        if not isinstance(document, dict):
            raise NativeEngineConfigError('桌面配置不是有效对象，未修改任何配置。')
        documents.append(document)
    credentials = documents[0]
    llm = config
    if not isinstance(llm, dict):
        raise NativeEngineConfigError('桌面提供商配置结构无效。')
    providers = llm.setdefault('providers', {})
    if not isinstance(providers, dict):
        raise NativeEngineConfigError('桌面提供商列表结构无效。')
    existing = providers.get('devwisp-deepseek')
    if existing and (not isinstance(existing, dict) or existing.get('apiKeyEnv') != 'DEVWISP_HARNESS_API_KEY'):
        raise NativeEngineConfigError('桌面存在同名提供商且不属于 DevWisp，未覆盖。')
    if credentials and credentials.get('version') != 1:
        raise NativeEngineConfigError('桌面凭据需要先由 Harness 升级为 version 1 格式，未修改。')
    credentials.setdefault('version', 1)
    refs = credentials.setdefault('refs', {})
    if not isinstance(refs, dict):
        raise NativeEngineConfigError('桌面凭据引用结构无效。')
    providers['devwisp-deepseek'] = provider
    refs['DEVWISP_HARNESS_API_KEY'] = key
    replacement = json.dumps(patch_entry, ensure_ascii=False)
    if selected:
        patch_output = patch_text[:selected.start_mark.index] + replacement + '\n' + patch_text[selected.end_mark.index:]
    else:
        patch_output = patch_text.rstrip() + '\n- ' + replacement + '\n'
    payloads = [patch_output.encode('utf-8'), (json.dumps(credentials, ensure_ascii=False, indent=2) + '\n').encode()]
    revisions = [NativeEngineConfigStore._revision(p, raw) for p, raw in zip(paths, originals)]
    stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    for path, raw in zip(paths, originals):
        if raw is not None:
            backup = path.with_name(path.name + '.devwisp-backup-' + stamp)
            NativeEngineConfigStore.atomic_write(backup, raw, NativeEngineConfigStore._revision(backup, None))
    # Write the credential first: a partial failure cannot expose a keyless new
    # route. Both replacements reject intervening external edits.
    for index in (1, 0):
        NativeEngineConfigStore.atomic_write(paths[index],
            payloads[index], revisions[index])
    return {'published': True, 'provider': 'devwisp-deepseek', 'settingsPath': str(paths[0])}


def require_desktop_closed() -> None:
    if os.name == 'nt':
        result = subprocess.run(['tasklist.exe', '/FI', 'IMAGENAME eq DeepSeek Harness.exe', '/FO', 'CSV', '/NH'],
            capture_output=True, timeout=10, creationflags=0x08000000)
        if result.returncode or b'DeepSeek Harness.exe' in result.stdout:
            raise NativeEngineConfigError('请完全退出桌面 Harness（包括托盘）后再发布，避免覆盖它的内存配置。')


def register_session(home: Path, session_id: str, cwd: str) -> dict:
    require_desktop_closed()
    path = home / 'storages' / 'workspace.json'
    raw = NativeEngineConfigStore._read_bytes(path)
    try:
        document = json.loads(raw) if raw else {}
        if document.get('unit') != {'name': 'workspace', 'version': 2}:
            raise ValueError()
        workspaces = document['tables']['workspaces']
        target = next((v for v in workspaces.values() if os.path.normcase(os.path.realpath(v['path'])) == os.path.normcase(os.path.realpath(cwd))), None)
        if target is None or not isinstance(target.get('sessionIds'), list):
            raise ValueError()
        if session_id in document['global'].get('archivedSessionIds', []):
            raise NativeEngineConfigError('此会话在桌面已归档，请在桌面恢复，不自动取消归档。')
    except (ValueError, KeyError, TypeError):
        raise NativeEngineConfigError('未找到兼容的桌面工作区，请先在桌面添加此工作目录并退出后重试。') from None
    if session_id not in target['sessionIds']:
        target['sessionIds'].append(session_id)
        revision = NativeEngineConfigStore._revision(path, raw)
        backup = path.with_name(path.name + '.devwisp-backup-' + datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f'))
        NativeEngineConfigStore.atomic_write(backup, raw, NativeEngineConfigStore._revision(backup, None))
        NativeEngineConfigStore.atomic_write(path, (json.dumps(document, ensure_ascii=False, indent=2) + '\n').encode(), revision)
    return {'registered': True, 'sessionId': session_id, 'workspace': cwd}
