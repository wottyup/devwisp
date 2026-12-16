"""Paired HTTP adapter and body-free snapshots from authoritative services."""
from __future__ import annotations

import asyncio
from contextlib import suppress
import hashlib
import json
import os
from pathlib import Path
import time
import uuid
from collections import OrderedDict

from fastapi import APIRouter, HTTPException, Query

from .ipc import RpcError, rpc, serve
from .models import Configure
from ..workgroups.workflow import member_info
from ...shared_state import _scheduled_datetime


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


class Bridge:
    def __init__(self, directory: Path, workgroups, queue, execution):
        self.directory = directory
        self.workgroups, self.queue, self.execution = workgroups, queue, execution
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        identity = directory / "instance-id"
        try:
            with identity.open("x", encoding="utf-8") as file:
                file.write(str(uuid.uuid4()))
            os.chmod(identity, 0o600)
        except FileExistsError:
            pass
        self.instance_id = identity.read_text().strip()
        self.server = None
        self.listener = None
        self.events = None
        self.activity = {}
        self.progress = {}
        self.signals = OrderedDict()

    async def start(self):
        if os.name != "posix" or not hasattr(__import__("socket"), "SO_PEERCRED"):
            return
        self.server = await serve(self.directory / "backend.sock", self.handle)
        self.events = await self.queue.codex.subscribe()
        self.listener = asyncio.create_task(self.listen())

    async def close(self):
        if self.listener:
            self.listener.cancel()
            with suppress(asyncio.CancelledError):
                await self.listener
            self.queue.codex.unsubscribe(self.events)
        if self.server:
            self.server.close()
            await self.server.wait_closed()
            (self.directory / "backend.sock").unlink(missing_ok=True)

    async def listen(self):
        last_wake = 0
        while True:
            event = await self.events.get()
            params = event.get("params") or {}
            if not isinstance(params, dict):
                continue
            thread_id = params.get("threadId")
            method = event.get("method", "")
            now = time.time()
            if thread_id:
                self.activity[thread_id] = now
                # Real outputs and phase completions count; repeated status and
                # assistant text never postpone a stalled-task check.
                item = params.get("item") or {}
                effective = method in {"turn/completed", "item/commandExecution/outputDelta", "item/fileChange/patchUpdated"}
                effective |= method == "item/completed" and item.get("type") not in {"agentMessage", "userMessage", "reasoning"}
                if effective:
                    marker = fingerprint([thread_id, method, params])
                    if marker not in self.signals:
                        self.progress[thread_id] = now
                        self.signals[marker] = True
                        if len(self.signals) > 8192:
                            self.signals.popitem(last=False)
                if len(self.activity) > 4096:
                    oldest = min(self.activity, key=self.activity.get)
                    self.activity.pop(oldest, None)
                    self.progress.pop(oldest, None)
            changed = event.get("type") in {"workgroups.changed", "workgroups.progress", "server_request", "server_request.resolved"}
            changed |= method in {"turn/completed", "turn/started"} or str(event.get("type", "")).endswith(("/request", "/resolved"))
            if changed and now - last_wake >= 1:
                last_wake = now
                with suppress(OSError, ValueError, TimeoutError):
                    await rpc(self.directory / "watchdog.sock", {"method": "wake", "instanceId": self.instance_id}, timeout=1)

    def catalog(self):
        targets = [{"key": f"group:{g['id']}", "name": g["name"], "kind": "群"} for g in self.workgroups.store.groups()]
        targets += [{"key": f"program:{name}", "name": label, "kind": "程序"}
                    for name, label in [("backend", "DevWisp 后端"), ("frontend", "DevWisp 网页")]]
        with self.execution.database() as db:
            for row in db.execute("SELECT data FROM runs ORDER BY rowid DESC LIMIT 100"):
                run = json.loads(row[0])
                targets.append({"key": f"run:{run['runId']}", "name": run["action"]["name"], "kind": "作业"})
        return {"instanceId": self.instance_id, "targets": targets, "supported": self.server is not None}

    def approvals(self, thread_id, turn_id=None):
        engine = self.queue._local_engine(thread_id)
        pending = [str(key) for key, request in self.queue.codex._server_requests.items()
                   if (request.get("params") or {}).get("threadId") == thread_id
                   and (turn_id is None or (request.get("params") or {}).get("turnId", turn_id) == turn_id)]
        broker = getattr(engine, "_permission_broker", None)
        if broker:
            pending += [str(request["permissionId"]) for request in broker.pending_requests() if request.get("threadId") == thread_id]
        questions = getattr(engine, "questions", None)
        if questions:
            pending += [str(request["questionId"]) for request in questions.requests(thread_id)
                        if turn_id is None or request.get("turnId", turn_id) == turn_id]
        return pending

    def job(self, run, item):
        member = member_info(run, item)
        if member.get("kind") == "external_agent":
            task = item.get("externalTask") or {}
            snapshot = task.get("snapshot") or {}
            status = "unknown" if item.get("externalObservation") == "unknown" else item["status"]
            if snapshot.get("state") == "waiting_input":
                status = "approval"
            return {"id": item["id"], "status": status, "phase": item.get("phase", ""),
                    "progress": fingerprint([item.get("externalTaskId"), task.get("cursor"), item.get("attempt"), snapshot.get("state")]),
                    "source": {"groupId": run["groupId"], "roundId": run["id"], "jobId": item["id"],
                               "providerId": member["providerId"], "taskId": item.get("externalTaskId")},
                    "label": member["name"], "workspace": "", "attempt": item.get("attempt", 0), "revision": run["revision"]}
        thread_id = member["threadId"]
        status = item["status"]
        approvals = self.approvals(thread_id, item.get("turnId"))
        phase = item.get("phase", "")
        if run["status"] in {"stopped", "stopping"}:
            status = run["status"]
        elif run.get("paused") or self.queue.store.is_paused(thread_id):
            status = "paused"
        elif status in {"running", "sending", "unknown"} and (approvals or phase == "approval"):
            status = "approval"
        return {"id": item["id"], "status": status, "phase": phase,
                "progress": fingerprint([item.get("turnId"), item.get("attempt"), item.get("verdict"),
                                         status if status in {"done", "blocked", "unknown"} else None]),
                "progressAt": self.progress.get(thread_id), "engineActivityAt": self.activity.get(thread_id),
                "source": {"groupId": run["groupId"], "roundId": run["id"], "jobId": item["id"],
                           "threadId": thread_id, "turnId": item.get("turnId"), "requestId": approvals[0] if approvals else None},
                "label": member["name"], "workspace": (item.get("workspace") or {}).get("cwd", member.get("cwd")),
                "attempt": item.get("attempt", 0), "revision": run["revision"]}

    async def target(self, key):
        kind, identifier = key.split(":", 1)
        if kind == "group":
            self.workgroups.store.group(identifier)
            # All unfinished rounds, independently of transcript pagination.
            runs = self.workgroups.store.unfinished(identifier, include_attachments=False)
            units = [self.job(run, item) for run in runs for item in run["jobs"] if item["status"] != "superseded"]
            for run in runs:
                working = [i for i in run["jobs"] if i["stage"] == "work" and i["status"] != "superseded"]
                reviewing = any(i["stage"] in {"review", "teamReview"} and i["status"] in {"running", "sending"} for i in run["jobs"])
                if working and all(i["status"] == "done" for i in working) and not reviewing and not run.get("paused") and run["status"] not in {"stopping", "stopped"}:
                    units.append({"id": run["id"], "status": "review", "progress": fingerprint([
                        [i["id"], i["status"]] for i in run["jobs"] if i["stage"] in {"review", "teamReview"}]),
                        "source": {"groupId": identifier, "roundId": run["id"]}})
                if run.get("mergeCheck", {}).get("status") == "conflict":
                    units.append({"id": run["id"] + ":merge", "status": "conflict", "progress": "conflict",
                                  "source": {"groupId": identifier, "roundId": run["id"]}})
            completed = self.workgroups.store.db.execute("SELECT COUNT(*) FROM workgroup_rounds WHERE group_id=? AND status='complete' AND json_extract(data,'$.mode')='develop'", (identifier,)).fetchone()[0]
            return {"units": units, "acceptedTotal": completed, "summary": "running" if runs else "idle"}
        if kind == "thread":
            if self.queue.store.is_paused(identifier):
                return {"units": [{"id": identifier, "status": "paused", "progress": "paused", "source": {"threadId": identifier}}], "summary": "idle"}
            thread = await self.queue._read_thread(identifier, tail_turns=1)
            turns = thread.get("turns") or []
            turn = turns[-1] if turns else {}
            approvals = self.approvals(identifier)
            status = turn.get("status", "idle")
            pending = self.queue.store.queue(identifier)
            if approvals:
                status = "approval"
            elif any(item.get("deliveryState") in {"unknown", "unverified"} for item in pending):
                status = "unknown"
            elif pending and status not in {"inProgress", "running", "started", "active"}:
                status = "pending"
                scheduled = _scheduled_datetime(pending[0])
                if scheduled and scheduled.timestamp() > time.time():
                    status = "scheduled"
            progress = [[item.get("id"), item.get("status"), item.get("exitCode")] for item in turn.get("items", [])
                        if item.get("type") not in {"agentMessage", "userMessage", "reasoning"}]
            unit = {"id": turn.get("id", identifier), "status": status, "progress": fingerprint([turn.get("id"), progress, status if status in {"completed", "failed"} else None]),
                    "progressAt": self.progress.get(identifier), "engineActivityAt": self.activity.get(identifier),
                    "source": {"threadId": identifier, "turnId": turn.get("id"), "requestId": approvals[0] if approvals else None},
                    "phase": "editing" if any(item.get("editing") for item in pending) else "queued" if pending else ""}
            return {"units": [unit], "summary": "running" if status in {"active", "started", "inProgress", "running"} else "idle"}
        if kind == "run":
            with self.execution.database() as db:
                row = db.execute("SELECT data FROM runs WHERE id=?", (identifier,)).fetchone()
            if not row:
                raise ValueError("Run no longer exists")
            run = self.execution._snapshot(json.loads(row[0]))
            status = run["state"]
            return {"units": [{"id": identifier, "status": status, "progress": fingerprint([run["logCursor"], status]),
                               "source": {"runId": identifier, "threadId": run["target"].get("threadId"), "cwd": run["target"]["cwd"]}}],
                    "summary": "running" if status in {"starting", "running"} else "idle"}
        raise ValueError("Program targets are probed independently")

    async def handle(self, request):
        if request.get("method") != "snapshot":
            raise ValueError("Read-only snapshot method required")
        if request.get("instanceId") not in {None, self.instance_id}:
            raise PermissionError("Instance mismatch")
        keys = request.get("targets", [])
        if not isinstance(keys, list) or len(keys) > 100 or not all(isinstance(key, str) and len(key) <= 600 for key in keys):
            raise ValueError("Invalid targets")
        semaphore = asyncio.Semaphore(8)

        async def collect(key):
            async with semaphore:
                try:
                    async with asyncio.timeout(4):
                        return key, await self.target(key)
                except Exception:
                    return key, {"unavailable": True, "reason": "对象状态暂不可核对，请打开原任务检查。"}

        jobs = {asyncio.create_task(collect(key)): key for key in keys}
        done, pending = await asyncio.wait(jobs, timeout=20) if jobs else (set(), set())
        values = [job.result() for job in done]
        for job in pending:
            values.append((jobs[job], {"unavailable": True, "reason": "本轮快照超时，等待下一轮复查。"}))
            job.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        return {"instanceId": self.instance_id, "targets": dict(values), "observedAt": time.time()}

    def router(self):
        router = APIRouter(prefix="/api/v1/watchdog")

        async def call(request):
            try:
                return await rpc(self.directory / "watchdog.sock", {**request, "instanceId": self.instance_id})
            except RpcError as error:
                raise HTTPException(error.status, str(error)) from None
            except (OSError, ValueError, TimeoutError):
                raise HTTPException(503, "值班进程未连接；请检查本机 devwisp-watchdog 服务。") from None

        @router.get("/catalog")
        async def catalog():
            return self.catalog()

        @router.get("")
        async def status():
            return await call({"method": "status"})

        @router.get("/events")
        async def events(before: int | None = Query(default=None, gt=0), view: str = Query(default="all", pattern="^(all|attention|resolved|completed)$")):
            return await call({"method": "events", "before": before, "view": view})

        @router.get("/checks")
        async def checks(before: int | None = Query(default=None, gt=0)):
            return await call({"method": "checks", "before": before})

        @router.put("/settings")
        async def configure(body: Configure):
            if body.settings.instanceId not in {None, self.instance_id}:
                raise HTTPException(409, "本机实例已变化，请重新绑定。")
            return await call({"method": "configure", **body.model_dump()})

        @router.get("/runs/{run_id}")
        async def read_run(run_id: uuid.UUID, cursor: int = Query(default=0, ge=0)):
            # This paired, read-only projection also supports historical runs
            # whose original conversation no longer exists. No re-run endpoint.
            with self.execution.database() as db:
                row = db.execute("SELECT data FROM runs WHERE id=?", (str(run_id),)).fetchone()
            if not row:
                raise HTTPException(404, "运行记录不存在。")
            stored = json.loads(row[0])
            snapshot = self.execution._snapshot(stored)
            log = self.execution.logs(stored["target"], str(run_id), cursor=cursor)
            return {"runId": str(run_id), "name": stored["action"]["name"], "cwd": snapshot["cwd"],
                    "state": snapshot["state"], "exitCode": snapshot["exitCode"], "log": log}

        return router
