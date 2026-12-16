"""Durable, single-authority queue and sidebar pins for paired devices."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import sqlite3
from collections.abc import Awaitable, Callable
from contextlib import suppress
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .codex_app_server import CodexAppServer, CodexRuntimeError, CodexWebToolsUnavailable
from .claude_code import ClaudeCodeError, ClaudeCodeServer, is_claude_thread_id
from .deepseek_harness import is_deepseek_thread_id
from .antigravity import is_antigravity_thread_id
from .web_tools_policy import policy_snapshot

logger = logging.getLogger(__name__)
EDIT_LEASE_SECONDS = 600


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _scheduled_datetime(payload: dict[str, Any]) -> datetime | None:
    value = payload.get("scheduledAt")
    if not isinstance(value, str) or not value:
        return None
    try:
        scheduled = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if scheduled.tzinfo is None:
        return None
    return scheduled.astimezone(timezone.utc)


def _queued_request_text(text: str, documents: list[dict[str, Any]]) -> str:
    document_text = "".join(
        f"\n\n[附件文档：{document.get('name', '')}]\n{document.get('content', '')}\n[/附件文档]"
        for document in documents
        if isinstance(document, dict) and not document.get("sourceFileId")
    )
    return f"{text}{document_text}".strip()


class QueueConflictError(RuntimeError):
    pass


@dataclass(frozen=True)
class PauseThreadResult:
    interrupted: bool
    stale: bool = False

    def __bool__(self) -> bool:
        return self.interrupted


def _thread_not_found(error: BaseException) -> bool:
    detail = str(error).casefold()
    return any(marker in detail for marker in ("thread not found", "unknown thread", "找不到对话"))


def _no_active_turn(error: BaseException) -> bool:
    detail = str(error).casefold()
    return any(marker in detail for marker in (
        "not active", "no active turn", "already completed", "no turn", "没有可中断", "没有正在运行",
    ))


class SharedStateStore:
    def __init__(self, path: Path) -> None:
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.connection = sqlite3.connect(path, isolation_level=None)
        if os.name != "nt":
            os.chmod(path, 0o600)
        self.connection.row_factory = sqlite3.Row
        self.connection.executescript("""
            CREATE TABLE IF NOT EXISTS queued_messages (
                sequence INTEGER PRIMARY KEY AUTOINCREMENT,
                id TEXT UNIQUE NOT NULL,
                thread_id TEXT NOT NULL,
                payload TEXT NOT NULL,
                state TEXT NOT NULL DEFAULT 'pending',
                editing INTEGER NOT NULL DEFAULT 0,
                edit_owner TEXT,
                edit_started_at TEXT,
                attempt_at TEXT
            );
            CREATE INDEX IF NOT EXISTS queued_messages_thread ON queued_messages(thread_id, sequence);
            CREATE TABLE IF NOT EXISTS queue_receipts (
                id TEXT PRIMARY KEY,
                thread_id TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                delivered_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS queue_barriers (thread_id TEXT PRIMARY KEY, turn_id TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS queue_blocks (thread_id TEXT PRIMARY KEY, reason TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS paused_threads (thread_id TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS pinned_threads (thread_id TEXT PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS thread_workspaces (thread_id TEXT PRIMARY KEY, cwd TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS codex_web_policies (
                thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, search INTEGER NOT NULL, fetch INTEGER NOT NULL,
                PRIMARY KEY (thread_id, turn_id)
            );
            CREATE TABLE IF NOT EXISTS translated_user_messages (
                request_id TEXT PRIMARY KEY,
                thread_id TEXT NOT NULL,
                turn_id TEXT NOT NULL,
                sent_text TEXT NOT NULL,
                original_text TEXT NOT NULL,
                delivered_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS translated_user_messages_thread ON translated_user_messages(thread_id, delivered_at);
            CREATE TABLE IF NOT EXISTS state_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        """)
        columns = {row["name"] for row in self.connection.execute("PRAGMA table_info(queued_messages)")}
        if "edit_owner" not in columns:
            self.connection.execute("ALTER TABLE queued_messages ADD COLUMN edit_owner TEXT")
        if "edit_started_at" not in columns:
            self.connection.execute("ALTER TABLE queued_messages ADD COLUMN edit_started_at TEXT")
        if "sort_order" not in columns:
            self.connection.execute("ALTER TABLE queued_messages ADD COLUMN sort_order INTEGER")
        receipt_columns = {row['name'] for row in self.connection.execute('PRAGMA table_info(queue_receipts)')}
        if 'web_tools' not in receipt_columns:
            self.connection.execute('ALTER TABLE queue_receipts ADD COLUMN web_tools TEXT')
        self.connection.execute("UPDATE queued_messages SET sort_order = sequence WHERE sort_order IS NULL")
        # An editor from an older process cannot renew its lock after a restart.
        self.connection.execute(
            "UPDATE queued_messages SET editing = 0, edit_owner = NULL WHERE editing = 1 AND edit_started_at IS NULL"
        )
        # A process may have died after Codex accepted a turn but before it
        # received an acknowledgement. Never turn such an item into "pending".
        self.connection.execute("UPDATE queued_messages SET state = 'unverified' WHERE state = 'sending'")
        # No Codex request is made until claim(), so an interrupted submission
        # decision can safely return to the waiting queue after a restart.
        self.connection.execute("UPDATE queued_messages SET state = 'pending' WHERE state = 'submitting'")

    def close(self) -> None:
        self.connection.close()

    def get_metadata(self, key: str) -> str | None:
        row = self.connection.execute("SELECT value FROM state_metadata WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else None

    def set_metadata(self, key: str, value: str) -> None:
        self.connection.execute(
            "INSERT INTO state_metadata(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )

    def delete_metadata(self, key: str) -> None:
        self.connection.execute("DELETE FROM state_metadata WHERE key = ?", (key,))

    def thread_ids(self) -> list[str]:
        rows = self.connection.execute("SELECT DISTINCT thread_id FROM queued_messages").fetchall()
        return [row[0] for row in rows]

    def queue(self, thread_id: str) -> list[dict[str, Any]]:
        rows = self.connection.execute(
            "SELECT payload, state, editing, attempt_at FROM queued_messages WHERE thread_id = ? "
            "ORDER BY COALESCE(sort_order, sequence), sequence",
            (thread_id,),
        ).fetchall()
        result = []
        for row in rows:
            payload = json.loads(row["payload"])
            payload["deliveryState"] = row["state"]
            if row["state"] in {"sending", "unverified"}:
                payload["sendAttempt"] = payload.get("sendAttempt") or {"at": row["attempt_at"] or _now()}
            payload["editing"] = bool(row["editing"])
            result.append(payload)
        if result:
            block = self.connection.execute("SELECT reason FROM queue_blocks WHERE thread_id = ?", (thread_id,)).fetchone()
            if block:
                result[0]["blockedReason"] = block["reason"]
        return result

    def scheduled_thread_ids(self) -> list[str]:
        rows = self.connection.execute("SELECT thread_id, payload FROM queued_messages").fetchall()
        return sorted({
            row["thread_id"]
            for row in rows
            if _scheduled_datetime(json.loads(row["payload"])) is not None
        })

    def next_scheduled_delay(self) -> float | None:
        now = datetime.now(timezone.utc)
        earliest: datetime | None = None
        rows = self.connection.execute(
            "SELECT payload FROM queued_messages WHERE state = 'pending' AND editing = 0"
        ).fetchall()
        for row in rows:
            scheduled = _scheduled_datetime(json.loads(row["payload"]))
            if scheduled is not None and scheduled > now and (earliest is None or scheduled < earliest):
                earliest = scheduled
        return (earliest - now).total_seconds() if earliest is not None else None

    def enqueue(self, thread_id: str, payload: dict[str, Any], *, submitting: bool = False) -> bool:
        serialized = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        existing = self.connection.execute("SELECT thread_id, payload FROM queued_messages WHERE id = ?", (payload["id"],)).fetchone()
        if existing:
            if existing["thread_id"] != thread_id or existing["payload"] != serialized:
                raise QueueConflictError("这条排队消息的编号已用于其它内容。")
            return False
        receipt = self.connection.execute("SELECT thread_id, fingerprint FROM queue_receipts WHERE id = ?", (payload["id"],)).fetchone()
        if receipt:
            if receipt["thread_id"] != thread_id or receipt["fingerprint"] != hashlib.sha256(serialized.encode()).hexdigest():
                raise QueueConflictError("这条排队消息的编号已用于其它内容。")
            return False
        if self.connection.execute("SELECT COUNT(*) FROM queued_messages WHERE thread_id = ?", (thread_id,)).fetchone()[0] >= 30:
            raise QueueConflictError("每条对话最多保留 30 条排队消息。")
        attempt = payload.get("sendAttempt")
        self.connection.execute(
            "INSERT INTO queued_messages(id, thread_id, payload, state, attempt_at) VALUES (?, ?, ?, ?, ?)",
            (payload["id"], thread_id, serialized, "unverified" if attempt else "submitting" if submitting else "pending", attempt.get("at") if attempt else None),
        )
        return True

    def enqueue_translating(self, thread_id: str, payload: dict[str, Any]) -> bool:
        existing = self.connection.execute(
            "SELECT thread_id, payload FROM queued_messages WHERE id = ?", (payload["id"],),
        ).fetchone()
        if existing:
            current = json.loads(existing["payload"])
            same_source = current.get("text") == payload.get("text") or current.get("originalText") == payload.get("text")
            if (existing["thread_id"] == thread_id and same_source
                    and current.get("translation") == payload.get("translation")
                    and policy_snapshot(current.get('webTools')) == policy_snapshot(payload.get('webTools'))):
                return False
            raise QueueConflictError("这条排队消息的编号已用于其它内容。")
        receipt = self.connection.execute(
            "SELECT thread_id, web_tools FROM queue_receipts WHERE id = ?", (payload["id"],),
        ).fetchone()
        if receipt:
            translated = self.connection.execute(
                "SELECT original_text FROM translated_user_messages WHERE request_id = ? AND thread_id = ?",
                (payload["id"], thread_id),
            ).fetchone()
            saved_policy = json.loads(receipt['web_tools']) if receipt['web_tools'] else None
            if (receipt["thread_id"] == thread_id and translated and translated["original_text"] == payload.get("text")
                    and policy_snapshot(saved_policy) == policy_snapshot(payload.get('webTools'))):
                return False
            raise QueueConflictError("这条排队消息的编号已用于其它内容。")
        return self.enqueue(thread_id, payload)

    def finish_submission(self, thread_id: str, message_id: str) -> None:
        self.connection.execute(
            "UPDATE queued_messages SET state = 'pending' WHERE thread_id = ? AND id = ? AND state = 'submitting'",
            (thread_id, message_id),
        )

    def update(self, thread_id: str, message_id: str, payload: dict[str, Any]) -> None:
        row = self.connection.execute(
            "SELECT payload, state, editing FROM queued_messages WHERE thread_id = ? AND id = ?", (thread_id, message_id),
        ).fetchone()
        if not row or row["state"] != "pending" or not row["editing"]:
            raise QueueConflictError("这条排队消息已发送或不在编辑状态。")
        original = json.loads(row["payload"])
        payload["id"] = message_id
        payload["createdAt"] = original["createdAt"]
        if original.get("scheduledAt") and not payload.get("scheduledAt"):
            payload["scheduledAt"] = original["scheduledAt"]
        if 'webTools' not in payload and 'webTools' in original:
            payload['webTools'] = original['webTools']
        self.connection.execute(
            "UPDATE queued_messages SET payload = ? WHERE id = ?",
            (json.dumps(payload, ensure_ascii=False, separators=(",", ":")), message_id),
        )

    def resolve_translation(
        self,
        thread_id: str,
        message_id: str,
        source_text: str,
        translation: dict[str, Any],
        *,
        translated_text: str | None = None,
        error: str | None = None,
    ) -> bool:
        row = self.connection.execute(
            "SELECT payload FROM queued_messages WHERE thread_id = ? AND id = ? AND state = 'pending' AND editing = 0",
            (thread_id, message_id),
        ).fetchone()
        if not row:
            return False
        payload = json.loads(row["payload"])
        if (payload.get("translationStatus") != "pending"
                or payload.get("text") != source_text
                or payload.get("translation") != translation):
            return False
        if translated_text is None:
            payload["translationStatus"] = "failed"
            payload["translationError"] = (error or "翻译失败，请重试。")[:1000]
        else:
            translated = translated_text.strip()
            if not translated or translated == source_text.strip():
                payload["translationStatus"] = "failed"
                payload["translationError"] = "翻译服务没有返回译文，请重试。"
            else:
                payload["originalText"] = source_text
                payload["text"] = translated
                payload["requestText"] = _queued_request_text(translated, payload.get("documents", []))
                payload.pop("translationStatus", None)
                payload.pop("translationError", None)
        changed = self.connection.execute(
            "UPDATE queued_messages SET payload = ? WHERE thread_id = ? AND id = ? AND state = 'pending' AND editing = 0",
            (json.dumps(payload, ensure_ascii=False, separators=(",", ":")), thread_id, message_id),
        ).rowcount
        return changed > 0

    def retry_translation(self, thread_id: str, message_id: str) -> None:
        row = self.connection.execute(
            "SELECT payload FROM queued_messages WHERE thread_id = ? AND id = ? AND state = 'pending' AND editing = 0",
            (thread_id, message_id),
        ).fetchone()
        if not row:
            raise QueueConflictError("这条排队消息已发送或正在编辑。")
        payload = json.loads(row["payload"])
        if payload.get("translationStatus") != "failed" or not isinstance(payload.get("translation"), dict):
            raise QueueConflictError("这条消息当前不需要重试翻译。")
        payload["translationStatus"] = "pending"
        payload.pop("translationError", None)
        self.connection.execute(
            "UPDATE queued_messages SET payload = ? WHERE thread_id = ? AND id = ? AND state = 'pending' AND editing = 0",
            (json.dumps(payload, ensure_ascii=False, separators=(",", ":")), thread_id, message_id),
        )

    def edit(self, thread_id: str, message_id: str, editing: bool, owner: str = "legacy") -> None:
        if editing:
            row = self.connection.execute(
                "SELECT editing, edit_owner, state FROM queued_messages WHERE thread_id = ? AND id = ?",
                (thread_id, message_id),
            ).fetchone()
            if row and row["state"] == "pending" and row["editing"] and row["edit_owner"] == owner:
                return
            changed = self.connection.execute(
                "UPDATE queued_messages SET editing = 1, edit_owner = ?, edit_started_at = ? WHERE thread_id = ? AND id = ? AND state = 'pending' AND editing = 0",
                (owner, _now(), thread_id, message_id),
            ).rowcount
        else:
            existing = self.connection.execute(
                "SELECT 1 FROM queued_messages WHERE thread_id = ? AND id = ?",
                (thread_id, message_id),
            ).fetchone()
            if not existing:
                return
            changed = self.connection.execute(
                "UPDATE queued_messages SET editing = 0, edit_owner = NULL, edit_started_at = NULL WHERE thread_id = ? AND id = ? AND editing = 1",
                (thread_id, message_id),
            ).rowcount
            if not changed and self.connection.execute(
                "SELECT 1 FROM queued_messages WHERE thread_id = ? AND id = ? AND editing = 0",
                (thread_id, message_id),
            ).fetchone():
                return
        if not changed:
            raise QueueConflictError("这条排队消息已变更，请刷新后重试。")

    def renew_edit(self, thread_id: str, message_id: str, owner: str) -> None:
        changed = self.connection.execute(
            "UPDATE queued_messages SET edit_started_at = ? WHERE thread_id = ? AND id = ? AND state = 'pending' AND editing = 1 AND edit_owner = ?",
            (_now(), thread_id, message_id, owner),
        ).rowcount
        if not changed:
            raise QueueConflictError("排队消息的编辑占用已失效，请重新打开编辑。")

    def expire_stale_edits(self) -> list[str]:
        cutoff = (datetime.now(timezone.utc) - timedelta(seconds=EDIT_LEASE_SECONDS)).isoformat()
        rows = self.connection.execute(
            "SELECT DISTINCT thread_id FROM queued_messages WHERE editing = 1 AND edit_started_at < ?", (cutoff,),
        ).fetchall()
        if rows:
            self.connection.execute(
                "UPDATE queued_messages SET editing = 0, edit_owner = NULL, edit_started_at = NULL WHERE editing = 1 AND edit_started_at < ?",
                (cutoff,),
            )
        return [row[0] for row in rows]

    def remove(self, thread_id: str, message_id: str) -> None:
        existing = self.connection.execute(
            "SELECT state FROM queued_messages WHERE thread_id = ? AND id = ?", (thread_id, message_id),
        ).fetchone()
        if not existing:
            return
        if existing["state"] == "sending":
            raise QueueConflictError("这条排队消息正在发送或已不存在。")
        changed = self.connection.execute(
            "DELETE FROM queued_messages WHERE thread_id = ? AND id = ? AND state != 'sending'",
            (thread_id, message_id),
        ).rowcount
        if not changed:
            raise QueueConflictError("这条排队消息正在发送或已不存在。")

    def move(self, thread_id: str, message_id: str, adjacent_message_id: str, direction: str) -> None:
        if direction not in {"up", "down"}:
            raise QueueConflictError("排队移动方向无效。")
        with self.connection:
            self.connection.execute("BEGIN IMMEDIATE")
            rows = self.connection.execute(
                "SELECT id, state, editing, COALESCE(sort_order, sequence) AS position "
                "FROM queued_messages WHERE thread_id = ? ORDER BY position, sequence",
                (thread_id,),
            ).fetchall()
            index = next((index for index, row in enumerate(rows) if row["id"] == message_id), -1)
            adjacent_index = index + (-1 if direction == "up" else 1)
            if index < 0 or adjacent_index < 0 or adjacent_index >= len(rows) or rows[adjacent_index]["id"] != adjacent_message_id:
                raise QueueConflictError("排队顺序已变化，请刷新后重试。")
            current, adjacent = rows[index], rows[adjacent_index]
            if any(row["state"] != "pending" or row["editing"] for row in (current, adjacent)):
                raise QueueConflictError("正在编辑、发送或等待核对的消息不能调整顺序。")
            self.connection.execute(
                "UPDATE queued_messages SET sort_order = ? WHERE thread_id = ? AND id = ?",
                (adjacent["position"], thread_id, message_id),
            )
            self.connection.execute(
                "UPDATE queued_messages SET sort_order = ? WHERE thread_id = ? AND id = ?",
                (current["position"], thread_id, adjacent_message_id),
            )

    def claim(self, thread_id: str, message_id: str) -> dict[str, Any] | None:
        row = self.connection.execute(
            "SELECT payload, state, editing FROM queued_messages WHERE thread_id = ? AND id = ?",
            (thread_id, message_id),
        ).fetchone()
        if not row or row["state"] not in {"pending", "submitting"} or row["editing"]:
            return None
        payload = json.loads(row["payload"])
        if payload.get("translationStatus") in {"pending", "failed"}:
            return None
        attempt_at = _now()
        changed = self.connection.execute(
            "UPDATE queued_messages SET state = 'sending', attempt_at = ? WHERE thread_id = ? AND id = ? AND state IN ('pending', 'submitting') AND editing = 0",
            (attempt_at, thread_id, message_id),
        ).rowcount
        if not changed:
            return None
        row = self.connection.execute("SELECT payload FROM queued_messages WHERE id = ?", (message_id,)).fetchone()
        return json.loads(row["payload"])

    def unverified(self, message_id: str) -> None:
        self.connection.execute("UPDATE queued_messages SET state = 'unverified' WHERE id = ?", (message_id,))

    def release_unsent(self, thread_id: str, message_id: str) -> None:
        self.connection.execute(
            "UPDATE queued_messages SET state = 'pending', attempt_at = NULL "
            "WHERE thread_id = ? AND id = ? AND state = 'sending'",
            (thread_id, message_id),
        )

    def delivered(self, thread_id: str, message_id: str, turn_id: str | None, *, new_turn: bool) -> None:
        row = self.connection.execute("SELECT payload FROM queued_messages WHERE thread_id = ? AND id = ?", (thread_id, message_id)).fetchone()
        if not row:
            return
        payload = json.loads(row["payload"])
        with self.connection:
            self.connection.execute("BEGIN IMMEDIATE")
            self.connection.execute(
                "INSERT OR IGNORE INTO queue_receipts(id, thread_id, fingerprint, delivered_at, web_tools) VALUES (?, ?, ?, ?, ?)",
                (message_id, thread_id, hashlib.sha256(row["payload"].encode()).hexdigest(), _now(),
                 json.dumps(policy_snapshot(payload.get('webTools')), separators=(',', ':'))),
            )
            self.connection.execute("DELETE FROM queued_messages WHERE thread_id = ? AND id = ?", (thread_id, message_id))
            original_text = payload.get("originalText")
            sent_text = payload.get("text")
            if turn_id and isinstance(original_text, str) and original_text and isinstance(sent_text, str) and original_text != sent_text:
                self.connection.execute(
                    "INSERT OR IGNORE INTO translated_user_messages(request_id, thread_id, turn_id, sent_text, original_text, delivered_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (message_id, thread_id, turn_id, sent_text, original_text, _now()),
                )
            if new_turn and turn_id:
                self.connection.execute(
                    "INSERT INTO queue_barriers(thread_id, turn_id) VALUES (?, ?) ON CONFLICT(thread_id) DO UPDATE SET turn_id = excluded.turn_id",
                    (thread_id, turn_id),
                )

    def barrier(self, thread_id: str) -> str | None:
        row = self.connection.execute("SELECT turn_id FROM queue_barriers WHERE thread_id = ?", (thread_id,)).fetchone()
        return row["turn_id"] if row else None

    def clear_barrier(self, thread_id: str) -> None:
        self.connection.execute("DELETE FROM queue_barriers WHERE thread_id = ?", (thread_id,))

    def set_barrier(self, thread_id: str, turn_id: str) -> None:
        self.connection.execute(
            "INSERT INTO queue_barriers(thread_id, turn_id) VALUES (?, ?) "
            "ON CONFLICT(thread_id) DO UPDATE SET turn_id = excluded.turn_id",
            (thread_id, turn_id),
        )

    def is_paused(self, thread_id: str) -> bool:
        return self.connection.execute(
            "SELECT 1 FROM paused_threads WHERE thread_id = ?", (thread_id,),
        ).fetchone() is not None

    def set_paused(self, thread_id: str, paused: bool) -> None:
        if paused:
            self.connection.execute("INSERT OR IGNORE INTO paused_threads(thread_id) VALUES (?)", (thread_id,))
        else:
            self.connection.execute("DELETE FROM paused_threads WHERE thread_id = ?", (thread_id,))

    def set_block(self, thread_id: str, reason: str | None) -> bool:
        current = self.connection.execute("SELECT reason FROM queue_blocks WHERE thread_id = ?", (thread_id,)).fetchone()
        if (current["reason"] if current else None) == reason:
            return False
        if reason:
            self.connection.execute(
                "INSERT INTO queue_blocks(thread_id, reason) VALUES (?, ?) ON CONFLICT(thread_id) DO UPDATE SET reason = excluded.reason",
                (thread_id, reason),
            )
        else:
            self.connection.execute("DELETE FROM queue_blocks WHERE thread_id = ?", (thread_id,))
        return True

    def was_delivered(self, thread_id: str, message_id: str) -> bool:
        return self.connection.execute(
            "SELECT 1 FROM queue_receipts WHERE thread_id = ? AND id = ?", (thread_id, message_id),
        ).fetchone() is not None

    def pins(self) -> list[str]:
        return [row[0] for row in self.connection.execute("SELECT thread_id FROM pinned_threads ORDER BY thread_id")]

    def initialize_pins(self, thread_ids: list[str]) -> list[str]:
        if not thread_ids:
            return self.pins()
        with self.connection:
            self.connection.execute("BEGIN IMMEDIATE")
            initialized = self.connection.execute("SELECT value FROM state_metadata WHERE key = 'pins_initialized'").fetchone()
            if not initialized:
                self.connection.executemany("INSERT OR IGNORE INTO pinned_threads(thread_id) VALUES (?)", ((thread_id,) for thread_id in thread_ids))
                self.connection.execute("INSERT INTO state_metadata(key, value) VALUES ('pins_initialized', '1')")
        return self.pins()

    def set_pin(self, thread_id: str, pinned: bool) -> None:
        with self.connection:
            self.connection.execute("BEGIN IMMEDIATE")
            self.connection.execute("INSERT OR IGNORE INTO state_metadata(key, value) VALUES ('pins_initialized', '1')")
            if pinned:
                self.connection.execute("INSERT OR IGNORE INTO pinned_threads(thread_id) VALUES (?)", (thread_id,))
            else:
                self.connection.execute("DELETE FROM pinned_threads WHERE thread_id = ?", (thread_id,))

    def record_codex_web_policy(self, thread_id: str, turn_id: str, policy: dict[str, bool]) -> None:
        self.connection.execute(
            "INSERT OR IGNORE INTO codex_web_policies VALUES (?, ?, ?, ?)",
            (thread_id, turn_id, policy['search'], policy['fetch']),
        )

    def codex_web_policy(self, thread_id: str, turn_id: str) -> dict[str, bool] | None:
        row = self.connection.execute(
            "SELECT search, fetch FROM codex_web_policies WHERE thread_id = ? AND turn_id = ?", (thread_id, turn_id),
        ).fetchone()
        return {'search': bool(row['search']), 'fetch': bool(row['fetch'])} if row else None

    def apply_codex_web_policies(self, thread_id: str, turns: list[dict[str, Any]]) -> None:
        by_id = {turn['id']: turn for turn in turns if isinstance(turn, dict) and isinstance(turn.get('id'), str)}
        ids = list(by_id)
        for start in range(0, len(ids), 500):
            batch = ids[start:start + 500]
            placeholders = ','.join('?' for _ in batch)
            for row in self.connection.execute(
                f"SELECT * FROM codex_web_policies WHERE thread_id = ? AND turn_id IN ({placeholders})", (thread_id, *batch),
            ):
                by_id[row['turn_id']]['webTools'] = {'search': bool(row['search']), 'fetch': bool(row['fetch'])}

    def thread_workspace(self, thread_id: str) -> str | None:
        row = self.connection.execute("SELECT cwd FROM thread_workspaces WHERE thread_id = ?", (thread_id,)).fetchone()
        return row["cwd"] if row else None

    def thread_workspaces(self) -> dict[str, str]:
        return {
            row["thread_id"]: row["cwd"]
            for row in self.connection.execute("SELECT thread_id, cwd FROM thread_workspaces")
        }

    def set_thread_workspace(self, thread_id: str, cwd: str) -> None:
        self.connection.execute(
            "INSERT INTO thread_workspaces(thread_id, cwd) VALUES (?, ?) "
            "ON CONFLICT(thread_id) DO UPDATE SET cwd = excluded.cwd",
            (thread_id, cwd),
        )

    def delete_thread(self, thread_id: str) -> None:
        with self.connection:
            self.connection.execute("BEGIN IMMEDIATE")
            for table in (
                "queued_messages",
                "queue_receipts",
                "queue_barriers",
                "queue_blocks",
                "paused_threads",
                "pinned_threads",
                "thread_workspaces",
                "codex_web_policies",
                "translated_user_messages",
            ):
                self.connection.execute(f"DELETE FROM {table} WHERE thread_id = ?", (thread_id,))
            self.delete_metadata(f"continuation-handled:{thread_id}")

    def translated_user_messages(self, thread_id: str) -> list[dict[str, str]]:
        rows = self.connection.execute(
            "SELECT request_id, turn_id, sent_text, original_text FROM translated_user_messages "
            "WHERE thread_id = ? ORDER BY delivered_at DESC, rowid DESC LIMIT 2000",
            (thread_id,),
        ).fetchall()
        return [
            {"requestId": row["request_id"], "turnId": row["turn_id"], "sentText": row["sent_text"], "originalText": row["original_text"]}
            for row in reversed(rows)
        ]

    def record_translated_user_message(
        self, thread_id: str, request_id: str | None, turn_id: str | None,
        sent_text: str | None, original_text: str | None,
    ) -> None:
        if not request_id or not turn_id or not sent_text or not original_text or sent_text == original_text:
            return
        self.connection.execute(
            "INSERT OR IGNORE INTO translated_user_messages(request_id, thread_id, turn_id, sent_text, original_text, delivered_at) VALUES (?, ?, ?, ?, ?, ?)",
            (request_id, thread_id, turn_id, sent_text, original_text, _now()),
        )


def _turn_status(turn: dict[str, Any]) -> str:
    value = turn.get("status")
    return value.replace("-", "").replace("_", "").lower() if isinstance(value, str) else ""


class SharedQueueService:
    def __init__(
        self,
        store: SharedStateStore,
        codex: CodexAppServer,
        send: Callable[[str, dict[str, Any], bool], Awaitable[str | None]],
        claude: ClaudeCodeServer | None = None,
        translate: Callable[[str, str, str, str, str, str | None], Awaitable[str]] | None = None,
        *, deepseek: ClaudeCodeServer | None = None, antigravity: ClaudeCodeServer | None = None,
    ) -> None:
        self.deepseek = deepseek
        self.antigravity = antigravity
        self.store = store
        self.codex = codex
        self.send = send
        self.claude = claude
        self.translate = translate
        self._wake = asyncio.Event()
        self._locks: dict[str, asyncio.Lock] = {}
        self._translation_tasks: dict[tuple[str, str], asyncio.Task[None]] = {}
        self._advance_tasks: dict[str, asyncio.Task[None]] = {}
        self._web_retry_after: dict[str, tuple[str, float]] = {}
        self._runner: asyncio.Task[None] | None = None
        self._listener: asyncio.Task[None] | None = None
        self._closed = False

    def _local_engine(self, thread_id: str) -> ClaudeCodeServer | None:
        if is_antigravity_thread_id(thread_id):
            return self.antigravity
        if is_deepseek_thread_id(thread_id):
            return self.deepseek
        return self.claude if is_claude_thread_id(thread_id) else None

    def _web_policy_block(self, thread_id: str, payload: dict[str, Any]) -> str | None:
        try:
            policy = policy_snapshot(payload.get('webTools'))
        except ValueError:
            return '排队消息的网页工具策略无效，请编辑后重试。'
        if (policy['search'] or policy['fetch']) and thread_id.startswith('collaboration:'):
            return '当前引擎暂不支持 DevWisp 共享网页工具。'
        if (policy['search'] or policy['fetch']) and is_deepseek_thread_id(thread_id) and isinstance(self.deepseek, ClaudeCodeServer):
            restriction = getattr(self.deepseek, 'web_tools_restriction', None)
            if callable(restriction) and (reason := restriction(thread_id, payload.get('deepseekAgentPreset'))):
                return reason
        return None

    def _lock(self, thread_id: str) -> asyncio.Lock:
        if thread_id.startswith('collaboration:'):
            raise QueueConflictError('群功能已移除，旧群消息不会发送。')
        return self._locks.setdefault(thread_id, asyncio.Lock())

    def delivery_lock(self, thread_id: str) -> asyncio.Lock:
        return self._lock(thread_id)

    async def changed(self, thread_id: str) -> None:
        self._wake.set()
        await self.codex._emit({"type": "remote.queue.changed", "threadId": thread_id})

    async def move(self, thread_id: str, message_id: str, adjacent_message_id: str, direction: str) -> list[dict[str, Any]]:
        async with self._lock(thread_id):
            self.store.move(thread_id, message_id, adjacent_message_id, direction)
            queue = self.store.queue(thread_id)
            await self.changed(thread_id)
            return queue

    async def delete_thread(self, thread_id: str) -> None:
        async with self._lock(thread_id):
            if self._local_engine(thread_id) is not None:
                await self._local_engine(thread_id).delete_thread(thread_id)
            else:
                await self.codex.delete_thread(thread_id)
            self.store.delete_thread(thread_id)
            self._web_retry_after.pop(thread_id, None)
            await self.changed(thread_id)

    async def _read_thread(
        self, thread_id: str, *, include_turns: bool = True, tail_turns: int | None = None,
    ) -> dict[str, Any]:
        if self._local_engine(thread_id) is not None:
            if include_turns and tail_turns == 1:
                return await self._local_engine(thread_id).queue_turn_snapshot(thread_id)
            return await self._local_engine(thread_id).read_thread(thread_id, include_turns=include_turns, tail_turns=tail_turns)
        options: dict[str, Any] = {"include_turns": include_turns, "tail_turns": tail_turns}
        if include_turns and tail_turns is not None:
            options["prefer_runtime"] = True
        return await self.codex.read_thread(thread_id, **options)

    async def _active_turn_id(self, thread_id: str) -> str | None:
        if self._local_engine(thread_id) is not None:
            return await self._local_engine(thread_id).active_turn_id(thread_id)
        return await self.codex._active_turn_id(thread_id)

    async def _resume_thread(self, thread_id: str) -> None:
        if not (self._local_engine(thread_id) is not None):
            await self.codex.resume_thread(thread_id)

    async def _block(self, thread_id: str, reason: str | None) -> None:
        if self.store.set_block(thread_id, reason):
            await self.changed(thread_id)

    async def pause_thread(self, thread_id: str, turn_id: str | None = None) -> PauseThreadResult:
        async with self._lock(thread_id):
            self.store.set_paused(thread_id, True)
            stale = False
            try:
                if self._local_engine(thread_id) is not None:
                    interrupted = await self._local_engine(thread_id).interrupt(thread_id, turn_id)
                else:
                    try:
                        await self.codex.interrupt(thread_id, turn_id)
                    except CodexRuntimeError as error:
                        if _no_active_turn(error):
                            # Confirm the live runtime is idle before clearing a
                            # browser's stale turn. Never clear a newer live turn.
                            response = await self.codex.request("thread/read", {
                                "threadId": thread_id, "includeTurns": False,
                            })
                            live_thread = response.get("thread")
                            live_status = live_thread.get("status") if isinstance(live_thread, dict) else None
                            status_type = live_status.get("type") if isinstance(live_status, dict) else None
                            if status_type not in {"idle", "notLoaded", "completed", "interrupted", "failed"}:
                                raise CodexRuntimeError("无法确认当前任务已停止，请刷新后重试。") from error
                            history = await self.codex.read_thread(thread_id)
                            turns = history.get("turns") if isinstance(history.get("turns"), list) else []
                            latest = turns[-1] if turns and isinstance(turns[-1], dict) else None
                            latest_id = latest.get("id") if latest else None
                            if turn_id and latest_id and latest_id != turn_id and _turn_status(latest) in {
                                "active", "inprogress", "running", "started",
                            }:
                                raise CodexRuntimeError("当前回复编号已变化，没有暂停新的回复；请刷新后重试。")
                            stale_id = turn_id or (latest_id if isinstance(latest_id, str) else None)
                            if not stale_id:
                                raise error
                            await self.codex.mark_stale_turn_interrupted(thread_id, stale_id)
                            stale = True
                        elif not _thread_not_found(error):
                            raise
                        else:
                            # A history entry can outlive the App Server's loaded
                            # thread index. Reattach before deciding that the
                            # visible inProgress state is stale.
                            active_turn_id: str | None = None
                            recovered_interrupted = False
                            try:
                                await self.codex.resume_thread(thread_id)
                                active_turn_id = await self.codex.recover_active_turn_id(thread_id)
                            except CodexRuntimeError as recovery_error:
                                if not _thread_not_found(recovery_error):
                                    raise

                            if active_turn_id:
                                if turn_id and active_turn_id != turn_id:
                                    raise CodexRuntimeError("当前回复编号已变化，没有暂停新的回复；请刷新后重试。")
                                try:
                                    await self.codex.interrupt(thread_id, active_turn_id)
                                    recovered_interrupted = True
                                except CodexRuntimeError as retry_error:
                                    if not (_thread_not_found(retry_error) or _no_active_turn(retry_error)):
                                        raise

                            if not recovered_interrupted:
                                # The App Server still cannot find an active turn.
                                # Confirm that history exists and that a different
                                # newer active turn is not being mistaken for this one.
                                try:
                                    history = await self.codex.read_thread(thread_id)
                                except CodexRuntimeError as history_error:
                                    raise error from history_error
                                turns = history.get("turns") if isinstance(history.get("turns"), list) else []
                                latest = turns[-1] if turns and isinstance(turns[-1], dict) else None
                                latest_turn_id = latest.get("id") if isinstance(latest, dict) else None
                                latest_status = _turn_status(latest) if isinstance(latest, dict) else ""
                                if turn_id and latest_turn_id and latest_turn_id != turn_id and latest_status in {
                                    "active", "inprogress", "running", "started",
                                }:
                                    raise CodexRuntimeError("当前回复编号已变化，没有暂停新的回复；请刷新后重试。")
                                stale_turn_id = turn_id or (latest_turn_id if isinstance(latest_turn_id, str) else None)
                                if not stale_turn_id:
                                    raise error
                                completed_at = history.get("updatedAt")
                                if not isinstance(completed_at, (str, int, float)):
                                    completed_at = latest.get("startedAt") if isinstance(latest, dict) else None
                                await self.codex.mark_stale_turn_interrupted(
                                    thread_id,
                                    stale_turn_id,
                                    completed_at=completed_at,
                                )
                                stale = True
                    interrupted = True
            except Exception:
                self.store.set_paused(thread_id, False)
                raise
            if not interrupted:
                self.store.set_paused(thread_id, False)
            await self.changed(thread_id)
            return PauseThreadResult(interrupted, stale)

    def _handled_continuations(self, thread_id: str) -> list[str]:
        raw = self.store.get_metadata(f"continuation-handled:{thread_id}")
        return json.loads(raw) if raw else []

    def _mark_continuation_handled(self, thread_id: str, turn_id: str) -> None:
        handled = self._handled_continuations(thread_id)
        self.store.set_metadata(
            f"continuation-handled:{thread_id}", json.dumps([*handled, turn_id][-64:]),
        )

    def continuation_turn_id(self, thread_id: str, thread: dict[str, Any]) -> str | None:
        """Offer recovery only for the latest explicitly interrupted reply."""
        turns = thread.get("turns")
        latest = turns[-1] if isinstance(turns, list) and turns else None
        paused = self.store.is_paused(thread_id)
        active_statuses = {"active", "inprogress", "running", "started"}
        if not isinstance(latest, dict):
            return None
        latest_status = _turn_status(latest)
        # A confirmed manual pause can outlive a stale inProgress disk tail.
        # The continuation endpoint still verifies that the runtime is idle.
        if latest_status not in {"interrupted", "stopped", "cancelled", "canceled"} and not (paused and latest_status in active_statuses):
            return None
        status = thread.get("status")
        if not paused and isinstance(status, dict) and _turn_status({"status": status.get("type")}) in active_statuses:
            return None
        turn_id = latest.get("id")
        if not isinstance(turn_id, str) or not turn_id or turn_id in self._handled_continuations(thread_id):
            return None
        return turn_id

    async def continue_paused(
        self, thread_id: str, payload: dict[str, Any] | None = None, *, interrupted_turn_id: str | None = None,
    ) -> str:
        async with self._lock(thread_id):
            if not self.store.is_paused(thread_id) and not interrupted_turn_id:
                raise QueueConflictError("当前回复未处于暂停状态。")
            if await self._active_turn_id(thread_id):
                raise QueueConflictError("上一条回复仍在停止中，请稍后再继续。")
            await self._resume_thread(thread_id)
            if interrupted_turn_id:
                history = await self._read_thread(thread_id)
                if self.continuation_turn_id(thread_id, history) != interrupted_turn_id:
                    raise QueueConflictError("中断的回复已变化或已经续接，请刷新对话。")
                # A runtime reattached after restart may own a newer live turn
                # that is not yet reflected in the on-disk history.
                live = await self._read_thread(thread_id, include_turns=False)
                live_status = live.get("status")
                if (await self._active_turn_id(thread_id) or isinstance(live_status, dict)
                        and _turn_status({"status": live_status.get("type")}) in {"active", "inprogress", "running", "started"}):
                    raise QueueConflictError("当前对话已有正在运行的回复，请刷新对话。")
            if self._local_engine(thread_id) is not None:
                if not payload or not payload.get("requestText", "").strip():
                    raise QueueConflictError("Claude 续接需要提供内容。")
                local = self._local_engine(thread_id)
                if (is_claude_thread_id(thread_id) or is_deepseek_thread_id(thread_id) or is_antigravity_thread_id(thread_id)) and isinstance(local, ClaudeCodeServer):
                    source_turn = interrupted_turn_id
                    if not source_turn:
                        source_turn = self.continuation_turn_id(thread_id, await self._read_thread(thread_id))
                    if source_turn:
                        original_policy = local.turn_web_tools(thread_id, source_turn)
                        if 'webTools' in payload and policy_snapshot(payload['webTools']) != original_policy:
                            raise QueueConflictError('续接回复的网页工具策略必须与中断的轮次一致。')
                        payload = {**payload, 'webTools': original_policy}
                turn_id = await self.send(thread_id, payload, False)
            else:
                # Codex accepts an empty input turn after interruption. It
                # continues from thread context without a synthetic user item.
                source_turn = interrupted_turn_id
                if not source_turn:
                    source_turn = self.continuation_turn_id(thread_id, await self._read_thread(thread_id))
                original = self.store.codex_web_policy(thread_id, source_turn) if source_turn else None
                if payload and 'webTools' in payload and policy_snapshot(payload['webTools']) != policy_snapshot(original):
                    raise QueueConflictError('续接回复的网页工具策略必须与中断的轮次一致。')
                result = await self.codex.start_turn(thread_id, "", allow_empty=True,
                                                     **({'web_tools': original} if original else {}))
                turn = result.get("turn")
                turn_id = turn.get("id") if isinstance(turn, dict) else None
            if not turn_id:
                raise RuntimeError("对话引擎未确认续接的回复轮次")
            if interrupted_turn_id:
                self._mark_continuation_handled(thread_id, interrupted_turn_id)
            self.store.set_barrier(thread_id, turn_id)
            self.store.set_paused(thread_id, False)
            self.store.set_block(thread_id, None)
            await self.changed(thread_id)
            return turn_id

    async def stop_thread(self, thread_id: str) -> None:
        """Cancel a pending continuation, interrupting a racing new turn first."""
        async with self._lock(thread_id):
            active_turn = await self._active_turn_id(thread_id)
            if active_turn:
                if self._local_engine(thread_id) is not None:
                    await self._local_engine(thread_id).interrupt(thread_id, active_turn)
                else:
                    await self.codex.interrupt(thread_id, active_turn)
            interrupted_turn_id = active_turn
            if not interrupted_turn_id:
                with suppress(CodexRuntimeError, ClaudeCodeError):
                    history = await self._read_thread(thread_id)
                    interrupted_turn_id = self.continuation_turn_id(thread_id, history)
            if interrupted_turn_id:
                self._mark_continuation_handled(thread_id, interrupted_turn_id)
            self.store.set_paused(thread_id, False)
            await self.changed(thread_id)

    def start(self) -> None:
        self._runner = asyncio.create_task(self._run())
        self._listener = asyncio.create_task(self._listen())

    async def close(self) -> None:
        self._closed = True
        self._wake.set()
        tasks = tuple(task for task in (self._runner, self._listener, *self._translation_tasks.values(), *self._advance_tasks.values()) if task is not None)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._translation_tasks.clear()
        self._advance_tasks.clear()

    async def _listen(self) -> None:
        events = await self.codex.subscribe()
        try:
            while True:
                event = await events.get()
                if event.get("type") == "notification" and event.get("method") == "turn/completed":
                    self._wake.set()
                elif event.get("type") == "connection" and event.get("connected"):
                    self._wake.set()
        finally:
            self.codex.unsubscribe(events)

    async def _run(self) -> None:
        while not self._closed:
            self._wake.clear()
            for thread_id in self.store.expire_stale_edits():
                await self.changed(thread_id)
            for thread_id in self.store.thread_ids():
                if thread_id.startswith('collaboration:'):
                    continue
                pending = self._advance_tasks.get(thread_id)
                if pending is None or pending.done():
                    # Each conversation keeps its own lock and FIFO. A slow
                    # history read or delivery must not stall other windows.
                    self._advance_tasks[thread_id] = asyncio.create_task(self._advance_thread(thread_id))
            try:
                timeout = 15.0
                scheduled_delay = self.store.next_scheduled_delay()
                if scheduled_delay is not None:
                    timeout = min(timeout, max(0.05, scheduled_delay))
                await asyncio.wait_for(self._wake.wait(), timeout=timeout)
            except asyncio.TimeoutError:
                pass

    async def _advance_thread(self, thread_id: str) -> None:
        try:
            self._schedule_pending_translations(thread_id)
            await self.advance(thread_id)
        except asyncio.CancelledError:
            raise
        except CodexRuntimeError as error:
            logger.debug("Queue waits for Codex thread %s: %s", thread_id, error)
        except Exception:
            logger.exception("Could not advance queued thread %s", thread_id)
        finally:
            if self._advance_tasks.get(thread_id) is asyncio.current_task():
                self._advance_tasks.pop(thread_id, None)

    async def advance(self, thread_id: str) -> None:
        async with self._lock(thread_id):
            queue = self.store.queue(thread_id)
            retry = self._web_retry_after.get(thread_id)
            if retry and queue and retry[0] == queue[0]['id'] and asyncio.get_running_loop().time() < retry[1]:
                return
            self._web_retry_after.pop(thread_id, None)
            is_claude = self._local_engine(thread_id) is not None
            if not queue or self.store.is_paused(thread_id) or queue[0].get("editing") or queue[0].get("sendAttempt") or (self.codex.handed_off and not is_claude):
                return
            if queue[0].get("translationStatus") in {"pending", "failed"}:
                return
            if reason := self._web_policy_block(thread_id, queue[0]):
                await self._block(thread_id, reason)
                return
            scheduled = _scheduled_datetime(queue[0])
            if scheduled is not None and scheduled > datetime.now(timezone.utc):
                return
            summary = await self._read_thread(thread_id, include_turns=False)
            if await self._active_turn_id(thread_id):
                return
            summary_status = summary.get("status")
            if isinstance(summary_status, dict) and summary_status.get("type") in {"active", "inProgress", "running", "started"}:
                return
            if not is_claude and isinstance(summary_status, dict) and summary_status.get("type") == "notLoaded":
                # A disk snapshot cannot prove that a queued turn finished.
                # Load it into the runtime before checking its final state.
                await self._resume_thread(thread_id)
                summary = await self._read_thread(thread_id, include_turns=False)
                if await self._active_turn_id(thread_id):
                    return
                summary_status = summary.get("status")
                if not isinstance(summary_status, dict) or summary_status.get("type") != "idle":
                    return
            # Recovery of an existing queue still checks the last turn and
            # barrier; an explicit new submission may release a stopped turn.
            thread = await self._read_thread(thread_id, tail_turns=1)
            turns = thread.get("turns") if isinstance(thread.get("turns"), list) else []
            latest = turns[-1] if turns and isinstance(turns[-1], dict) else None
            barrier = self.store.barrier(thread_id)
            if barrier:
                if not latest or latest.get("id") != barrier:
                    # Older barriers need their exact status, which may be
                    # outside the bounded latest-turn snapshot.
                    thread = await self._read_thread(thread_id)
                    turns = thread.get("turns") if isinstance(thread.get("turns"), list) else []
                    latest = turns[-1] if turns and isinstance(turns[-1], dict) else None
                waited = next((turn for turn in turns if isinstance(turn, dict) and turn.get("id") == barrier), None)
                if not waited:
                    await self._block(thread_id, "等待确认上一条回复，暂不自动发送")
                    return
                waited_status = _turn_status(waited)
                if waited_status not in {"completed", "complete", "success"}:
                    if waited_status not in {"inprogress", "running", "started"}:
                        await self._block(thread_id, "上一条回复未正常完成，请手动检查后点击立即发送")
                    return
                self.store.clear_barrier(thread_id)
            if latest and _turn_status(latest) not in {"completed", "complete", "success"}:
                if _turn_status(latest) not in {"inprogress", "running", "started"}:
                    await self._block(thread_id, "上一条回复未正常完成，请手动检查后点击立即发送")
                return
            if not latest and isinstance(thread.get("status"), dict):
                status = thread["status"].get("type")
                if status not in {None, "idle", "notLoaded"}:
                    return
            if await self._active_turn_id(thread_id):
                return
            await self._block(thread_id, None)
            # Resume before claiming. A failed resume cannot create a delivery
            # ambiguity and leaves the item safely pending.
            if not isinstance(summary_status, dict) or summary_status.get("type") != "idle":
                await self._resume_thread(thread_id)
            payload = self.store.claim(thread_id, queue[0]["id"])
            if not payload:
                return
            await self.changed(thread_id)
            await self._send_claimed(thread_id, payload, new_turn=True)

    async def _send_claimed(
        self, thread_id: str, payload: dict[str, Any], *, new_turn: bool, previous_turn_id: str | None = None,
    ) -> bool:
        try:
            turn_id = await self.send(thread_id, payload, not new_turn)
            if not turn_id:
                raise RuntimeError("对话引擎未确认消息所属的回复轮次")
        except CodexWebToolsUnavailable:
            # Only this preflight failure proves turn/start was never sent.
            # Manual send can retry immediately, automatic delivery waits one poll.
            self.store.release_unsent(thread_id, payload['id'])
            self.store.set_block(thread_id, 'Codex 共享网页工具暂不可用，消息将自动重试。')
            self._web_retry_after[thread_id] = (payload['id'], asyncio.get_running_loop().time() + 15)
            await self.changed(thread_id)
            return False
        except asyncio.CancelledError:
            self.store.unverified(payload["id"])
            await self.changed(thread_id)
            raise
        except Exception:
            logger.exception("Queued message %s delivery is unverified", payload["id"])
            self.store.unverified(payload["id"])
            await self.changed(thread_id)
            return False
        self.store.delivered(
            thread_id, payload["id"], turn_id,
            new_turn=new_turn or bool(previous_turn_id and turn_id != previous_turn_id),
        )
        self._web_retry_after.pop(thread_id, None)
        self.store.set_block(thread_id, None)
        await self.changed(thread_id)
        return True

    async def send_now(self, thread_id: str, message_id: str, *, allow_steer: bool = True, require_head: bool = False) -> bool:
        async with self._lock(thread_id):
            return await self._send_now(thread_id, message_id, allow_steer=allow_steer, require_head=require_head)

    async def submit(self, thread_id: str, payload: dict[str, Any]) -> bool:
        # Enqueue and decide under the same lock: the background worker must
        # not claim a new submission while this request is checking idle state.
        async with self._lock(thread_id):
            self.store.enqueue(thread_id, payload, submitting=True)
            try:
                scheduled = _scheduled_datetime(payload)
                if scheduled is not None and scheduled > datetime.now(timezone.utc):
                    return False
                if self.store.is_paused(thread_id):
                    is_claude = self._local_engine(thread_id) is not None
                    if not is_claude or await self._active_turn_id(thread_id):
                        return False
                    # A stopped Claude turn is no longer active. Treat a new
                    # user prompt as an explicit fresh-send intent instead of
                    # leaving it stuck behind the previous pause marker.
                    self.store.set_paused(thread_id, False)
                if self.codex.handed_off and not (self._local_engine(thread_id) is not None):
                    return False
                return await self._send_now(thread_id, payload["id"], allow_steer=False, require_head=True)
            except CodexRuntimeError:
                await self._block(thread_id, "暂时无法确认 Codex 状态，连接恢复后自动发送")
                return False
            finally:
                self.store.finish_submission(thread_id, payload["id"])
                await self.changed(thread_id)

    async def _send_now(self, thread_id: str, message_id: str, *, allow_steer: bool, require_head: bool) -> bool:
        if self.store.was_delivered(thread_id, message_id):
            return True
        queue = self.store.queue(thread_id)
        candidate = next((item for item in queue if item["id"] == message_id), None)
        if require_head and (not queue or queue[0]["id"] != message_id):
            return False
        if not candidate or candidate.get("editing") or candidate.get("sendAttempt"):
            if require_head:
                return False
            raise QueueConflictError("这条排队消息正在编辑、发送或等待核对。")
        if candidate.get("translationStatus") in {"pending", "failed"}:
            if require_head:
                return False
            raise QueueConflictError("这条消息尚未完成翻译，暂时不能发送。")
        if reason := self._web_policy_block(thread_id, candidate):
            await self._block(thread_id, reason)
            return False

        # Do not load a whole long conversation just to ask whether it is busy.
        # read_thread also reconciles a cached active ID against this snapshot.
        is_claude = self._local_engine(thread_id) is not None
        thread = await self._read_thread(thread_id, include_turns=False)
        status = thread.get("status")
        status_type = status.get("type") if isinstance(status, dict) else None
        if status_type == "notLoaded":
            # A notLoaded summary is not an idle verdict. Resume once to ask
            # the local App Server for the real turn state before queueing.
            await self._resume_thread(thread_id)
            thread = await self._read_thread(thread_id, include_turns=False)
            status = thread.get("status")
            status_type = status.get("type") if isinstance(status, dict) else None
        active_turn = await self._active_turn_id(thread_id)
        busy = status_type in {"active", "inProgress", "running", "started"}
        if busy and not active_turn and not is_claude:
            active_turn = await self.codex.recover_active_turn_id(thread_id)
        if not active_turn and status_type not in {"idle", "notLoaded"}:
            # Older App Server versions may omit the summary status. Fall back
            # conservatively rather than treating an unknown status as idle.
            if not busy:
                thread = await self._read_thread(thread_id, tail_turns=1)
                status = thread.get("status")
                status_type = status.get("type") if isinstance(status, dict) else None
                turns = thread.get("turns") if isinstance(thread.get("turns"), list) else []
                latest = turns[-1] if turns and isinstance(turns[-1], dict) else None
                busy = status_type in {"active", "inProgress", "running", "started"} or bool(
                    latest and _turn_status(latest) in {"inprogress", "running", "started"}
                )
                active_turn = await self._active_turn_id(thread_id)
                if not busy and not active_turn and (
                    (latest is not None and _turn_status(latest) not in {"completed", "complete", "success", "interrupted", "failed"})
                    or (latest is None and status_type not in {None, "idle", "notLoaded"})
                ):
                    await self._block(thread_id, "等待确认 Codex 的回复状态，暂不自动发送")
                    return False
        # Claude queues explicit sends while busy; Harness can steer its active turn.
        if (active_turn or busy) and (not allow_steer or is_claude_thread_id(thread_id) or is_antigravity_thread_id(thread_id)):
            return False
        if (active_turn and is_deepseek_thread_id(thread_id) and isinstance(self.deepseek, ClaudeCodeServer)
                and policy_snapshot(candidate.get('webTools')) != self.deepseek.turn_web_tools(thread_id, active_turn)):
            # A queued snapshot must never change an active native grant.
            return False
        if (active_turn and self._local_engine(thread_id) is None and
                policy_snapshot(candidate.get('webTools')) != policy_snapshot(self.store.codex_web_policy(thread_id, active_turn))):
            return False
        if busy and not active_turn:
            await self._block(thread_id, "正在确认当前回复，暂时无法立即发送；确认后可重试")
            return False
        if not active_turn and status_type != "idle":
            await self._resume_thread(thread_id)
        payload = self.store.claim(thread_id, message_id)
        if not payload:
            raise QueueConflictError("这条排队消息正在编辑、发送或等待核对。")
        self.store.set_paused(thread_id, False)
        await self.changed(thread_id)
        if not active_turn:
            self.store.clear_barrier(thread_id)
        self.store.set_block(thread_id, None)
        return await self._send_claimed(
            thread_id, payload, new_turn=not bool(active_turn), previous_turn_id=active_turn,
        )

    def _schedule_pending_translations(self, thread_id: str) -> None:
        if self.translate is None:
            return
        for payload in self.store.queue(thread_id):
            translation = payload.get("translation")
            if (payload.get("translationStatus") != "pending" or payload.get("editing")
                    or payload.get("sendAttempt") or not isinstance(translation, dict)):
                continue
            key = (thread_id, payload["id"])
            task = self._translation_tasks.get(key)
            if task is not None and not task.done():
                continue
            task = asyncio.create_task(self._translate_queued_message(thread_id, payload, translation))
            self._translation_tasks[key] = task

    async def _translate_queued_message(
        self, thread_id: str, payload: dict[str, Any], translation: dict[str, Any],
    ) -> None:
        key = (thread_id, payload["id"])
        source_text = payload.get("text")
        translated_text: str | None = None
        error: str | None = None
        try:
            if not isinstance(source_text, str) or not source_text.strip():
                raise ValueError("排队消息没有可翻译的中文内容。")
            translated_text = await self.translate(
                translation["provider"], "zh", "en", translation["style"], source_text,
                translation.get("profileId"),
            ) if self.translate is not None else None
            if not translated_text or not translated_text.strip():
                raise ValueError("翻译服务没有返回译文。")
        except asyncio.CancelledError:
            raise
        except Exception as reason:
            error = str(reason) or "翻译失败，请重试。"
            logger.warning("Background translation failed for queued message %s (%s)", payload["id"], type(reason).__name__)
        try:
            async with self._lock(thread_id):
                changed = self.store.resolve_translation(
                    thread_id, payload["id"], source_text if isinstance(source_text, str) else "", translation,
                    translated_text=translated_text if error is None else None,
                    error=error,
                )
                if changed:
                    await self.changed(thread_id)
        finally:
            if self._translation_tasks.get(key) is asyncio.current_task():
                self._translation_tasks.pop(key, None)

    async def retry_translation(self, thread_id: str, message_id: str) -> list[dict[str, Any]]:
        async with self._lock(thread_id):
            self.store.retry_translation(thread_id, message_id)
            await self.changed(thread_id)
            return self.store.queue(thread_id)
