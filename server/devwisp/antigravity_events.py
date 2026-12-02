"""Normalize official ACP tool and diff updates for the shared chat UI."""
from __future__ import annotations

import difflib
import json
from pathlib import Path

from .web_activity import acp_activity


def tool_input(tool):
    value = tool.get('rawInput')
    return value if isinstance(value, dict) else {}


def tool_command(tool):
    inputs = tool_input(tool)
    return next((inputs[key] for key in ('command', 'CommandLine', 'command_line')
                 if isinstance(inputs.get(key), str)), '')


def tool_path(tool):
    inputs = tool_input(tool)
    return next((inputs[key] for key in ('path', 'file_path', 'filePath', 'TargetFile')
                 if isinstance(inputs.get(key), str)), '')


def tool_item(tool, tool_id, workspace):
    kind = tool.get('kind', 'other')
    status = {'completed': 'completed', 'failed': 'failed'}.get(tool.get('status'), 'inProgress')
    output = tool.get('rawOutput')
    if output is None:
        content = tool.get('content')
        output = '\n'.join(entry.get('content', {}).get('text', '')
            for entry in (content if isinstance(content, list) else [])
            if isinstance(entry, dict) and entry.get('type') == 'content'
            and isinstance(entry.get('content'), dict) and isinstance(entry['content'].get('text'), str))
    output = output if isinstance(output, str) else json.dumps(output, ensure_ascii=False)
    item = {'id': tool_id, 'status': status, 'nativeKind': kind}
    if kind == 'execute':
        item.update(type='commandExecution', command=tool_command(tool) or tool.get('title', ''),
                    cwd=tool_input(tool).get('cwd') or tool_input(tool).get('Cwd') or workspace,
                    aggregatedOutput=output)
    else:
        item.update(type='mcpToolCall', server='antigravity',
                    tool=tool.get('title') or tool.get('name') or 'Antigravity tool',
                    arguments=tool_input(tool))
        if output:
            item['result'] = {'content': [{'type': 'text', 'text': output}]}
        if activity := acp_activity(item, output):
            item['webActivity'] = activity
    return item


class NativeEdits:
    """Keep one turn-wide change ID so final workspace capture replaces live data."""
    def __init__(self, workspace):
        self.workspace = Path(workspace).resolve()
        self.files = {}
        self._tool_versions = {}

    def _path(self, raw):
        if not isinstance(raw, str) or not raw or len(raw) > 4096 or any(ord(c) < 32 for c in raw):
            return None
        path = Path(raw)
        try:
            resolved = (path if path.is_absolute() else self.workspace / path).resolve()
        except (OSError, RuntimeError):
            return None
        try:
            return resolved.relative_to(self.workspace).as_posix()
        except ValueError:
            return str(resolved)

    def update(self, tool):
        if tool.get('kind') != 'edit':
            return False
        tool_id = tool.get('toolCallId')
        if isinstance(tool_id, str):
            evidence = {key: tool.get(key) for key in ('content', 'locations', 'rawInput')}
            if self._tool_versions.get(tool_id) == evidence:
                return False
            self._tool_versions[tool_id] = evidence
        before = dict(self.files)
        content = tool.get('content')
        for entry in content if isinstance(content, list) else []:
            if not isinstance(entry, dict) or entry.get('type') != 'diff':
                continue
            path = self._path(entry.get('path'))
            old, new = entry.get('oldText'), entry.get('newText')
            if not path or not isinstance(new, str) or not (old is None or isinstance(old, str)):
                continue
            if len(old or '') + len(new) > 2 * 1024 * 1024:
                continue
            original = self.files.get(path)
            self.files[path] = (original[0] if original and original[1] is not None else old, new)
        locations = tool.get('locations')
        paths = [entry.get('path') for entry in locations if isinstance(entry, dict)] if isinstance(locations, list) else []
        paths.append(tool_path(tool))
        for raw in paths:
            path = self._path(raw)
            if path and path not in self.files:
                self.files[path] = (None, None)
        return self.files != before

    def changes(self):
        result = []
        for path, (old, new) in self.files.items():
            if old is not None and old == new:
                continue
            entry = {'path': path, 'kind': 'update'}
            if new is not None:
                entry['kind'] = 'add' if old is None else 'update'
                lines = list(difflib.unified_diff((old or '').splitlines(), new.splitlines(),
                    fromfile='a/' + path, tofile='b/' + path, lineterm=''))
                entry['diff'] = '\n'.join(lines) + ('\n' if lines else '')
            result.append(entry)
        return result
