"""Run with python -m devwisp.features.watchdog.daemon; browser independent."""
from __future__ import annotations

import argparse
import asyncio
from contextlib import suppress
import ipaddress
import logging
import os
from pathlib import Path
import signal
import time
from urllib.parse import urlsplit

import httpx

from .ipc import rpc, serve
from .models import Configure
from .store import Store

logger = logging.getLogger(__name__)
INTERVAL = 30
RUNNING = {"running", "sending", "starting", "inProgress", "active", "started"}
STOPPED = {"stopped", "stopping", "paused", "interrupted", "cancelled", "canceled"}


def default_directory():
    if os.environ.get("DEVWISP_WATCHDOG_DIR"):
        return Path(os.environ["DEVWISP_WATCHDOG_DIR"]).expanduser()
    configured = os.environ.get("DEVWISP_STATE_FILE") or os.environ.get("CODE_REMOTE_STATE_FILE") or os.environ.get("DEVWISP_AUTH_FILE")
    if configured:
        return Path(configured).expanduser().parent / "watchdog"
    return Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex"))).expanduser() / "devwisp" / "watchdog"


def local_url(value):
    parts = urlsplit(value)
    if parts.scheme not in {"http", "https"} or parts.username or parts.password or parts.fragment:
        raise ValueError("Health URL must be a local HTTP endpoint")
    if parts.hostname != "localhost" and not ipaddress.ip_address(parts.hostname or "").is_loopback:
        raise ValueError("Health URL must use loopback")
    return value


class Watchdog:
    def __init__(self, directory, *, probe=None, snapshot=None, clock=time.time):
        self.directory = directory
        self.store = Store(directory / "watchdog.sqlite3")
        self.wake = asyncio.Event()
        self.clock = clock
        self.snapshot = snapshot or self.read_snapshot
        self.probe = probe or self.probe_program
        self.endpoints = {
            "backend": os.environ.get("DEVWISP_WATCHDOG_BACKEND_URL", "http://127.0.0.1:18766/health"),
            "frontend": os.environ.get("DEVWISP_WATCHDOG_FRONTEND_URL", "http://127.0.0.1:26546/"),
        }

    async def read_snapshot(self, instance_id, targets):
        return await rpc(self.directory / "backend.sock", {"method": "snapshot", "instanceId": instance_id, "targets": targets}, timeout=65)

    async def probe_program(self, identifier):
        try:
            async with httpx.AsyncClient(timeout=3, follow_redirects=False, trust_env=False) as client:
                response = await client.get(local_url(self.endpoints[identifier]))
                return 200 <= response.status_code < 300 and (identifier != "backend" or response.json().get("status") == "ready")
        except (httpx.HTTPError, ValueError, OSError):
            return False

    async def handle(self, request):
        method = request.get("method")
        instance_id = request.get("instanceId")
        if not isinstance(instance_id, str):
            raise PermissionError("Backend identity required")
        configuration = self.store.configuration()
        bound = configuration["settings"]["instanceId"]
        if bound and instance_id != bound:
            raise PermissionError("Instance mismatch; revoke the old binding locally")
        if method == "wake":
            self.wake.set()
            return {"ok": True}
        if method == "status":
            return self.store.status(self.clock())
        if method == "events":
            before = request.get("before")
            if before is not None and (not isinstance(before, int) or before <= 0):
                raise ValueError("Invalid cursor")
            return self.store.events(before, request.get("view", "all"))
        if method == "checks":
            before = request.get("before")
            if before is not None and (not isinstance(before, int) or before <= 0):
                raise ValueError("Invalid cursor")
            return self.store.checks(before)
        if method == "configure":
            body = Configure.model_validate({key: request[key] for key in ("expectedRevision", "settings")})
            if body.settings.instanceId not in {None, instance_id}:
                raise PermissionError("Cannot bind a different instance")
            # Confirm the paired backend still owns the private local endpoint.
            current = await self.snapshot(instance_id, [])
            if current["instanceId"] != instance_id:
                raise PermissionError("Backend identity changed")
            self.store.configure(body.settings, body.expectedRevision, self.clock())
            self.wake.set()
            return self.store.status(self.clock())
        raise ValueError("Unsupported watchdog method")

    def process(self, target, snapshot, now):
        key = target["key"]
        previous = self.store.observation(key) or {}
        keep = set()
        if snapshot.get("unavailable"):
            # Failed observation is not evidence that an existing incident ended.
            self.store.incident(key, "target", "unavailable", "attention", "对象状态暂不可核对", {}, now,
                                lastTrustedAt=previous.get("observedAt"))
            return
        for unit in snapshot.get("units", []):
            observation_key = key + "/" + unit["id"]
            old = self.store.observation(observation_key) or {}
            progress_at = old.get("progressAt", now)
            if old.get("fingerprint") != unit["progress"]:
                progress_at = now
            if unit.get("progressAt"):
                progress_at = max(progress_at, min(now, unit["progressAt"]))
            status = unit["status"]
            since = old.get("statusSince", now) if old.get("status") == status else now
            state = {"target": key, "unit": unit["id"], "observedAt": now, "progressAt": progress_at,
                     "fingerprint": unit["progress"], "status": status, "statusSince": since,
                     "engineActivityAt": unit.get("engineActivityAt") or old.get("engineActivityAt"), "source": unit.get("source", {})}
            self.store.observe(observation_key, state)
            category = title = None
            severity = "attention"
            if status in {"approval", "unknown", "unverified", "blocked", "conflict", "failed"}:
                category = status
                title = {"approval": "等待审批或回答", "unknown": "发送或执行结果未知，请核对原记录", "unverified": "发送回执待核对",
                         "blocked": "成员报告阻塞，请检查原任务依据", "conflict": "合并冲突，等待人工处理", "failed": "执行失败，请检查原记录"}[status]
            elif status in RUNNING and now - progress_at >= target["progressMinutes"] * 60:
                category = "progress"
                active = state.get("engineActivityAt") and now - state["engineActivityAt"] < 90
                severity = "attention" if now - progress_at >= target["diagnoseMinutes"] * 60 else "observing"
                title = "长任务运行中" if active else "进度未知，请核对原回合"
                if severity == "attention":
                    title = "长时间无有效进展，请核对原任务"
            elif status in {"pending", "queued", "review"} and now - since >= (120 if status == "review" else target["waitMinutes"] * 60):
                category = "waiting"
                severity = "observing"
                title = "等待原工作流验收" if status == "review" else "等待调度或资源，请检查原任务占用情况"
                title = {"waitingResources": "等待并发名额", "waitingSession": "等待会话空闲", "waitingFiles": "等待文件占用释放"}.get(unit.get("phase"), title)
                if unit.get("phase") == "editing":
                    title = "消息编辑中，继续等待"
            if category:
                keep.add(self.store.incident(key, unit["id"], category, severity, title, unit.get("source", {}), now,
                                             label=unit.get("label"), lastProgressAt=progress_at,
                                             engineActivityAt=state.get("engineActivityAt"), phase=unit.get("phase"),
                                             workspace=unit.get("workspace"), revision=unit.get("revision"), attempt=unit.get("attempt")))
        statuses = {unit["status"] for unit in snapshot.get("units", [])}
        resolution = "原任务已停止或暂停" if statuses and statuses <= STOPPED else "异常已消失，已核对当前状态；验收以原工作流为准"
        self.store.resolve(key, keep, now, resolution)
        accepted = snapshot.get("acceptedTotal", 0)
        history = [item for item in previous.get("acceptedHistory", []) if item["at"] > now - 30 * 86400]
        if "acceptedTotal" in previous and accepted > previous["acceptedTotal"]:
            history.append({"at": now, "count": accepted - previous["acceptedTotal"]})
            self.store.completed(key, accepted, accepted - previous["acceptedTotal"], now)
        self.store.observe(key, {"target": key, "unit": "target", "observedAt": now,
                                 "summary": snapshot.get("summary", "idle"), "acceptedTotal": accepted,
                                 "acceptedHistory": history})

    async def tick(self):
        now = self.clock()
        configuration = self.store.configuration()
        revision, settings = configuration["revision"], configuration["settings"]
        previous = self.store.get("heartbeat")
        active = settings["instanceId"] and not settings["paused"] and (not settings["until"] or now < settings["until"])
        if previous and now - previous > 90 and active:
            self.store.incident("system:watchdog", str(previous), "gap", "observing", "监控空档，恢复后已补查当前状态", {}, now,
                                gapStartedAt=previous, gapEndedAt=now)
            self.store.resolve("system:watchdog", set(), now, "已恢复巡检")
        error = None
        if active:
            targets = [item for item in settings["targets"] if not item["paused"]]
            programs = [item for item in targets if item["key"].startswith("program:")]
            tasks = [item for item in targets if not item["key"].startswith("program:")]
            # Program probes do not depend on the backend snapshot's availability.
            due_programs = [item for item in programs if now - (self.store.observation(item["key"]) or {}).get("observedAt", 0) >= INTERVAL]
            program_results = await asyncio.gather(*(self.probe(item["key"].split(":", 1)[1]) for item in due_programs))
            try:
                snapshot = await self.snapshot(settings["instanceId"], [item["key"] for item in tasks])
                if snapshot["instanceId"] != settings["instanceId"]:
                    raise PermissionError("Bound instance changed")
            except (OSError, ValueError, TimeoutError, PermissionError):
                snapshot = None
                error = "后端快照失联或绑定失效；保留最后可信记录，程序健康检查继续。"
            # Settings may have changed while I/O was pending. Late results only
            # become observations when their original authorization still holds.
            if self.store.configuration()["revision"] != revision:
                self.wake.set()
                return
            now = self.clock()
            for target, healthy in zip(due_programs, program_results):
                key = target["key"]
                old = self.store.observation(key) or {}
                failures = 0 if healthy else old.get("failures", 0) + 1
                last_success = now if healthy else old.get("lastSuccessAt")
                self.store.observe(key, {"target": key, "unit": "target", "observedAt": now, "failures": failures,
                                         "lastSuccessAt": last_success, "summary": "idle" if healthy else "unknown"})
                if failures >= 3:
                    self.store.incident(key, "target", "health", "attention", "连续三次健康检查失败，请检查本机服务", {}, now,
                                        failures=failures, lastTrustedAt=last_success)
                elif healthy:
                    self.store.resolve(key, set(), now, "健康检查已恢复")
            if snapshot:
                for target in tasks:
                    self.process(target, snapshot["targets"].get(target["key"], {"unavailable": True}), now)
                self.store.put("lastSuccessAt", now)
            if settings["instanceId"]:
                self.store.brief(settings, now)
        self.store.put("error", error)
        self.store.put("heartbeat", self.clock())
        self.store.put("nextCheckAt", self.clock() + INTERVAL)
        self.store.checked(self.clock(), "observing" if active else "paused", len(targets) if active else 0, error)
        self.store.prune(self.clock())

    async def run(self):
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        import fcntl
        lock = (self.directory / "watchdog.lock").open("a")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            server = await serve(self.directory / "watchdog.sock", self.handle)
            try:
                while True:
                    self.wake.clear()
                    started = asyncio.get_running_loop().time()
                    try:
                        await self.tick()
                    except Exception:
                        logger.exception("Watchdog check failed; next scheduled check remains active")
                        self.store.put("error", "本轮巡检失败，等待下一轮复查。")
                    # Coalesce missed checks and bursts rather than replay them.
                    remaining = max(1, INTERVAL - (asyncio.get_running_loop().time() - started))
                    self.store.put("nextCheckAt", self.clock() + remaining)
                    with suppress(TimeoutError):
                        await asyncio.wait_for(self.wake.wait(), timeout=remaining)
                    if self.wake.is_set():
                        await asyncio.sleep(1)
            finally:
                server.close()
                await server.wait_closed()
                (self.directory / "watchdog.sock").unlink(missing_ok=True)
        finally:
            lock.close()
            self.store.close()


def main():
    parser = argparse.ArgumentParser(description="DevWisp independent local observation service")
    parser.add_argument("--directory", type=Path, default=default_directory())
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)

    async def run():
        watchdog = Watchdog(args.directory)
        task = asyncio.create_task(watchdog.run())
        loop = asyncio.get_running_loop()
        for number in (signal.SIGINT, signal.SIGTERM):
            loop.add_signal_handler(number, task.cancel)
        with suppress(asyncio.CancelledError):
            await task

    asyncio.run(run())


if __name__ == "__main__":
    main()
