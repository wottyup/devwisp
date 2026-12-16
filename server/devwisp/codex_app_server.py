from __future__ import annotations

from .local_usage import LocalUsageStore, track

import asyncio
import difflib
import hashlib
import json
import logging
import os
import secrets
import sqlite3
import shutil
import socket
import subprocess
import sys
import time
import uuid
from contextlib import closing, suppress
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal
from weakref import WeakValueDictionary

from watchfiles import Change, DefaultFilter, awatch
from websockets.asyncio.client import connect as websocket_connect
from .codex_history import CodexHistoryStore
from .codex_web_tools import CodexWebTools
from .web_tools_policy import enabled, policy_snapshot
from .thread_activity import LiveThreadActivity
from .mcp_approvals import MCPApprovalError, MCPApprovalStore, mcp_tool_confirmation
from .ssh_mcp_settings import SSH_MCP_SERVER_NAME, SshMcpSettingsError, SshMcpSettingsStore
from .terminal_handoff import TerminalHandoffBroker

logger = logging.getLogger(__name__)
_APP_SERVER_MAX_MESSAGE_SIZE = 256 * 1024 * 1024


class CodexRuntimeError(RuntimeError):
    pass


class CodexWebToolsUnavailable(CodexRuntimeError):
    """The requested web tools could not be loaded before sending turn/start."""


class CodexHandoffBusyError(CodexRuntimeError):
    """The remote App Server still has a turn that must not be interrupted."""


class CodexNoActiveTurnError(CodexRuntimeError):
    """A request that requires an active turn arrived after it had finished."""


class CodexExternalTurnError(CodexRuntimeError):
    """A turn is running in a different Codex app-server process."""


class CodexThreadBusyError(CodexRuntimeError):
    """A destructive thread operation was requested while its turn is active."""


class CodexThreadNotFoundError(CodexRuntimeError):
    """A requested thread no longer exists in Codex history."""


ApprovalPolicy = Literal["on-request", "untrusted", "never"]
_MCP_ELICITATION_ONLY_APPROVAL_POLICY = {
    "granular": {
        "sandbox_approval": False,
        "rules": False,
        "skill_approval": False,
        "request_permissions": False,
        "mcp_elicitations": True,
    },
}


def _app_server_approval_policy(policy: ApprovalPolicy) -> str | dict[str, dict[str, bool]]:
    # Match HAPI: string `never` suppresses MCP elicitation requests before
    # the browser can answer them. Granular never keeps them available while
    # disabling command/sandbox/rule/skill approvals. This does not elevate
    # the Windows process token; `danger-full-access` controls Codex sandboxing.
    if policy == "never":
        return _MCP_ELICITATION_ONLY_APPROVAL_POLICY
    return policy






@dataclass
class WorkspaceChangeWatch:
    stop_event: asyncio.Event
    task: asyncio.Task[WorkspaceSnapshot]
    baseline: WorkspaceSnapshot
    workspace: Path


_IGNORED_WORKSPACE_PARTS = frozenset({
    ".git",
    ".hg",
    ".svn",
    ".venv",
    "venv",
    "__pycache__",
    ".mypy_cache",
    ".pytest_cache",
    "node_modules",
})

_WORKSPACE_DIFF_MAX_FILE_BYTES = 1_048_576
_WORKSPACE_DIFF_MAX_TOTAL_BYTES = 32 * 1_048_576
_WORKSPACE_DIFF_MAX_FILES = 20_000


@dataclass
class WorkspaceSnapshot:
    paths: frozenset[str]
    text_files: dict[str, bytes]
    complete: bool
    metadata: dict[str, tuple[int, int, int]] = field(default_factory=dict)
    digests: dict[str, bytes] = field(default_factory=dict)


@dataclass
class WorkspaceChangeCapture:
    changes: dict[str, str]
    baseline: WorkspaceSnapshot
    after: WorkspaceSnapshot | None = None


def snapshot_workspace(workspace: Path, *, exclude_paths: tuple[Path, ...] = ()) -> WorkspaceSnapshot:
    root = workspace.expanduser().resolve()
    excluded = {os.path.normcase(str(path.expanduser().resolve())) for path in exclude_paths}
    paths: set[str] = set()
    text_files: dict[str, bytes] = {}
    metadata: dict[str, tuple[int, int, int]] = {}
    digests: dict[str, bytes] = {}
    digest_budget = _WORKSPACE_DIFF_MAX_TOTAL_BYTES
    total_bytes = 0
    complete = True
    deadline = time.monotonic() + 0.5
    pending = [(str(root), "")]
    while pending:
        directory, prefix = pending.pop()
        try:
            with os.scandir(directory) as entries:
                entries = sorted(entries, key=lambda entry: entry.name)
        except OSError:
            complete = False
            continue
        next_directories: list[tuple[str, str]] = []
        for entry in entries:
            if len(paths) >= _WORKSPACE_DIFF_MAX_FILES or time.monotonic() >= deadline:
                complete = False
                break
            try:
                if entry.name in _IGNORED_WORKSPACE_PARTS or os.path.normcase(entry.path) in excluded:
                    continue
                relative = prefix + entry.name
                if entry.is_dir(follow_symlinks=False):
                    next_directories.append((entry.path, relative + "/"))
                    continue
                if not entry.is_file(follow_symlinks=False):
                    continue
                paths.add(relative)
                stat = entry.stat(follow_symlinks=False)
                size = stat.st_size
                metadata[relative] = (stat.st_mtime_ns, stat.st_ctime_ns, size)
                if size > _WORKSPACE_DIFF_MAX_FILE_BYTES or total_bytes + size > _WORKSPACE_DIFF_MAX_TOTAL_BYTES:
                    # A dependency tool can rewrite a large lockfile byte for
                    # byte. Compare content without retaining it for a diff.
                    if size <= min(digest_budget, 8 * _WORKSPACE_DIFF_MAX_FILE_BYTES):
                        digest_budget -= size
                        with open(entry.path, "rb") as source:
                            digests[relative] = hashlib.sha256(source.read(size + 1)).digest()
                    continue
                with open(entry.path, "rb") as source:
                    content = source.read(_WORKSPACE_DIFF_MAX_FILE_BYTES + 1)
                if len(content) > _WORKSPACE_DIFF_MAX_FILE_BYTES or b'\0' in content:
                    continue
                content.decode('utf-8-sig')
                text_files[relative] = content
                total_bytes += len(content)
            except OSError:
                complete = False
                continue
            except UnicodeDecodeError:
                continue
        if len(paths) >= _WORKSPACE_DIFF_MAX_FILES:
            complete = False
            break
        pending.extend(reversed(next_directories))
    return WorkspaceSnapshot(paths=frozenset(paths), text_files=text_files, complete=complete,
                             metadata=metadata, digests=digests)


def workspace_snapshot_changes(before: WorkspaceSnapshot, after: WorkspaceSnapshot) -> dict[str, str]:
    changes: dict[str, str] = {}
    # A truncated scan cannot prove that a missing path did not exist.
    if before.complete:
        changes.update((path, "add") for path in after.paths - before.paths)
    if after.complete:
        changes.update((path, "delete") for path in before.paths - after.paths)
    for path in before.paths & after.paths:
        if path in before.text_files and path in after.text_files:
            modified = before.text_files[path] != after.text_files[path]
        elif path in before.digests and path in after.digests:
            modified = before.digests[path] != after.digests[path]
        else:
            modified = before.metadata.get(path) != after.metadata.get(path)
        if modified:
            changes[path] = "update"
    return changes


def _read_workspace_text(workspace: Path, relative_path: str) -> bytes | None:
    root = workspace.expanduser().resolve()
    relative = Path(relative_path)
    if relative.is_absolute() or any(part in {"", ".", ".."} for part in relative.parts):
        return None
    if any(part in _IGNORED_WORKSPACE_PARTS for part in relative.parts):
        return None
    candidate = root / relative
    try:
        if candidate.is_symlink() or not candidate.is_file():
            return None
        resolved = candidate.resolve(strict=True)
        resolved.relative_to(root)
        if resolved.stat().st_size > _WORKSPACE_DIFF_MAX_FILE_BYTES:
            return None
        content = resolved.read_bytes()
        if len(content) > _WORKSPACE_DIFF_MAX_FILE_BYTES or b'\0' in content:
            return None
        content.decode('utf-8-sig')
        return content
    except (OSError, ValueError, UnicodeDecodeError):
        return None


def _workspace_text_diff(path: str, before: bytes, after: bytes) -> tuple[str, int, int] | None:
    try:
        old_lines = before.decode('utf-8-sig').splitlines()
        new_lines = after.decode('utf-8-sig').splitlines()
    except UnicodeDecodeError:
        return None
    diff_lines = list(difflib.unified_diff(old_lines, new_lines, fromfile=f"a/{path}", tofile=f"b/{path}", lineterm=""))
    additions = sum(line.startswith('+') and not line.startswith('+++') for line in diff_lines)
    deletions = sum(line.startswith('-') and not line.startswith('---') for line in diff_lines)
    if additions == 0 and deletions == 0:
        return None
    return '\n'.join(diff_lines), additions, deletions


def merge_workspace_change(changes: dict[str, str], path: str, change: Change) -> None:
    """Keep the net file operation for one turn without exposing temporary writes."""
    next_kind = "add" if change == Change.added else "delete" if change == Change.deleted else "update"
    previous_kind = changes.get(path)
    if next_kind == "delete":
        if previous_kind == "add":
            changes.pop(path, None)
        else:
            changes[path] = "delete"
    elif next_kind == "add":
        changes[path] = "update" if previous_kind == "delete" else previous_kind or "add"
    elif previous_kind != "add":
        changes[path] = "update"


def workspace_change_entries(
    changes: dict[str, str],
    workspace: Path,
    baseline: WorkspaceSnapshot,
    after_snapshot: WorkspaceSnapshot | None = None,
) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for path, kind in sorted(changes.items()):
        entry: dict[str, Any] = {"path": path, "kind": kind}
        existed_before = path in baseline.paths
        before = baseline.text_files.get(path)
        after = None if kind == "delete" else (
            after_snapshot.text_files.get(path) if after_snapshot is not None else _read_workspace_text(workspace, path)
        )

        if kind == "delete":
            if before is not None:
                after = b""
        elif before is None and not existed_before and baseline.complete and after is not None:
            before = b""

        if before is not None and after is not None:
            diff = _workspace_text_diff(path, before, after)
            if diff:
                entry["diff"], entry["additions"], entry["deletions"] = diff
        elif kind == "update" and after_snapshot is not None:
            if path in baseline.digests and path in after_snapshot.digests:
                entry["contentVerified"] = True
            elif path in baseline.metadata and path in after_snapshot.metadata:
                entry["contentVerified"] = baseline.metadata[path][2] != after_snapshot.metadata[path][2]
        entries.append(entry)
    return entries


class CodexAppServer:
    """Long-lived stdio JSON-RPC connection to the local Codex app-server."""

    def __init__(self, command: str, workspace: Path) -> None:
        self.command = command
        self._usage_store: LocalUsageStore | None = None
        self._usage_models: dict[str, str | None] = {}
        self._usage_parents: dict[str, str] = {}
        self._usage_owners: dict[tuple[str, str], tuple[str, str]] = {}
        self.workspace = workspace.expanduser().resolve()
        self._history_home = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex")).expanduser().resolve()
        configured_runtime_home = os.environ.get("DEVWISP_APP_SERVER_HOME")
        self._runtime_home = (
            Path(configured_runtime_home).expanduser().resolve()
            if configured_runtime_home
            else self._history_home
        )
        # HAPI's Windows transport avoids Codex's daemon/control-socket setup:
        # run app-server against the user's real CODEX_HOME and connect over an
        # authenticated loopback WebSocket instead.
        self._use_windows_websocket = os.name == "nt" and configured_runtime_home is None
        default_history_home = (Path.home() / ".codex").resolve()
        self._legacy_runtime_home = (
            Path(__file__).resolve().parents[2] / ".devwisp" / "app-server-home"
            if os.name == "nt"
            and configured_runtime_home is None
            and self._history_home == default_history_home
            else None
        )
        self._process: asyncio.subprocess.Process | None = None
        self._process_uses_node_shim = False
        self._websocket: Any | None = None
        self._websocket_uri: str | None = None
        self._websocket_token: str | None = None
        self._websocket_server_owned = False
        self._reader_task: asyncio.Task[None] | None = None
        self._stderr_task: asyncio.Task[None] | None = None
        self._history_sync_task: asyncio.Task[None] | None = None
        self._start_lock = asyncio.Lock()
        self._handoff_lock = asyncio.Lock()
        self._config_reload_ready = asyncio.Event()
        self._config_reload_ready.set()
        self._write_lock = asyncio.Lock()
        self._runtime_history_lock = asyncio.Lock()
        self._request_id = 1
        self._pending: dict[str | int, asyncio.Future[dict[str, Any]]] = {}
        self._server_requests: dict[str | int, dict[str, Any]] = {}
        self._active_turn_ids: dict[str, str] = {}
        self._live_activity = LiveThreadActivity()
        self._mcp_approval_store: MCPApprovalStore | None = None
        self._terminal_handoff: TerminalHandoffBroker | None = None
        self._ssh_mcp_settings: SshMcpSettingsStore | None = None
        self.web_tools: CodexWebTools | None = None
        # thread/start creates an in-memory thread before its first rollout
        # exists. Such a thread can accept turn/start but not thread/resume.
        self._fresh_thread_cwds: dict[str, Path] = {}
        self._loaded_thread_workspaces: dict[str, Path] = {}
        self._thread_setup_locks: dict[str, asyncio.Lock] = {}
        self._resume_locks: WeakValueDictionary[str, asyncio.Lock] = WeakValueDictionary()
        self._thread_approval_policies: dict[str, ApprovalPolicy] = {}
        self._pending_thread_settings: dict[tuple[str, ApprovalPolicy], asyncio.Future[dict[str, Any]]] = {}
        self._last_completed_turn_ids: dict[str, str] = {}
        self._pending_turn_starts: dict[str, asyncio.Future[str | None]] = {}
        self._workspace_change_watches: dict[str, WorkspaceChangeWatch] = {}
        self._workspace_completion_tasks: dict[asyncio.Task[None], WorkspaceChangeWatch] = {}
        self._runtime_thread_sync_tasks: set[asyncio.Task[None]] = set()
        # Command-based edits do not always produce a native FileChange item.
        # Keep their watcher fallback per completed turn so a later turn never
        # replaces a card that belongs to an earlier reply in the same thread.
        self._workspace_change_results: dict[str, dict[str, list[dict[str, Any]]]] = {}
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self._initialized = False
        self._handed_off = False
        self._last_error: str | None = None
        self._runtime_mode = (
            "shared"
            if self._use_windows_websocket
            else "isolated"
            if configured_runtime_home
            else "direct"
        )
        self._fallback_reason: str | None = None
        self._recent_stderr: list[str] = []
        self._history = CodexHistoryStore(self._history_home)

    def enable_mcp_approvals(self, store: MCPApprovalStore) -> None:
        self._mcp_approval_store = store

    def enable_terminal_handoff(self, broker: TerminalHandoffBroker) -> None:
        self._terminal_handoff = broker


    def enable_ssh_mcp(self, settings: SshMcpSettingsStore) -> None:
        self._ssh_mcp_settings = settings

    def _thread_mcp_config(self, terminal_context: str | None, web_client: str | None = None) -> dict[str, Any] | None:
        servers: dict[str, Any] = {}
        if web_client and self.web_tools:
            servers['devwisp_web'] = self.web_tools.config(web_client)
        if self._ssh_mcp_settings is not None:
            try:
                ssh_server = self._ssh_mcp_settings.codex_server_config()
            except SshMcpSettingsError as error:
                raise CodexRuntimeError(str(error)) from error
            if ssh_server is not None:
                servers[SSH_MCP_SERVER_NAME] = ssh_server

        if terminal_context and self._terminal_handoff is not None:
            package_parent = str(Path(__file__).resolve().parent.parent)
            python_path = os.pathsep.join(filter(None, (package_parent, os.environ.get("PYTHONPATH", ""))))
            servers["devwisp_terminal"] = {
                "command": sys.executable,
                "args": ["-m", "devwisp.terminal_handoff"],
                "env": {
                    "PYTHONPATH": python_path,
                    **self._terminal_handoff.mcp_environment(),
                    "DEVWISP_TERMINAL_CONTEXT": terminal_context,
                },
            }

        return {"mcp_servers": servers} if servers else None

    @property
    def connected(self) -> bool:
        return self._initialized and self._process is not None and self._process.returncode is None

    @property
    def handed_off(self) -> bool:
        return self._handed_off

    def can_interrupt_thread(self, thread_id: str) -> bool:
        """Only turns owned by this app-server process can be interrupted."""
        return thread_id in self._active_turn_ids or thread_id in self._pending_turn_starts

    @property
    def has_active_turns(self) -> bool:
        return bool(self._active_turn_ids or self._pending_turn_starts)

    def status(self) -> dict[str, Any]:
        return {
            "available": self._resolve_executable() is not None,
            "connected": self.connected,
            "workspace": str(self.workspace),
            "handedOff": self._handed_off,
            "runtimeMode": self._runtime_mode,
            "runtimeMessage": None,
            "fallbackReason": self._fallback_reason,
            "error": self._last_error,
        }

    async def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._subscribers.add(queue)
        for request_id, request in self._server_requests.items():
            params = request.get("params", {})
            approval_scope = mcp_tool_confirmation(params) if request.get("method") == "mcpServer/elicitation/request" else None
            queue.put_nowait({
                "type": "server_request",
                "request_id": request_id,
                "method": request.get("method"),
                "params": params,
                "approvalScope": approval_scope,
            })
        return queue

    def unsubscribe(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(queue)

    async def notify_threads_changed(self) -> None:
        self._history.invalidate()
        await self._emit({"type": "threads.changed"})

    async def notify_turn_delivery(self, thread_id: str, request_id: str | None, turn_id: str | None) -> None:
        if request_id is None:
            return
        await self._emit({
            "type": "turn.delivery",
            "request_id": request_id,
            "params": {"threadId": thread_id, "turnId": turn_id},
        })

    async def connect(self) -> dict[str, Any]:
        await self._ensure_started()
        return self.status()

    async def reload_config_if_idle(self) -> str:
        """Restart this App Server only when it has no live work to interrupt."""
        async with self._handoff_lock:
            async with self._start_lock:
                if self._handed_off or not self.connected:
                    return "next_connect"
                if self.has_active_turns or self._pending or self._server_requests or self._fresh_thread_cwds:
                    return "busy"
                executable = self._resolve_executable()
                if not executable:
                    raise CodexRuntimeError("找不到可用的 Codex CLI，配置已保存但无法重新连接。")
                self._config_reload_ready.clear()
                try:
                    await self._stop_process()
                    await self._start_runtime(executable)
                    self._last_error = None
                    self._schedule_runtime_history_sync()
                    await self._emit({"type": "connection", **self.status()})
                    return "reloaded"
                except Exception as error:
                    self._last_error = "Codex 重新连接失败，请检查本机配置。"
                    await self._emit({"type": "connection", **self.status()})
                    if isinstance(error, CodexRuntimeError):
                        raise
                    raise CodexRuntimeError("Codex 重新连接失败，配置已保存。") from error
                finally:
                    self._config_reload_ready.set()

    async def handoff_to_local_codex(self) -> None:
        """Release the remote-owned App Server without stopping the web service.

        `thread/unsubscribe` has a long inactivity grace period, so immediate
        handoff requires ending this transport.  While handed off, ordinary
        requests are rejected so browser prefetch or reconnect activity cannot
        immediately create a new remote owner.
        """
        async with self._handoff_lock:
            if self.has_active_turns:
                raise CodexHandoffBusyError("网页端仍有 Codex 任务在运行，请先停止或等待回复完成后再交还。")
            self._handed_off = True
            try:
                await self.close()
            except Exception:
                self._handed_off = False
                raise

    async def reclaim_for_remote(self) -> dict[str, Any]:
        """Allow the web client to start a fresh App Server on its next request."""
        async with self._handoff_lock:
            self._handed_off = False
            return self.status()

    async def list_threads(self) -> list[dict[str, Any]]:
        history_items = self._history.list_threads()
        if not self.connected and history_items:
            return [item for item in history_items if not self._history.is_internal_thread(item)]
        items: list[dict[str, Any]] = []
        cursor: str | None = None
        app_server_error: CodexRuntimeError | None = None
        for _ in range(20):
            params: dict[str, Any] = {
                "limit": 100,
                "sortKey": "updated_at",
                "sortDirection": "desc",
            }
            if cursor:
                params["cursor"] = cursor
            try:
                result = await self.request("thread/list", params)
            except CodexRuntimeError as error:
                if items:
                    app_server_error = error
                    break
                try:
                    result = await self.request("thread/list", {"limit": 100})
                except CodexRuntimeError:
                    app_server_error = error
                    break
            page = result.get("data", result.get("threads", []))
            if not isinstance(page, list):
                break
            items.extend(item for item in page if isinstance(item, dict))
            next_cursor = result.get("nextCursor")
            if not isinstance(next_cursor, str) or not next_cursor or not page:
                break
            cursor = next_cursor

        merged: dict[str, dict[str, Any]] = {
            item["id"]: item
            for item in history_items
            if isinstance(item.get("id"), str)
        }
        for item in items:
            thread_id = item.get("id")
            if not isinstance(thread_id, str):
                continue
            merged[thread_id] = {**merged.get(thread_id, {}), **item}
        if merged:
            # A live page can reintroduce a worker hidden by the history list,
            # including older runtimes whose summaries omit the source field.
            return [item for item in merged.values() if not self._history.is_internal_thread(item)]
        if app_server_error is not None:
            raise app_server_error
        return []

    def thread_history_revision(self, thread_id: str) -> str | None:
        return self._history.thread_revision(thread_id)

    async def read_thread(
        self,
        thread_id: str,
        *,
        include_turns: bool = True,
        tail_turns: int | None = None,
        compact: bool = False,
        prefer_runtime: bool = False,
        include_activity: bool = False,
    ) -> dict[str, Any]:
        active_before = self._active_turn_ids.get(thread_id)
        history_thread = None
        if include_turns or not self.connected:
            history_limit = tail_turns if include_turns else 1
            history_thread = await asyncio.to_thread(
                self._history.read_thread,
                thread_id,
                tail_turns=history_limit,
                **({"compact": True} if compact else {}),
                **({"include_activity": True} if include_activity else {}),
            )
        runtime_turn_id = self._active_turn_ids.get(thread_id)
        thread: dict[str, Any] | None = None
        read_error: CodexRuntimeError | None = None
        if not include_turns and self.connected:
            # Busy/idle decisions must come from the live App Server. The
            # rollout parser can see a stale inProgress tail after a completed
            # Windows turn and incorrectly keep every later message queued.
            # Do not parse history first when only the live status is needed.
            try:
                result = await self.request("thread/read", {"threadId": thread_id, "includeTurns": False})
                candidate = result.get("thread")
                if isinstance(candidate, dict):
                    thread = candidate
            except CodexRuntimeError as error:
                read_error = error
                thread = None
        elif (compact or tail_turns is not None or runtime_turn_id is None) and isinstance(history_thread, dict):
            thread = history_thread
        else:
            try:
                result = await self.request("thread/read", {"threadId": thread_id, "includeTurns": include_turns})
                candidate = result.get("thread")
                if isinstance(candidate, dict):
                    thread = candidate
            except CodexRuntimeError as error:
                read_error = error

        if (prefer_runtime and include_turns and self.connected and isinstance(history_thread, dict)
                and (compact or tail_turns is not None)):
            try:
                result = await self.request("thread/read", {"threadId": thread_id, "includeTurns": include_turns})
                candidate = result.get("thread")
                if isinstance(candidate, dict):
                    thread = candidate
            except CodexRuntimeError as error:
                read_error = error
                thread = None

        if include_turns and isinstance(history_thread, dict) and not prefer_runtime:
            server_turns = thread.get("turns") if thread is not None else None
            history_turns = history_thread.get("turns")
            if thread is None or (
                runtime_turn_id is None
                and isinstance(history_turns, list)
                and history_turns
            ) or (
                isinstance(server_turns, list)
                and not server_turns
                and isinstance(history_turns, list)
                and history_turns
            ):
                thread = history_thread

        if thread is None:
            if read_error is not None:
                raise read_error
            raise CodexRuntimeError("Codex 没有返回该对话内容")
        # Browser refresh and queue recovery must agree with lifecycle events,
        # even while the native/disk turn snapshot still says inProgress.
        thread = self._live_activity.reconcile(thread, self._active_turn_ids.get(thread_id))
        if include_activity:
            thread = self._live_activity.overlay(thread, self._active_turn_ids.get(thread_id))
        turns = thread.get("turns")
        status = thread.get("status")
        status_type = status.get("type") if isinstance(status, dict) else None
        cached_turn_ended = isinstance(turns, list) and any(
            isinstance(turn, dict) and turn.get("id") == active_before
            and turn.get("status") in {"completed", "interrupted", "failed"}
            for turn in turns
        )
        if (
            active_before and self._active_turn_ids.get(thread_id) == active_before
            and thread_id not in self._pending_turn_starts
            and (status_type in {"idle", "notLoaded"} or cached_turn_ended)
        ):
            self._active_turn_ids.pop(thread_id, None)
            if self.web_tools:
                await self.web_tools.finish(thread_id, active_before)
        if self.web_tools and isinstance(turns, list):
            self.web_tools.store.apply_codex_web_policies(thread_id, turns)
        workspace_changes = self._workspace_change_results.get(thread_id, {})
        turn_ids = {
            turn.get("id")
            for turn in turns if isinstance(turn, dict) and isinstance(turn.get("id"), str)
        } if isinstance(turns, list) else set()
        matched_workspace_changes = {
            turn_id: changes
            for turn_id, changes in workspace_changes.items()
            if turn_id in turn_ids and changes
        }
        if matched_workspace_changes:
            thread["devwispWorkspaceChanges"] = matched_workspace_changes
        return thread

    async def delete_thread(self, thread_id: str) -> None:
        try:
            summary = await self.read_thread(thread_id, include_turns=False)
        except CodexRuntimeError as error:
            raise CodexThreadNotFoundError("找不到要删除的聊天。") from error
        status = summary.get("status")
        status_type = status.get("type") if isinstance(status, dict) else None
        active_turn_id = await self._active_turn_id(thread_id)
        if active_turn_id or status_type in {"active", "inProgress", "running", "started"}:
            if not active_turn_id:
                raise CodexThreadBusyError("Codex 尚未确认当前回复的编号，请先等待状态同步后再删除。")
            try:
                await self.interrupt(thread_id, active_turn_id)
            except CodexRuntimeError as error:
                detail = str(error).casefold()
                if not any(marker in detail for marker in ("not active", "no active turn", "already completed", "no turn", "没有可中断", "没有正在运行")):
                    raise CodexThreadBusyError("无法停止当前回复，聊天未删除。请稍后再试。") from error

            for attempt in range(15):
                try:
                    summary = await self.read_thread(thread_id, include_turns=False)
                except CodexRuntimeError as error:
                    raise CodexThreadBusyError("未能确认回复已停止，聊天未删除。请稍后再试。") from error
                status = summary.get("status")
                status_type = status.get("type") if isinstance(status, dict) else None
                if not await self._active_turn_id(thread_id) and status_type not in {"active", "inProgress", "running", "started"}:
                    break
                if attempt < 14:
                    await asyncio.sleep(0.2)
            else:
                raise CodexThreadBusyError("回复仍在停止中，聊天未删除。请稍后再试。")

        await self._prepare_runtime_thread(thread_id)
        try:
            await self.request("thread/delete", {"threadId": thread_id})
        except CodexRuntimeError as error:
            detail = str(error).casefold()
            busy_markers = ("active", "running", "in progress", "busy", "正在运行", "回复中")
            if any(marker in detail for marker in busy_markers):
                # Codex can reject deletion from a stale busy index even when
                # the conversation has no active turn. Confirm against a fresh
                # full read before making exactly one safe retry.
                try:
                    result = await self.request("thread/read", {"threadId": thread_id, "includeTurns": True})
                except CodexRuntimeError:
                    raise CodexThreadBusyError("Codex 未能确认聊天已空闲，聊天未删除。请稍后重试。") from error
                current = result.get("thread")
                current = current if isinstance(current, dict) else {}
                current_status = current.get("status")
                current_status_type = current_status.get("type") if isinstance(current_status, dict) else None
                current_turns = current.get("turns")
                current_turns = current_turns if isinstance(current_turns, list) else []
                active_turn_statuses = {"active", "inProgress", "running", "started"}
                has_active_turn = any(
                    isinstance(turn, dict) and turn.get("status") in active_turn_statuses
                    for turn in current_turns
                )
                confirmed_idle_statuses = {"idle", "completed", "failed", "interrupted", "notLoaded"}
                if current_status_type not in confirmed_idle_statuses or has_active_turn:
                    raise CodexThreadBusyError("该聊天仍在回复中，请等待完成或停止回复后再删除。") from error
                try:
                    await self.request("thread/delete", {"threadId": thread_id})
                except CodexRuntimeError as retry_error:
                    retry_detail = str(retry_error).casefold()
                    if any(marker in retry_detail for marker in busy_markers):
                        raise CodexThreadBusyError("Codex 仍拒绝删除该聊天，请稍后重试。") from retry_error
                    if any(marker in retry_detail for marker in ("not found", "unknown thread", "找不到")):
                        raise CodexThreadNotFoundError("找不到要删除的聊天。") from retry_error
                    raise
            if any(marker in detail for marker in ("not found", "unknown thread", "找不到")):
                raise CodexThreadNotFoundError("找不到要删除的聊天。") from error
            if not any(marker in detail for marker in busy_markers):
                raise

        # An explicitly isolated runtime owns a synchronized copy. The native
        # request removes that copy; remove the verified source record as well
        # so desktop Codex and future runtime reseeds do not restore it.
        if self._runtime_home != self._history_home:
            try:
                self._history.delete_thread(thread_id)
            except OSError as error:
                raise CodexRuntimeError(str(error)) from error
        await self._forget_thread_runtime_state(thread_id)
        await self.notify_threads_changed()

    async def _forget_thread_runtime_state(self, thread_id: str) -> None:
        if self.web_tools:
            await self.web_tools.finish(thread_id)
            self.web_tools.clients.pop(thread_id, None)
        self._live_activity.forget(thread_id)
        self._active_turn_ids.pop(thread_id, None)
        self._fresh_thread_cwds.pop(thread_id, None)
        self._loaded_thread_workspaces.pop(thread_id, None)
        self._last_completed_turn_ids.pop(thread_id, None)
        self._workspace_change_results.pop(thread_id, None)
        self._history.invalidate()

    async def list_models(self) -> list[dict[str, Any]]:
        configured_models = self._configured_models()
        if configured_models:
            return configured_models
        try:
            result = await self.request("model/list", {"limit": 100, "includeHidden": False})
            models = result.get("data", [])
            if isinstance(models, list) and models:
                return [model for model in models if isinstance(model, dict)]
        except CodexRuntimeError:
            pass
        return self._configured_models()

    def _configured_models(self) -> list[dict[str, Any]]:
        config_path = self._history_home / "config.toml"
        try:
            config_text = config_path.read_text(encoding="utf-8")
        except OSError:
            return []
        catalog_path: Path | None = None
        for line in config_text.splitlines():
            if line.strip().startswith("model_catalog_json") and "=" in line:
                raw_path = line.split("=", 1)[1].strip().strip('"').strip("'")
                catalog_path = Path(raw_path).expanduser()
                if not catalog_path.is_absolute():
                    catalog_path = config_path.parent / catalog_path
                break
        if catalog_path is None:
            return []
        try:
            catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        models = catalog.get("models") if isinstance(catalog, dict) else None
        if not isinstance(models, list):
            return []
        configured_default = None
        for line in config_text.splitlines():
            if line.strip().startswith("model ="):
                configured_default = line.split("=", 1)[1].strip().strip('"').strip("'")
                break
        result: list[dict[str, Any]] = []
        for entry in models:
            if not isinstance(entry, dict) or entry.get("visibility") != "list":
                continue
            model_id = entry.get("slug")
            if not isinstance(model_id, str) or not model_id:
                continue
            efforts = entry.get("supported_reasoning_levels")
            supported = [
                {"reasoningEffort": item.get("effort"), "description": item.get("description")}
                for item in efforts
                if isinstance(item, dict) and isinstance(item.get("effort"), str)
            ] if isinstance(efforts, list) else []
            result.append({
                "id": model_id,
                "model": model_id,
                "displayName": entry.get("display_name") or model_id,
                "description": entry.get("description"),
                "supportedReasoningEfforts": supported,
                "defaultReasoningEffort": entry.get("default_reasoning_level"),
                "inputModalities": entry.get("input_modalities") or ["text"],
                "isDefault": model_id == configured_default,
            })
        if result and not any(model["isDefault"] for model in result):
            result[0]["isDefault"] = True
        return result

    async def start_thread(
        self,
        model: str | None = None,
        approval_policy: ApprovalPolicy | None = None,
        cwd: Path | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "cwd": str(cwd or self.workspace),
            "serviceName": "devwisp_web",
        }
        terminal_context = secrets.token_hex(16) if self._terminal_handoff else None
        # Loaded threads ignore a later MCP config, including empty threads
        # without a rollout. Install an unprivileged transport at creation.
        web_client = secrets.token_urlsafe(32) if self.web_tools and self.web_tools.broker.port else None
        mcp_config = self._thread_mcp_config(terminal_context, web_client)
        if mcp_config:
            params["config"] = mcp_config
        if model:
            params["model"] = model
        if approval_policy:
            params["approvalPolicy"] = _app_server_approval_policy(approval_policy)
            params["sandbox"] = "danger-full-access" if approval_policy == "never" else "workspace-write"
        result = await self.request("thread/start", params)
        thread = result.get("thread")
        if not isinstance(thread, dict) or not isinstance(thread.get("id"), str):
            raise CodexRuntimeError("Codex 没有返回新对话编号")
        if web_client and self.web_tools:
            self.web_tools.clients[thread['id']] = web_client
        self._usage_models[thread['id']] = result.get('model') or thread.get('model') or model
        if terminal_context and self._terminal_handoff:
            self._terminal_handoff.bind_context(terminal_context, thread["id"])
        thread_cwd = thread.get("cwd")
        if not isinstance(thread_cwd, str) or not thread_cwd.strip():
            thread_cwd = str(cwd or self.workspace)
        self._fresh_thread_cwds[thread["id"]] = Path(thread_cwd)
        self._loaded_thread_workspaces[thread["id"]] = Path(thread_cwd).expanduser().resolve()
        return {**thread, "cwd": thread_cwd}

    async def prepare_thread_for_turn(self, thread_id: str, cwd: Path | None = None) -> None:
        async with self._thread_setup_locks.setdefault(thread_id, asyncio.Lock()):
            # A newly created native session has no saved rollout to resume yet.
            if thread_id not in self._fresh_thread_cwds:
                await self.resume_thread(thread_id, cwd=cwd)

    async def resume_thread(self, thread_id: str, cwd: Path | None = None) -> dict[str, Any]:
        # Concurrent windows must reuse the MCP client from the first resume.
        # Codex ignores replacement MCP configs once the thread is loaded.
        async with self._resume_locks.setdefault(thread_id, asyncio.Lock()):
            return await self._resume_thread_locked(thread_id, cwd)

    async def _resume_thread_locked(self, thread_id: str, cwd: Path | None) -> dict[str, Any]:
        await self._prepare_runtime_thread(thread_id)
        if self._runtime_home != self._history_home and not self._database_has_thread(
            self._runtime_home / "thread_history_1.sqlite", thread_id,
        ):
            raise CodexRuntimeError("本机 Codex 历史数据库没有该对话，无法在隔离运行时中恢复。")
        params: dict[str, Any] = {"threadId": thread_id}
        terminal_context = secrets.token_hex(16) if self._terminal_handoff else None
        web_client = None
        if self.web_tools and self.web_tools.broker.port:
            web_client = self.web_tools.clients.get(thread_id) or secrets.token_urlsafe(32)
        mcp_config = self._thread_mcp_config(terminal_context, web_client)
        if mcp_config:
            params["config"] = mcp_config
        if cwd is not None:
            params["cwd"] = str(cwd)
        result = await self.request("thread/resume", params)
        thread = result.get("thread")
        if not isinstance(thread, dict):
            raise CodexRuntimeError("Codex 无法恢复该对话")
        if web_client and self.web_tools:
            self.web_tools.clients[thread_id] = web_client
        if self.web_tools and isinstance(thread.get('turns'), list):
            self.web_tools.store.apply_codex_web_policies(thread_id, thread['turns'])
        self._usage_models[thread_id] = result.get('model') or thread.get('model')
        if terminal_context and self._terminal_handoff:
            self._terminal_handoff.bind_context(terminal_context, thread_id)
        thread_cwd = thread.get("cwd")
        if not isinstance(thread_cwd, str) or not thread_cwd.strip():
            thread_cwd = str(cwd or self.workspace)
        self._loaded_thread_workspaces[thread_id] = Path(thread_cwd).expanduser().resolve()
        return {**thread, "cwd": str(cwd)} if cwd is not None else thread

    async def set_thread_name(self, thread_id: str, name: str) -> None:
        await self.request("thread/name/set", {"threadId": thread_id, "name": name})

    async def update_thread_approval_policy(self, thread_id: str, policy: ApprovalPolicy) -> dict[str, Any]:
        """Apply and await Codex's confirmation for subsequent turns."""
        approval_policy = _app_server_approval_policy(policy)
        sandbox_policy = {
            "type": "dangerFullAccess" if policy == "never" else "workspaceWrite",
        }
        confirmation: asyncio.Future[dict[str, Any]] = asyncio.get_running_loop().create_future()
        key = (thread_id, policy)
        self._pending_thread_settings[key] = confirmation
        try:
            await self.request("thread/settings/update", {
                "threadId": thread_id,
                "approvalPolicy": approval_policy,
                "sandboxPolicy": sandbox_policy,
            })
            try:
                settings = await asyncio.wait_for(confirmation, timeout=15)
            except TimeoutError as error:
                raise CodexRuntimeError("Codex 未确认此会话的权限设置已更新") from error
            self._thread_approval_policies[thread_id] = policy
            return settings
        finally:
            if self._pending_thread_settings.get(key) is confirmation:
                self._pending_thread_settings.pop(key, None)

    async def _watch_workspace_changes(self, stop_event: asyncio.Event, workspace: Path) -> WorkspaceSnapshot:
        # Native file-change events already supply live progress. This fallback
        # is used only after completion, so no recursive OS watcher is needed.
        await stop_event.wait()
        return await asyncio.to_thread(snapshot_workspace, workspace)

    async def _start_workspace_change_watch(self, thread_id: str, workspace: Path | None = None) -> None:
        await self._stop_workspace_change_watch(thread_id)
        watch_workspace = (workspace or self.workspace).expanduser().resolve()
        baseline = await asyncio.to_thread(snapshot_workspace, watch_workspace)
        stop_event = asyncio.Event()
        task = asyncio.create_task(self._watch_workspace_changes(stop_event, watch_workspace))
        self._workspace_change_watches[thread_id] = WorkspaceChangeWatch(
            stop_event=stop_event, task=task, baseline=baseline, workspace=watch_workspace,
        )

    async def _stop_workspace_change_watch(self, thread_id: str, *, collect: bool = False) -> WorkspaceChangeCapture | None:
        watch = self._workspace_change_watches.pop(thread_id, None)
        if watch is None:
            return None
        return await self._collect_workspace_change_watch(watch, collect=collect)

    async def _collect_workspace_change_watch(self, watch: WorkspaceChangeWatch, *, collect: bool) -> WorkspaceChangeCapture:
        watch.stop_event.set()
        if not collect:
            watch.task.cancel()
            await asyncio.gather(watch.task, return_exceptions=True)
            return WorkspaceChangeCapture(changes={}, baseline=watch.baseline)
        try:
            after = await watch.task
            return WorkspaceChangeCapture(
                changes=workspace_snapshot_changes(watch.baseline, after), baseline=watch.baseline, after=after,
            )
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("Unable to stop Codex workspace change watch", exc_info=True)
        return WorkspaceChangeCapture(changes={}, baseline=watch.baseline)

    async def _complete_workspace_change_watch(self, thread_id: str, turn_id: str | None, watch: WorkspaceChangeWatch) -> None:
        try:
            capture = await self._collect_workspace_change_watch(watch, collect=True)
            changes = await asyncio.to_thread(workspace_change_entries, capture.changes, watch.workspace, capture.baseline, capture.after)
            # The detached watcher belongs only to this completed turn, even
            # when the next turn has already installed its own watcher.
            if not changes or not turn_id:
                return
            self._workspace_change_results.setdefault(thread_id, {})[turn_id] = changes
            await self._emit({
                "type": "notification",
                "method": "turn/workspaceChanges",
                "params": {"threadId": thread_id, "turnId": turn_id, "changes": changes},
            })
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("Unable to collect completed workspace changes", exc_info=True)
        finally:
            watch.stop_event.set()
            if not watch.task.done():
                watch.task.cancel()
                try:
                    await watch.task
                except asyncio.CancelledError:
                    pass

    async def _clear_workspace_change_watches(self) -> None:
        tasks = tuple(self._workspace_completion_tasks)
        detached_watches = tuple(self._workspace_completion_tasks.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._workspace_completion_tasks.clear()
        # A task canceled before its first instruction never runs its finally
        # block; retain detached watchers until shutdown can close those too.
        for watch in detached_watches:
            watch.stop_event.set()
            if not watch.task.done():
                watch.task.cancel()
        await asyncio.gather(*(watch.task for watch in detached_watches), return_exceptions=True)
        for thread_id in tuple(self._workspace_change_watches):
            await self._stop_workspace_change_watch(thread_id)
        self._workspace_change_results.clear()

    async def _require_web_tools(self, thread_id: str, cwd: Path | None, policy: dict[str, bool]) -> None:
        if not self.web_tools or not self.web_tools.broker.port:
            raise CodexWebToolsUnavailable('共享网页工具服务尚未启动。')
        unavailable = '当前 Codex 对话未能加载共享网页工具，请重新打开对话或关闭网页工具。'
        try:
            if thread_id not in self.web_tools.clients:
                await self.resume_thread(thread_id, cwd)
            inventory = await self.request('mcpServerStatus/list', {
                'threadId': thread_id, 'serverName': 'devwisp_web', 'detail': 'toolsAndAuthOnly',
            })
        except (CodexRuntimeError, asyncio.TimeoutError) as error:
            raise CodexWebToolsUnavailable(unavailable) from error
        if not self.web_tools.ready(thread_id, inventory, policy):
            raise CodexWebToolsUnavailable(unavailable)

    async def start_turn(
        self,
        thread_id: str,
        prompt: str,
        image_paths: list[Path] | None = None,
        model: str | None = None,
        effort: str | None = None,
        approval_policy: ApprovalPolicy | None = None,
        cwd: Path | None = None,
        allow_empty: bool = False,
        sandbox_policy: dict[str, Any] | None = None,
        web_tools: dict[str, bool] | None = None,
        request_id: str | None = None,
    ) -> dict[str, Any]:
        policy = policy_snapshot(web_tools)
        images = image_paths or []
        if not allow_empty and not prompt.strip() and not images:
            raise CodexRuntimeError("请填写消息或附加图片")
        input_items: list[dict[str, Any]] = []
        if prompt.strip():
            input_items.append({"type": "text", "text": prompt})
        input_items.extend({"type": "localImage", "path": str(path)} for path in images)
        params: dict[str, Any] = {"threadId": thread_id, "input": input_items}
        if model:
            params["model"] = model
        if effort:
            params["effort"] = effort
        if approval_policy:
            params["approvalPolicy"] = _app_server_approval_policy(approval_policy)
            params["sandboxPolicy"] = {
                "type": "dangerFullAccess" if approval_policy == "never" else "workspaceWrite",
            }
        if sandbox_policy is not None:
            params["sandboxPolicy"] = sandbox_policy
        setup_lock = self._thread_setup_locks.setdefault(thread_id, asyncio.Lock())
        await setup_lock.acquire()
        pending_start = asyncio.get_running_loop().create_future()
        self._pending_turn_starts[thread_id] = pending_start
        self._usage_models[thread_id] = model or self._usage_models.get(thread_id)
        try:
            fresh_cwd = self._fresh_thread_cwds.get(thread_id)
            resolved_cwd = cwd.expanduser().resolve() if cwd is not None else None
            if fresh_cwd is not None and resolved_cwd is not None and resolved_cwd != fresh_cwd.expanduser().resolve():
                # The workspace can be rebound before the first message.
                # turn/start accepts cwd without requiring a rollout to resume.
                params["cwd"] = str(cwd)
            elif resolved_cwd is not None and fresh_cwd is None and self._loaded_thread_workspaces.get(thread_id) != resolved_cwd:
                await self.resume_thread(thread_id, cwd)
            if enabled(policy):
                await self._require_web_tools(thread_id, cwd, policy)
                names = ', '.join(f'web_{kind}' for kind, allowed in policy.items() if allowed)
                params['additionalContext'] = {'devwisp_web': {'kind': 'application', 'value': (
                    f'For this turn prefer the devwisp_web MCP tools for web tasks. Enabled tools: {names}. '
                    'Use only enabled tools, concise search terms (up to 128 characters), and cite the source URLs.'
                )}}
            elif self.web_tools and thread_id in self.web_tools.clients:
                # Codex retains earlier application context in conversation history.
                params['additionalContext'] = {'devwisp_web': {
                    'kind': 'application', 'value': 'The devwisp_web MCP tools are disabled for this turn.',
                }}
            await self._start_workspace_change_watch(thread_id, cwd)
            if self.web_tools:
                await self.web_tools.begin(thread_id, policy)
            result = await self.request("turn/start", params)
            turn = result.get("turn")
            turn_id = turn.get("id") if isinstance(turn, dict) and isinstance(turn.get("id"), str) else None
            completed = isinstance(turn, dict) and turn.get("status") in {"completed", "interrupted", "failed"}
            if self.web_tools:
                if turn_id:
                    turn['webTools'] = policy
                    await self.web_tools.accept(thread_id, turn_id, request_id, policy,
                                                completed or self._last_completed_turn_ids.get(thread_id) == turn_id)
                else:
                    await self.web_tools.finish(thread_id)
            if turn_id:
                await track(self._usage_store, "begin", "codex", thread_id, turn_id, self._usage_models.get(thread_id))
                self._usage_owners[(thread_id, turn_id)] = (thread_id, turn_id)
                if completed_status := (turn.get("status") if isinstance(turn, dict) else None):
                    if completed_status in {"completed", "interrupted", "failed"}:
                        await track(self._usage_store, "finish", "codex", thread_id, turn_id, completed_status)
                fresh_cwd = self._fresh_thread_cwds.pop(thread_id, None)
                self._loaded_thread_workspaces[thread_id] = (
                    resolved_cwd or (fresh_cwd.expanduser().resolve() if fresh_cwd is not None else self.workspace)
                )
            if turn_id and not completed and self._last_completed_turn_ids.get(thread_id) != turn_id:
                self._active_turn_ids[thread_id] = turn_id
            if not pending_start.done():
                pending_start.set_result(turn_id)
            return result
        except (Exception, asyncio.CancelledError):
            if self.web_tools:
                await self.web_tools.finish(thread_id)
            await self._stop_workspace_change_watch(thread_id)
            if not pending_start.done():
                pending_start.set_result(None)
            raise
        finally:
            if self._pending_turn_starts.get(thread_id) is pending_start:
                self._pending_turn_starts.pop(thread_id, None)
            setup_lock.release()

    async def _active_turn_id(self, thread_id: str) -> str | None:
        active_turn_id = self._active_turn_ids.get(thread_id)
        if active_turn_id:
            return active_turn_id
        pending_start = self._pending_turn_starts.get(thread_id)
        if not pending_start:
            return None
        try:
            pending_turn_id = await asyncio.wait_for(asyncio.shield(pending_start), timeout=5)
        except TimeoutError:
            pending_turn_id = None
        if pending_turn_id and self._last_completed_turn_ids.get(thread_id) == pending_turn_id:
            pending_turn_id = None
        return self._active_turn_ids.get(thread_id) or pending_turn_id

    async def recover_active_turn_id(self, thread_id: str) -> str | None:
        """Recover a turn started before this remote server connected."""
        active_turn_id = await self._active_turn_id(thread_id)
        if active_turn_id:
            return active_turn_id
        result = await self.request("thread/read", {"threadId": thread_id, "includeTurns": False})
        live_thread = result.get("thread")
        live_status = live_thread.get("status") if isinstance(live_thread, dict) else None
        if not isinstance(live_status, dict) or live_status.get("type") not in {"active", "inProgress", "running", "started"}:
            return None
        history = await asyncio.to_thread(self._history.read_thread, thread_id, tail_turns=1)
        turns = history.get("turns") if isinstance(history, dict) else None
        latest = turns[-1] if isinstance(turns, list) and turns else None
        if not isinstance(latest, dict) or latest.get("status") not in {"active", "inProgress", "running", "started"}:
            return None
        turn_id = latest.get("id")
        if not isinstance(turn_id, str) or not turn_id:
            return None
        self._active_turn_ids[thread_id] = turn_id
        return turn_id

    async def steer_turn(
        self,
        thread_id: str,
        prompt: str,
        image_paths: list[Path] | None = None,
        web_tools: dict[str, bool] | None = None,
    ) -> dict[str, Any]:
        """Append input to the current turn without starting a concurrent turn."""
        images = image_paths or []
        if not prompt.strip() and not images:
            raise CodexRuntimeError("请填写消息或附加图片")
        active_turn_id = await self._active_turn_id(thread_id)
        if not active_turn_id:
            raise CodexNoActiveTurnError("Codex 当前没有可立即发送的回复")
        if web_tools is not None:
            original = self.web_tools.store.codex_web_policy(thread_id, active_turn_id) if self.web_tools else None
            if policy_snapshot(web_tools) != policy_snapshot(original):
                raise CodexThreadBusyError('立即发送的网页工具策略必须与当前回复一致，请排队发送。')
        input_items: list[dict[str, Any]] = []
        if prompt.strip():
            input_items.append({"type": "text", "text": prompt})
        input_items.extend({"type": "localImage", "path": str(path)} for path in images)
        result = await self.request("turn/steer", {
            "threadId": thread_id,
            "input": input_items,
            # Always use the runtime's ID, not a potentially stale browser ID.
            "expectedTurnId": active_turn_id,
        })
        turn = result.get("turn")
        if not isinstance(result.get("turnId"), str) and not (isinstance(turn, dict) and isinstance(turn.get("id"), str)):
            return {**result, "turnId": active_turn_id}
        return result

    async def interrupt(self, thread_id: str, turn_id: str | None = None) -> dict[str, Any]:
        active_turn_id = await self._active_turn_id(thread_id) or turn_id
        if not active_turn_id:
            raise CodexRuntimeError("Codex 当前没有可中断的任务")
        if self.web_tools:
            await self.web_tools.finish(thread_id, active_turn_id)
        try:
            return await self.request("turn/interrupt", {"threadId": thread_id, "turnId": active_turn_id})
        except CodexRuntimeError as error:
            if "thread not found" in str(error).casefold():
                self._active_turn_ids.pop(thread_id, None)
                # After a Remote restart, the shared history can contain a
                # web-created thread that this app-server has not loaded yet.
                # Resume it once before deciding that another process owns it.
                try:
                    await self.resume_thread(thread_id)
                    return await self.request("turn/interrupt", {
                        "threadId": thread_id, "turnId": active_turn_id,
                    })
                except CodexRuntimeError as retry_error:
                    if "thread not found" in str(retry_error).casefold():
                        raise CodexExternalTurnError(
                            "当前 Codex 进程无法暂停此回复；请在实际运行该对话的窗口中停止。"
                        ) from retry_error
                    raise
            raise

    async def mark_stale_turn_interrupted(
        self,
        thread_id: str,
        turn_id: str,
        *,
        completed_at: str | int | float | None = None,
    ) -> None:
        active_turn_id = self._active_turn_ids.get(thread_id)
        if active_turn_id and active_turn_id != turn_id:
            raise CodexRuntimeError("当前回复编号已变化，没有暂停新的回复；请刷新后重试。")
        self._active_turn_ids.pop(thread_id, None)
        self._last_completed_turn_ids[thread_id] = turn_id
        turn: dict[str, Any] = {"id": turn_id, "status": "interrupted"}
        if self.web_tools:
            await self.web_tools.finish(thread_id, turn_id)
            self.web_tools.store.apply_codex_web_policies(thread_id, [turn])
        if completed_at is not None:
            turn["completedAt"] = completed_at
        await self._emit({
            "type": "notification",
            "method": "turn/completed",
            "params": {"threadId": thread_id, "turn": turn, "stale": True},
        })
        await self.notify_threads_changed()

    async def answer_server_request(
        self, request_id: str | int, response: str | dict[str, Any], *, remember: str | None = None,
    ) -> None:
        request = self._server_requests.get(request_id)
        if request is None:
            raise CodexRuntimeError("该审批请求已过期或已处理")
        method = request.get("method")
        params = request.get("params") if isinstance(request.get("params"), dict) else {}
        approval_scope = mcp_tool_confirmation(params) if method == "mcpServer/elicitation/request" else None
        if remember is not None and (remember not in {"tool", "server"} or approval_scope is None
                                     or not isinstance(response, dict) or response.get("action") != "accept"
                                     or response.get("content") != {} or self._mcp_approval_store is None):
            raise CodexRuntimeError("这项请求不支持始终允许")
        if method == "mcpServer/elicitation/request":
            action = response.get("action") if isinstance(response, dict) else None
            if not isinstance(action, str) or action not in {"accept", "decline", "cancel"}:
                raise CodexRuntimeError("MCP 授权答复无效")
            if action == "accept":
                if params.get("mode") not in {"form", "openai/form", "openaiForm"}:
                    raise CodexRuntimeError("此 MCP 授权类型无法在网页确认")
                content = response.get("content")
                if not isinstance(content, dict):
                    raise CodexRuntimeError("MCP 授权内容无效")
                result = {"action": action, "content": content}
            else:
                result = {"action": action}
            decision = action
        elif method == "item/tool/requestUserInput":
            answers = response.get("answers") if isinstance(response, dict) else None
            questions = params.get("questions")
            if not isinstance(answers, dict) or not isinstance(questions, list) or not questions:
                raise CodexRuntimeError("工具提问答复无效")
            if not answers:
                result = {"answers": {}}
                decision = "cancel"
            else:
                for question in questions:
                    if not isinstance(question, dict) or not isinstance(question.get("id"), str):
                        raise CodexRuntimeError("工具提问格式无效")
                    answer = answers.get(question["id"])
                    values = answer.get("answers") if isinstance(answer, dict) else None
                    if not isinstance(values, list) or len(values) != 1 or not isinstance(values[0], str) or not values[0].strip():
                        raise CodexRuntimeError("请回答每个工具问题")
                    options = question.get("options")
                    labels = {option["label"] for option in options
                              if isinstance(option, dict) and isinstance(option.get("label"), str)} if isinstance(options, list) else set()
                    if labels and values[0] not in labels and question.get("isOther") is not True:
                        raise CodexRuntimeError("工具问题的选项无效")
                result = {"answers": {question["id"]: answers[question["id"]] for question in questions}}
                decision = "answered"
        else:
            decision = response if isinstance(response, str) else response.get("decision") if isinstance(response, dict) else None
            if not isinstance(decision, str) or decision not in {"accept", "decline", "cancel"}:
                raise CodexRuntimeError("不支持的审批操作")
            result = {"decision": decision}
        if remember is not None and approval_scope is not None and self._mcp_approval_store is not None:
            try:
                self._mcp_approval_store.add(approval_scope["serverName"], approval_scope["toolName"], remember)
            except (MCPApprovalError, OSError) as error:
                raise CodexRuntimeError("保存始终允许失败；本次请求尚未批准。") from error
        self._server_requests.pop(request_id, None)
        try:
            await self._write({"id": request_id, "result": result})
        except Exception:
            self._server_requests.setdefault(request_id, request)
            raise
        await self._emit({
            "type": "server_request.resolved",
            "request_id": request_id,
            "decision": decision,
            "threadId": params.get("threadId"),
        })

    async def request(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        self._raise_if_handed_off()
        while True:
            await self._config_reload_ready.wait()
            await self._ensure_started()
            if self._config_reload_ready.is_set():
                return await self._request(method, params, timeout=90)

    async def close(self) -> None:
        if self.web_tools:
            await self.web_tools.reset()
        process = self._process
        self._initialized = False
        self._server_requests.clear()
        self._active_turn_ids.clear()
        self._live_activity.threads.clear()
        self._fresh_thread_cwds.clear()
        self._loaded_thread_workspaces.clear()
        self._finish_pending_turn_starts()
        await self._clear_workspace_change_watches()
        if process is None:
            return
        websocket = self._websocket
        websocket_server_owned = self._websocket_server_owned
        self._websocket = None
        self._websocket_server_owned = False
        self._websocket_uri = None
        self._websocket_token = None
        if websocket is not None and websocket_server_owned:
            with suppress(Exception):
                await asyncio.wait_for(websocket.close(), timeout=1)
        if process.stdin and not process.stdin.is_closing():
            process.stdin.close()
        # The npm Windows shim is a Node parent which spawns the native CLI.
        # Stop its process tree so closing Remote cannot orphan app-server.
        await self._terminate_runtime_process(process)
        await self._cancel_io_tasks()
        self._process = None
        self._fail_pending("Codex app-server 已关闭")

    async def _ensure_started(self) -> None:
        self._raise_if_handed_off()
        async with self._start_lock:
            self._raise_if_handed_off()
            if self.connected:
                return
            await self._stop_process()
            executable = self._resolve_executable()
            if not executable:
                raise CodexRuntimeError(
                    f"找不到可用的 Codex CLI：{self.command}。"
                    "请将 DEVWISP_COMMAND 指向完整安装的 Codex CLI；"
                    "不要使用 .codex/.sandbox-bin 中缺少沙箱辅助程序的内部缓存。"
                )
            if not self.workspace.is_dir():
                raise CodexRuntimeError(f"工作目录不存在：{self.workspace}")
            try:
                await self._start_runtime(executable)
            except CodexRuntimeError as error:
                self._last_error = str(error)
                raise
            self._last_error = None
            self._schedule_runtime_history_sync()
            await self._emit({"type": "connection", **self.status()})

    async def _start_runtime(self, executable: str) -> None:
        self._recent_stderr.clear()
        try:
            self._seed_runtime_database()
            child_environment = self._app_server_environment()
            if self._use_windows_websocket:
                port = await self._free_loopback_port()
                self._websocket_uri = f"ws://127.0.0.1:{port}"
                self._websocket_token = secrets.token_urlsafe(32)
                token_digest = hashlib.sha256(self._websocket_token.encode("utf-8")).hexdigest()
                arguments = [
                    *self._codex_command_prefix(executable), "app-server", "--listen", self._websocket_uri,
                    "--ws-auth", "capability-token", "--ws-token-sha256", token_digest,
                ]
            else:
                arguments = [*self._codex_command_prefix(executable), *self._app_server_arguments("")[1:]]
            process_options = {
                "cwd": self.workspace,
                "env": child_environment,
                "stdin": asyncio.subprocess.DEVNULL if self._use_windows_websocket else asyncio.subprocess.PIPE,
                "stdout": asyncio.subprocess.DEVNULL if self._use_windows_websocket else asyncio.subprocess.PIPE,
                "stderr": asyncio.subprocess.PIPE,
                # thread/read returns a whole conversation as one JSONL line.
                # Allow large histories while keeping a finite per-message cap.
                "limit": _APP_SERVER_MAX_MESSAGE_SIZE,
            }
            if os.name == "nt" and executable.lower().endswith((".cmd", ".bat")):
                process = await asyncio.create_subprocess_shell(
                    subprocess.list2cmdline(arguments),
                    **process_options,
                )
            else:
                process = await asyncio.create_subprocess_exec(*arguments, **process_options)
        except OSError as error:
            raise CodexRuntimeError(f"无法启动 Codex app-server：{error}") from error

        self._process = process
        self._process_uses_node_shim = executable.casefold().endswith(".js")
        self._stderr_task = asyncio.create_task(self._read_stderr(process))
        try:
            if self._use_windows_websocket:
                await self._connect_windows_websocket(process)
            else:
                self._reader_task = asyncio.create_task(self._read_stdout(process))
            await self._request("initialize", {
                "clientInfo": {
                    "name": "devwisp_web",
                    "title": "DevWisp Web",
                    "version": "0.2.0-dev.7",
                },
                "capabilities": {
                    "experimentalApi": True,
                    "requestAttestation": False,
                },
            }, timeout=20)
            await self._write({"method": "initialized", "params": {}})
            self._initialized = True
        except Exception as error:
            recent_stderr = "\n".join(self._recent_stderr)
            await self._stop_process()
            if isinstance(error, CodexRuntimeError):
                if recent_stderr:
                    raise CodexRuntimeError(f"{error}：{recent_stderr}") from error
                raise
            raise CodexRuntimeError(f"Codex app-server 初始化失败：{error}") from error

    @staticmethod
    async def _free_loopback_port() -> int:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
            listener.bind(("127.0.0.1", 0))
            return int(listener.getsockname()[1])

    async def _connect_windows_websocket(self, process: asyncio.subprocess.Process) -> None:
        uri = self._websocket_uri
        token = self._websocket_token
        if not uri or not token:
            raise CodexRuntimeError("Windows Codex app-server WebSocket 配置不完整")
        deadline = time.monotonic() + 20
        last_error: Exception | None = None
        while time.monotonic() < deadline:
            if process.returncode is not None:
                detail = "\n".join(self._recent_stderr)
                suffix = f"：{detail}" if detail else ""
                raise CodexRuntimeError(f"Codex app-server 提前退出（代码 {process.returncode}）{suffix}")
            try:
                self._websocket = await websocket_connect(
                    uri,
                    additional_headers={"Authorization": f"Bearer {token}"},
                    proxy=None,
                    open_timeout=0.5,
                    max_size=_APP_SERVER_MAX_MESSAGE_SIZE,
                    compression=None,
                )
                self._websocket_server_owned = True
                self._reader_task = asyncio.create_task(self._read_websocket(self._websocket))
                return
            except asyncio.CancelledError:
                raise
            except Exception as error:
                last_error = error
                await asyncio.sleep(0.1)
        detail = "\n".join(self._recent_stderr)
        suffix = f"；Codex 输出：{detail}" if detail else ""
        raise CodexRuntimeError(f"连接本机 Codex app-server WebSocket 超时：{last_error}{suffix}")

    async def _read_websocket(self, websocket: Any) -> None:
        try:
            async for raw_message in websocket:
                try:
                    message = json.loads(raw_message)
                except (UnicodeDecodeError, json.JSONDecodeError, TypeError):
                    logger.warning("Ignoring non-JSON WebSocket frame from Codex app-server")
                    continue
                await self._handle_message(message)
        except asyncio.CancelledError:
            raise
        except Exception:
            if websocket is self._websocket:
                logger.exception("Codex app-server WebSocket reader stopped")
        finally:
            if websocket is self._websocket and websocket is not None:
                self._websocket = None
                self._initialized = False
                error = CodexRuntimeError("Codex app-server WebSocket 已断开")
                self._last_error = str(error)
                self._fail_pending(str(error))
                if self.web_tools:
                    await self.web_tools.reset()
                await track(self._usage_store, "interrupt", "codex")
                await self._emit({"type": "connection", **self.status()})

    def _app_server_arguments(self, executable: str) -> list[str]:
        return [executable, "app-server", "--listen", "stdio://"]

    @staticmethod
    def _codex_command_prefix(executable: str) -> list[str]:
        if executable.casefold().endswith(".js"):
            return [shutil.which("node") or "node", executable]
        return [executable]

    async def _prepare_runtime_thread(self, thread_id: str) -> None:
        """Make a local Codex thread visible when a separate runtime home is configured."""
        if self._runtime_home == self._history_home:
            return
        async with self._runtime_history_lock:
            self._runtime_home.mkdir(mode=0o700, parents=True, exist_ok=True)
            runtime_database = self._runtime_home / "thread_history_1.sqlite"
            if not self._database_has_thread(runtime_database, thread_id):
                if self.connected:
                    await self._stop_process()
                self._seed_runtime_database(force=True)
            await self._copy_thread_rollout(thread_id)

    def _seed_runtime_database(self, force: bool = False) -> None:
        source = self._history_home / "thread_history_1.sqlite"
        target = self._runtime_home / "thread_history_1.sqlite"
        # In shared-home mode source and target are the same database. Seeding
        # it would unlink the user's Codex database before trying to copy it.
        if source.resolve() == target.resolve():
            return
        if not source.is_file():
            return
        if not force and target.is_file() and self._database_has_threads(target):
            return
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        for suffix in ("", "-shm", "-wal"):
            target_path = Path(f"{target}{suffix}")
            try:
                target_path.unlink()
            except FileNotFoundError:
                pass
        source_connection: sqlite3.Connection | None = None
        target_connection: sqlite3.Connection | None = None
        try:
            source_connection = sqlite3.connect(
                f"file:{source.as_posix()}?mode=ro", uri=True, timeout=30,
            )
            target_connection = sqlite3.connect(target, timeout=30)
            source_connection.backup(target_connection)
            target_connection.commit()
        except sqlite3.Error as error:
            raise CodexRuntimeError(f"无法准备 Codex 历史数据库：{error}") from error
        finally:
            if target_connection is not None:
                target_connection.close()
            if source_connection is not None:
                source_connection.close()

    @staticmethod
    def _database_has_threads(path: Path) -> bool:
        try:
            with sqlite3.connect(path, timeout=5) as connection:
                return connection.execute("select 1 from thread_history_projection_state limit 1").fetchone() is not None
        except sqlite3.Error:
            return False

    @staticmethod
    def _database_has_thread(path: Path, thread_id: str) -> bool:
        if not path.is_file():
            return False
        try:
            with sqlite3.connect(path, timeout=5) as connection:
                return connection.execute(
                    "select 1 from thread_history_projection_state where thread_id = ? limit 1",
                    (thread_id,),
                ).fetchone() is not None
        except sqlite3.Error:
            return False

    async def _copy_thread_rollout(self, thread_id: str) -> None:
        source = self._find_thread_rollout(self._history_home, thread_id)
        if source is None or not source.is_file():
            return
        try:
            relative = source.relative_to(self._history_home)
        except ValueError:
            return
        target = self._runtime_home / relative
        if target.is_file() and target.stat().st_size == source.stat().st_size:
            return
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        temporary = target.parent / f".{target.name}.{uuid.uuid4().hex}.tmp"
        try:
            shutil.copy2(source, temporary)
            try:
                os.replace(temporary, target)
            except PermissionError:
                # Windows Codex app-server may keep an older rollout open.
                # Close our runtime before replacing that handle's target.
                if self.has_active_turns:
                    raise
                if self.connected:
                    await self._stop_process()
                os.replace(temporary, target)
        except OSError as error:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass
            raise CodexRuntimeError(f"无法准备 Codex 对话历史：{error}") from error

    async def _sync_runtime_thread(self, thread_id: str) -> None:
        if self._runtime_home == self._history_home:
            return
        try:
            changed = await asyncio.to_thread(self._sync_runtime_thread_to_history, thread_id)
        except Exception as error:
            logger.warning("Unable to sync DevWisp thread %s: %s", thread_id, error)
            return
        if changed:
            self._history.invalidate()

    def _schedule_runtime_thread_sync(self, thread_id: str) -> None:
        task = asyncio.create_task(self._sync_runtime_thread(thread_id))
        self._runtime_thread_sync_tasks.add(task)
        task.add_done_callback(self._runtime_thread_sync_tasks.discard)

    def _schedule_runtime_history_sync(self) -> None:
        source_home = (
            self._runtime_home
            if self._runtime_home != self._history_home
            else self._legacy_runtime_home
        )
        if source_home is None or not source_home.is_dir():
            return
        if self._history_sync_task is not None and not self._history_sync_task.done():
            return
        self._history_sync_task = asyncio.create_task(self._sync_runtime_created_history(source_home))

    async def _sync_runtime_created_history(self, source_home: Path) -> None:
        try:
            changed = await asyncio.to_thread(self._sync_runtime_created_history_to_main, source_home)
        except OSError as error:
            logger.warning("Unable to sync existing DevWisp history: %s", error)
            return
        if changed:
            self._history.invalidate()
            await self._emit({"type": "threads.changed"})

    def _sync_runtime_created_history_to_main(self, source_home: Path) -> bool:
        changed = False
        for directory_name in ("sessions", "archived_sessions"):
            root = source_home / directory_name
            if not root.is_dir():
                continue
            for source in root.rglob("*.jsonl"):
                if not self._is_remote_created_rollout(source):
                    continue
                try:
                    copied = self._sync_runtime_rollout(source, source_home)
                    indexed = self._sync_runtime_thread_index(source, source_home)
                    changed = copied or indexed or changed
                except OSError as error:
                    logger.warning("Unable to sync DevWisp rollout %s: %s", source, error)
        return changed

    @staticmethod
    def _is_remote_created_rollout(path: Path) -> bool:
        try:
            with path.open("r", encoding="utf-8", errors="replace") as handle:
                envelope = json.loads(handle.readline())
        except (OSError, json.JSONDecodeError):
            return False
        payload = envelope.get("payload") if isinstance(envelope, dict) else None
        return isinstance(payload, dict) and payload.get("originator") in {"devwisp_web", "code_remote_web"}

    def _sync_runtime_thread_to_history(self, thread_id: str) -> bool:
        source = self._find_thread_rollout(self._runtime_home, thread_id)
        if source is None:
            return False
        copied = self._sync_runtime_rollout(source, self._runtime_home)
        indexed = self._sync_runtime_thread_index(source, self._runtime_home)
        return copied or indexed

    def _sync_runtime_thread_index(self, source: Path, source_home: Path) -> bool:
        """Register a copied web session in the desktop sidebar's state index.

        The index is optional for the web client.  When Windows only grants
        read access to the desktop state database, the rollout stays intact
        and a later launch with write access can fill in the missing row.
        """
        if not self._is_remote_created_rollout(source):
            return False
        try:
            relative = source.resolve().relative_to(source_home)
        except ValueError:
            return False
        if not relative.parts or relative.parts[0] != "sessions":
            return False
        target = self._history_home / relative
        source_db = source_home / "state_5.sqlite"
        target_db = self._history_home / "state_5.sqlite"
        if not source_db.is_file() or not target_db.is_file() or not target.is_file():
            return False
        try:
            if target.stat().st_size != source.stat().st_size or not self._file_is_prefix(target, source):
                return False
            with source.open("r", encoding="utf-8") as handle:
                envelope = json.loads(handle.readline())
            payload = envelope.get("payload", {})
            thread_id = payload.get("id") or payload.get("session_id")
            if not isinstance(thread_id, str):
                return False
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            return False

        try:
            with closing(sqlite3.connect(target_db, timeout=5)) as connection:
                with closing(sqlite3.connect(source_db, timeout=5)) as runtime_connection:
                    main_columns = connection.execute("PRAGMA main.table_info(threads)").fetchall()
                    runtime_columns = runtime_connection.execute("PRAGMA table_info(threads)").fetchall()
                    if not main_columns or main_columns != runtime_columns:
                        logger.warning("Skipping DevWisp index sync: desktop and runtime schemas differ")
                        return False
                    columns = [column[1] for column in main_columns]
                    if "originator" not in columns or "rollout_path" not in columns or "history_mode" not in columns:
                        return False
                    row = runtime_connection.execute(
                        "SELECT * FROM threads WHERE id = ? AND originator = ?",
                        (thread_id, "devwisp_web"),
                    ).fetchone()
                    if row is None:
                        return False
                    values = list(row)
                    values[columns.index("rollout_path")] = str(target)
                    values[columns.index("history_mode")] = "legacy"
                    for field in ("project_id", "thread_section_id", "section_position", "section_entered_at_ms"):
                        if field in columns:
                            values[columns.index(field)] = None
                    placeholders = ",".join("?" for _ in columns)
                    cursor = connection.execute(
                        f"INSERT INTO main.threads VALUES ({placeholders}) ON CONFLICT(id) DO NOTHING",
                        values,
                    )
                    connection.commit()
                    return cursor.rowcount > 0
        except sqlite3.Error as error:
            logger.warning("Unable to index DevWisp thread %s in desktop history: %s", thread_id, error)
            return False

    @staticmethod
    def _find_thread_rollout(codex_home: Path, thread_id: str) -> Path | None:
        candidates: list[Path] = []
        for directory_name in ("sessions", "archived_sessions"):
            root = codex_home / directory_name
            if not root.is_dir():
                continue
            candidates.extend(
                path
                for path in root.rglob("*.jsonl")
                if thread_id in path.name
            )
        if not candidates:
            return None
        return max(candidates, key=lambda path: path.stat().st_mtime_ns)

    def _sync_runtime_rollout(self, source: Path, source_home: Path) -> bool:
        try:
            relative = source.resolve().relative_to(source_home)
        except ValueError:
            return False
        if not relative.parts or relative.parts[0] != "sessions":
            return False

        target = self._history_home / relative
        if target.is_file():
            source_size = source.stat().st_size
            target_size = target.stat().st_size
            if source_size == target_size:
                if self._file_is_prefix(target, source):
                    return False
                logger.warning("Not overwriting divergent Codex history: %s", target)
                return False
            if source_size < target_size:
                if not self._file_is_prefix(source, target):
                    logger.warning("Not overwriting divergent Codex history: %s", target)
                return False
            if not self._file_is_prefix(target, source):
                logger.warning("Not overwriting divergent Codex history: %s", target)
                return False

        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        temporary = target.parent / f".{target.name}.devwisp-{uuid.uuid4().hex}.tmp"
        try:
            with source.open("rb") as source_file, temporary.open("xb") as temporary_file:
                shutil.copyfileobj(source_file, temporary_file)
                temporary_file.flush()
                os.fsync(temporary_file.fileno())
            os.replace(temporary, target)
        finally:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass
        return True

    @staticmethod
    def _file_is_prefix(prefix: Path, full: Path) -> bool:
        if prefix.stat().st_size > full.stat().st_size:
            return False
        with prefix.open("rb") as prefix_file, full.open("rb") as full_file:
            while chunk := prefix_file.read(1024 * 1024):
                if full_file.read(len(chunk)) != chunk:
                    return False
        return True

    def _app_server_environment(self) -> dict[str, str]:
        """Use the main Codex home unless isolation is explicitly configured.

        An explicit DEVWISP_APP_SERVER_HOME keeps mutable state separate while
        the main home remains the source for configuration and imported history.
        """
        if self._runtime_home == self._history_home:
            child_environment = os.environ.copy()
            child_environment["CODEX_HOME"] = str(self._history_home)
            return child_environment

        self._runtime_home.mkdir(mode=0o700, parents=True, exist_ok=True)
        for filename in ("config.toml", "auth.json", "models-custom.json"):
            source = self._history_home / filename
            target = self._runtime_home / filename
            if source.is_file() and source.resolve() != target.resolve():
                try:
                    shutil.copy2(source, target)
                except OSError as error:
                    raise CodexRuntimeError(f"无法准备 Codex app-server 配置：{error}") from error
        child_environment = os.environ.copy()
        child_environment["CODEX_HOME"] = str(self._runtime_home)
        return child_environment

    def _resolve_executable(self) -> str | None:
        # Follow the same Windows executable-selection order as Hapi: use the
        # Codex CLI resolved from PATH first, unwrapping npm's .cmd shim to its
        # JavaScript entrypoint so it can be launched directly with Node.
        if self._use_windows_websocket:
            if self.command.lower().endswith((".cmd", ".bat")):
                shim = Path(self.command)
                codex_script = shim.parent / "node_modules" / "@openai" / "codex" / "bin" / "codex.js"
                if codex_script.is_file():
                    return str(codex_script)

        def is_sandbox_cache(executable: str) -> bool:
            return self._use_windows_websocket and ".sandbox-bin" in {
                part.casefold() for part in Path(executable).parts
            }

        # Desktop command sessions can export their private cached executable.
        # It is not a standalone CLI installation and may lack sandbox helpers.
        candidates = [] if is_sandbox_cache(self.command) else [self.command]
        if self._use_windows_websocket and (not candidates or self.command == "codex"):
            for directory in os.get_exec_path():
                for filename in ("codex.cmd", "codex.exe"):
                    candidate_path = str(Path(directory) / filename)
                    if not is_sandbox_cache(candidate_path):
                        candidates.append(candidate_path)
        if os.name == "nt" and not Path(self.command).suffix:
            candidates.extend((f"{self.command}.cmd", f"{self.command}.exe"))
        for candidate in candidates:
            executable = shutil.which(candidate)
            if executable:
                if is_sandbox_cache(executable):
                    continue
                if os.name == "nt" and Path(executable).suffix.casefold() in {".cmd", ".bat"}:
                    shim = Path(executable)
                    codex_script = shim.parent / "node_modules" / "@openai" / "codex" / "bin" / "codex.js"
                    if codex_script.is_file():
                        return str(codex_script)
                    continue
                return executable
        if self._use_windows_websocket:
            # The Codex desktop installer also places a managed CLI outside
            # PATH. Keep it as a fallback, but do not let it override the CLI
            # the user's terminal (and Hapi) resolve first.
            local_app_data = os.environ.get("LOCALAPPDATA")
            managed_candidates = [
                self._history_home / "packages" / "app-server-daemon" / "current" / "bin" / "codex.exe",
            ]
            if local_app_data:
                managed_candidates.extend((
                    Path(local_app_data) / "OpenAI" / "Codex" / "bin" / "codex.exe",
                    Path(local_app_data) / "OpenAI" / "Codex" / "codex.exe",
                ))
            for managed in managed_candidates:
                if managed.is_file():
                    return str(managed)
        return None

    def _raise_if_handed_off(self) -> None:
        if self._handed_off:
            raise CodexRuntimeError("网页端已交还给本机 Codex，请先在网页端选择“重新接管”。")

    async def _request(self, method: str, params: dict[str, Any], timeout: float) -> dict[str, Any]:
        request_id = f"devwisp-{self._request_id}"
        self._request_id += 1
        future = asyncio.get_running_loop().create_future()
        self._pending[request_id] = future
        try:
            await self._write({"id": request_id, "method": method, "params": params})
            return await asyncio.wait_for(future, timeout=timeout)
        except TimeoutError as error:
            raise CodexRuntimeError(f"Codex 请求超时：{method}") from error
        except (BrokenPipeError, ConnectionError, RuntimeError) as error:
            if isinstance(error, CodexRuntimeError):
                raise
            raise CodexRuntimeError(f"Codex 连接中断：{error}") from error
        finally:
            self._pending.pop(request_id, None)

    async def _write(self, payload: dict[str, Any]) -> None:
        process = self._process
        if process is None or process.returncode is not None:
            raise CodexRuntimeError("Codex app-server 未运行")
        data = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n"
        async with self._write_lock:
            websocket = self._websocket
            if websocket is not None:
                try:
                    await websocket.send(data.decode("utf-8"))
                except Exception as error:
                    raise ConnectionError(f"Codex app-server WebSocket 写入失败：{error}") from error
                return
            if process.stdin is None:
                raise CodexRuntimeError("Codex app-server 未运行")
            process.stdin.write(data)
            await process.stdin.drain()

    async def _read_stdout(self, process: asyncio.subprocess.Process) -> None:
        assert process.stdout is not None
        try:
            while line := await process.stdout.readline():
                try:
                    message = json.loads(line)
                except (UnicodeDecodeError, json.JSONDecodeError):
                    logger.warning("Ignoring non-JSON stdout from Codex app-server")
                    continue
                await self._handle_message(message)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Codex app-server message reader stopped")
        finally:
            if process is self._process:
                self._initialized = False
                error = CodexRuntimeError("Codex app-server 已断开")
                self._last_error = str(error)
                self._fail_pending(str(error))
                if self.web_tools:
                    await self.web_tools.reset()
                await track(self._usage_store, "interrupt", "codex")
                await self._emit({"type": "connection", **self.status()})

    async def _read_stderr(self, process: asyncio.subprocess.Process) -> None:
        assert process.stderr is not None
        try:
            while line := await process.stderr.readline():
                detail = line.decode("utf-8", errors="replace").rstrip()
                if detail:
                    # Config parse diagnostics can print the managed bearer
                    # token line. Never pass such lines to logs or status.
                    if "experimental_bearer_token" in detail or "authorization" in detail.casefold():
                        detail = "[凭据相关诊断已隐藏]"
                    self._recent_stderr.append(detail)
                    del self._recent_stderr[:-12]
                    logger.info("Codex: %s", detail)
        except asyncio.CancelledError:
            raise

    async def _handle_message(self, message: Any) -> None:
        if not isinstance(message, dict):
            return
        request_id = message.get("id")
        method = message.get("method")
        if method == "thread/settings/updated":
            params = message.get("params")
            params = params if isinstance(params, dict) else {}
            thread_id = params.get("threadId")
            settings = params.get("threadSettings")
            if isinstance(thread_id, str) and isinstance(settings, dict):
                approval = settings.get("approvalPolicy")
                sandbox = settings.get("sandboxPolicy")
                sandbox_type = sandbox.get("type") if isinstance(sandbox, dict) else None
                granular = approval.get("granular") if isinstance(approval, dict) else None
                granular_never = (
                    isinstance(granular, dict)
                    and granular.get("sandbox_approval") is False
                    and granular.get("rules") is False
                    and granular.get("skill_approval") is False
                    and granular.get("request_permissions") is False
                    and granular.get("mcp_elicitations") is True
                )
                if sandbox_type == "dangerFullAccess" and (approval == "never" or granular_never):
                    policy: ApprovalPolicy | None = "never"
                elif approval == "untrusted":
                    policy = "untrusted"
                elif approval == "on-request":
                    policy = "on-request"
                else:
                    policy = None
                if policy is not None:
                    self._thread_approval_policies[thread_id] = policy
                    confirmation = self._pending_thread_settings.get((thread_id, policy))
                    if confirmation is not None and not confirmation.done():
                        confirmation.set_result(settings)
            await self._emit({"type": "notification", "method": method, "params": params})
            return
        if request_id in self._pending and not isinstance(method, str):
            future = self._pending[request_id]
            if future.done():
                return
            error = message.get("error")
            if error:
                detail = error.get("message", error) if isinstance(error, dict) else error
                future.set_exception(CodexRuntimeError(str(detail)))
            else:
                result = message.get("result", {})
                future.set_result(result if isinstance(result, dict) else {"value": result})
            return

        if not isinstance(method, str):
            return
        if request_id is not None:
            if method not in {
                "item/commandExecution/requestApproval",
                "item/fileChange/requestApproval",
                "item/tool/requestUserInput",
                "mcpServer/elicitation/request",
                "execCommandApproval",
                "applyPatchApproval",
            }:
                logger.warning("Unsupported Codex server request: %s", method)
                await self._write({
                    "id": request_id,
                    "error": {"code": -32601, "message": "This DevWisp client does not support this request."},
                })
                return
            request_params = message.get("params")
            request_params = request_params if isinstance(request_params, dict) else {}
            thread_id = request_params.get("threadId", request_params.get("thread_id"))
            if not isinstance(thread_id, str):
                turn_id = request_params.get("turnId", request_params.get("turn_id"))
                if isinstance(turn_id, str):
                    thread_id = next((candidate for candidate, active_turn_id in self._active_turn_ids.items()
                                      if active_turn_id == turn_id), None)
            if isinstance(thread_id, str) and request_params.get("threadId") != thread_id:
                request_params = {**request_params, "threadId": thread_id}
            approval_scope = mcp_tool_confirmation(request_params) if method == "mcpServer/elicitation/request" else None
            self._server_requests[request_id] = {**message, "params": request_params}
            if approval_scope is not None and self._mcp_approval_store is not None:
                try:
                    if self._mcp_approval_store.allows(approval_scope["serverName"], approval_scope["toolName"]):
                        await self.answer_server_request(request_id, {"action": "accept", "content": {}})
                        return
                except (CodexRuntimeError, MCPApprovalError, OSError) as error:
                    logger.warning("Could not auto-approve MCP tool request: %s", error)
            await self._emit({
                "type": "server_request",
                "request_id": request_id,
                "method": method,
                "params": request_params,
                "approvalScope": approval_scope,
            })
        else:
            params = message.get("params", {})
            if not isinstance(params, dict):
                params = {}
            turn = params.get("turn")
            turn_id = turn.get("id") if isinstance(turn, dict) else params.get("turnId")
            if not isinstance(turn_id, str):
                turn_id = None
            thread_id = params.get("threadId")
            if not isinstance(thread_id, str) and isinstance(turn, dict):
                candidate = turn.get("threadId")
                thread_id = candidate if isinstance(candidate, str) else None
            # Some app-server item notifications carry only turnId. Resolve
            # that turn against the active-turn map before broadcasting so
            # multiple browser panes can route deltas to the right thread.
            if not isinstance(thread_id, str) and turn_id:
                thread_id = next(
                    (candidate_thread_id for candidate_thread_id, candidate_turn_id in self._active_turn_ids.items() if candidate_turn_id == turn_id),
                    None,
                )
            if isinstance(thread_id, str) and params.get("threadId") != thread_id:
                params = {**params, "threadId": thread_id}
            if self.web_tools and isinstance(thread_id, str) and turn_id:
                self.web_tools.observe(method, thread_id, turn_id, params)
                if method == 'turn/completed' and isinstance(turn, dict) and 'webTools' not in turn:
                    self.web_tools.store.apply_codex_web_policies(thread_id, [turn])
            if method == "thread/started":
                native_thread = params.get("thread", {})
                native_thread = native_thread if isinstance(native_thread, dict) else {}
                source = native_thread.get("source", {})
                subagent = source.get("subAgent", {}) if isinstance(source, dict) else {}
                spawn = subagent.get("thread_spawn", {}) if isinstance(subagent, dict) else {}
                spawn = spawn if isinstance(spawn, dict) else {}
                child_id, parent_id = native_thread.get("id"), spawn.get("parent_thread_id")
                if isinstance(child_id, str) and isinstance(parent_id, str):
                    self._usage_parents[child_id] = parent_id
                    self._usage_models[child_id] = native_thread.get("model")
            if method == "thread/tokenUsage/updated" and isinstance(thread_id, str):
                usage_turn = turn_id or self._active_turn_ids.get(thread_id)
                await track(self._usage_store, "codex", thread_id, usage_turn, params.get("tokenUsage"),
                            owner=self._usage_owners.get((thread_id, usage_turn)), model=self._usage_models.get(thread_id))
            completed_thread_id: str | None = None
            completed_turn_id: str | None = turn_id
            if method == "turn/started" and thread_id and turn_id:
                if thread_id in self._pending_turn_starts:
                    await track(self._usage_store, "begin", "codex", thread_id, turn_id, self._usage_models.get(thread_id))
                    self._usage_owners[(thread_id, turn_id)] = (thread_id, turn_id)
                elif parent_id := self._usage_parents.get(thread_id):
                    parent_turn = self._active_turn_ids.get(parent_id)
                    owner = self._usage_owners.get((parent_id, parent_turn))
                    if owner:
                        self._usage_owners[(thread_id, turn_id)] = owner
                self._active_turn_ids[thread_id] = turn_id
                pending_start = self._pending_turn_starts.get(thread_id)
                if pending_start and not pending_start.done():
                    pending_start.set_result(turn_id)
            elif method == "turn/completed":
                completed_thread_id = thread_id
                if turn_id and thread_id:
                    self._last_completed_turn_ids[thread_id] = turn_id
                    active_id = self._active_turn_ids.get(thread_id)
                    if active_id and active_id != turn_id:
                        # A delayed completion must not detach a newer watch.
                        completed_thread_id = None
                    if self._active_turn_ids.get(thread_id) == turn_id:
                        self._active_turn_ids.pop(thread_id, None)
                elif thread_id:
                    completed_turn_id = self._active_turn_ids.pop(thread_id, None)
                    if completed_turn_id:
                        self._last_completed_turn_ids[thread_id] = completed_turn_id
                elif turn_id:
                    for active_thread_id, active_turn_id in tuple(self._active_turn_ids.items()):
                        if active_turn_id == turn_id:
                            self._active_turn_ids.pop(active_thread_id, None)
                            completed_thread_id = active_thread_id
                            break
            if method == "turn/completed" and completed_thread_id:
                if self.web_tools:
                    await self.web_tools.finish(completed_thread_id, completed_turn_id)
                if completed_turn_id:
                    await track(self._usage_store, "finish", "codex", completed_thread_id, completed_turn_id,
                                turn.get("status", "completed") if isinstance(turn, dict) else "completed")
                watch = self._workspace_change_watches.pop(completed_thread_id, None)
                if watch is not None:
                    # Never hold the JSON-RPC reader (or queue wake-up) behind
                    # filesystem scans and potentially expensive diffs.
                    task = asyncio.create_task(self._complete_workspace_change_watch(completed_thread_id, completed_turn_id, watch))
                    self._workspace_completion_tasks[task] = watch
                    task.add_done_callback(lambda completed: self._workspace_completion_tasks.pop(completed, None))
                self._schedule_runtime_thread_sync(completed_thread_id)
            elif method == "thread/deleted" and thread_id:
                await self._forget_thread_runtime_state(thread_id)
            await self._emit({"type": "notification", "method": method, "params": params})

    async def _emit(self, event: dict[str, Any]) -> None:
        params = event.get('params') or {}
        self._live_activity.observe(event, self._active_turn_ids.get(params.get('threadId')) if isinstance(params, dict) else None)
        for queue in tuple(self._subscribers):
            queue.put_nowait(event)

    def _fail_pending(self, message: str) -> None:
        for future in self._pending.values():
            if not future.done():
                future.set_exception(CodexRuntimeError(message))

    def _finish_pending_turn_starts(self) -> None:
        for future in self._pending_turn_starts.values():
            if not future.done():
                future.set_result(None)
        self._pending_turn_starts.clear()

    async def _cancel_io_tasks(self) -> None:
        current_task = asyncio.current_task()
        tasks = tuple(task for task in (self._reader_task, self._stderr_task) if task and task is not current_task)
        for task in tasks:
            if not task.done():
                task.cancel()
        for task in tasks:
            try:
                await task
            except asyncio.CancelledError:
                pass
        self._reader_task = None
        self._stderr_task = None

    async def _stop_process(self) -> None:
        if self.web_tools:
            await self.web_tools.reset()
        process = self._process
        self._process = None
        websocket = self._websocket
        self._websocket = None
        websocket_server_owned = self._websocket_server_owned
        self._websocket_server_owned = False
        self._websocket_uri = None
        self._websocket_token = None
        self._initialized = False
        self._server_requests.clear()
        self._active_turn_ids.clear()
        self._fresh_thread_cwds.clear()
        self._loaded_thread_workspaces.clear()
        self._last_completed_turn_ids.clear()
        self._live_activity.threads.clear()
        self._finish_pending_turn_starts()
        await self._clear_workspace_change_watches()
        if websocket is not None and websocket_server_owned:
            try:
                await asyncio.wait_for(websocket.close(), timeout=1)
            except Exception:
                logger.debug("Codex app-server WebSocket close failed", exc_info=True)
        if process:
            await self._terminate_runtime_process(process)
        self._process_uses_node_shim = False
        await self._cancel_io_tasks()
        self._fail_pending("Codex app-server 正在重启")

    async def _terminate_runtime_process(self, process: asyncio.subprocess.Process) -> None:
        if process.returncode is not None:
            return
        if os.name == "nt" and self._process_uses_node_shim and process.pid:
            try:
                killer = await asyncio.create_subprocess_exec(
                    "taskkill.exe", "/PID", str(process.pid), "/T", "/F",
                    stdin=asyncio.subprocess.DEVNULL,
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                await asyncio.wait_for(killer.wait(), timeout=5)
                if killer.returncode == 0:
                    try:
                        await asyncio.wait_for(process.wait(), timeout=3)
                    except TimeoutError:
                        process.kill()
                        await process.wait()
                    return
            except (OSError, TimeoutError):
                logger.warning("Could not stop the Codex CLI process tree; terminating its launcher", exc_info=True)
        if process.returncode is None:
            process.terminate()
        try:
            await asyncio.wait_for(process.wait(), timeout=3)
        except TimeoutError:
            process.kill()
            await process.wait()
