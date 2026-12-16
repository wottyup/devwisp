"""Durable timestamps belong to actual native task attempts."""
import asyncio
import copy
import json
import threading
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import test_workgroups as fixture
import test_workgroup_incremental_review as incremental
from api_fixture import request
from devwisp.features.workgroups import workflow
from devwisp.features.workgroups.service import _finish_timing
from devwisp.features.workgroups.store import GroupStore, public_run


class JobTimingTests(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = fixture.WorkgroupTests.asyncSetUp
    start_turn = fixture.WorkgroupTests.start_turn
    emit = fixture.WorkgroupTests.emit
    interrupt = fixture.WorkgroupTests.interrupt
    finish = fixture.WorkgroupTests.finish
    wait_for = fixture.WorkgroupTests.wait_for
    send = fixture.WorkgroupTests.send
    read = fixture.WorkgroupTests.read

    async def test_chat_finished_time_survives_reads_and_recovery(self):
        body = await self.send(mode="chat", targetId=self.ids[0])
        await self.wait_for(lambda: self.ids[0] in self.active)
        running = self.read(body)["jobs"][0]
        self.assertIn("startedAt", running)
        self.assertNotIn("finishedAt", running)
        await self.finish(self.ids[0], "完成讨论")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        job = self.read(body)["jobs"][0]
        self.assertGreaterEqual(datetime.fromisoformat(job["finishedAt"]), datetime.fromisoformat(job["startedAt"]))
        _, page = await request(self.app, "GET", self.base)
        self.assertEqual(page["rounds"][-1]["jobs"][0]["finishedAt"], job["finishedAt"])
        await self.service.close()
        await self.service.start()
        restored = GroupStore(self.service.store.db).read(self.group["id"], body["id"])
        self.assertEqual(restored["jobs"][0]["finishedAt"], job["finishedAt"])
        _finish_timing(restored["jobs"][0])
        self.assertEqual(restored["jobs"][0]["finishedAt"], job["finishedAt"])

    async def test_development_retry_and_review_have_independent_times(self):
        body = await self.send()
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "分工", "tasks": [{"member": 2, "task": "实现", "scope": ["a"]}]})
        await self.wait_for(lambda: self.ids[1] in self.active)
        await self.finish(self.ids[1], "失败", status="failed")
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        failed = self.read(body)
        old = failed["jobs"][1]
        self.assertIn("finishedAt", old)
        await self.service.control(self.group["id"], body["id"], "retry", failed["revision"])
        await self.wait_for(lambda: self.ids[1] in self.active)
        retry = self.read(body)["jobs"][-1]
        self.assertNotEqual(old["id"], retry["id"])
        self.assertNotIn("finishedAt", retry)
        self.assertEqual(self.read(body)["jobs"][1]["finishedAt"], old["finishedAt"])
        await self.finish(self.ids[1], {"decision": "done", "summary": "完成", "evidence": "已核对"})
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"decision": "accept", "summary": "通过", "evidence": "已验收"})
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        jobs = self.read(body)["jobs"]
        for item in (jobs[0], jobs[-2], jobs[-1]):
            self.assertIn("finishedAt", item)
            self.assertGreaterEqual(datetime.fromisoformat(item["finishedAt"]), datetime.fromisoformat(item["startedAt"]))
        self.assertEqual(jobs[1]["finishedAt"], old["finishedAt"])

    async def test_waiting_stop_does_not_invent_times(self):
        first = await self.send(mode="chat", targetId=self.ids[0])
        await self.wait_for(lambda: self.ids[0] in self.active)
        waiting = await self.send(mode="chat", targetId=self.ids[0])
        self.assertEqual(self.read(waiting)["jobs"][0]["status"], "pending")
        await self.service.control(self.group["id"], waiting["id"], "stop", self.read(waiting)["revision"])
        await self.wait_for(lambda: self.read(waiting)["status"] == "stopped")
        queued = self.read(waiting)["jobs"][0]
        self.assertNotIn("startedAt", queued)
        self.assertNotIn("finishedAt", queued)
        await self.service.control(self.group["id"], first["id"], "stop", self.read(first)["revision"])
        await self.wait_for(lambda: self.read(first)["status"] == "stopped")
        self.assertIn("finishedAt", self.read(first)["jobs"][0])

    async def test_stop_arriving_during_snapshot_rejects_late_success(self):
        body = await self.send(mode="chat", targetId=self.ids[0])
        await self.wait_for(lambda: self.ids[0] in self.active)
        run = copy.deepcopy(self.service.active[body["id"]])
        item = run["jobs"][0]
        entered, release = asyncio.Event(), asyncio.Event()
        detail = {"id": self.ids[0], "turns": [{"id": item["turnId"], "status": "completed", "items": [{"type": "agentMessage", "text": "迟到"}]}]}

        async def delayed(*_args):
            entered.set()
            await release.wait()
            return copy.deepcopy(detail)

        # Exercise the monitor directly so the stop can land inside its read.
        with patch.object(self.service, "snapshot", side_effect=delayed):
            monitor = asyncio.create_task(self.service._monitor(run, item, self.ids[0]))
            await entered.wait()
            run["status"] = "stopping"
            release.set()
            await monitor
        self.assertEqual(item["status"], "stopped")
        self.assertNotEqual(item.get("brief"), "迟到")
        self.assertNotIn("finishedAt", item)
        _finish_timing(item)
        frozen = item["finishedAt"]
        workflow.finish(run, item, "更迟的回执")
        _finish_timing(item)
        self.assertEqual(item["finishedAt"], frozen)
        # Let the original scheduler finish without leaving a live mock turn.
        await self.finish(self.ids[0], "", "interrupted")

    def test_legacy_and_reused_review_do_not_gain_timestamps(self):
        old = workflow.job("chat", 1)
        old.update(status="done", brief="旧记录")
        run = {"id": "old", "groupId": "group", "mode": "chat", "leader": 1, "status": "complete",
               "members": [{"threadId": "x", "engine": "codex"}], "jobs": [old]}
        self.assertNotIn("finishedAt", public_run(run)["jobs"][0])
        reused = workflow.job("review", 1)
        reused.update(status="done", reusedFrom=["prior"])
        _finish_timing(reused)
        self.assertNotIn("startedAt", reused)
        self.assertNotIn("finishedAt", reused)

    def test_rework_does_not_inherit_prior_attempt_times(self):
        run = incremental.make_run()
        first = incremental.deliver(run, 4)
        first["startedAt"] = "2026-01-01T00:00:00+00:00"
        _finish_timing(first)
        review = workflow.branch_review(run, first)
        workflow.finish(run, review, json.dumps({"decision": "rework", "summary": "修改", "changes": [
            {"member": 4, "reason": "补充边界"},
        ]}))
        second = workflow.latest_work(run)[4]
        self.assertEqual(second["attempt"], 2)
        self.assertNotIn("startedAt", second)
        self.assertNotIn("finishedAt", second)
        self.assertIn("finishedAt", first)


class LateCaptureTimingTests(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = incremental.IncrementalReviewTests.asyncSetUp
    start_turn = incremental.IncrementalReviewTests.start_turn
    emit = incremental.IncrementalReviewTests.emit
    interrupt = incremental.IncrementalReviewTests.interrupt
    finish = incremental.IncrementalReviewTests.finish
    wait_for = incremental.IncrementalReviewTests.wait_for
    send = incremental.IncrementalReviewTests.send
    read = incremental.IncrementalReviewTests.read
    plan = incremental.IncrementalReviewTests.plan
    deliver = incremental.IncrementalReviewTests.deliver
    finish_audit = incremental.IncrementalReviewTests.finish_audit

    async def test_delivery_snapshot_wait_has_no_finished_time(self):
        body = await self.send()
        await self.plan(body, workers=(4,))
        branch = workflow.latest_work(self.read(body))[4]
        (Path(branch["workspace"]["cwd"]) / "file-4.txt").write_text("delivery\n")
        tid = self.ids[3]
        self.threads[tid].setdefault("devwispWorkspaceChanges", {})[self.active[tid]] = [
            {"path": "file-4.txt", "kind": "update", "diff": "+delivery"},
        ]
        entered, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        create = self.service.workspaces.create_review_snapshot

        def delayed(*args, **kwargs):
            entered.set()
            if not release.wait(timeout=5):
                raise RuntimeError("snapshot timeout")
            return create(*args, **kwargs)

        with patch.object(self.service.workspaces, "create_review_snapshot", side_effect=delayed):
            try:
                await self.finish(tid, incremental.DONE)
                await self.wait_for(entered.is_set)
                branch = workflow.latest_work(self.read(body))[4]
                self.assertEqual((branch["status"], branch["phase"]), ("running", "checkingFiles"))
                self.assertNotIn("finishedAt", branch)
            finally:
                release.set()
            await self.wait_for(lambda: workflow.latest_work(self.read(body))[4].get("finishedAt") is not None)
            branch = workflow.latest_work(self.read(body))[4]
            self.assertEqual(branch["status"], "done")
            self.assertFalse(branch.get("checkingDelivery"))
        await self.service.control(self.group["id"], body["id"], "stop", self.read(body)["revision"])
        await self.wait_for(lambda: self.read(body)["status"] == "stopped")

    async def _check_verification_outcome(self, stage, outcome):
        body = await self.send()
        await self.plan(body, workers=(4,))
        if stage == "review":
            await self.deliver(body, 4)
            await self.wait_for(lambda: self.ids[2] in self.active)
        else:
            branch = workflow.latest_work(self.read(body))[4]
            (Path(branch["workspace"]["cwd"]) / "file-4.txt").write_text("delivery\n")
            tid = self.ids[3]
            self.threads[tid].setdefault("devwispWorkspaceChanges", {})[self.active[tid]] = [
                {"path": "file-4.txt", "kind": "update", "diff": "+delivery"},
            ]
        entered, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        original = self.service._review_snapshot if stage == "review" else self.service.workspaces.create_review_snapshot

        def delayed(*args, **kwargs):
            item = args[1] if stage == "review" else None
            if stage == "work" or item.get("checkingReview"):
                entered.set()
                if not release.wait(timeout=8):
                    raise RuntimeError("verification timeout")
                if outcome in ("failure", "stop_failure"):
                    raise ValueError("verification failed")
            return original(*args, **kwargs)

        owner = self.service if stage == "review" else self.service.workspaces
        method = "_review_snapshot" if stage == "review" else "create_review_snapshot"
        with patch.object(owner, method, side_effect=delayed):
            try:
                await self.finish(self.ids[2] if stage == "review" else self.ids[3],
                                  incremental.ACCEPT if stage == "review" else incremental.DONE)
                await self.wait_for(entered.is_set)
                current = self.read(body)
                job = next(job for job in current["jobs"] if job["stage"] == ("branchReview" if stage == "review" else "work"))
                self.assertEqual(job["status"], "running")
                self.assertTrue(job["checkingReview" if stage == "review" else "checkingDelivery"])
                projected = next(task for task in public_run(current)["jobs"] if task["id"] == job["id"])
                self.assertNotIn("finishedAt", projected)
                if outcome.startswith("stop"):
                    await self.service.control(self.group["id"], body["id"], "stop", current["revision"])
                release.set()
                await self.wait_for(lambda: next(task for task in self.read(body)["jobs"] if task["id"] == job["id"]).get("finishedAt") is not None)
                ended = next(task for task in self.read(body)["jobs"] if task["id"] == job["id"])
                self.assertEqual(ended["status"], "stopped" if outcome.startswith("stop") else "blocked" if outcome == "failure" else "done")
                self.assertFalse(ended.get("checkingReview") or ended.get("checkingDelivery"))
                self.assertGreaterEqual(datetime.fromisoformat(ended["finishedAt"]), datetime.fromisoformat(ended["startedAt"]))
            finally:
                release.set()
        if self.read(body)["status"] not in ("stopped", "complete", "stopping"):
            await self.service.control(self.group["id"], body["id"], "stop", self.read(body)["revision"])
        await self.wait_for(lambda: self.read(body)["status"] == "stopped")

    async def test_file_check_failure(self):
        await self._check_verification_outcome("work", "failure")

    async def test_file_check_stop_and_failure_race(self):
        await self._check_verification_outcome("work", "stop_failure")

    async def test_file_check_stop(self):
        await self._check_verification_outcome("work", "stop")

    async def test_review_check_success(self):
        await self._check_verification_outcome("review", "success")

    async def test_review_check_failure(self):
        await self._check_verification_outcome("review", "failure")

    async def test_review_check_stop_and_failure_race(self):
        await self._check_verification_outcome("review", "stop_failure")

    async def test_review_check_stop(self):
        await self._check_verification_outcome("review", "stop")

    async def test_late_invalid_capture_keeps_original_finish_time(self):
        body = await self.send()
        await self.plan(body)
        await self.deliver(body, 4)
        branch = workflow.latest_work(self.read(body))[4]
        finished = branch["finishedAt"]
        detail = self.service.store.detail(branch["id"])
        detail["devwispWorkspaceChanges"] = {branch["turnId"]: [
            {"path": "file-5.txt", "kind": "update", "diff": "+outside scope"},
        ]}
        self.service.store.save_detail(branch["id"], detail)
        await self.service._captured_delivery(branch["id"], branch["turnId"])
        branch = workflow.latest_work(self.read(body))[4]
        self.assertEqual(branch["status"], "blocked")
        self.assertEqual(branch["finishedAt"], finished)
        await self.service.control(self.group["id"], body["id"], "stop", self.read(body)["revision"])
        await self.wait_for(lambda: self.read(body)["status"] == "stopped")
