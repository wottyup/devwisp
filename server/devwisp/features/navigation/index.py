"""Bounded, incremental message indexing in a module-owned SQLite database.

Writers consume authoritative history pages; search never scans CLI files or
downloads a conversation. A staged snapshot becomes visible atomically.
"""
from __future__ import annotations

import base64
from contextlib import contextmanager
from dataclasses import asdict, dataclass
import hashlib
import hmac
import json
from pathlib import Path
import secrets
import sqlite3
import threading
import time
import unicodedata
from typing import Iterable


class IndexErrorBase(Exception):
    status = 400


class IndexConflict(IndexErrorBase):
    status = 409


class SourceUnavailable(IndexErrorBase):
    status = 404


class QueryCancelled(IndexErrorBase):
    status = 499


class QueryTimeout(IndexErrorBase):
    status = 504


@dataclass(frozen=True)
class Source:
    machine_id: str
    source_id: str
    thread_id: str
    branch_id: str | None = None

    def key(self) -> str:
        if any(not isinstance(value, str) or not value.strip() or len(value) > 512
               for value in (self.machine_id, self.source_id, self.thread_id)):
            raise ValueError("A real machine, source and thread identity is required")
        if self.branch_id is not None and (not isinstance(self.branch_id, str) or not self.branch_id or len(self.branch_id) > 512):
            raise ValueError("Invalid branch identity")
        return json.dumps(asdict(self), sort_keys=True, ensure_ascii=False, separators=(",", ":"))


@dataclass(frozen=True)
class Access:
    machine_id: str
    # None means all projects granted by the existing application authorization.
    projects: tuple[str, ...] | None = None


@dataclass(frozen=True)
class Message:
    message_id: str
    turn_id: str | None
    role: str
    original: str
    translation: str | None = None
    ordinal: int = 0

    def revision(self) -> str:
        return hashlib.sha256(json.dumps(asdict(self), ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def normalize(value: str) -> str:
    return unicodedata.normalize("NFKC", value).lower()


class MessageIndex:
    MAX_BATCH = 128
    MAX_BATCH_CHARS = 2_000_000
    MAX_MESSAGE_CHARS = 1_000_000

    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._connection() as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                INSERT OR IGNORE INTO settings VALUES ('revision', '0');
                CREATE TABLE IF NOT EXISTS machines (id TEXT PRIMARY KEY, catalog_complete INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE IF NOT EXISTS sources (
                    key TEXT PRIMARY KEY, machine_id TEXT NOT NULL, source_id TEXT NOT NULL,
                    thread_id TEXT NOT NULL, branch_id TEXT, cwd TEXT, title TEXT NOT NULL,
                    kind TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
                    state TEXT NOT NULL DEFAULT 'pending', active TEXT, snapshot TEXT,
                    source_revision TEXT, snapshot_revision TEXT, expected_count INTEGER
                );
                CREATE INDEX IF NOT EXISTS source_scope ON sources(machine_id, cwd);
                CREATE TABLE IF NOT EXISTS messages (
                    id INTEGER PRIMARY KEY, source_key TEXT NOT NULL, generation TEXT NOT NULL,
                    message_id TEXT NOT NULL, turn_id TEXT, role TEXT NOT NULL,
                    variant TEXT NOT NULL, body TEXT NOT NULL, normalized TEXT NOT NULL,
                    revision TEXT NOT NULL, ordinal INTEGER NOT NULL,
                    UNIQUE(source_key, generation, message_id, variant)
                );
                CREATE INDEX IF NOT EXISTS message_source ON messages(source_key, generation, message_id);
                CREATE VIRTUAL TABLE IF NOT EXISTS message_fts USING fts5(normalized, content='messages', content_rowid='id', tokenize='trigram');
                CREATE TRIGGER IF NOT EXISTS message_insert AFTER INSERT ON messages BEGIN
                    INSERT INTO message_fts(rowid, normalized) VALUES (new.id, new.normalized);
                END;
                CREATE TRIGGER IF NOT EXISTS message_delete AFTER DELETE ON messages BEGIN
                    INSERT INTO message_fts(message_fts, rowid, normalized) VALUES ('delete', old.id, old.normalized);
                END;
                CREATE TRIGGER IF NOT EXISTS message_update AFTER UPDATE ON messages BEGIN
                    INSERT INTO message_fts(message_fts, rowid, normalized) VALUES ('delete', old.id, old.normalized);
                    INSERT INTO message_fts(rowid, normalized) VALUES (new.id, new.normalized);
                END;
                CREATE TABLE IF NOT EXISTS pages (token TEXT NOT NULL, page INTEGER NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(token, page));
            """)
            db.execute("INSERT OR IGNORE INTO settings VALUES ('cursor_secret', ?)", (secrets.token_hex(32),))

    @contextmanager
    def _connection(self):
        db = sqlite3.connect(self.path, timeout=1)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def _bump(db):
        db.execute("UPDATE settings SET value=CAST(value AS INTEGER)+1 WHERE key='revision'")

    @staticmethod
    def _source(db, source: Source):
        row = db.execute("SELECT * FROM sources WHERE key=?", (source.key(),)).fetchone()
        if row is None:
            raise SourceUnavailable("Source is no longer available")
        return row

    def declare(self, source: Source, *, cwd: str | None, title: str, kind: str = "native") -> int:
        if kind not in ("native", "archive") or len(title) > 4096 or cwd is not None and len(cwd) > 4096:
            raise ValueError("Invalid source metadata")
        with self._connection() as db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("INSERT OR IGNORE INTO machines(id) VALUES (?)", (source.machine_id,))
            existing = db.execute("SELECT * FROM sources WHERE key=?", (source.key(),)).fetchone()
            if existing:
                if (existing["cwd"], existing["title"], existing["kind"]) != (cwd, title, kind):
                    # A project/kind change invalidates active content and pages.
                    # Never publish an old scan under a new authorization scope.
                    if (existing["cwd"], existing["kind"]) != (cwd, kind):
                        db.execute("DELETE FROM messages WHERE source_key=?", (source.key(),))
                        db.execute("DELETE FROM pages WHERE token=?", (existing["snapshot"],))
                        db.execute("UPDATE sources SET active=NULL,snapshot=NULL,source_revision=NULL,snapshot_revision=NULL,expected_count=NULL,state='pending' WHERE key=?", (source.key(),))
                    db.execute("UPDATE sources SET cwd=?, title=?, kind=?, version=version+1 WHERE key=?", (cwd, title, kind, source.key()))
                    self._bump(db)
            else:
                db.execute("INSERT INTO sources(key,machine_id,source_id,thread_id,branch_id,cwd,title,kind) VALUES (?,?,?,?,?,?,?,?)",
                           (source.key(), source.machine_id, source.source_id, source.thread_id, source.branch_id, cwd, title, kind))
                self._bump(db)
            return self._source(db, source)["version"]

    def set_catalog_complete(self, machine_id: str, complete: bool):
        with self._connection() as db:
            db.execute("INSERT INTO machines VALUES (?,?) ON CONFLICT(id) DO UPDATE SET catalog_complete=excluded.catalog_complete", (machine_id, int(complete)))
            self._bump(db)

    def begin(self, source: Source, source_revision: str, *, expected_version: int, expected_count: int | None = None) -> str:
        if not source_revision or len(source_revision) > 512 or expected_count is not None and expected_count < 0:
            raise ValueError("Invalid source revision or message count")
        with self._connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._source(db, source)
            if row["version"] != expected_version or row["snapshot"]:
                raise IndexConflict("Source changed or already has a staged snapshot")
            token = secrets.token_urlsafe(24)
            db.execute("UPDATE sources SET snapshot=?,snapshot_revision=?,expected_count=?,state='indexing',version=version+1 WHERE key=?",
                       (token, source_revision, expected_count, source.key()))
            self._bump(db)
            return token

    @classmethod
    def _batch(cls, messages: Iterable[Message]) -> list[Message]:
        result, size, identities = [], 0, {}
        for message in messages:
            if len(result) >= cls.MAX_BATCH:
                raise ValueError("History pages are limited to 128 messages")
            if (not message.message_id or len(message.message_id) > 512 or message.role not in ("user", "assistant")
                    or message.turn_id is not None and (not message.turn_id or len(message.turn_id) > 512)
                    or message.ordinal < 0):
                raise ValueError("Stable message and turn identities are required")
            length = len(message.original) + len(message.translation or "")
            size += length
            if length > cls.MAX_MESSAGE_CHARS or size > cls.MAX_BATCH_CHARS:
                raise ValueError("History page exceeds the text limit; content was not truncated")
            if message.message_id in identities and identities[message.message_id] != message.revision():
                raise IndexConflict("A message changed within the same history page")
            identities[message.message_id] = message.revision()
            result.append(message)
        return result

    @staticmethod
    def _write(db, key: str, generation: str, messages: list[Message]):
        for message in messages:
            for variant, text in (("original", message.original), ("translation", message.translation)):
                if text is None:
                    continue
                db.execute("""INSERT INTO messages(source_key,generation,message_id,turn_id,role,variant,body,normalized,revision,ordinal)
                    VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source_key,generation,message_id,variant) DO UPDATE SET
                    turn_id=excluded.turn_id,role=excluded.role,body=excluded.body,normalized=excluded.normalized,revision=excluded.revision,ordinal=excluded.ordinal""",
                    (key, generation, message.message_id, message.turn_id, message.role, variant, text, normalize(text), message.revision(), message.ordinal))

    def append(self, token: str, page: int, messages: Iterable[Message]):
        batch = self._batch(messages)
        if page < 0:
            raise ValueError("Invalid page number")
        digest = hashlib.sha256(json.dumps([asdict(message) for message in batch], ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        with self._connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM sources WHERE snapshot=?", (token,)).fetchone()
            if row is None:
                raise IndexConflict("Snapshot was cancelled, deleted or superseded")
            previous = db.execute("SELECT digest FROM pages WHERE token=? AND page=?", (token, page)).fetchone()
            if previous:
                if previous[0] != digest:
                    raise IndexConflict("A replayed page has different content")
                return
            for message in batch:
                existing = db.execute("SELECT revision FROM messages WHERE source_key=? AND generation=? AND message_id=? LIMIT 1", (row["key"], token, message.message_id)).fetchone()
                if existing and existing[0] != message.revision():
                    raise IndexConflict("A message changed within the same source snapshot")
            self._write(db, row["key"], token, batch)
            db.execute("INSERT INTO pages VALUES (?,?,?)", (token, page, digest))

    def finish(self, token: str, *, last_page: int) -> int:
        with self._connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM sources WHERE snapshot=?", (token,)).fetchone()
            if row is None:
                raise IndexConflict("Snapshot is no longer current")
            pages = db.execute("SELECT COUNT(*),MIN(page),MAX(page) FROM pages WHERE token=?", (token,)).fetchone()
            count = db.execute("SELECT COUNT(DISTINCT message_id) FROM messages WHERE source_key=? AND generation=?", (row["key"], token)).fetchone()[0]
            if (last_page < 0 or tuple(pages) != (last_page + 1, 0, last_page)
                    or row["expected_count"] is not None and count != row["expected_count"]):
                raise IndexConflict("Snapshot is incomplete")
            db.execute("DELETE FROM messages WHERE source_key=? AND generation<>?", (row["key"], token))
            db.execute("UPDATE sources SET active=?,snapshot=NULL,source_revision=snapshot_revision,snapshot_revision=NULL,expected_count=NULL,state='ready',version=version+1 WHERE key=?", (token, row["key"]))
            db.execute("DELETE FROM pages WHERE token=?", (token,))
            self._bump(db)
            return row["version"] + 1

    def mark_stale(self, source: Source):
        with self._connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._source(db, source)
            if row["snapshot"]:
                db.execute("DELETE FROM messages WHERE source_key=? AND generation=?", (row["key"], row["snapshot"]))
                db.execute("DELETE FROM pages WHERE token=?", (row["snapshot"],))
            db.execute("UPDATE sources SET snapshot=NULL,snapshot_revision=NULL,state='stale',version=version+1 WHERE key=?", (row["key"],))
            self._bump(db)

    def invalidate(self, machine_id: str, *, thread_id: str | None = None,
                   deleted: bool = False, catalog_changed: bool = False):
        """Apply a history notification in one transaction, without rewriting stale rows."""
        if deleted and not thread_id:
            raise ValueError("A deleted thread identity is required")
        with self._connection() as db:
            db.execute("BEGIN IMMEDIATE")
            changed = False
            if catalog_changed:
                changed = bool(db.execute(
                    "UPDATE machines SET catalog_complete=0 WHERE id=? AND catalog_complete!=0",
                    (machine_id,),
                ).rowcount)
            scope, params = "machine_id=?", [machine_id]
            if thread_id is not None:
                scope += " AND thread_id=?"
                params.append(thread_id)
            if not deleted:
                scope += " AND (state!='stale' OR snapshot IS NOT NULL)"
            rows = db.execute("SELECT key,snapshot FROM sources WHERE " + scope, params).fetchall()
            for row in rows:
                if deleted:
                    db.execute("DELETE FROM messages WHERE source_key=?", (row['key'],))
                elif row['snapshot']:
                    db.execute("DELETE FROM messages WHERE source_key=? AND generation=?", (row['key'], row['snapshot']))
                if row['snapshot']:
                    db.execute("DELETE FROM pages WHERE token=?", (row['snapshot'],))
            if rows:
                if deleted:
                    db.execute("DELETE FROM sources WHERE " + scope, params)
                else:
                    db.execute("UPDATE sources SET snapshot=NULL,snapshot_revision=NULL,expected_count=NULL,"
                               "state='stale',version=version+1 WHERE " + scope, params)
            if changed or rows:
                self._bump(db)

    def remove(self, source: Source):
        with self._connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._source(db, source)
            db.execute("DELETE FROM messages WHERE source_key=?", (row["key"],))
            db.execute("DELETE FROM pages WHERE token=?", (row["snapshot"],))
            db.execute("DELETE FROM sources WHERE key=?", (row["key"],))
            self._bump(db)

    def delta(self, source: Source, source_revision: str, *, expected_version: int, upserts: Iterable[Message] = (), deleted: Iterable[str] = ()) -> int:
        batch, removed = self._batch(upserts), list(deleted)
        if not source_revision or len(source_revision) > 512 or len(removed) > self.MAX_BATCH or any(not isinstance(value, str) or not value or len(value) > 512 for value in removed):
            raise ValueError("Invalid delta")
        with self._connection() as db:
            db.execute("BEGIN IMMEDIATE")
            row = self._source(db, source)
            if row["version"] != expected_version or row["snapshot"] or row["state"] != "ready":
                raise IndexConflict("Refresh the source before applying this delta")
            for message_id in set(removed) | {message.message_id for message in batch}:
                db.execute("DELETE FROM messages WHERE source_key=? AND generation=? AND message_id=?", (row["key"], row["active"], message_id))
            self._write(db, row["key"], row["active"], batch)
            db.execute("UPDATE sources SET source_revision=?,version=version+1 WHERE key=?", (source_revision, row["key"]))
            self._bump(db)
            return row["version"] + 1

    @staticmethod
    def _scope(access: Access, project: str, cwd: str | None):
        if not access.machine_id or project not in ("current", "all") or project == "current" and not cwd:
            raise ValueError("Select an actual machine and project")
        sql, params = "s.machine_id=?", [access.machine_id]
        if project == "current":
            sql += " AND s.cwd=?"
            params.append(cwd)
        if access.projects is not None:
            sql += " AND s.cwd IN (" + ",".join("?" for _ in access.projects) + ")"
            params.extend(access.projects)
        return sql, params

    @staticmethod
    def _coverage(db, access: Access, scope: str, params: list):
        rows = db.execute("SELECT state,COUNT(*) n FROM sources s WHERE " + scope + " GROUP BY state", params).fetchall()
        counts = {row["state"]: row["n"] for row in rows}
        machine = db.execute("SELECT catalog_complete FROM machines WHERE id=?", (access.machine_id,)).fetchone()
        catalog = bool(machine and machine[0])
        total, ready = sum(counts.values()), counts.get("ready", 0)
        state = "unconfigured" if not machine else "complete" if catalog and ready == total else "indexing" if counts.get("indexing") else "partial"
        return {"machineId": access.machine_id, "state": state, "catalogComplete": catalog, "totalSources": total, "readySources": ready}

    @staticmethod
    def _cursor(db, payload: dict) -> str:
        body = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
        secret = bytes.fromhex(db.execute("SELECT value FROM settings WHERE key='cursor_secret'").fetchone()[0])
        return base64.urlsafe_b64encode(body + hmac.digest(secret, body, "sha256")).decode().rstrip("=")

    @classmethod
    def _read_cursor(cls, db, value: str) -> dict:
        try:
            if len(value) > 4096:
                raise ValueError()
            raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
            body, signature = raw[:-32], raw[-32:]
            result = json.loads(body)
            if not isinstance(result, dict) or not hmac.compare_digest(cls._cursor(db, result), value):
                raise ValueError()
            return result
        except (ValueError, TypeError, UnicodeError):
            raise ValueError("Invalid search cursor") from None

    @staticmethod
    def _snippet(body: str, query: str, check=lambda: None) -> str:
        # Normalize one row at a time inside SQLite's UDF. Never fetch complete
        # message bodies for an entire result page into Python or the browser.
        check()
        found = normalize(body).find(query)
        original, folded = 0, 0
        if found >= 0:
            for original, char in enumerate(body):
                if original % 4096 == 0:
                    check()
                folded += len(normalize(char))
                if folded > found:
                    break
        start = max(0, original - 60)
        end = min(len(body), start + max(240, len(query) + 120))
        check()
        return ("…" if start else "") + body[start:end] + ("…" if end < len(body) else "")

    def search(self, access: Access, query: str, *, project: str = "current", cwd: str | None = None, limit: int = 20, cursor: str | None = None,
               cancelled: threading.Event | None = None, timeout: float = 2.0) -> dict:
        term = normalize(query).strip()
        if not term or len(term) > 500 or not 1 <= limit <= 50 or "\x00" in term:
            raise ValueError("Search needs 1–500 characters and a page size of 1–50")
        scope, params = self._scope(access, project, cwd)
        cancelled = cancelled or threading.Event()
        deadline = time.monotonic() + timeout
        if cancelled.is_set():
            raise QueryCancelled("Search was cancelled")
        with self._connection() as db:
            db.execute("BEGIN")
            db.set_progress_handler(lambda: int(cancelled.is_set() or time.monotonic() >= deadline), 1000)
            def check():
                if cancelled.is_set():
                    raise QueryCancelled("Search was cancelled")
                if time.monotonic() >= deadline:
                    raise QueryTimeout("Search exceeded its time budget; narrow the query")
            db.create_function("message_snippet", 2, lambda body, term: self._snippet(body, term, check))
            try:
                revision = int(db.execute("SELECT value FROM settings WHERE key='revision'").fetchone()[0])
                fingerprint = hashlib.sha256(json.dumps([access.machine_id, access.projects, project, cwd, term], ensure_ascii=False).encode()).hexdigest()
                before = 2**63 - 1
                if cursor:
                    payload = self._read_cursor(db, cursor)
                    if payload.get("query") != fingerprint or payload.get("revision") != revision:
                        raise IndexConflict("Search index or scope changed; start this query again")
                    before = payload.get("before")
                    if not isinstance(before, int) or before < 1:
                        raise ValueError("Invalid search cursor")
                # FTS5 trigrams accelerate substrings of >=3 characters. Short
                # Chinese terms use the same bounded query with exact instr().
                fts = " AND m.id IN (SELECT rowid FROM message_fts WHERE message_fts MATCH ?)" if len(term) >= 3 else ""
                args = [*params, before, term]
                if fts:
                    args.append('"' + term.replace('"', '""') + '"')
                rows = db.execute("SELECT m.id,m.message_id,m.turn_id,m.role,m.variant,m.revision,message_snippet(m.body,?) snippet,"
                    "s.machine_id,s.source_id,s.thread_id,s.branch_id,s.cwd,s.title,s.kind,s.state,s.source_revision "
                    "FROM messages m JOIN sources s ON s.key=m.source_key AND s.active=m.generation WHERE " + scope
                    + " AND m.id<? AND instr(m.normalized,?)>0" + fts + " ORDER BY m.id DESC LIMIT ?", [term, *args, limit + 1]).fetchall()
                coverage = self._coverage(db, access, scope, params)
                hits = [self._hit(row, term) for row in rows[:limit]]
                next_cursor = self._cursor(db, {"revision": revision, "query": fingerprint, "before": rows[limit - 1]["id"]}) if len(rows) > limit else None
                return {"hits": hits, "nextCursor": next_cursor, "indexRevision": revision, "coverage": coverage}
            except sqlite3.OperationalError as error:
                check()
                if "interrupted" not in str(error):
                    raise
                if cancelled.is_set():
                    raise QueryCancelled("Search was cancelled") from None
                raise QueryTimeout("Search exceeded its time budget; narrow the query") from None
            finally:
                db.set_progress_handler(None, 0)

    @classmethod
    def _hit(cls, row, term: str):
        return {"source": {"machineId": row["machine_id"], "sourceId": row["source_id"], "threadId": row["thread_id"], "branchId": row["branch_id"], "kind": row["kind"]},
                "messageId": row["message_id"], "turnId": row["turn_id"], "revision": row["revision"], "sourceRevision": row["source_revision"],
                "variant": row["variant"], "role": row["role"], "cwd": row["cwd"], "title": row["title"], "stale": row["state"] != "ready",
                **({"snippet": row["snippet"]} if "snippet" in row.keys() else {})}

    def locate(self, access: Access, source: Source, message_id: str, revision: str, variant: str = "original") -> dict:
        if source.machine_id != access.machine_id or variant not in ("original", "translation"):
            raise SourceUnavailable("Source is no longer available")
        with self._connection() as db:
            row = db.execute("SELECT m.message_id,m.turn_id,m.role,m.variant,m.revision,s.machine_id,s.source_id,s.thread_id,s.branch_id,s.cwd,s.title,s.kind,s.state,s.source_revision "
                "FROM messages m JOIN sources s ON s.key=m.source_key AND s.active=m.generation WHERE s.key=? AND m.message_id=? AND m.variant=?",
                (source.key(), message_id, variant)).fetchone()
            if row is None or access.projects is not None and row["cwd"] not in access.projects:
                raise SourceUnavailable("Message was deleted or is not accessible")
            if row["revision"] != revision or row["state"] != "ready":
                raise IndexConflict("The source changed; refresh before opening this message")
            hit = self._hit(row, "")
            hit.pop("snippet", None)
            return hit
