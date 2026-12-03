from __future__ import annotations

import asyncio
import collections
import json
import logging
import os
import shutil
import signal
import sqlite3
import sys
import time
import uuid
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable

from .claude_errors import api_error_message, is_known_persisted_api_error, stream_error_state
from .browser_payload import browser_item
from .claude_native_history import scan_native_sessions
from .claude_stream import ClaudeReplyText, ClaudeThinkingStream
from .local_usage import ClaudeUsage, LocalUsageStore, track
from .codex_app_server import WorkspaceSnapshot, snapshot_workspace, workspace_change_entries, workspace_snapshot_changes
from .permission_prompt import MCP_SERVER_NAME, MCP_TOOL_FULL_NAME, PermissionPromptBroker
from .terminal_handoff import TerminalHandoffBroker
from .web_activity import claude_activity, normalize_activity, shared_claude_tool, web_activity
from .web_tools_mcp import WebToolsBroker, WebTurnGrant
from .web_tools_policy import display_policy_snapshot, enabled, policy_snapshot

logger = logging.getLogger(__name__)

CLAUDE_THREAD_PREFIX = "claude:"
CLAUDE_EFFORT_LEVELS = {"low", "medium", "high", "xhigh", "max"}
CLAUDE_PERMISSION_MODES = {
    "default", "manual", "acceptEdits", "auto", "bypassPermissions", "dontAsk", "plan",
}
# Claude 子进程退出后可能不关闭 stdout。进程退出后给流一段宽限去排空
# 剩余缓冲，排不完也强制收尾，避免轮次永久卡在 inProgress。
CLAUDE_DRAIN_GRACE_SECONDS = 3.0
CLAUDE_EXIT_POLL_SECONDS = 0.1
CLAUDE_STREAM_LINE_LIMIT = 64 * 1024 * 1024
CLAUDE_PERMISSION_SERVICE_ERROR = (
    "Claude Code 权限服务连接失败，请重启 Dev Wisp 后台以加载当前工具配置后重试。"
)
CLAUDE_ROOT_BYPASS_ERROR = (
    "当前 Claude Code 以 root/sudo 身份运行，CLI 不允许在此环境使用“绕过全部权限检查”。"
    "请选择“本机默认权限”或“自动接受编辑”；如需绕过检查，请用普通用户运行 DevWisp 和 Claude。"
)
_ROOT_BYPASS_DIAGNOSTIC = b"--dangerously-skip-permissions cannot be used with root/sudo privileges for security reasons"


class ClaudeCodeError(RuntimeError):
    pass


class ClaudeThreadBusyError(ClaudeCodeError):
    pass


class ClaudeThreadNotFoundError(ClaudeCodeError):
    pass


@dataclass
class _ClaudeTurnInput:
    turn_id: str
    ready: asyncio.Event = field(default_factory=asyncio.Event)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    process: asyncio.subprocess.Process | None = None
    accepting: bool = False
    accepted_messages: int = 1
    completed_messages: int = 0
    request_ids: set[str] = field(default_factory=set)
    temporary_directories: list[Path] = field(default_factory=list)
    workspace: Path | None = None
    workspace_baseline: WorkspaceSnapshot | None = None
    web_tools: dict[str, bool] = field(default_factory=lambda: {'search': False, 'fetch': False})
    web_request_id: str = ''
    web_capability: str | None = None
    web_revoke_task: asyncio.Task | None = None


@dataclass
class _WorkspaceFileChanges:
    baseline: WorkspaceSnapshot
    after: WorkspaceSnapshot
    entries: list[dict[str, Any]]


def is_claude_thread_id(thread_id: str) -> bool:
    if not thread_id.startswith(CLAUDE_THREAD_PREFIX):
        return False
    try:
        uuid.UUID(thread_id.removeprefix(CLAUDE_THREAD_PREFIX))
        return True
    except (ValueError, AttributeError):
        return False


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _wait_for_claude_process_exit(process: asyncio.subprocess.Process) -> int:
    # asyncio's already-started Process.wait() can wait for inherited pipes to
    # close even after the main process has exited. returncode is set earlier.
    while True:
        if process.returncode is not None:
            return process.returncode
        await asyncio.sleep(CLAUDE_EXIT_POLL_SECONDS)


async def _drain_claude_stdout(stream: asyncio.StreamReader) -> None:
    # A descendant may keep writing after the CLI exits. Continue consuming
    # its pipe so the background process cannot block on a full stdout buffer.
    with suppress(OSError, ValueError):
        while await stream.read(64 * 1024):
            pass


@dataclass
class _ClaudeStartupDiagnostics:
    error: str | None = None

    async def read(self, stream: asyncio.StreamReader) -> None:
        # Retain only enough bytes to match a known diagnostic across chunks.
        # Never forward arbitrary CLI stderr, which can contain private data.
        tail = b""
        with suppress(OSError, ValueError):
            while chunk := await stream.read(4096):
                combined = tail + chunk
                if _ROOT_BYPASS_DIAGNOSTIC in combined:
                    self.error = CLAUDE_ROOT_BYPASS_ERROR
                tail = combined[-len(_ROOT_BYPASS_DIAGNOSTIC):]


class ClaudeCodeServer:
    """Owns Claude Code CLI sessions and projects them into DevWisp threads."""

    effort_levels = CLAUDE_EFFORT_LEVELS
    engine = "claude-code"
    engine_label = "Claude Code"
    thread_prefix = CLAUDE_THREAD_PREFIX

    def _is_thread(self, thread_id: str) -> bool:
        try:
            return thread_id.startswith(self.thread_prefix) and bool(uuid.UUID(thread_id.removeprefix(self.thread_prefix)))
        except (ValueError, AttributeError):
            return False

    def __init__(
        self,
        command: str,
        workspace: Path,
        database_path: Path,
        emit: Callable[[dict[str, Any]], Awaitable[None]],
    ) -> None:
        self.command = command
        self.workspace = workspace.resolve()
        self.database_path = database_path
        self.emit = emit
        self._usage_store: LocalUsageStore | None = None
        self._lock = asyncio.Lock()
        self._native_refresh_lock = asyncio.Lock()
        self._next_native_scan_at = 0.0
        self._native_refresh_task: asyncio.Task[None] | None = None
        self._native_refresh_pending = False
        self._native_home = Path(os.environ.get("CLAUDE_CONFIG_DIR", Path.home() / ".claude")).expanduser().resolve()
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._processes: dict[str, asyncio.subprocess.Process] = {}
        self._turn_inputs: dict[str, _ClaudeTurnInput] = {}
        self._stdout_drain_tasks: set[asyncio.Task[None]] = set()
        self._interrupts: set[str] = set()
        self._live_replies: dict[str, dict[str, Any]] = {}
        self._live_terminal_items: dict[str, dict[str, dict[str, Any]]] = {}
        self._terminal_handoff: TerminalHandoffBroker | None = None
        self._permission_broker: PermissionPromptBroker | None = None
        self._web_tools_broker: WebToolsBroker | None = None
        self._database_path_parent_ready()
        self._connection = sqlite3.connect(database_path, check_same_thread=False)
        with suppress(OSError):
            os.chmod(database_path, 0o600)
        self._connection.row_factory = sqlite3.Row
        self._connection.execute(
            """CREATE TABLE IF NOT EXISTS claude_threads (
                thread_id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                preview TEXT NOT NULL,
                cwd TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                started INTEGER NOT NULL DEFAULT 0,
                running_turn_id TEXT,
                messages_json TEXT NOT NULL DEFAULT '[]'
            )"""
        )
        columns = {row["name"] for row in self._connection.execute("PRAGMA table_info(claude_threads)")}
        if "native_source" not in columns:
            self._connection.execute("ALTER TABLE claude_threads ADD COLUMN native_source TEXT")
        if "native_mtime_ns" not in columns:
            self._connection.execute("ALTER TABLE claude_threads ADD COLUMN native_mtime_ns INTEGER")
        project_root = Path(__file__).resolve().parents[2]
        if project_root.name == "devwisp":
            old_project_root = project_root.with_name("code-remote")
            if not old_project_root.exists():
                self._connection.execute(
                    "UPDATE claude_threads SET cwd = ? WHERE cwd = ?",
                    (str(project_root), str(old_project_root)),
                )
        self._connection.execute(
            "CREATE TABLE IF NOT EXISTS claude_native_hidden (session_id TEXT PRIMARY KEY)",
        )
        self._sanitize_persisted_api_errors()
        self._recover_interrupted_turns()
        self._connection.commit()

    def _database_path_parent_ready(self) -> None:
        self.database_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)

    def _sanitize_persisted_api_errors(self) -> None:
        rows = self._connection.execute(
            "SELECT thread_id, preview, messages_json FROM claude_threads",
        ).fetchall()
        for row in rows:
            try:
                messages = json.loads(row["messages_json"])
            except (TypeError, json.JSONDecodeError):
                continue
            if not isinstance(messages, list):
                continue
            changed = False
            preview = row["preview"]
            for index, message in enumerate(messages):
                if not isinstance(message, dict) or message.get("role") != "assistant":
                    continue
                text = message.get("text")
                if not isinstance(text, str) or not is_known_persisted_api_error(text):
                    continue
                safe_text = api_error_message(
                    {"result": text, "isApiErrorMessage": True},
                    allow_text_status=True,
                )
                if not safe_text or safe_text == text:
                    continue
                message["text"] = safe_text
                message["status"] = "failed"
                changed = True
                old_preview = " ".join(text.split())[:400]
                if index == len(messages) - 1 or preview == old_preview:
                    preview = " ".join(safe_text.split())[:400]
            if changed:
                self._connection.execute(
                    "UPDATE claude_threads SET preview = ?, messages_json = ? WHERE thread_id = ?",
                    (preview, json.dumps(messages, ensure_ascii=False), row["thread_id"]),
                )

    def enable_terminal_handoff(self, broker: TerminalHandoffBroker) -> None:
        self._terminal_handoff = broker


    def enable_permission_prompt(self, broker: PermissionPromptBroker) -> None:
        """Route Claude Code permission prompts to the browser through the broker."""
        self._permission_broker = broker

    def enable_web_tools(self, broker: WebToolsBroker) -> None:
        self._web_tools_broker = broker

    async def _revoke_web_tools(self, turn_input: _ClaudeTurnInput | None) -> None:
        if not turn_input or not turn_input.web_capability or not self._web_tools_broker:
            return
        if turn_input.web_revoke_task is None:
            turn_input.web_revoke_task = asyncio.create_task(self._web_tools_broker.revoke_turn(turn_input.web_capability))
        await asyncio.shield(turn_input.web_revoke_task)

    def turn_web_tools(self, thread_id: str, turn_id: str) -> dict[str, bool]:
        row = self._row(thread_id)
        try:
            messages = json.loads(row['messages_json'])
        except (TypeError, json.JSONDecodeError):
            messages = []
        for message in messages if isinstance(messages, list) else []:
            if isinstance(message, dict) and message.get('role') == 'user' and message.get('turnId') == turn_id:
                return policy_snapshot(message.get('webTools'))
        return policy_snapshot(None)

    async def record_web_tool_activity(self, event: dict[str, Any]) -> None:
        thread_id, turn_id, call_id = event.get('threadId'), event.get('turnId'), event.get('callId')
        if not isinstance(thread_id, str) or not self._is_thread(thread_id) or not isinstance(turn_id, str) or not isinstance(call_id, str):
            return
        turn_input = self._turn_inputs.get(thread_id)
        if not turn_input or turn_input.turn_id != turn_id or self._row(thread_id)['running_turn_id'] != turn_id:
            return
        raw = event.get('webActivity')
        kind = raw.get('kind') if isinstance(raw, dict) else None
        if kind not in {'search', 'fetch'} or not (activity := normalize_activity(raw, kind)):
            return
        status = event.get('status')
        if status not in {'queued', 'started', 'completed', 'failed', 'cancelled'}:
            return
        item_id = f'web-{call_id}'
        item = {'id': item_id, 'type': 'dynamicToolCall', 'server': 'devwisp_web',
                'tool': 'web_search' if kind == 'search' else 'web_fetch',
                'status': 'inProgress' if status in {'queued', 'started'} else status,
                'webActivity': activity}
        item = browser_item(item)
        if status in {'queued', 'started'}:
            self._live_terminal_items.setdefault(thread_id, {})[item_id] = item
        else:
            self._live_terminal_items.get(thread_id, {}).pop(item_id, None)
            self._save_web_tool_item(thread_id, turn_id, item)
        await self.emit({'type': 'notification', 'method': 'item/started' if status in {'queued', 'started'} else 'item/completed',
                         'params': {'threadId': thread_id, 'turnId': turn_id, 'item': item}})

    def _save_web_tool_item(self, thread_id: str, turn_id: str, item: dict[str, Any]) -> None:
        row = self._row(thread_id)
        try:
            messages = json.loads(row['messages_json'])
        except (TypeError, json.JSONDecodeError):
            messages = []
        if not isinstance(messages, list):
            messages = []
        old = next((entry for entry in messages if isinstance(entry, dict) and entry.get('role') == 'tool'
                    and entry.get('turnId') == turn_id and entry.get('id') == item['id']), None)
        if old is None:
            messages.append({'id': item['id'], 'role': 'tool', 'turnId': turn_id, 'createdAt': _now(), 'item': item})
        else:
            old['item'] = item
        with self._connection:
            self._connection.execute('UPDATE claude_threads SET messages_json = ? WHERE thread_id = ?',
                                     (json.dumps(messages, ensure_ascii=False), thread_id))

    def _recover_interrupted_turns(self) -> None:
        rows = self._connection.execute(
            "SELECT thread_id, messages_json, running_turn_id FROM claude_threads WHERE running_turn_id IS NOT NULL",
        ).fetchall()
        for row in rows:
            try:
                messages = json.loads(row["messages_json"])
            except (TypeError, json.JSONDecodeError):
                messages = []
            if not isinstance(messages, list):
                messages = []
            turn_id = row["running_turn_id"]
            messages.append({
                "id": f"assistant-{turn_id}",
                "role": "assistant",
                "text": f"{self.engine_label} 在服务重启时中断了回复，请继续发送消息。",
                "createdAt": _now(),
                "completedAt": _now(),
                "turnId": turn_id,
                "status": "stopped",
            })
            self._connection.execute(
                "UPDATE claude_threads SET running_turn_id = NULL, messages_json = ? WHERE thread_id = ?",
                (json.dumps(messages, ensure_ascii=False), row["thread_id"]),
            )

    async def _notify_threads_changed(self) -> None:
        await self.emit({"type": "threads.changed"})

    def _executable(self) -> str | None:
        executable = shutil.which(self.command) if not Path(self.command).is_absolute() else self.command
        return executable if executable and Path(executable).is_file() else None

    def status(self) -> dict[str, Any]:
        available = self._executable() is not None
        return {
            "available": available,
            "error": None if available else "找不到 Claude Code CLI。",
        }

    def _row(self, thread_id: str, *, include_messages: bool = True) -> sqlite3.Row:
        fields = "*" if include_messages else (
            "thread_id, name, preview, cwd, created_at, updated_at, running_turn_id, "
            "native_source, native_mtime_ns"
        )
        row = self._connection.execute(
            f"SELECT {fields} FROM claude_threads WHERE thread_id = ?", (thread_id,),
        ).fetchone()
        if row is None:
            raise ClaudeThreadNotFoundError("找不到这条 Claude Code 对话。")
        return row

    @classmethod
    def _summary(cls, row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["thread_id"],
            "engine": cls.engine,
            "name": row["name"],
            "preview": row["preview"],
            "cwd": row["cwd"],
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
            "status": {"type": "active" if row["running_turn_id"] else "idle"},
            "historyRevision": (
                f"native:{row['native_mtime_ns']}" if row["native_source"]
                else f"remote:{row['updated_at']}:{row['running_turn_id'] or ''}"
            ),
        }

    def list_threads(self) -> list[dict[str, Any]]:
        rows = self._connection.execute(
            "SELECT thread_id, name, preview, cwd, created_at, updated_at, running_turn_id, "
            "native_source, native_mtime_ns FROM claude_threads ORDER BY updated_at DESC",
        ).fetchall()
        return [self._summary(row) for row in rows]

    def schedule_native_refresh(self) -> None:
        """Refresh imported Claude sessions off the HTTP request path."""
        self._native_refresh_pending = True
        if self._native_refresh_task is not None and not self._native_refresh_task.done():
            return
        self._native_refresh_task = asyncio.create_task(self._refresh_pending_native_threads())

    async def _refresh_pending_native_threads(self) -> None:
        while self._native_refresh_pending:
            self._native_refresh_pending = False
            await self.refresh_native_threads()

    async def refresh_native_threads(self) -> None:
        """Import local CLI sessions without changing Claude Code's own files."""
        async with self._native_refresh_lock:
            delay = self._next_native_scan_at - time.monotonic()
            if delay > 0:
                await asyncio.sleep(delay)
            self._next_native_scan_at = time.monotonic() + 1
            known = {
                row["session_id"]: (row["native_source"], row["native_mtime_ns"])
                for row in self._connection.execute(
                    "SELECT session_id, native_source, native_mtime_ns FROM claude_threads",
                )
            }
            hidden = {
                row["session_id"] for row in self._connection.execute(
                    "SELECT session_id FROM claude_native_hidden",
                )
            }
            sessions = await asyncio.to_thread(
                scan_native_sessions, self._native_home, self.workspace, known, hidden,
            )
            if not sessions:
                return
            changed_threads: set[str] = set()
            async with self._lock:
                with self._connection:
                    for session in sessions:
                        if self._connection.execute(
                            "SELECT 1 FROM claude_native_hidden WHERE session_id = ?",
                            (session["session_id"],),
                        ).fetchone():
                            continue
                        row = self._connection.execute(
                            "SELECT * FROM claude_threads WHERE session_id = ?",
                            (session["session_id"],),
                        ).fetchone()
                        if row is not None:
                            if row["running_turn_id"]:
                                continue
                            try:
                                current_messages = json.loads(row["messages_json"])
                            except (TypeError, json.JSONDecodeError):
                                current_messages = []
                            if not isinstance(current_messages, list):
                                current_messages = []
                            imported_messages = json.loads(session["messages_json"])
                            def message_key(item: dict[str, Any]) -> tuple[str, str, str]:
                                if item.get('role') == 'tool' and isinstance(item.get('id'), str):
                                    return ('tool', item['id'], '')
                                return (
                                    str(item.get("role", "")),
                                    " ".join(str(item.get("text", "")).split()),
                                    str(item.get("createdAt", "")),
                                )

                            existing_keys = collections.Counter(
                                message_key(item) for item in current_messages if isinstance(item, dict)
                            )
                            additions: list[dict[str, Any]] = []
                            for item in imported_messages:
                                if not isinstance(item, dict):
                                    continue
                                key = message_key(item)
                                if existing_keys[key]:
                                    existing_keys[key] -= 1
                                else:
                                    additions.append(item)
                            if not additions and row["native_mtime_ns"] == session["native_mtime_ns"]:
                                continue
                            merged_messages = sorted(
                                [*current_messages, *additions],
                                key=lambda item: item.get("createdAt") if isinstance(item.get("createdAt"), str) else "",
                            )
                            display_name = row["name"]
                            last_message = merged_messages[-1] if merged_messages else {}
                            preview = str(last_message.get("text", ""))[:400] or session["preview"]
                            self._connection.execute(
                                """UPDATE claude_threads
                                SET name = ?, preview = ?, updated_at = ?, messages_json = ?,
                                    native_source = ?, native_mtime_ns = ?
                                WHERE session_id = ?""",
                                (display_name or "Claude Code 对话", preview, session["updated_at"],
                                 json.dumps(merged_messages, ensure_ascii=False), session["native_source"],
                                 session["native_mtime_ns"], session["session_id"]),
                            )
                        else:
                            self._connection.execute(
                                """INSERT INTO claude_threads
                                (thread_id, session_id, name, preview, cwd, created_at,
                                 updated_at, started, messages_json, native_source, native_mtime_ns)
                                VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)""",
                                (session["thread_id"], session["session_id"], session["name"],
                                 session["preview"], session["cwd"], session["created_at"],
                                 session["updated_at"], session["messages_json"],
                                 session["native_source"], session["native_mtime_ns"]),
                            )
                        changed_threads.add(session["thread_id"])
            for thread_id in changed_threads:
                await self.emit({
                    "type": "thread.history.changed", "threadId": thread_id,
                    "revision": self._summary(self._row(thread_id))["historyRevision"],
                })
            if changed_threads:
                await self._notify_threads_changed()

    async def create_thread(self, cwd: Path | None = None) -> dict[str, Any]:
        status = self.status()
        if not status["available"]:
            raise ClaudeCodeError(status["error"] or "Claude Code CLI 不可用。")
        workspace = cwd.resolve() if cwd else self.workspace
        if not workspace.is_dir():
            raise ClaudeCodeError("Claude Code 对话的工作目录不可用。")
        thread_id = f"{self.thread_prefix}{uuid.uuid4()}"
        session_id = thread_id.removeprefix(self.thread_prefix)
        created_at = _now()
        with self._connection:
            self._connection.execute(
                """INSERT INTO claude_threads
                (thread_id, session_id, name, preview, cwd, created_at, updated_at, messages_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, '[]')""",
                (thread_id, session_id, "新对话", "", str(workspace), created_at, created_at),
            )
        await self._notify_threads_changed()
        return self._summary(self._row(thread_id))

    async def read_thread(
        self, thread_id: str, *, include_turns: bool = True, tail_turns: int | None = None,
    ) -> dict[str, Any]:
        if not self._is_thread(thread_id):
            raise ClaudeThreadNotFoundError("Claude Code 对话编号无效。")
        # Known sessions are indexed by the thread list refresh. Avoid scanning
        # every native project file again when opening one specific session.
        row = self._row(thread_id, include_messages=include_turns)
        result = self._summary(row)
        if not include_turns:
            return result
        try:
            messages = json.loads(row["messages_json"])
        except (TypeError, json.JSONDecodeError):
            messages = []
        if tail_turns is not None and isinstance(messages, list):
            recent_ids: set[str] = set()
            for message in reversed(messages):
                if not isinstance(message, dict) or not isinstance(message.get("turnId"), str):
                    continue
                recent_ids.add(message["turnId"])
                if len(recent_ids) >= max(1, tail_turns):
                    break
            messages = [message for message in messages if isinstance(message, dict) and message.get("turnId") in recent_ids]
        result["turns"] = self._turns(messages)
        running_turn_id = row["running_turn_id"]
        if running_turn_id:
            turn = next((turn for turn in result["turns"] if turn["id"] == running_turn_id), None)
            if turn is not None:
                turn["status"] = "inProgress"
                turn.pop("completedAt", None)
                turn["items"].extend(
                    browser_item(item) if web_activity(item) is not None else item
                    for item in self._live_terminal_items.get(thread_id, {}).values()
                )
                reply = self._live_replies.get(thread_id)
                if reply and reply["turnId"] == running_turn_id and reply["text"]:
                    turn["items"].append({
                        "id": reply["id"], "type": "agentMessage", "text": reply["text"],
                        "createdAt": reply["createdAt"], "status": "inProgress",
                    })
        return result

    async def queue_turn_snapshot(self, thread_id: str) -> dict[str, Any]:
        """Read the latest turn's status without decoding the whole message array."""
        if not self._is_thread(thread_id):
            raise ClaudeThreadNotFoundError("Claude Code 对话编号无效。")
        try:
            row = self._connection.execute(
                "SELECT thread_id, name, preview, cwd, created_at, updated_at, running_turn_id, "
                "native_source, native_mtime_ns, "
                + self._queue_snapshot_extra_fields()
                + "json_extract(messages_json, '$[#-1]') AS latest_message "
                "FROM claude_threads WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
        except sqlite3.OperationalError:
            # Older SQLite builds may lack JSON extraction; retain the normal
            # history reader as a compatible fallback.
            return await self.read_thread(thread_id, tail_turns=1)
        if row is None:
            raise ClaudeThreadNotFoundError("找不到这条 Claude Code 对话。")
        result = self._summary(row)
        raw_message = row["latest_message"]
        if raw_message is None:
            result["turns"] = []
            return result
        try:
            latest_message = json.loads(raw_message)
        except (TypeError, json.JSONDecodeError):
            return await self.read_thread(thread_id, tail_turns=1)
        if not isinstance(latest_message, dict) or latest_message.get("role") != "assistant":
            # A trailing user/tool entry cannot prove an earlier assistant in
            # the same turn did not stop or fail.
            return await self.read_thread(thread_id, tail_turns=1)
        turns = self._turns([latest_message])
        if not turns:
            return await self.read_thread(thread_id, tail_turns=1)
        if row["running_turn_id"] == turns[0]["id"]:
            turns[0]["status"] = "inProgress"
            turns[0].pop("completedAt", None)
        result["turns"] = turns
        return result

    def _queue_snapshot_extra_fields(self) -> str:
        return ""

    @staticmethod
    def _turns(messages: Any) -> list[dict[str, Any]]:
        if not isinstance(messages, list):
            return []
        turns: list[dict[str, Any]] = []
        by_id: dict[str, dict[str, Any]] = {}
        seen_user_turns: set[str] = set()
        for message in messages:
            if not isinstance(message, dict):
                continue
            turn_id = message.get("turnId")
            role = message.get("role")
            if not isinstance(turn_id, str) or role not in {"user", "assistant", "tool"}:
                continue
            turn = by_id.get(turn_id)
            if turn is None:
                turn = {
                    "id": turn_id,
                    "status": "completed",
                    "startedAt": message.get("createdAt"),
                    "completedAt": message.get("completedAt"),
                    "items": [],
                }
                for field in ("model", "effort"):
                    value = message.get(field)
                    if isinstance(value, str) and value:
                        turn[field] = value
                by_id[turn_id] = turn
                turns.append(turn)
            else:
                for field in ("model", "effort"):
                    value = message.get(field)
                    if isinstance(value, str) and value and field not in turn:
                        turn[field] = value
            if role == 'user' and turn_id not in seen_user_turns:
                seen_user_turns.add(turn_id)
                policy = display_policy_snapshot(message.get('webTools'))
                if policy is not None:
                    turn['webTools'] = policy
            if role == "tool":
                tool_item = message.get("item")
                if isinstance(tool_item, dict):
                    if web_activity(tool_item) is not None:
                        tool_item = browser_item(tool_item)
                        existing = next((index for index, value in enumerate(turn['items'])
                                         if value.get('id') == tool_item.get('id')), None)
                        if existing is not None:
                            turn['items'][existing] = tool_item
                            continue
                    turn["items"].append(tool_item)
                continue
            item: dict[str, Any] = {
                "id": message.get("id"),
                "type": "userMessage" if role == "user" else "agentMessage",
                "createdAt": message.get("createdAt"),
            }
            if role == "user":
                item["content"] = [{"type": "text", "text": message.get("text", "")}]
            else:
                item["text"] = message.get("text", "")
                item["status"] = message.get("status", "completed")
                if isinstance(message.get("error"), str) and message["error"]:
                    item["error"] = message["error"]
                turn["completedAt"] = message.get("completedAt")
                turn["status"] = message.get("status", "completed")
            turn["items"].append(item)
        return turns

    async def rename_thread(self, thread_id: str, name: str) -> dict[str, str]:
        if not self._is_thread(thread_id):
            raise ClaudeThreadNotFoundError("Claude Code 对话编号无效。")
        self._row(thread_id)
        with self._connection:
            self._connection.execute(
                "UPDATE claude_threads SET name = ?, updated_at = ? WHERE thread_id = ?",
                (name, _now(), thread_id),
            )
        await self._notify_threads_changed()
        return {"thread_id": thread_id, "name": name}

    async def set_workspace(self, thread_id: str, cwd: Path) -> dict[str, str]:
        if not self._is_thread(thread_id):
            raise ClaudeThreadNotFoundError("Claude Code 对话编号无效。")
        if not cwd.is_dir():
            raise ClaudeCodeError("Claude Code 对话的工作目录不可用。")
        self._row(thread_id)
        with self._connection:
            self._connection.execute(
                "UPDATE claude_threads SET cwd = ?, updated_at = ? WHERE thread_id = ?",
                (str(cwd.resolve()), _now(), thread_id),
            )
        await self._notify_threads_changed()
        return {"thread_id": thread_id, "cwd": str(cwd.resolve())}

    async def delete_thread(self, thread_id: str) -> None:
        if not self._is_thread(thread_id):
            raise ClaudeThreadNotFoundError("Claude Code 对话编号无效。")
        row = self._row(thread_id)
        if thread_id in self._tasks:
            await self.interrupt(thread_id)
            task = self._tasks.get(thread_id)
            if task:
                await asyncio.gather(task, return_exceptions=True)
        with self._connection:
            self._connection.execute(
                "INSERT OR IGNORE INTO claude_native_hidden(session_id) VALUES (?)",
                (row["session_id"],),
            )
            cursor = self._connection.execute(
                "DELETE FROM claude_threads WHERE thread_id = ?", (thread_id,),
            )
        if cursor.rowcount == 0:
            raise ClaudeThreadNotFoundError("找不到这条 Claude Code 对话。")
        await self._notify_threads_changed()

    async def active_turn_id(self, thread_id: str) -> str | None:
        if not self._is_thread(thread_id):
            return None
        return self._row(thread_id, include_messages=False)["running_turn_id"]

    async def start_turn(
        self,
        thread_id: str,
        prompt: str,
        *,
        display_prompt: str | None = None,
        image_paths: list[Path] | None = None,
        attachment_paths: list[Path] | None = None,
        temporary_directory: Path | None = None,
        request_id: str | None = None,
        model: str | None = None,
        effort: str | None = None,
        permission_mode: str | None = None,
        web_tools: dict[str, bool] | None = None,
    ) -> str:
        if not self._is_thread(thread_id):
            raise ClaudeThreadNotFoundError("Claude Code 对话编号无效。")
        status = self.status()
        if not status["available"]:
            raise ClaudeCodeError(status["error"] or "Claude Code CLI 不可用。")
        if not prompt.strip() and not image_paths and not attachment_paths:
            raise ClaudeCodeError("请填写消息或附加文件。")
        if effort is not None and effort not in self.effort_levels:
            raise ClaudeCodeError("Claude Code 思考等级无效。")
        if permission_mode is not None and permission_mode not in CLAUDE_PERMISSION_MODES:
            raise ClaudeCodeError("Claude Code 权限模式无效。")
        policy = policy_snapshot(web_tools)
        if enabled(policy) and (self.engine not in {'claude-code', 'deepseek-harness', 'antigravity'} or self._web_tools_broker is None or self._web_tools_broker.port is None):
            raise ClaudeCodeError('当前引擎或服务尚未启用 DevWisp 共享网页工具。')
        async with self._lock:
            row = self._row(thread_id)
            if row["running_turn_id"]:
                raise ClaudeThreadBusyError("Claude Code 正在回复，请稍后再发送。")
            previous_task = self._tasks.get(thread_id)
            if (self.engine in {'claude-code', 'antigravity'} and previous_task is not None
                    and previous_task is not asyncio.current_task() and not previous_task.done()):
                # Completion can precede the previous task's final cleanup.
                # Do not let it clear a new turn's inputs or web grant.
                await asyncio.shield(previous_task)
                row = self._row(thread_id)
                if row['running_turn_id']:
                    raise ClaudeThreadBusyError('Claude Code 正在回复，请稍后再发送。')
            turn_id = request_id or str(uuid.uuid4())
            try:
                uuid.UUID(turn_id)
            except ValueError:
                turn_id = str(uuid.uuid4())
            workspace = Path(row['cwd']).expanduser().resolve()
            baseline = None
            try:
                baseline = await asyncio.to_thread(
                    snapshot_workspace, workspace,
                    exclude_paths=self._workspace_capture_excludes(turn_id, [temporary_directory] if temporary_directory else []),
                )
            except Exception:
                logger.warning('Unable to snapshot %s turn workspace', self.engine, exc_info=True)
            created_at = _now()
            display_text = display_prompt if display_prompt is not None else prompt
            try:
                messages = json.loads(row["messages_json"])
            except (TypeError, json.JSONDecodeError):
                messages = []
            if not isinstance(messages, list):
                messages = []
            user_message_id = f"user-{turn_id}"
            messages.append({
                "id": user_message_id,
                "role": "user",
                "text": display_text,
                "createdAt": created_at,
                "turnId": turn_id,
                "model": model if model and model != "default" else "default",
                "effort": effort or "default",
                **({'webTools': policy} if self.engine in {'claude-code', 'deepseek-harness', 'antigravity'} else {}),
            })
            turn_metadata = {
                "model": model if model and model != "default" else "default",
                "effort": effort or "default",
                **({'webTools': dict(policy)} if self.engine in {'claude-code', 'deepseek-harness', 'antigravity'} else {}),
            }
            preview = " ".join(display_text.split())[:400]
            name = row["name"]
            if name == "新对话" and preview:
                name = preview[:72]
            with self._connection:
                self._connection.execute(
                    """UPDATE claude_threads
                    SET name = ?, preview = ?, updated_at = ?, running_turn_id = ?, messages_json = ?,
                        native_source = NULL, native_mtime_ns = NULL
                    WHERE thread_id = ?""",
                    (name, preview, created_at, turn_id, json.dumps(messages, ensure_ascii=False), thread_id),
                )
            self._live_replies[thread_id] = {
                "id": f"assistant-{turn_id}", "turnId": turn_id, "text": "", "createdAt": created_at,
            }
            self._live_terminal_items[thread_id] = {}
            turn_input = _ClaudeTurnInput(
                turn_id=turn_id,
                request_ids={request_id} if request_id else set(),
                temporary_directories=[temporary_directory] if temporary_directory is not None else [],
                workspace=workspace,
                workspace_baseline=baseline,
                web_tools=policy,
                web_request_id=request_id or str(uuid.uuid4()),
            )
            self._turn_inputs[thread_id] = turn_input
            await track(self._usage_store, "begin", self.engine, thread_id, turn_id, model)
            await self.emit({
                "type": "notification",
                "method": "turn/started",
                "params": {"threadId": thread_id, "turn": {
                    "id": turn_id, "threadId": thread_id, "status": "inProgress", "startedAt": created_at,
                    **turn_metadata,
                }},
            })
            await self.emit({
                "type": "notification",
                "method": "item/started",
                "params": {"threadId": thread_id, "turnId": turn_id, "item": {
                    "id": user_message_id,
                    "type": "userMessage",
                    "status": "completed",
                    "createdAt": created_at,
                    **({"requestId": request_id} if self.engine == "deepseek-harness" and request_id else {}),
                    "content": [{"type": "text", "text": display_text}],
                }},
            })
            self._interrupts.discard(thread_id)
            self._tasks[thread_id] = asyncio.create_task(self._run_turn(
                thread_id,
                turn_id,
                prompt,
                list(image_paths or []),
                list(attachment_paths or []),
                temporary_directory,
                model.strip() if model else None,
                effort,
                permission_mode,
            ))
            return turn_id

    async def steer_turn(
        self,
        thread_id: str,
        prompt: str,
        *,
        display_prompt: str | None = None,
        image_paths: list[Path] | None = None,
        attachment_paths: list[Path] | None = None,
        temporary_directory: Path | None = None,
        request_id: str | None = None,
        model: str | None = None,
        effort: str | None = None,
        permission_mode: str | None = None,
        web_tools: dict[str, bool] | None = None,
    ) -> str:
        """Send a message into the active CLI input stream, or start it as the next turn if it just ended."""
        if not self._is_thread(thread_id):
            raise ClaudeThreadNotFoundError("Claude Code 对话编号无效。")
        if not prompt.strip() and not image_paths and not attachment_paths:
            raise ClaudeCodeError("请填写消息或附加文件。")

        turn_input = self._turn_inputs.get(thread_id)
        row = self._row(thread_id)
        active_turn_id = row["running_turn_id"]
        inherited_policy = None
        if turn_input is not None and active_turn_id == turn_input.turn_id:
            if self.engine == 'claude-code':
                inherited_policy = dict(turn_input.web_tools)
                if web_tools is not None and policy_snapshot(web_tools) != inherited_policy:
                    raise ClaudeThreadBusyError('当前回复的网页工具策略不能在追加消息时更改。')
            await turn_input.ready.wait()
            async with turn_input.lock:
                process = turn_input.process
                row = self._row(thread_id)
                if request_id and request_id in turn_input.request_ids:
                    return turn_input.turn_id
                if (row["running_turn_id"] == turn_input.turn_id and turn_input.accepting
                        and process is not None and process.returncode is None
                        and process.stdin is not None and not process.stdin.is_closing()):
                    display_text = display_prompt if display_prompt is not None else prompt
                    stream_prompt = self._prompt_with_image_paths(prompt, list(image_paths or []))
                    try:
                        self._write_stream_input(process, stream_prompt)
                        await process.stdin.drain()
                    except (BrokenPipeError, ConnectionResetError, OSError) as error:
                        turn_input.accepting = False
                        raise ClaudeCodeError("Claude Code 实时输入通道中断，消息送达状态未确认。") from error
                    turn_input.accepted_messages += 1
                    if request_id:
                        turn_input.request_ids.add(request_id)
                    if temporary_directory is not None and temporary_directory not in turn_input.temporary_directories:
                        turn_input.temporary_directories.append(temporary_directory)

                    try:
                        messages = json.loads(row["messages_json"])
                    except (TypeError, json.JSONDecodeError):
                        messages = []
                    if not isinstance(messages, list):
                        messages = []
                    current_user = next((
                        message for message in reversed(messages)
                        if isinstance(message, dict) and message.get("role") == "user"
                        and message.get("turnId") == turn_input.turn_id
                    ), {})
                    user_message_id = f"user-{request_id}" if request_id else f"user-{uuid.uuid4()}"
                    created_at = _now()
                    messages.append({
                        "id": user_message_id,
                        "role": "user",
                        "text": display_text,
                        "createdAt": created_at,
                        "turnId": turn_input.turn_id,
                        "model": current_user.get("model", "default"),
                        "effort": current_user.get("effort", "default"),
                    })
                    preview = " ".join(display_text.split())[:400] or row["preview"]
                    with self._connection:
                        self._connection.execute(
                            "UPDATE claude_threads SET preview = ?, updated_at = ?, messages_json = ? WHERE thread_id = ?",
                            (preview, created_at, json.dumps(messages, ensure_ascii=False), thread_id),
                        )
                    await self.emit({
                        "type": "notification",
                        "method": "item/started",
                        "params": {"threadId": thread_id, "turnId": turn_input.turn_id, "item": {
                            "id": user_message_id,
                            "type": "userMessage",
                            "status": "completed",
                            "createdAt": created_at,
                            "content": [{"type": "text", "text": display_text}],
                        }},
                    })
                    return turn_input.turn_id

        # The stream may finish between the UI check and the write. Preserve
        # that message by waiting for cleanup and opening the next Claude turn.
        task = self._tasks.get(thread_id)
        if task is not None and task is not asyncio.current_task():
            await asyncio.gather(task, return_exceptions=True)
        return await self.start_turn(
            thread_id,
            prompt,
            display_prompt=display_prompt,
            image_paths=image_paths,
            attachment_paths=attachment_paths,
            temporary_directory=temporary_directory,
            request_id=request_id,
            model=model,
            effort=effort,
            permission_mode=permission_mode,
            web_tools=inherited_policy if web_tools is None else web_tools,
        )

    @staticmethod
    def _write_stream_input(process: asyncio.subprocess.Process, prompt: str) -> None:
        if process.stdin is None:
            raise ClaudeCodeError("Claude Code 实时输入通道不可用。")
        record = {
            "type": "user",
            "message": {
                "role": "user",
                "content": [{"type": "text", "text": prompt}],
            },
        }
        process.stdin.write((json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8"))

    @staticmethod
    def _prompt_with_image_paths(prompt: str, image_paths: list[Path]) -> str:
        if not image_paths:
            return prompt
        image_list = "\n".join(f"- {path}" for path in image_paths)
        return (
            f"{prompt.rstrip()}\n\n用户附加了以下图片，请使用 Claude Code 的 Read 工具查看图片内容后再回答：\n{image_list}"
        )

    @staticmethod
    async def _close_stream_input(process: asyncio.subprocess.Process) -> None:
        if process.stdin is None or process.stdin.is_closing():
            return
        process.stdin.close()
        with suppress(BrokenPipeError, ConnectionResetError, OSError):
            await process.stdin.wait_closed()

    async def _run_turn(
        self,
        thread_id: str,
        turn_id: str,
        prompt: str,
        image_paths: list[Path],
        attachment_paths: list[Path],
        temporary_directory: Path | None,
        model: str | None,
        effort: str | None,
        permission_mode: str | None,
    ) -> None:
        assistant_item_id = f"assistant-{turn_id}"
        assistant_text = ""
        usage = ClaudeUsage(self._usage_store, thread_id, turn_id, model)
        pending_assistant_text = ""
        pending_stream_records: list[dict[str, Any]] = []
        suppress_api_error_stream = False
        reply_text = ClaudeReplyText()
        thinking_stream = ClaudeThinkingStream()
        tool_items: dict[str, dict[str, Any]] = {}
        result_error: str | None = None
        completed_at = _now()
        process: asyncio.subprocess.Process | None = None
        exit_task: asyncio.Task[int] | None = None
        line_task: asyncio.Task[bytes] | None = None

        async def consume_reply_record(record: dict[str, Any]) -> None:
            nonlocal assistant_text
            next_text = reply_text.consume(record)
            if next_text == assistant_text:
                return
            if next_text.startswith(assistant_text):
                delta = next_text[len(assistant_text):]
                if delta:
                    await self._emit_delta(thread_id, turn_id, assistant_item_id, delta)
            else:
                reply = self._live_replies.get(thread_id)
                if reply and reply["turnId"] == turn_id:
                    reply["text"] = next_text
                await self.emit({
                    "type": "notification", "method": "item/completed",
                    "params": {"threadId": thread_id, "turnId": turn_id, "item": {
                        "id": assistant_item_id, "type": "agentMessage", "text": next_text,
                    }},
                })
            assistant_text = next_text

        async def flush_pending_stream() -> None:
            nonlocal pending_assistant_text
            if not pending_assistant_text:
                return
            for pending_record in pending_stream_records:
                await consume_reply_record(pending_record)
            pending_assistant_text = ""
            pending_stream_records.clear()

        diagnostics = _ClaudeStartupDiagnostics()
        diagnostics_task: asyncio.Task[None] | None = None
        turn_input = self._turn_inputs.get(thread_id)
        try:
            if turn_input is None or turn_input.turn_id != turn_id:
                raise ClaudeCodeError("Claude Code 实时输入状态已失效。")
            row = self._row(thread_id)
            started = bool(row["started"])
            cwd = Path(row["cwd"])
            if not cwd.is_dir():
                raise ClaudeCodeError("Claude Code 对话的工作目录已不可用。")
            prompt = self._prompt_with_image_paths(prompt, image_paths)
            command = self._executable()
            if command is None:
                raise ClaudeCodeError("找不到 Claude Code CLI。")
            args = [
                str(command), "--print", "--output-format", "stream-json", "--include-partial-messages",
                "--input-format", "stream-json", "--verbose",
            ]
            mcp_servers: dict[str, Any] = {}
            if enabled(turn_input.web_tools):
                broker = self._web_tools_broker
                if self.engine != 'claude-code' or broker is None or thread_id in self._interrupts:
                    raise ClaudeCodeError('共享网页工具未授权或轮次已停止。')
                turn_input.web_capability = await broker.bind_turn(WebTurnGrant(
                    thread_id=thread_id, request_id=turn_input.web_request_id, turn_id=turn_id,
                    search=turn_input.web_tools['search'], fetch=turn_input.web_tools['fetch'],
                ))
                web_config = broker.stdio_config(turn_input.web_capability)
                # The CLI may merge its own environment into MCP children.
                # Ignore Python startup hooks before the launcher can scrub it.
                web_config['args'] = ['-I', '-S', str(Path(__file__).with_name('web_tools_mcp_launcher.py').resolve())]
                mcp_servers['devwisp_web'] = {key: web_config[key] for key in ('command', 'args', 'env')}
                allowed = [f'mcp__devwisp_web__web_{name}' for name in ('search', 'fetch') if turn_input.web_tools[name]]
                args.extend(['--allowedTools', ','.join(allowed)])
            if self._terminal_handoff and self._terminal_handoff.is_enabled(thread_id):
                context = uuid.uuid4().hex
                self._terminal_handoff.bind_context(context, thread_id)
                package_parent = str(Path(__file__).resolve().parent.parent)
                python_path = os.pathsep.join(filter(None, (package_parent, os.environ.get("PYTHONPATH", ""))))
                mcp_servers["devwisp_terminal"] = {
                    "command": sys.executable,
                    "args": ["-m", "devwisp.terminal_handoff"],
                    "env": {
                        "PYTHONPATH": python_path,
                        **self._terminal_handoff.mcp_environment(),
                        "DEVWISP_TERMINAL_CONTEXT": context,
                    },
                }
            if self._permission_broker is not None and os.name != "nt":
                permission_server = Path(__file__).with_name("permission_prompt.py").resolve()
                mcp_servers[MCP_SERVER_NAME] = {
                    "command": sys.executable,
                    "args": [str(permission_server), "--mcp-server"],
                    "env": {
                        "DEVWISP_PERMISSION_SOCKET": str(self._permission_broker.socket_path),
                        "DEVWISP_PERMISSION_THREAD": thread_id,
                        "DEVWISP_PERMISSION_CWD": str(cwd),
                    },
                }
                args.extend(["--permission-prompt-tool", MCP_TOOL_FULL_NAME])
            if mcp_servers:
                args.extend(["--mcp-config", json.dumps({"mcpServers": mcp_servers}, ensure_ascii=False)])
            if model and model != "default":
                args.extend(["--model", model])
            if effort:
                args.extend(["--effort", effort])
            if permission_mode == "bypassPermissions":
                # Claude requires this opt-in flag before bypassPermissions is
                # available to a session; the flag itself selects that mode.
                args.append("--dangerously-skip-permissions")
            elif permission_mode and permission_mode != "default":
                args.extend(["--permission-mode", permission_mode])
            args.extend(["--resume", row["session_id"]] if started else ["--session-id", row["session_id"]])
            allowed_attachment_directories = {
                path.parent.resolve() for path in [*image_paths, *attachment_paths] if path.exists()
            }
            if temporary_directory is not None:
                allowed_attachment_directories.add(temporary_directory.resolve())
                allowed_attachment_directories.add(temporary_directory.parent.resolve())
            for directory in allowed_attachment_directories:
                args.extend(["--add-dir", str(directory)])
            kwargs: dict[str, Any] = {
                "stdin": asyncio.subprocess.PIPE,
                "stdout": asyncio.subprocess.PIPE,
                # Only scan bypass-mode startup errors for known diagnostics;
                # arbitrary stderr is never exposed to logs or the browser.
                "stderr": asyncio.subprocess.PIPE if permission_mode == "bypassPermissions" else asyncio.subprocess.DEVNULL,
                "cwd": cwd,
                "limit": CLAUDE_STREAM_LINE_LIMIT,
            }
            if os.name != "nt":
                kwargs["start_new_session"] = True
            process = await asyncio.create_subprocess_exec(*args, **kwargs)
            if permission_mode == "bypassPermissions" and process.stderr is not None:
                diagnostics_task = asyncio.create_task(diagnostics.read(process.stderr))
                self._stdout_drain_tasks.add(diagnostics_task)
                diagnostics_task.add_done_callback(self._stdout_drain_tasks.discard)
            self._processes[thread_id] = process
            turn_input.process = process
            async with turn_input.lock:
                self._write_stream_input(process, prompt)
                await process.stdin.drain()
                turn_input.accepting = True
                turn_input.ready.set()
            if thread_id in self._interrupts:
                await self._terminate_process(process)

            assert process.stdout is not None
            received_init = False
            received_result = False
            stream_parse_error = False
            exit_task = asyncio.create_task(_wait_for_claude_process_exit(process))
            while True:
                line_task = asyncio.create_task(process.stdout.readline())
                done, _pending = await asyncio.wait(
                    {line_task, exit_task}, return_when=asyncio.FIRST_COMPLETED
                )
                if line_task not in done:
                    # CLI 已退出但可能未关闭 stdout；排空剩余缓冲，超时则收尾，
                    # 避免轮次永久卡在 inProgress。
                    try:
                        line = await asyncio.wait_for(
                            asyncio.shield(line_task), timeout=CLAUDE_DRAIN_GRACE_SECONDS
                        )
                    except asyncio.TimeoutError:
                        if not received_result:
                            result_error = "Claude Code 回复流在最终结果前中断，已保留已接收的部分内容。"
                        line_task.cancel()
                        await asyncio.gather(line_task, return_exceptions=True)
                        drain_task = asyncio.create_task(_drain_claude_stdout(process.stdout))
                        self._stdout_drain_tasks.add(drain_task)
                        drain_task.add_done_callback(self._stdout_drain_tasks.discard)
                        break
                else:
                    try:
                        line = line_task.result()
                    except Exception as error:
                        if not received_result:
                            result_error = "Claude Code 回复流读取失败，已保留已接收的部分内容；请重试。"
                        logger.warning(
                            "Claude Code stdout reader failed for turn %s (%s)",
                            turn_id,
                            type(error).__name__,
                        )
                        drain_task = asyncio.create_task(_drain_claude_stdout(process.stdout))
                        self._stdout_drain_tasks.add(drain_task)
                        drain_task.add_done_callback(self._stdout_drain_tasks.discard)
                        if process.returncode is None:
                            await self._terminate_process(process)
                        break
                if not line:
                    break
                try:
                    record = json.loads(line)
                except (UnicodeDecodeError, json.JSONDecodeError):
                    stream_parse_error = True
                    logger.warning("Claude Code emitted an invalid JSONL record for turn %s", turn_id)
                    continue
                if not isinstance(record, dict):
                    continue
                await usage.observe(record)
                thinking = thinking_stream.consume(record)
                if thinking is not None:
                    thinking_id, thinking_delta = thinking
                    if thinking_delta is None:
                        await self.emit({'type': 'notification', 'method': 'item/started', 'params': {
                            'threadId': thread_id, 'turnId': turn_id,
                            'item': {'id': f'thinking-{turn_id}-{thinking_id}', 'type': 'reasoning'},
                        }})
                    else:
                        await self.emit({'type': 'notification', 'method': 'item/reasoning/textDelta', 'params': {
                            'threadId': thread_id, 'turnId': turn_id,
                            'itemId': f'thinking-{turn_id}-{thinking_id}', 'delta': thinking_delta,
                        }})
                record_type = record.get("type")
                if record_type == "system" and record.get("subtype") == "init":
                    received_init = True
                    started = True
                    with self._connection:
                        self._connection.execute(
                            "UPDATE claude_threads SET started = 1 WHERE thread_id = ?", (thread_id,),
                        )
                    mcp_servers = record.get("mcp_servers")
                    if turn_input.web_capability and isinstance(mcp_servers, list) and any(
                        isinstance(server, dict) and server.get('name') == 'devwisp_web' and server.get('status') == 'failed'
                        for server in mcp_servers
                    ):
                        result_error = '共享网页工具启动失败，请检查 Dev Wisp 后台状态后重试。'
                        await self._terminate_process(process)
                        break
                    if self._permission_broker is not None and isinstance(mcp_servers, list) and any(
                        isinstance(server, dict) and server.get("name") == MCP_SERVER_NAME
                        and server.get("status") == "failed"
                        for server in mcp_servers
                    ):
                        result_error = CLAUDE_PERMISSION_SERVICE_ERROR
                        logger.warning("Claude Code permission MCP failed for turn %s", turn_id)
                        await self._terminate_process(process)
                        break
                elif record_type == "stream_event":
                    event = record.get("event")
                    delta = event.get("delta") if isinstance(event, dict) else None
                    text = delta.get("text") if isinstance(delta, dict) and delta.get("type") == "text_delta" else None
                    if isinstance(text, str) and text:
                        if suppress_api_error_stream:
                            continue
                        pending_stream_records.append(record)
                        pending_assistant_text += text
                        if stream_error_state(pending_assistant_text) in {"pending", "holding"}:
                            continue
                        await flush_pending_stream()
                    else:
                        await consume_reply_record(record)
                elif record_type == "assistant":
                    message = record.get("message")
                    api_error = api_error_message(record)
                    if api_error:
                        result_error = api_error
                        suppress_api_error_stream = True
                        pending_assistant_text = ""
                        pending_stream_records.clear()
                    elif pending_assistant_text:
                        await flush_pending_stream()
                        await consume_reply_record(record)
                    else:
                        await consume_reply_record(record)
                    content = message.get("content") if isinstance(message, dict) else None
                    if isinstance(content, list):
                        for block in content:
                            if not isinstance(block, dict):
                                continue
                            if block.get("type") == "tool_use":
                                tool_id = block.get("id")
                                name = block.get("name")
                                inputs = block.get("input")
                                if isinstance(tool_id, str) and isinstance(name, str):
                                    if turn_input.web_capability and shared_claude_tool(name) is not None:
                                        # The broker emits the canonical, bounded item; never
                                        # forward the CLI's full MCP result to the browser.
                                        tool_items[tool_id] = {'server': 'devwisp_web', 'tool': shared_claude_tool(name)}
                                        continue
                                    item = self._tool_item(tool_id, name, inputs)
                                    activity = web_activity(item)
                                    if activity is not None:
                                        item['webActivity'] = activity
                                    tool_items[tool_id] = item
                                    if activity is not None or "devwisp_terminal" in name or "code_remote_terminal" in name:
                                        self._live_terminal_items.setdefault(thread_id, {})[tool_id] = browser_item(item)
                                    await self.emit({
                                        "type": "notification", "method": "item/started",
                                        "params": {"threadId": thread_id, "turnId": turn_id, "item": item},
                                    })
                elif record_type == "user":
                    message = record.get("message")
                    content = message.get("content") if isinstance(message, dict) else None
                    if isinstance(content, list):
                        # A record-level result has no safe owner when several
                        # tools complete together; the per-block result still applies.
                        result_count = sum(isinstance(part, dict) and part.get('type') == 'tool_result' for part in content)
                        extra = record.get('tool_use_result', record.get('toolUseResult')) if result_count == 1 else None
                        for block in content:
                            if not isinstance(block, dict) or block.get("type") != "tool_result":
                                continue
                            tool_id = block.get("tool_use_id")
                            if isinstance(tool_id, str) and tool_id in tool_items:
                                if tool_items[tool_id].get('server') == 'devwisp_web':
                                    tool_items.pop(tool_id, None)
                                    continue
                                item = {**tool_items[tool_id], "status": "failed" if block.get("is_error") is True else "completed"}
                                tool_name = str(item.get("tool", ""))
                                activity = claude_activity(item, block, extra)
                                if activity is not None:
                                    item['webActivity'] = activity
                                    if activity.get('error'):
                                        item['status'] = 'failed'
                                    self._live_terminal_items.get(thread_id, {}).pop(tool_id, None)
                                    self._save_terminal_tool_item(thread_id, turn_id, browser_item(item))
                                elif "devwisp_terminal" in tool_name or "code_remote_terminal" in tool_name:
                                    item["terminalOutput"] = block.get("content")
                                    projected = browser_item(item)
                                    self._live_terminal_items.get(thread_id, {}).pop(tool_id, None)
                                    self._save_terminal_tool_item(thread_id, turn_id, projected)
                                await self.emit({
                                    "type": "notification", "method": "item/completed",
                                    "params": {"threadId": thread_id, "turnId": turn_id, "item": item},
                                })
                                tool_items.pop(tool_id, None)
                elif record_type == "result":
                    received_result = True
                    if record.get("is_error") is True:
                        result_error = "Claude Code 请求未完成，可能与模型服务、登录状态、权限或网络连接有关。"
                        pending_assistant_text = ""
                        pending_stream_records.clear()
                        suppress_api_error_stream = True
                    else:
                        result_error = None
                        await consume_reply_record(record)
                    if pending_assistant_text:
                        await flush_pending_stream()
                    if not record.get("parent_tool_use_id"):
                        async with turn_input.lock:
                            turn_input.completed_messages += 1
                            if turn_input.completed_messages >= turn_input.accepted_messages:
                                turn_input.accepting = False
                                await self._close_stream_input(process)

            return_code = await exit_task
            if pending_assistant_text and not suppress_api_error_stream:
                await flush_pending_stream()
            if return_code != 0 and not received_init and diagnostics_task is not None:
                with suppress(asyncio.TimeoutError):
                    await asyncio.wait_for(asyncio.shield(diagnostics_task), CLAUDE_DRAIN_GRACE_SECONDS)
            if thread_id in self._interrupts:
                result_error = None
            elif return_code != 0 and result_error is None:
                logger.warning(
                    "Claude Code CLI exited with status %s for turn %s (initialized=%s, partial_reply=%s)",
                    return_code,
                    turn_id,
                    received_init,
                    bool(assistant_text),
                )
                result_error = (
                    "Claude Code 请求未完成，可能与模型服务、登录状态、权限或网络连接有关。"
                    if received_init else diagnostics.error or "Claude Code CLI 启动失败，请检查本机 CLI 参数与配置。"
                )
            elif turn_input.completed_messages < turn_input.accepted_messages and result_error is None:
                result_error = "Claude Code 未处理所有已送达的消息，回复可能不完整。"
            elif stream_parse_error and not received_result:
                result_error = "Claude Code 回复流包含无法读取的数据，已保留已接收的部分内容。"
            elif not received_result and assistant_text and result_error is None:
                result_error = "Claude Code 回复流未返回最终结果，以上内容可能不完整。"
            elif not assistant_text and result_error is None:
                result_error = "Claude Code 没有返回回复，请检查本机 CLI 和权限设置。"
        except asyncio.CancelledError:
            if process and process.returncode is None:
                await self._terminate_process(process)
            result_error = None
            raise
        except Exception:
            # Do not log raw subprocess output, user prompts, or inherited auth data.
            logger.exception("Claude Code turn failed for %s", thread_id)
            if diagnostics_task is not None:
                with suppress(asyncio.TimeoutError):
                    await asyncio.wait_for(asyncio.shield(diagnostics_task), CLAUDE_DRAIN_GRACE_SECONDS)
            result_error = diagnostics.error or "Claude Code 无法完成回复，请检查本机 CLI 和工作目录。"
        finally:
            if turn_input is not None and turn_input.web_capability:
                # A repeated stop must not interrupt HTTP cleanup or journal updates.
                while True:
                    try:
                        await self._revoke_web_tools(turn_input)
                        break
                    except asyncio.CancelledError:
                        if turn_input.web_revoke_task and turn_input.web_revoke_task.cancelled():
                            raise
                        continue
            pending = [task for task in (line_task, exit_task) if task is not None]
            for task in pending:
                if not task.done():
                    task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)
            completed_at = _now()
            if turn_input is not None:
                async with turn_input.lock:
                    turn_input.accepting = False
                    turn_input.ready.set()
                    if process is not None:
                        await self._close_stream_input(process)
            if process and process.returncode is None:
                await self._terminate_process(process)
            self._processes.pop(thread_id, None)
            temporary_directories = turn_input.temporary_directories if turn_input is not None else []
            if temporary_directory is not None and temporary_directory not in temporary_directories:
                temporary_directories.append(temporary_directory)
            for directory in temporary_directories:
                shutil.rmtree(directory, ignore_errors=True)
            status = "stopped" if thread_id in self._interrupts else "failed" if result_error else "completed"
            final_text = assistant_text
            if result_error:
                error_suffix = result_error if not final_text else f"\n\n{result_error}"
                final_text += error_suffix
                with suppress(Exception):
                    await self._emit_delta(thread_id, turn_id, assistant_item_id, error_suffix)
            with suppress(Exception):
                await self._finish_turn(
                    thread_id, turn_id, assistant_item_id, final_text, completed_at, status, model, effort,
                    error=result_error if assistant_text and result_error else None,
                )
            reply = self._live_replies.get(thread_id)
            if reply and reply["turnId"] == turn_id:
                self._live_replies.pop(thread_id, None)
            self._live_terminal_items.pop(thread_id, None)
            self._interrupts.discard(thread_id)
            current_task = asyncio.current_task()
            if self._tasks.get(thread_id) is current_task:
                self._tasks.pop(thread_id, None)
            if self._turn_inputs.get(thread_id) is turn_input:
                self._turn_inputs.pop(thread_id, None)

    @staticmethod
    def _tool_item(tool_id: str, name: str, inputs: Any) -> dict[str, Any]:
        if name == "Bash" and isinstance(inputs, dict):
            return {
                "id": tool_id, "type": "commandExecution", "status": "inProgress",
                "command": inputs.get("command", ""),
            }
        return {
            "id": tool_id, "type": "dynamicToolCall", "status": "inProgress",
            "server": "Claude Code", "tool": name, "arguments": inputs if isinstance(inputs, dict) else {},
        }

    def _save_terminal_tool_item(self, thread_id: str, turn_id: str, item: dict[str, Any]) -> None:
        row = self._row(thread_id)
        try:
            messages = json.loads(row["messages_json"])
        except (TypeError, json.JSONDecodeError):
            messages = []
        if not isinstance(messages, list):
            messages = []
        messages.append({
            "id": item.get("id"), "role": "tool", "turnId": turn_id,
            "createdAt": _now(), "item": item,
        })
        with self._connection:
            self._connection.execute(
                "UPDATE claude_threads SET messages_json = ? WHERE thread_id = ?",
                (json.dumps(messages, ensure_ascii=False), thread_id),
            )

    async def _emit_delta(self, thread_id: str, turn_id: str, item_id: str, delta: str) -> None:
        reply = self._live_replies.get(thread_id)
        if reply and reply["turnId"] == turn_id:
            reply["text"] += delta
        await self.emit({
            "type": "notification", "method": "item/agentMessage/delta",
            "params": {"threadId": thread_id, "turnId": turn_id, "itemId": item_id, "delta": delta},
        })

    def _workspace_capture_excludes(self, turn_id: str, temporary_directories: list[Path]) -> tuple[Path, ...]:
        # Runtime journals, credential-bearing patches and SDK state are not
        # project edits, even when a user places the data directory in the cwd.
        paths = [self.database_path, *(Path(f'{self.database_path}{suffix}')
                                      for suffix in ('-journal', '-wal', '-shm'))]
        paths.extend(path for name in ('_native_home', 'home', 'settings_path')
                     if isinstance(path := getattr(self, name, None), Path))
        if self._usage_store is not None:
            paths.extend([self._usage_store.path, *(Path(f"{self._usage_store.path}{suffix}") for suffix in ("-wal", "-shm", "-journal"))])
        paths.extend(temporary_directories)
        paths.extend(directory / f'harness-stream-{turn_id}.json'
                     for directory in (self.database_path.parent, *temporary_directories))
        return tuple(paths)

    def _record_question_answer(self, request: dict, response: dict) -> dict:
        thread_id, turn_id = request['threadId'], request['turnId']
        answers = {answer['id']: answer for answer in response['answers']}
        paragraphs = []
        for index, question in enumerate(request['questions']):
            answer = answers[question['id']]
            values = [*answer['selected']]
            if answer.get('custom'):
                values.append(answer['custom'])
            paragraphs.append(f"{index + 1}. {question['question']}\n答：" + '、'.join(values))
        text, created = '\n\n'.join(paragraphs), _now()
        item_id = f"user-question-{request['questionId']}"
        row = self._row(thread_id)
        messages = json.loads(row['messages_json'])
        if not any(message.get('id') == item_id for message in messages):
            messages.append({'id': item_id, 'role': 'user', 'text': text, 'createdAt': created, 'turnId': turn_id})
            with self._connection:
                self._connection.execute('UPDATE claude_threads SET messages_json = ?, updated_at = ? WHERE thread_id = ?',
                    (json.dumps(messages, ensure_ascii=False), created, thread_id))
        item = {'id': item_id, 'type': 'userMessage', 'status': 'completed', 'createdAt': created,
                'content': [{'type': 'text', 'text': text}]}
        if 'afterItemId' in request:
            item['afterItemId'] = request['afterItemId']
        return {'type': 'notification', 'method': 'item/started', 'params': {
            'threadId': thread_id, 'turnId': turn_id, 'item': item}}

    async def _capture_workspace_changes(self, thread_id: str, turn_id: str) -> _WorkspaceFileChanges | None:
        turn_input = self._turn_inputs.get(thread_id)
        if not turn_input or turn_input.turn_id != turn_id or turn_input.workspace_baseline is None:
            return
        baseline = turn_input.workspace_baseline
        turn_input.workspace_baseline = None
        workspace = turn_input.workspace
        if workspace is None:
            return

        def collect() -> _WorkspaceFileChanges:
            after = snapshot_workspace(workspace, exclude_paths=self._workspace_capture_excludes(
                turn_id, turn_input.temporary_directories))
            entries = workspace_change_entries(workspace_snapshot_changes(baseline, after), workspace, baseline, after)
            return _WorkspaceFileChanges(baseline, after, entries)

        try:
            capture_task = asyncio.create_task(asyncio.to_thread(collect))
            while True:
                try:
                    return await asyncio.shield(capture_task)
                except asyncio.CancelledError:
                    if capture_task.cancelled():
                        raise
                    # The engine has already finished. A late/repeated stop
                    # must not abandon its bounded final scan and leave the
                    # thread permanently marked as running in the journal.
                    continue
        except Exception:
            logger.warning('Unable to collect %s workspace changes', self.engine, exc_info=True)
            return None

    def _reconcile_workspace_changes(self, thread_id: str, turn_id: str,
                                    capture: _WorkspaceFileChanges | None) -> list[dict[str, Any]] | None:
        return capture.entries if capture is not None and capture.entries else None

    async def _complete_workspace_changes(self, thread_id: str, turn_id: str) -> None:
        capture = await self._capture_workspace_changes(thread_id, turn_id)
        try:
            changes = self._reconcile_workspace_changes(thread_id, turn_id, capture)
            if changes is None:
                return
            item = {'id': f'workspace-change-{turn_id}', 'type': 'fileChange',
                    'status': 'completed', 'changes': changes}
            self._save_terminal_tool_item(thread_id, turn_id, item)
            await self.emit({'type': 'notification', 'method': 'item/completed', 'params': {
                'threadId': thread_id, 'turnId': turn_id, 'item': item}})
        except Exception:
            # File summaries are supplementary; a failed scan must never turn
            # a successful reply into a failed or permanently running turn.
            logger.warning('Unable to collect %s workspace changes', self.engine, exc_info=True)

    async def _finish_turn(
        self,
        thread_id: str,
        turn_id: str,
        assistant_item_id: str,
        text: str,
        completed_at: str,
        status: str,
        model: str | None,
        effort: str | None,
        error: str | None = None,
    ) -> None:
        await track(self._usage_store, "finish", self.engine, thread_id, turn_id, status)
        await self._complete_workspace_changes(thread_id, turn_id)
        row = self._row(thread_id)
        try:
            messages = json.loads(row["messages_json"])
        except (TypeError, json.JSONDecodeError):
            messages = []
        if not isinstance(messages, list):
            messages = []
        first_user = next((message for message in messages if isinstance(message, dict)
                           and message.get('role') == 'user' and message.get('turnId') == turn_id), None)
        accepted_policy = display_policy_snapshot(first_user.get('webTools')) if first_user else None
        if text or status != "completed":
            messages.append({
                "id": assistant_item_id,
                "role": "assistant",
                "text": text,
                "createdAt": completed_at,
                "completedAt": completed_at,
                "turnId": turn_id,
                "status": status,
                "model": model if model and model != "default" else "default",
                "effort": effort or "default",
                **({"error": error} if error else {}),
            })
        preview = row["preview"]
        if text.strip():
            preview = " ".join(text.split())[:400]
        with self._connection:
            self._connection.execute(
                """UPDATE claude_threads SET preview = ?, updated_at = ?, running_turn_id = NULL,
                messages_json = ? WHERE thread_id = ?""",
                (preview, completed_at, json.dumps(messages, ensure_ascii=False), thread_id),
            )
        await self._notify_threads_changed()
        item = {
            "id": assistant_item_id, "type": "agentMessage", "text": text, "status": status,
            "model": model if model and model != "default" else "default",
            "effort": effort or "default",
            **({"error": error} if error else {}),
        }
        await self.emit({
            "type": "notification", "method": "item/completed",
            "params": {"threadId": thread_id, "turnId": turn_id, "item": item},
        })
        await self.emit({
            "type": "notification", "method": "turn/completed",
            "params": {"threadId": thread_id, "turn": {
                "id": turn_id, "threadId": thread_id, "status": status, "completedAt": completed_at,
                "model": model if model and model != "default" else "default",
                "effort": effort or "default",
                **({'webTools': accepted_policy} if accepted_policy is not None else {}),
                **({"error": error} if error else {}),
            }},
        })

    async def interrupt(self, thread_id: str, turn_id: str | None = None) -> bool:
        async with self._lock:
            row = self._row(thread_id)
            active_turn_id = row["running_turn_id"]
            if not active_turn_id or (turn_id and turn_id != active_turn_id):
                return False
            self._interrupts.add(thread_id)
            await self._revoke_web_tools(self._turn_inputs.get(thread_id))
            process = self._processes.get(thread_id)
            if process and process.returncode is None:
                await self._terminate_process(process)
            task = self._tasks.get(thread_id)
            if task and not task.done():
                # A Claude child can keep stdout open after the CLI exits.
                # Cancel the reader so its finally block publishes completion.
                task.cancel()
            return True

    @staticmethod
    async def _terminate_process(process: asyncio.subprocess.Process) -> None:
        if process.returncode is not None:
            return
        if os.name == "nt" and getattr(process, "pid", None):
            try:
                killer = await asyncio.create_subprocess_exec(
                    "taskkill.exe", "/PID", str(process.pid), "/T", "/F",
                    stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                )
                await asyncio.wait_for(killer.wait(), timeout=5)
                await asyncio.wait_for(process.wait(), timeout=3)
                return
            except (OSError, TimeoutError, ProcessLookupError):
                pass
        try:
            if os.name != "nt":
                os.killpg(process.pid, signal.SIGTERM)
            else:
                process.terminate()
        except (ProcessLookupError, PermissionError):
            return
        try:
            await asyncio.wait_for(process.wait(), timeout=2)
        except TimeoutError:
            with suppress(ProcessLookupError, PermissionError):
                if os.name != "nt":
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
            with suppress(Exception):
                await asyncio.wait_for(process.wait(), timeout=3)

    async def close(self) -> None:
        if self._native_refresh_task is not None and not self._native_refresh_task.done():
            self._native_refresh_task.cancel()
            await asyncio.gather(self._native_refresh_task, return_exceptions=True)
        for thread_id, process in tuple(self._processes.items()):
            self._interrupts.add(thread_id)
            if process.returncode is None:
                await self._terminate_process(process)
        for task in tuple(self._tasks.values()):
            task.cancel()
        await asyncio.gather(*tuple(self._tasks.values()), return_exceptions=True)
        drains = tuple(self._stdout_drain_tasks)
        for task in drains:
            task.cancel()
        await asyncio.gather(*drains, return_exceptions=True)
        self._connection.close()
