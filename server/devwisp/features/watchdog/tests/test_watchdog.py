from __future__ import annotations

import asyncio
from copy import deepcopy
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import tempfile
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from fastapi import FastAPI
import httpx
from pydantic import ValidationError

from devwisp.features.watchdog.bridge import Bridge
from devwisp.features.watchdog.daemon import Watchdog, local_url
from devwisp.features.watchdog.ipc import rpc, serve
from devwisp.features.watchdog.models import Settings, Target
from devwisp.features.execution.service import ExecutionService


class WatchdogTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="watchdog-")
        self.directory = Path(self.temporary.name)
        self.now = datetime(2026, 12, 13, 7, 59, tzinfo=timezone.utc).timestamp()
        self.values = {}
        self.calls = []
        self.healthy = True
        self.offline = False

        async def snapshot(instance, targets):
            self.calls.append((instance, targets))
            if self.offline:
                raise ConnectionRefusedError()
            return {"instanceId": "instance-a", "targets": deepcopy(self.values)}

        async def probe(identifier):
            self.calls.append(("probe", identifier))
            return self.healthy

        self.watchdog = Watchdog(self.directory, clock=lambda: self.now, probe=probe, snapshot=snapshot)

    async def asyncTearDown(self):
        self.watchdog.store.close()
        self.temporary.cleanup()

    def configure(self, *keys, **patch):
        settings = Settings(instanceId="instance-a", paused=False, targets=[Target(key=key, name=key) for key in keys], **patch)
        self.watchdog.store.configure(settings, self.watchdog.store.configuration()["revision"], self.now)

    def unit(self, status="running", progress="tool-1", **extra):
        return {"id": "branch-1", "status": status, "progress": progress, "source": {"groupId": "g", "roundId": "r", "jobId": "branch-1"}, **extra}

    def rows(self, view="all"):
        return self.watchdog.store.events(view=view)["events"]

    async def test_two_independent_incidents_persist_across_process_restart(self):
        self.configure("group:g")
        self.values["group:g"] = {"units": [self.unit("approval")]}
        await self.watchdog.tick()
        event_id = self.rows()[0]["id"]
        self.now += 30
        await self.watchdog.tick()
        self.assertEqual(len(self.rows()), 1)
        self.assertEqual(self.rows()[0]["id"], event_id)
        self.watchdog.store.close()
        self.watchdog = Watchdog(self.directory, clock=lambda: self.now, snapshot=self.watchdog.snapshot, probe=self.watchdog.probe)
        self.values["group:g"] = {"units": [self.unit("done")]}
        self.now += 30
        await self.watchdog.tick()
        self.assertEqual(self.rows()[0]["status"], "resolved")
        self.values["group:g"] = {"units": [self.unit("approval")]}
        self.now += 30
        await self.watchdog.tick()
        self.assertEqual(len(self.rows()), 2)
        self.assertEqual(len(self.rows("attention")), 1)

    async def test_forty_minute_build_never_restarts_and_approval_is_immediate(self):
        self.configure("group:g")
        units = [self.unit(), {**self.unit("approval"), "id": "branch-2"}]
        self.values["group:g"] = {"units": units}
        await self.watchdog.tick()
        for minute in range(1, 41):
            self.now += 60
            units[0]["engineActivityAt"] = self.now
            await self.watchdog.tick()
        self.assertEqual(self.watchdog.store.attention(), 2)
        progress = [row for row in self.rows() if row["category"] == "progress"][0]
        self.assertEqual(progress["data"]["lastProgressAt"], self.now - 40 * 60)
        self.assertTrue(all(call[0] == "instance-a" for call in self.calls))
        self.assertFalse(self.watchdog.store.status()["capabilities"]["targetedRetry"])
        self.assertFalse(self.watchdog.store.status()["capabilities"]["diagnosis"])

    async def test_new_tool_evidence_clears_stall_but_identical_snapshots_do_not(self):
        self.configure("thread:t")
        self.values["thread:t"] = {"units": [self.unit()]}
        await self.watchdog.tick()
        self.now += 21 * 60
        await self.watchdog.tick()
        self.assertEqual(self.watchdog.store.attention(), 1)
        self.values["thread:t"]["units"][0]["progress"] = "tool-2-completed"
        self.now += 30
        await self.watchdog.tick()
        self.assertEqual(self.watchdog.store.attention(), 0)

    async def test_unavailable_snapshot_keeps_original_approval_and_trusted_time(self):
        self.configure("thread:t")
        self.values["thread:t"] = {"units": [self.unit("approval")]}
        await self.watchdog.tick()
        trusted = self.now
        self.values["thread:t"] = {"unavailable": True}
        self.now += 30
        await self.watchdog.tick()
        self.assertEqual(self.watchdog.store.attention(), 2)
        self.assertEqual(self.watchdog.store.observation("thread:t")["observedAt"], trusted)
        self.offline = True
        self.now += 30
        await self.watchdog.tick()
        self.assertEqual(self.watchdog.store.get("lastSuccessAt"), self.now - 30)

    async def test_service_failures_are_spaced_and_continue_when_backend_is_down(self):
        self.configure("program:frontend", "program:backend")
        self.healthy = False
        self.offline = True
        await self.watchdog.tick()
        self.now += 1
        await self.watchdog.tick()
        self.assertEqual(self.watchdog.store.attention(), 0)
        self.now += 29
        await self.watchdog.tick()
        self.now += 30
        await self.watchdog.tick()
        self.assertEqual(self.watchdog.store.attention(), 2)
        self.healthy = True
        self.now += 30
        await self.watchdog.tick()
        self.assertEqual(self.watchdog.store.attention(), 0)

    async def test_pause_deadline_and_revocation_prevent_new_checks(self):
        self.configure("group:g", until=self.now + 60)
        self.values["group:g"] = {"units": [self.unit("approval")]}
        await self.watchdog.tick()
        self.now += 60
        calls = len(self.calls)
        await self.watchdog.tick()
        self.assertEqual(len(self.calls), calls)
        self.watchdog.store.configure(Settings(), 1, self.now)
        await self.watchdog.tick()
        self.assertEqual(self.watchdog.store.attention(), 0)
        self.assertEqual(len(self.calls), calls)

    async def test_settings_changed_during_snapshot_discards_late_observation(self):
        self.configure("group:g")

        async def late(instance, targets):
            self.watchdog.store.configure(Settings(instanceId="instance-a", paused=True), 1, self.now)
            return {"instanceId": instance, "targets": {"group:g": {"units": [self.unit("approval")]}}}

        self.watchdog.snapshot = late
        await self.watchdog.tick()
        self.assertEqual(self.rows(), [])

    async def test_binding_mismatch_keeps_existing_records_and_blocks_config_mutations(self):
        self.configure("thread:t")
        with self.assertRaises(PermissionError):
            await self.watchdog.handle({"method": "status", "instanceId": "other-instance"})
        with self.assertRaises(PermissionError):
            await self.watchdog.handle({"method": "configure", "instanceId": "other-instance", "expectedRevision": 1, "settings": Settings().model_dump()})
        self.assertEqual(self.watchdog.store.configuration()["revision"], 1)

    async def test_concurrent_settings_updates_use_revision_and_do_not_overwrite(self):
        self.configure("thread:t")
        body = {"method": "configure", "instanceId": "instance-a", "expectedRevision": 1,
                "settings": Settings(instanceId="instance-a", paused=True).model_dump()}
        await self.watchdog.handle(body)
        with self.assertRaises(ValueError):
            await self.watchdog.handle(body)
        self.assertEqual(self.watchdog.store.configuration()["revision"], 2)

    async def test_restart_gap_and_daily_briefing_are_deduplicated(self):
        self.configure("group:g")
        self.values["group:g"] = {"units": [], "acceptedTotal": 6}
        await self.watchdog.tick()
        self.now += 240
        self.values["group:g"]["acceptedTotal"] = 7
        await self.watchdog.tick()
        await self.watchdog.tick()
        self.assertEqual(len([row for row in self.rows() if row["category"] == "gap"]), 1)
        self.assertEqual(len(self.watchdog.store.status()["briefings"]), 1)
        self.assertEqual(self.watchdog.store.status()["briefings"][0]["accepted"], 1)
        self.assertEqual(len(self.rows("completed")), 1)
        self.assertEqual(self.watchdog.store.status()["briefings"][0]["diagnoses"], 0)

    async def test_deliveries_are_not_counted_as_acceptance(self):
        self.configure("group:g")
        self.values["group:g"] = {"units": [self.unit("done")], "acceptedTotal": 0}
        await self.watchdog.tick()
        self.now += 61
        await self.watchdog.tick()
        self.assertEqual(self.rows("completed"), [])
        self.assertEqual(self.watchdog.store.status()["briefings"][0]["accepted"], 0)

    async def test_pending_and_review_have_independent_wait_thresholds(self):
        self.configure("group:g")
        self.values["group:g"] = {"units": [self.unit("review"), {**self.unit("pending"), "id": "queued"}]}
        await self.watchdog.tick()
        self.now += 121
        await self.watchdog.tick()
        self.assertEqual(len([row for row in self.rows() if row["category"] == "waiting"]), 1)
        self.now += 180
        await self.watchdog.tick()
        self.assertEqual(len([row for row in self.rows() if row["category"] == "waiting"]), 2)

    async def test_old_closed_records_pruned_but_open_incidents_survive(self):
        store = self.watchdog.store
        store.incident("thread:a", "t", "approval", "attention", "等待确认", {}, self.now - 40 * 86400)
        store.incident("thread:b", "t", "approval", "attention", "等待确认", {}, self.now - 40 * 86400)
        store.observe("thread:a", {"target": "thread:a", "unit": "target", "observedAt": self.now - 40 * 86400})
        store.resolve("thread:b", set(), self.now - 35 * 86400)
        store.prune(self.now)
        self.assertEqual(len(self.rows()), 1)
        self.assertEqual(self.rows()[0]["target"], "thread:a")
        self.assertIsNotNone(store.observation("thread:a"))

    async def test_event_pages_filter_old_pending_items_independently_of_recent_history(self):
        store = self.watchdog.store
        store.incident("thread:a", "t", "approval", "attention", "等待确认", {}, self.now)
        for index in range(105):
            store.incident("thread:b", str(index), "waiting", "observing", "等待", {}, self.now)
        self.assertEqual(len(self.rows()), 100)
        self.assertEqual(len(self.rows("attention")), 1)
        next_page = store.events(store.events()["before"])
        self.assertEqual(len(next_page["events"]), 6)

    def test_permissions_and_targets_fail_closed(self):
        with self.assertRaises(ValidationError):
            Target(key="group:g", name="G", level="recover")
        with self.assertRaises(ValidationError):
            Settings(timezone="Invalid/Timezone")
        with self.assertRaises(ValidationError):
            Settings(targets=[Target(key="group:g", name="G")] * 2)
        for value in ("https://example.com/health", "http://127.0.0.1@evil.com", "file:///etc/passwd"):
            with self.assertRaises(ValueError):
                local_url(value)
        self.assertEqual(local_url("http://127.0.0.1:18766/health"), "http://127.0.0.1:18766/health")


class IpcTests(unittest.IsolatedAsyncioTestCase):
    async def test_private_socket_checks_os_identity_and_rejects_unknown_methods(self):
        with tempfile.TemporaryDirectory(prefix="wd-ipc-") as temporary:
            directory = Path(temporary)
            watchdog = Watchdog(directory)
            path = directory / "watchdog.sock"
            server = await serve(path, watchdog.handle)
            try:
                result = await rpc(path, {"method": "status", "instanceId": "paired-backend"})
                self.assertEqual(result["revision"], 0)
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
                with self.assertRaises(ValueError):
                    await rpc(path, {"method": "run-command", "command": "false", "instanceId": "paired-backend"})
                with self.assertRaises(RuntimeError):
                    await serve(path, watchdog.handle)
            finally:
                server.close()
                await server.wait_closed()
                watchdog.store.close()


class BridgeTests(unittest.IsolatedAsyncioTestCase):
    async def test_queue_delivery_uncertainty_and_future_schedule_are_not_misclassified(self):
        with tempfile.TemporaryDirectory() as directory:
            pending = [{"deliveryState": "unverified"}]

            async def read(*args, **kwargs):
                return {"turns": [{"id": "turn", "status": "completed", "items": []}]}

            queue = SimpleNamespace(_local_engine=lambda _: None, _read_thread=read, codex=SimpleNamespace(_server_requests={}),
                                    store=SimpleNamespace(is_paused=lambda _: False, queue=lambda _: pending))
            bridge = Bridge(Path(directory), None, queue, None)
            self.assertEqual((await bridge.target("thread:t"))["units"][0]["status"], "unknown")
            pending[0] = {"deliveryState": "pending", "scheduledAt": "2099-01-01T00:00:00Z"}
            self.assertEqual((await bridge.target("thread:t"))["units"][0]["status"], "scheduled")

    async def test_native_member_indices_and_original_workspace_are_preserved(self):
        with tempfile.TemporaryDirectory() as directory:
            queue = SimpleNamespace(_local_engine=lambda _: None, codex=SimpleNamespace(_server_requests={}),
                                    store=SimpleNamespace(is_paused=lambda _: False))
            bridge = Bridge(Path(directory), None, queue, None)
            run = {"id": "r", "groupId": "g", "status": "blocked", "revision": 5,
                   "members": [{"threadId": "one", "name": "Codex 1", "cwd": "/main"},
                               {"threadId": "two", "name": "Codex 2", "cwd": "/main"}]}
            item = {"id": "job", "member": 2, "stage": "work", "status": "blocked", "attempt": 1,
                    "workspace": {"cwd": "/isolated/actual"}, "turnId": "turn"}
            result = bridge.job(run, item)
            self.assertEqual(result["source"]["threadId"], "two")
            self.assertEqual(result["workspace"], "/isolated/actual")
            self.assertEqual(result["label"], "Codex 2")
            item["status"] = "done"
            item["phase"] = "approval"
            self.assertEqual(bridge.job(run, item)["status"], "done")
            run["paused"] = True
            self.assertEqual(bridge.job(run, item)["status"], "paused")

    async def test_http_routes_require_pairing_even_when_daemon_is_unavailable(self):
        from devwisp.app import create_app
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.dict(os.environ, {"DEVWISP_AUTH_FILE": str(root / "auth.json"), "DEVWISP_STATE_FILE": str(root / "shared.sqlite3")}):
                app = create_app(root)
            try:
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                    self.assertEqual((await client.get("/api/v1/watchdog")).status_code, 401)
                    self.assertEqual((await client.get("/api/v1/watchdog/catalog")).status_code, 401)
                    token = app.state.auth.pair(app.state.auth.code)
                    headers = {"Authorization": f"Bearer {token}"}
                    self.assertEqual((await client.get("/api/v1/watchdog/catalog", headers=headers)).status_code, 200)
                    self.assertEqual((await client.get("/api/v1/watchdog", headers=headers)).status_code, 503)
                    response = await client.put("/api/v1/watchdog/settings", headers=headers,
                                                json={"expectedRevision": 0, "settings": {"instanceId": "wrong"}})
                    self.assertEqual(response.status_code, 409)
            finally:
                for name in ("codex", "claude_code", "deepseek", "antigravity", "workbench"):
                    await getattr(app.state, name).close()
                app.state.shared_state.close()
                app.state.local_usage.close()

    async def test_thread_projection_contains_no_prompt_output_or_reasoning(self):
        with tempfile.TemporaryDirectory() as directory:
            engine = SimpleNamespace(_permission_broker=None, questions=None)

            async def read(*args, **kwargs):
                return {"turns": [{"id": "turn-1", "status": "inProgress", "items": [
                    {"id": "u", "type": "userMessage", "text": "PRIVATE PROMPT"},
                    {"id": "a", "type": "agentMessage", "text": "PRIVATE REPLY"},
                    {"id": "tool", "type": "commandExecution", "status": "completed", "aggregatedOutput": "SECRET OUTPUT"}]}]}

            queue = SimpleNamespace(_local_engine=lambda _: engine, _read_thread=read,
                                    codex=SimpleNamespace(_server_requests={}),
                                    store=SimpleNamespace(is_paused=lambda _: False, queue=lambda _: []))
            execution = ExecutionService(Path(directory) / "execution")
            bridge = Bridge(Path(directory) / "watchdog", None, queue, execution)
            result = await bridge.handle({"method": "snapshot", "targets": ["thread:t"]})
            text = json.dumps(result)
            self.assertNotIn("PRIVATE", text)
            self.assertNotIn("SECRET", text)
            self.assertEqual(result["targets"]["thread:t"]["units"][0]["source"]["turnId"], "turn-1")
            app = FastAPI()
            app.include_router(bridge.router())
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                response = await client.get("/api/v1/watchdog")
                self.assertEqual(response.status_code, 503)
                self.assertEqual((await client.get("/api/v1/watchdog/runs/invalid-id")).status_code, 422)
            with self.assertRaises(PermissionError):
                await bridge.handle({"method": "snapshot", "instanceId": "wrong"})

    async def test_independent_daemon_observes_two_incidents_and_recovers_after_restart(self):
        with tempfile.TemporaryDirectory(prefix="wd-process-") as temporary:
            directory = Path(temporary)
            state = {"units": [{"id": "turn", "status": "approval", "progress": "a", "source": {"threadId": "t"}}]}

            async def backend(request):
                return {"instanceId": "instance-a", "targets": {"thread:t": deepcopy(state)}}

            server = await serve(directory / "backend.sock", backend)
            process = None
            async def start():
                return await asyncio.create_subprocess_exec(sys.executable, "-m", "devwisp.features.watchdog.daemon", "--directory", str(directory),
                                                            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)

            async def wait_for(predicate):
                for _ in range(80):
                    try:
                        value = await rpc(directory / "watchdog.sock", {"method": "status", "instanceId": "instance-a"}, timeout=1)
                        if predicate(value):
                            return value
                    except (OSError, ValueError):
                        pass
                    await asyncio.sleep(.1)
                self.fail("Independent watchdog did not reach expected state")

            async def stop():
                process.terminate()
                _, errors = await asyncio.wait_for(process.communicate(), 5)
                self.assertEqual(process.returncode, 0, errors.decode())

            try:
                process = await start()
                await wait_for(lambda value: value["lastCheckAt"] is not None)
                await rpc(directory / "watchdog.sock", {"method": "configure", "instanceId": "instance-a", "expectedRevision": 0,
                          "settings": Settings(instanceId="instance-a", paused=False, targets=[Target(key="thread:t", name="T")]).model_dump()})
                first = await wait_for(lambda value: value["attention"] == 1)
                state["units"][0]["status"] = "completed"
                await rpc(directory / "watchdog.sock", {"method": "wake", "instanceId": "instance-a"})
                await wait_for(lambda value: value["attention"] == 0)
                state["units"][0].update(status="approval", progress="b")
                await rpc(directory / "watchdog.sock", {"method": "wake", "instanceId": "instance-a"})
                second = await wait_for(lambda value: value["attention"] == 1)
                self.assertNotEqual(first["events"][0]["id"], second["events"][0]["id"])
                await stop()
                process = await start()
                restored = await wait_for(lambda value: value["attention"] == 1)
                self.assertEqual(restored["events"][0]["id"], second["events"][0]["id"])
                checks = await rpc(directory / "watchdog.sock", {"method": "checks", "instanceId": "instance-a"})
                self.assertGreaterEqual(len(checks["checks"]), 4)
                await stop()
                process = None
            finally:
                if process and process.returncode is None:
                    process.kill()
                    await process.communicate()
                server.close()
                await server.wait_closed()


if __name__ == "__main__":
    unittest.main()
