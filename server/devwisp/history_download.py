"""Short-lived, bounded snapshots for retrying interrupted history downloads."""

from __future__ import annotations

import asyncio
import gzip
import json
import secrets
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any


CHUNK_BYTES = 128 * 1024
MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024
MAX_JSON_BYTES = 128 * 1024 * 1024


def encode_history(payload: dict[str, Any]) -> tuple[bytes, int]:
    raw = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")
    if len(raw) > MAX_JSON_BYTES:
        raise ValueError("对话历史过大，无法分段恢复。")
    body = gzip.compress(raw, compresslevel=5, mtime=0)
    if len(body) > MAX_DOWNLOAD_BYTES:
        raise ValueError("对话历史过大，无法分段恢复。")
    return body, len(raw)


@dataclass
class HistoryDownload:
    thread_id: str
    body: bytes
    expires_at: float


class HistoryDownloads:
    def __init__(self, *, max_bytes: int = MAX_DOWNLOAD_BYTES, max_entries: int = 8, ttl: float = 300) -> None:
        self.max_bytes = max_bytes
        self.max_entries = max_entries
        self.ttl = ttl
        self.entries: OrderedDict[str, HistoryDownload] = OrderedDict()

    def _expire(self) -> None:
        now = time.monotonic()
        for key, entry in list(self.entries.items()):
            if entry.expires_at <= now:
                del self.entries[key]

    async def create(self, thread_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        body, decoded_bytes = await asyncio.to_thread(encode_history, payload)
        if len(body) > self.max_bytes:
            raise ValueError("对话历史过大，无法分段恢复。")
        self._expire()
        while self.entries and (len(self.entries) >= self.max_entries
                                or sum(len(entry.body) for entry in self.entries.values()) + len(body) > self.max_bytes):
            self.entries.popitem(last=False)
        download_id = secrets.token_hex(16)
        self.entries[download_id] = HistoryDownload(thread_id, body, time.monotonic() + self.ttl)
        return {"downloadId": download_id, "threadId": thread_id, "encoding": "gzip",
                "totalBytes": len(body), "decodedBytes": decoded_bytes, "chunkBytes": CHUNK_BYTES}

    def chunk(self, thread_id: str, download_id: str, offset: int) -> tuple[bytes, int]:
        self._expire()
        entry = self.entries.get(download_id)
        if entry is None or entry.thread_id != thread_id:
            raise KeyError(download_id)
        if offset < 0 or offset >= len(entry.body) or offset % CHUNK_BYTES:
            raise ValueError("无效的对话历史片段位置。")
        self.entries.move_to_end(download_id)
        return entry.body[offset:offset + CHUNK_BYTES], len(entry.body)
