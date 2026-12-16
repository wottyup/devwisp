"""Runnable protocol example. Declares only example.echo; performs no business writes.

PYTHONPATH=server .venv/bin/python -m uvicorn examples.external_agent:application --factory --host 127.0.0.1 --port 3012
Set DEVWISP_EXAMPLE_AGENT_TOKEN and optionally DEVWISP_EXAMPLE_AGENT_DB first.
"""
from __future__ import annotations

import asyncio
import hmac
import json
import os
import sqlite3
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

from fastapi import Depends, FastAPI, Response
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict

from devwisp.features.agent_providers.routes import TaskInput
from devwisp.features.agent_providers.service import AgentError, PROTOCOL, TERMINAL, encode, fingerprint, now
from devwisp.features.agent_providers.protocol import EventPage, Manifest, TaskSnapshot


class Cancel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requestId: UUID
    expectedRevision: int | None = None
    reason: str = ""


def create_example(database, token):
    if not token:
        raise ValueError("DEVWISP_EXAMPLE_AGENT_TOKEN is required")
    path = Path(database)
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, isolation_level=None, check_same_thread=False)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, fingerprint TEXT, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events (task_id TEXT, sequence INTEGER, data TEXT, PRIMARY KEY(task_id,sequence));
        CREATE TABLE IF NOT EXISTS commands (id TEXT PRIMARY KEY, task_id TEXT, fingerprint TEXT);
    """)
    os.chmod(path, 0o600)
    workers = {}

    def read(task_id):
        row = db.execute("SELECT data FROM tasks WHERE id=?", (task_id,)).fetchone()
        if not row:
            raise AgentError(404, "task_missing", "Task not found")
        return json.loads(row[0])

    def save(snapshot, digest=None, command=None):
        task_id = snapshot["taskId"]
        sequence = db.execute("SELECT COALESCE(MAX(sequence),0)+1 FROM events WHERE task_id=?", (task_id,)).fetchone()[0]
        snapshot.update(updatedAt=now(), lastHeartbeatAt=now(), lastEventCursor=str(sequence))
        event = {"eventId": str(sequence), "sequence": sequence, "time": now(), "type": "task.state_changed", "data": {"state": snapshot["state"]}}
        # Explicit transaction: this example connection uses autocommit.
        db.execute("BEGIN IMMEDIATE")
        try:
            db.execute("INSERT INTO tasks VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
                       (task_id, digest, encode(snapshot)))
            db.execute("INSERT INTO events VALUES (?,?,?)", (task_id, sequence, encode(event)))
            if command:
                db.execute("INSERT INTO commands VALUES (?,?,?)", command)
            db.commit()
        except BaseException:
            db.rollback()
            raise
        return snapshot

    async def execute(task_id, payload):
        try:
            snapshot = read(task_id)
            if snapshot["state"] in TERMINAL:
                return
            snapshot.update(state="running", phase="echo", revision=snapshot["revision"] + 1)
            save(snapshot)
            await asyncio.sleep(.05)
            snapshot = read(task_id)
            if snapshot["state"] in TERMINAL:
                return
            deadline = payload.get("deadlineAt")
            expired = deadline and datetime.fromisoformat(deadline.replace("Z", "+00:00")) <= datetime.now(timezone.utc)
            snapshot.update(state="cancelled" if expired else "succeeded", phase="finished", revision=snapshot["revision"] + 1,
                            result={"summary": "Example echo: " + payload["instruction"], "outcome": "partial" if expired else "success",
                                    "actions": [], "artifacts": [], "checks": [], "changedResources": [], "warnings": []})
            save(snapshot)
        finally:
            workers.pop(task_id, None)

    @asynccontextmanager
    async def lifespan(_):
        # Never replay a write after an unverified process interruption.
        for row in db.execute("SELECT id FROM tasks").fetchall():
            snapshot = read(row[0])
            if snapshot["state"] not in TERMINAL:
                snapshot.update(state="interrupted", revision=snapshot["revision"] + 1,
                                error={"code": "executor_interrupted", "message": "Executor restarted"})
                save(snapshot)
        try:
            yield
        finally:
            pending = list(workers.values())
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
            db.close()

    bearer = HTTPBearer(auto_error=False)

    async def authenticate(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
        supplied = credentials.credentials if credentials else ""
        if not hmac.compare_digest(supplied.encode(), token.encode()):
            raise AgentError(401, "unauthorized", "Service token required")

    api = FastAPI(title="DevWisp external Agent example", version="1.0", lifespan=lifespan,
                  dependencies=[Depends(authenticate)])
    api.state.db = db
    api.state.workers = workers

    @api.exception_handler(AgentError)
    async def error(_request, exception):
        return JSONResponse({"error": {"code": exception.code, "message": str(exception), "retryable": exception.retryable}}, status_code=exception.status)

    @api.get("/agent/v1/manifest", response_model=Manifest, response_model_exclude_unset=True)
    async def manifest():
        return {"protocol": PROTOCOL, "protocolVersion": "1.0", "agentId": "example-echo", "name": "Example echo",
                "agentVersion": "1.0", "capabilities": ["example.echo"], "maxConcurrentTasks": 1,
                "features": {"durableTasks": True, "events": True, "cancel": True, "decisions": False, "artifacts": False, "inlineInputs": True}}

    @api.put("/agent/v1/tasks/{task_id}", response_model=TaskSnapshot, response_model_exclude_unset=True,
             responses={201: {"model": TaskSnapshot, "description": "Task durably accepted"}})
    async def submit(task_id: UUID, body: TaskInput, response: Response):
        task_id = str(task_id)
        payload = body.model_dump(mode="json", exclude_none=True)
        digest = fingerprint(payload)
        row = db.execute("SELECT fingerprint FROM tasks WHERE id=?", (task_id,)).fetchone()
        if row:
            # A cancellation tombstone precedes request fingerprint binding.
            if row[0] is not None and row[0] != digest:
                raise AgentError(409, "idempotency_conflict", "Task ID already used")
            return read(task_id)
        if set(body.requiredCapabilities) != {"example.echo"} or set(body.scope.operations) - {"example.echo"} or body.scope.writePaths:
            raise AgentError(422, "unsupported_capability", "Only example.echo is available")
        if any(read(row[0])["state"] not in TERMINAL for row in db.execute("SELECT id FROM tasks")):
            raise AgentError(429, "capacity_exceeded", "Executor is busy", retryable=True)
        snapshot = {"taskId": task_id, "agentId": "example-echo", "revision": 1, "state": "queued", "createdAt": now(),
                    "phase": "queued", "progress": None, "pendingDecisions": [], "result": None, "error": None}
        save(snapshot, digest)
        workers[task_id] = asyncio.create_task(execute(task_id, payload))
        response.status_code = 201
        return snapshot

    @api.get("/agent/v1/tasks/{task_id}", response_model=TaskSnapshot, response_model_exclude_unset=True)
    async def snapshot(task_id: UUID):
        return read(str(task_id))

    @api.get("/agent/v1/tasks/{task_id}/events", response_model=EventPage, response_model_exclude_unset=True)
    async def events(task_id: UUID, cursor: str | None = None, limit: int = 100):
        task_id = str(task_id)
        read(task_id)
        if not 1 <= limit <= 200 or (cursor is not None and not cursor.isdigit()):
            raise AgentError(422, "invalid_request", "Invalid event cursor or limit")
        rows = db.execute("SELECT data FROM events WHERE task_id=? AND sequence>? ORDER BY sequence LIMIT ?",
                          (task_id, int(cursor or 0), limit + 1)).fetchall()
        items = [json.loads(row[0]) for row in rows[:limit]]
        return {"taskId": task_id, "events": items, "nextCursor": items[-1]["eventId"] if items else cursor, "hasMore": len(rows) > limit}

    @api.post("/agent/v1/tasks/{task_id}/cancel", response_model=TaskSnapshot, response_model_exclude_unset=True)
    async def cancel(task_id: UUID, body: Cancel):
        task_id = str(task_id)
        digest = fingerprint(body.model_dump(mode="json"))
        previous = db.execute("SELECT task_id,fingerprint FROM commands WHERE id=?", (str(body.requestId),)).fetchone()
        if previous:
            if tuple(previous) != (task_id, digest):
                raise AgentError(409, "idempotency_conflict", "Cancellation ID already used")
            return read(task_id)
        try:
            snapshot = read(task_id)
        except AgentError:
            snapshot = {"taskId": task_id, "agentId": "example-echo", "revision": 0, "state": "queued", "createdAt": now(),
                        "pendingDecisions": [], "result": None, "error": None}
        if body.expectedRevision is not None and body.expectedRevision != snapshot["revision"]:
            raise AgentError(409, "revision_conflict", "Task revision changed")
        if snapshot["state"] in TERMINAL:
            # Original terminal result remains immutable.
            db.execute("INSERT INTO commands VALUES (?,?,?)", (str(body.requestId), task_id, digest))
            return {**snapshot, "cancellation": {"status": "too_late"}}
        worker = workers.get(task_id)
        if worker:
            worker.cancel()
            await asyncio.gather(worker, return_exceptions=True)
        snapshot.update(state="cancelled", revision=snapshot["revision"] + 1, phase="finished")
        save(snapshot, command=(str(body.requestId), task_id, digest))
        return snapshot

    return api


def application():
    return create_example(os.environ.get("DEVWISP_EXAMPLE_AGENT_DB", ".devwisp/example-agent.sqlite3"),
                          os.environ.get("DEVWISP_EXAMPLE_AGENT_TOKEN", ""))
