"""Project native Codex records onto the fields the remote UI actually uses.

Apply this at the browser boundary only: queues and runtime consumers must keep
receiving the original events. In particular, tool output can be many MiB and
can appear under several aliases in a single native history item.
"""

from __future__ import annotations

import json
import re
from typing import Any

from .web_activity import web_activity
from .web_tools_policy import display_policy_snapshot


def _pick(value: dict[str, Any], fields: tuple[str, ...]) -> dict[str, Any]:
    return {key: value[key] for key in fields if key in value}


def _records(value: Any) -> list[dict[str, Any]]:
    return [entry for entry in value if isinstance(entry, dict)] if isinstance(value, list) else []


def browser_thread_summary(thread: dict[str, Any]) -> dict[str, Any]:
    result = _pick(thread, (
        "id", "engine", "name", "preview", "cwd", "createdAt", "updatedAt",
        "status", "historyRevision", "historyPartial", "historyWindowed", "totalTurns",
    ))
    for key, limit in (("name", 240), ("preview", 400)):
        text = result.get(key)
        if isinstance(text, str) and len(text) > limit:
            result[key] = text[:limit - 1] + "…"
    return result


def _operation_paths(value: Any, depth: int = 0) -> list[dict[str, str]]:
    if depth > 4 or not isinstance(value, (dict, list)):
        return []
    paths: list[dict[str, str]] = []
    entries = value.items() if isinstance(value, dict) else enumerate(value)
    for key, entry in entries:
        if str(key).lower() in {
            "path", "filepath", "file_path", "filename", "target_path", "source_path",
            "imagepath", "image_path", "imagefile", "image_file",
        }:
            if isinstance(entry, str) and entry.strip():
                paths.append({"path": entry.strip()})
        elif isinstance(entry, (dict, list)):
            paths.extend(_operation_paths(entry, depth + 1))
        if len(paths) >= 8:
            break
    return paths[:8]


def browser_changes(changes: Any) -> Any:
    fields = ("path", "filePath", "filename", "oldPath", "newPath", "move_path", "movePath", "kind", "type", "contentVerified",
              "diff", "patch", "unified_diff", "unifiedDiff", "additions", "deletions")
    if isinstance(changes, list):
        return [_pick(change, fields) if isinstance(change, dict) else change for change in changes]
    if isinstance(changes, dict):
        return {path: _pick(change, fields) if isinstance(change, dict) else change for path, change in changes.items()}
    return changes


def _browser_command_actions(value: Any) -> list[dict[str, str]]:
    if not isinstance(value, list):
        return []
    actions: list[dict[str, str]] = []
    for entry in value[:8]:
        if not isinstance(entry, dict):
            continue
        action_type = entry.get("type")
        if not isinstance(action_type, str) or not action_type:
            continue
        action = {"type": action_type[:40]}
        normalized_type = action_type.replace("-", "").replace("_", "").lower()
        if normalized_type == "read":
            fields = ("name", "path")
        elif normalized_type == "listfiles":
            fields = ("path",)
        elif normalized_type == "search":
            fields = ("query", "path")
        else:
            fields = ()
        action.update({key: entry[key][:220] for key in fields if isinstance(entry.get(key), str) and entry[key]})
        if action:
            actions.append(action)
    return actions


def _terminal_result_text(value: Any, depth: int = 0) -> str:
    if depth > 6:
        return ""
    if isinstance(value, str):
        try:
            decoded = json.loads(value)
        except (ValueError, RecursionError):
            return value
        return _terminal_result_text(decoded, depth + 1)
    if isinstance(value, list):
        return "\n".join(filter(None, (_terminal_result_text(part, depth + 1) for part in value)))
    if isinstance(value, dict):
        screen = value.get("screen")
        if isinstance(screen, str):
            return screen
        for key in ("terminalOutput", "result", "content", "output", "text"):
            if key in value:
                text = _terminal_result_text(value[key], depth + 1)
                if text:
                    return text
    return ""


def browser_item(item: dict[str, Any]) -> dict[str, Any]:
    result = _pick(item, ("id", "type", "status", "createdAt", "created_at", "timestamp"))
    item_type = str(item.get("type", "")).replace("_", "").replace("-", "").lower()
    if item_type == "usermessage":
        result.update(_pick(item, ("content", "text")))
        request_id = item.get("requestId")
        if isinstance(request_id, str) and re.fullmatch(r"[A-Za-z0-9._:-]{8,128}", request_id):
            result["requestId"] = request_id
        if isinstance(result.get("content"), list):
            # Image enrichment writes name/data onto each content part. Keep
            # native history objects untouched so the next fingerprint remains
            # based on the original record, not a previous browser response.
            result["content"] = [dict(part) if isinstance(part, dict) else part for part in result["content"]]
    elif item_type == "agentmessage":
        # Async questions are delivered as assistant messages while the turn
        # remains active. Keep their UI data on both history and live events.
        result.update(_pick(item, (
            "text", "phase", "delivery", "questions", "model", "effort", "reasoningEffort", "reasoning_effort",
        )))
    elif item_type == "filechange":
        result["changes"] = browser_changes(item.get("changes", []))
    elif item_type == "imageview":
        paths = _operation_paths(item)
        if paths:
            result["paths"] = paths
    elif item_type == "commandexecution":
        result.update(_pick(item, ("command",)))
        command_actions = _browser_command_actions(item.get("commandActions") or item.get("command_actions"))
        if command_actions:
            result["commandActions"] = command_actions
    elif item_type in {"mcptoolcall", "dynamictoolcall", "collabagenttoolcall"}:
        result.update(_pick(item, ("server", "tool", "name", "namespace")))
        server = item.get("server")
        terminal_tool = (isinstance(server, str) and server in {"devwisp_terminal", "code_remote_terminal"}) or any(
            server_name in str(item.get("tool", ""))
            for server_name in ("devwisp_terminal", "code_remote_terminal")
        )
        if terminal_tool:
            terminal_output = _terminal_result_text(item.get("terminalOutput", item.get("result")))
            if terminal_output:
                result["terminalOutput"] = terminal_output[-8_000:]
        args = item.get("arguments", item.get("args", item.get("input")))
        if isinstance(args, str) and len(args) < 20_000:
            try:
                args = json.loads(args)
            except (ValueError, RecursionError):
                args = None
        if terminal_tool and isinstance(args, dict) and isinstance(args.get("command"), str):
            result["terminalCommand"] = args["command"][:4_096]
        elif terminal_tool and isinstance(item.get("terminalCommand"), str):
            result["terminalCommand"] = item["terminalCommand"][:4_096]
        paths = _operation_paths(args)
        safe_arguments: dict[str, Any] = {}
        if paths:
            safe_arguments["paths"] = paths
        if isinstance(args, dict):
            skill = next((args.get(key) for key in ("skill", "skill_name", "skillName")
                          if isinstance(args.get(key), str) and args[key].strip()), None)
            if skill:
                safe_arguments["skill"] = skill.strip()[:160]
        if safe_arguments:
            result["arguments"] = safe_arguments
    elif item_type == "websearch":
        result.update(_pick(item, ("query",)))
    activity = web_activity(item)
    if activity is not None:
        result['webActivity'] = activity
        # ACP fetch is the only generic native kind used to recognise a web
        # request; keep it so repeated projection remains idempotent.
        if item.get('server') == 'antigravity' and item.get('nativeKind') == 'fetch':
            result['nativeKind'] = 'fetch'
    return result


def browser_turn(turn: dict[str, Any], *, include_items: bool) -> dict[str, Any]:
    result = _pick(turn, (
        "id", "threadId", "status", "startedAt", "completedAt", "durationMs", "error",
        "model", "effort", "reasoningEffort", "reasoning_effort",
    ))
    policy = display_policy_snapshot(turn.get('webTools'))
    if policy is not None:
        result['webTools'] = policy
    if include_items:
        result["items"] = [
            browser_item(item)
            for item in _records(turn.get("items"))
            if str(item.get("type", "")).replace("_", "").replace("-", "").lower() not in {"reasoning", "plan"}
        ]
    return result


def browser_thread(thread: dict[str, Any]) -> dict[str, Any]:
    result = browser_thread_summary(thread)
    result["turns"] = [browser_turn(turn, include_items=True) for turn in _records(thread.get("turns"))]
    changes = thread.get("devwispWorkspaceChanges")
    if not isinstance(changes, dict):
        changes = thread.get("codexRemoteWorkspaceChanges")
    if isinstance(changes, dict):
        result["devwispWorkspaceChanges"] = {turn_id: browser_changes(entries) for turn_id, entries in changes.items()}
    return result


_GLOBAL_NOTIFICATIONS = {"thread/name/updated", "thread/deleted", "turn/started", "turn/completed", "nativeConfig/changed", "usage/local/updated"}
_SPEED_DELTAS = {
    "item/agentMessage/delta": "body",
    "reasoning/summaryTextDelta": "summary",
    "item/reasoning/summaryTextDelta": "summary",
    "item/reasoning/textDelta": "reasoning",
}
_SPEED_TOOL_TYPES = {"commandexecution", "filechange", "mcptoolcall", "dynamictoolcall", "collabagenttoolcall", "websearch"}
_DETAIL_NOTIFICATIONS = {
    "item/started", "item/completed", "item/agentMessage/delta",
    "item/fileChange/patchUpdated", "turn/workspaceChanges", "turn/plan/updated",
    *_SPEED_DELTAS,
}


def browser_event(event: dict[str, Any], *, thread_id: str | None = None, filter_thread: bool = False,
                  speed_thread_ids: set[str] | None = None) -> dict[str, Any] | None:
    if event.get("type") != "notification":
        # Approval requests and delivery receipts must retain their full data.
        return event
    method = event.get("method")
    if method not in _GLOBAL_NOTIFICATIONS | _DETAIL_NOTIFICATIONS:
        return None
    params = event.get("params")
    if not isinstance(params, dict):
        params = {}
    turn = params.get("turn")
    event_thread_id = params.get("threadId") or (turn.get("threadId") if isinstance(turn, dict) else None)
    if filter_thread and method in _DETAIL_NOTIFICATIONS and event_thread_id and event_thread_id != thread_id:
        if event_thread_id in (speed_thread_ids or ()):
            if method in _SPEED_DELTAS:
                return {'type': 'notification', 'method': 'usage/speed/delta', 'params': {
                    **_pick(params, ('threadId', 'turnId', 'itemId', 'delta', 'summaryIndex', 'contentIndex')),
                    'kind': _SPEED_DELTAS[method],
                }}
            item = params.get('item')
            if method in {'item/started', 'item/completed'} and isinstance(item, dict):
                kind = str(item.get('type', '')).replace('_', '').replace('-', '').lower()
                if kind in _SPEED_TOOL_TYPES or kind == 'reasoning' and method == 'item/started':
                    return {'type': 'notification', 'method': 'usage/speed/phase', 'params': {
                        **_pick(params, ('threadId', 'turnId')), 'itemId': item.get('id'),
                        'phase': 'thinking' if kind == 'reasoning' else 'tools',
                        'status': 'started' if method == 'item/started' else 'completed',
                    }}
        return None
    result = _pick(params, ("threadId", "turnId", "itemId"))
    if method in {"turn/started", "turn/completed"} and isinstance(turn, dict):
        result["turn"] = browser_turn(turn, include_items=False)
        if method == "turn/completed" and params.get("stale") is True:
            result["stale"] = True
    elif method in {"item/started", "item/completed"} and isinstance(params.get("item"), dict):
        result["item"] = browser_item(params["item"])
    elif method in _SPEED_DELTAS:
        result.update(_pick(params, ("delta", "summaryIndex", "contentIndex")))
    elif method in {"item/fileChange/patchUpdated", "turn/workspaceChanges"}:
        result["changes"] = browser_changes(params.get("changes", []))
    elif method == "thread/name/updated":
        result.update(_pick(params, ("threadName",)))
    elif method == "nativeConfig/changed":
        result.update(_pick(params, ("engine", "model")))
    elif method == "usage/local/updated":
        # The project dashboard needs updates from every owned conversation.
        # Composer subscribers additionally gate by engine and thread ID.
        result.update(_pick(params, ("engine", "revision")))
        totals = params.get("totals")
        if isinstance(totals, dict):
            result['totals'] = _pick(totals, (
                'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens',
                'turns', 'reportedTurns', 'missingTurns', 'partialTurns', 'activeTurns',
            ))
    return {"type": "notification", "method": method, "params": result}
