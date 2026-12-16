"""Independent requirements, bounded native dispatch and actual Git delivery checks."""
from __future__ import annotations

import asyncio
import json
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import test_workgroups as fixture
from api_fixture import request
from devwisp.features.workgroups import workflow
from devwisp.features.workgroups.file_assignments import captured_paths, validate_paths
from devwisp.features.workgroups.store import GroupStore
from devwisp.features.workgroups.workspace_manager import WorkspaceManager


DONE = {"decision": "done", "summary": "交付完成", "evidence": "实际文件和检查通过"}
ACCEPT = {"decision": "accept", "summary": "实际验收通过", "evidence": "核对交付文件与检查结果"}


class ParallelTests(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = fixture.WorkgroupTests.asyncSetUp
    emit = fixture.WorkgroupTests.emit
    interrupt = fixture.WorkgroupTests.interrupt
    finish = fixture.WorkgroupTests.finish
    wait_for = fixture.WorkgroupTests.wait_for
    send = fixture.WorkgroupTests.send
    read = fixture.WorkgroupTests.read

    async def start_turn(self, tid, prompt, *args, **kwargs):
        self.assertNotIn(tid, self.active, "one native conversation must never start two active turns")
        return await fixture.WorkgroupTests.start_turn(self, tid, prompt, *args, **kwargs)

    async def plan(self, body, member, scope):
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "分析需求并确定任务负责人和执行范围", "tasks": [
            {"member": member, "task": body["text"], "scope": scope},
        ]})

    async def accept(self, body):
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], ACCEPT)
        await self.wait_for(lambda: self.read(body)["status"] == "complete")

    async def test_independent_requirements_parallel_and_failure_isolation_overview(self):
        first = await self.send(text="实现模块A")
        await self.plan(first, 2, ["src/a"])
        await self.wait_for(lambda: self.ids[1] in self.active)
        second = await self.send(text="实现模块B")
        await self.plan(second, 3, ["src/b"])
        await self.wait_for(lambda: self.ids[2] in self.active)
        self.assertEqual(set(self.active), set(self.ids[1:3]))
        code, view = await request(self.app, "GET", self.base + "/overview")
        self.assertEqual(code, 200, view)
        self.assertEqual({r["id"] for r in view["requirements"]}, {first["id"], second["id"]})
        self.assertEqual(len(view["teams"]), 2)
        self.assertEqual(view["resources"], {"concurrency": 4, "running": 2, "memberCount": 5})
        self.assertEqual({t["requirementId"] for t in view["teams"]}, {first["id"], second["id"]})
        await self.finish(self.ids[1], {"decision": "blocked", "summary": "模块A校验未通过", "evidence": "实际失败"})
        await self.wait_for(lambda: self.read(first)["status"] == "blocked")
        await self.finish(self.ids[2], DONE)
        await self.accept(second)
        _, view = await request(self.app, "GET", self.base + "/overview")
        self.assertEqual([r["id"] for r in view["requirements"]], [first["id"]])
        self.assertEqual(view["totalReview"]["accepted"], 1)
        self.assertEqual(self.read(first)["status"], "blocked")

    async def test_overview_includes_active_requirements_beyond_transcript_page(self):
        first = await self.send(mode="chat", targetId=self.ids[0])
        await self.wait_for(lambda: self.ids[0] in self.active)
        for index in range(34):
            await self.send(mode="chat", targetId=self.ids[0], text=f"排队需求{index}")
        code, view = await request(self.app, "GET", self.base + "/overview")
        self.assertEqual(code, 200, view)
        self.assertEqual(len(view["requirements"]), 35)
        _, page = await request(self.app, "GET", self.base)
        self.assertEqual(len(page["rounds"]), 30)
        self.assertIsNotNone(page["before"])
        self.assertIn(first["id"], {run["id"] for run in view["requirements"]})

    async def test_overlapping_paths_wait_until_other_requirement_is_accepted(self):
        first = await self.send(text="修改目录")
        await self.plan(first, 2, ["src"])
        await self.wait_for(lambda: self.ids[1] in self.active)
        second = await self.send(text="修改子文件")
        await self.plan(second, 3, ["src/a.ts"])
        await self.wait_for(lambda: self.read(second)["jobs"][-1].get("phase") == "waitingFiles")
        self.assertNotIn(self.ids[2], self.active)
        await self.finish(self.ids[1], DONE)
        await self.wait_for(lambda: self.ids[0] in self.active)
        self.assertNotIn(self.ids[2], self.active, "delivered files stay reserved through final acceptance")
        await self.finish(self.ids[0], ACCEPT)
        await self.wait_for(lambda: self.ids[2] in self.active)
        await self.finish(self.ids[2], DONE)
        await self.accept(second)
        self.assertEqual(self.read(first)["status"], "complete")

    async def test_waiting_file_does_not_delay_independent_sibling_or_poll_native_chat(self):
        first = await self.send(text="更新并窗")
        await self.plan(first, 2, ["pane"])
        await self.wait_for(lambda: self.ids[1] in self.active)
        second = await self.send(text="并窗和附件")
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "分工", "tasks": [
            {"member": 3, "task": "并窗菜单", "scope": ["pane/menu"]},
            {"member": 4, "task": "附件", "scope": ["attachment"]},
        ]})
        await self.wait_for(lambda: self.ids[3] in self.active and
                            self.read(second)["jobs"][1].get("phase") == "waitingFiles")
        run = self.service.active[second["id"]]
        waiting = run["jobs"][1]
        with patch.object(self.service.queue, "_active_turn_id", new_callable=AsyncMock) as check:
            self.assertFalse(await self.service._dispatch(run, waiting, run["members"][2]))
            check.assert_not_awaited()
        self.assertIsNone(self.service.store.session_owner(self.ids[2]))
        await self.finish(self.ids[3], DONE)
        await self.finish(self.ids[1], DONE)
        await self.accept(first)
        await self.wait_for(lambda: self.ids[2] in self.active)
        await self.finish(self.ids[2], DONE)
        await self.accept(second)

    async def test_partial_plans_queue_in_admission_order_behind_rework(self):
        store = self.service.store
        with patch.object(self.service, "schedule"):
            earlier = self.read(await self.send(text="稍后才分工"))
            later = self.read(await self.send(text="先分工"))
        for run, path in [(later, "a"), (earlier, "b")]:
            run["jobs"] = [workflow.job("work", 2, scope=["common"]), workflow.job("work", 3, scope=[path])]

        def claim(run, index):
            task = run["jobs"][index]
            return store.claim(run["id"], task["id"], workflow.write_paths(run, task), run=run)

        shared = workflow.write_paths(later, later["jobs"][0])
        self.assertTrue(store.claim("owner", "original", shared))
        store.release_claim("original", delivered=True)
        self.assertTrue(claim(later, 1))
        self.assertTrue(claim(earlier, 1))
        self.assertFalse(claim(later, 0))
        self.assertTrue(store.claim("owner", "rework", shared))
        store.release_round("owner")
        self.assertFalse(claim(earlier, 0))
        self.assertTrue(claim(later, 0))
        self.assertFalse(claim(earlier, 0))
        store.release_round(later["id"])
        self.assertTrue(claim(earlier, 0))

    async def test_busy_member_scope_reserved_before_opposite_plan_can_start(self):
        busy = await self.send(mode="chat", targetId=self.ids[2], text="占用会话")
        await self.wait_for(lambda: self.ids[2] in self.active)
        first = await self.send(text="并窗和输入框")
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "分工", "tasks": [
            {"member": 2, "task": "并窗", "scope": ["pane"]},
            {"member": 3, "task": "输入框", "scope": ["composer"]},
        ]})
        await self.wait_for(lambda: self.ids[1] in self.active)
        self.assertIn("其他成员的交付由负责人验收", self.sent[-1][1])
        second = await self.send(text="图片粘贴和并窗菜单")
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "分工", "tasks": [
            {"member": 4, "task": "粘贴", "scope": ["composer/input"]},
            {"member": 5, "task": "菜单", "scope": ["pane"]},
        ]})
        await self.wait_for(lambda: self.read(second)["jobs"][-1].get("phase") == "waitingFiles")
        self.assertNotIn(self.ids[3], self.active)
        await self.finish(self.ids[2], "完成")
        await self.wait_for(lambda: self.read(busy)["status"] == "complete" and self.ids[2] in self.active)
        await self.finish(self.ids[1], DONE)
        await self.finish(self.ids[2], DONE)
        await self.accept(first)
        await self.wait_for(lambda: set(self.active) == set(self.ids[3:5]))
        await self.finish(self.ids[3], DONE)
        await self.finish(self.ids[4], DONE)
        await self.accept(second)

    async def test_restart_reserves_missing_sibling_of_partial_legacy_plan(self):
        store = self.service.store
        with patch.object(self.service, "schedule"):
            run = self.read(await self.send(text="已交付并窗，待修改输入框"))
        pane = workflow.job("work", 2, scope=["pane"])
        composer = workflow.job("work", 3, scope=["composer"])
        pane["status"] = "done"
        run.update(status="active", workflowVersion=1, jobs=[pane, composer])
        store.save(run)
        self.assertTrue(store.claim(run["id"], pane["id"], workflow.write_paths(run, pane)))
        store.release_claim(pane["id"], delivered=True)
        store.reconcile_claims()
        paths = workflow.write_paths(run, composer)
        self.assertFalse(store.claim("later", "later-job", paths))
        self.assertTrue(store.claim(run["id"], composer["id"], paths, run=run))

    async def test_legacy_failed_branch_yields_to_earlier_waiter_without_losing_deliveries(self):
        await self.service.close()
        store = self.service.store
        with patch.object(self.service, "schedule"):
            first = self.read(await self.send(text="并窗和共享输入框"))
            second = self.read(await self.send(text="图片粘贴和菜单"))
        pane = workflow.job("work", 2, "并窗", ["pane"])
        composer = workflow.job("work", 3, "共享输入框", ["composer", "chat"])
        paste = workflow.job("work", 3, "图片粘贴", ["composer"])
        previous = workflow.job("work", 3, "旧尝试", ["composer"])
        menu = workflow.job("work", 2, "菜单", ["pane"])
        editor = workflow.job("work", 4, "队列编辑", ["editor"])
        pane.update(status="done")
        editor.update(status="done")
        previous.update(status="superseded", workspace={"kind": "paths"})
        paste.update(status="blocked", workspace={"kind": "paths"})
        for run, jobs in [(first, [pane, composer]), (second, [previous, paste, menu, editor])]:
            run.update(status="active", workflowVersion=1, jobs=jobs)
            store.save(run)
            for task in jobs:
                if task["status"] != "pending":
                    self.assertTrue(store.claim(run["id"], task["id"], workflow.write_paths(run, task)))
                    store.release_claim(task["id"], delivered=True)
        chat = workflow.write_paths(first, composer)[1:]
        self.assertTrue(store.claim("prior-review", "chat-delivery", chat))
        store.release_claim("chat-delivery", delivered=True)

        def claim(run, item):
            return store.claim(run["id"], item["id"], workflow.write_paths(run, item))

        self.assertFalse(claim(first, composer))
        self.assertFalse(claim(second, menu))
        store.reconcile_claims()
        store.reconcile_claims()
        self.assertFalse(claim(second, paste))
        self.assertFalse(claim(first, composer))
        self.assertTrue(store.claim("prior-review", "chat-rework", chat))
        self.assertFalse(claim(first, composer))
        store.release_round("prior-review")
        self.assertTrue(claim(first, composer))
        self.assertFalse(claim(second, menu))
        self.assertFalse(store.claim(first["id"], "other", workflow.write_paths(second, editor)))
        self.assertEqual(self.read(second)["jobs"], second["jobs"])
        store.release_round(first["id"])
        self.assertTrue(claim(second, paste))
        self.assertTrue(claim(second, menu))

    async def test_same_native_session_competition_and_single_chat_delivery_lock(self):
        first = await self.send(text="会话任务A")
        await self.plan(first, 2, ["a"])
        await self.wait_for(lambda: self.ids[1] in self.active)
        second = await self.send(text="会话任务B")
        await self.plan(second, 2, ["b"])
        await self.wait_for(lambda: self.read(second)["jobs"][-1].get("phase") == "waitingChat")
        code, _ = await request(self.app, "POST", f"/api/v1/codex/threads/{self.ids[1]}/turns",
                                {"prompt": "单聊竞争", "direct": True})
        self.assertEqual(code, 409)
        self.assertEqual(sum(tid == self.ids[1] for tid, _, _ in self.sent), 1)
        await self.finish(self.ids[1], DONE)
        await self.wait_for(lambda: sum(tid == self.ids[1] for tid, _, _ in self.sent) == 2)
        await self.finish(self.ids[1], DONE)
        await self.accept(first)
        await self.accept(second)

    async def test_concurrency_limit_is_independent_of_member_count(self):
        code, group = await request(self.app, "PUT", self.base, {**self.config, "revision": 1, "executionConcurrency": 2})
        self.assertEqual(code, 200, group)
        body = await self.send(mode="chat", revision=2)
        await self.wait_for(lambda: len(self.active) == 2)
        await asyncio.sleep(0.15)
        self.assertEqual(len(self.sent), 2)
        for _ in range(5):
            await self.wait_for(lambda: bool(self.active))
            tid = next(iter(self.active))
            await self.finish(tid, "收到")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        self.assertEqual(len(self.sent), 5)
        self.assertEqual(len(group["members"]), 5)

    async def test_team_reviewer_returning_done_gets_one_correction_without_repeating_work(self):
        body = await self.send(text="核查排队位置")
        lead, worker, reviewer = self.ids[:3]
        await self.wait_for(lambda: lead in self.active)
        await self.finish(lead, {"summary": "分工", "teams": [
            {"title": "验收", "leader": 3, "tasks": [{"member": 2, "task": "复验", "scope": ["tests"]}]},
        ]})
        await self.wait_for(lambda: worker in self.active)
        await self.finish(worker, DONE)
        await self.wait_for(lambda: reviewer in self.active)
        original = self.read(body)["jobs"][-1]
        await self.finish(reviewer, {**DONE, "next": "待验收。"})
        await self.wait_for(lambda: reviewer in self.active)
        run = self.read(body)
        correction = run["jobs"][-1]
        self.assertEqual(correction["correctionFor"], original["id"])
        self.assertEqual(correction["stage"], "teamReview")
        self.assertEqual(run["teams"][0]["reviewId"], correction["id"])
        self.assertIn("补充明确的审核结论", self.sent[-1][1])
        self.assertNotIn(lead, self.active)
        await self.finish(reviewer, {**DONE, "next": "待验收。"})
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        blocked = self.read(body)
        self.assertIn("缺少审核结论", blocked["jobs"][-1]["brief"])
        self.assertEqual(blocked["jobs"][-1]["next"], "")
        self.assertEqual(len(self.sent), 4)
        await self.service.control(self.group["id"], body["id"], "retry", blocked["revision"])
        await self.wait_for(lambda: lead in self.active)
        self.assertNotIn(reviewer, self.active)
        await self.accept(body)
        self.assertEqual(sum(job["stage"] == "work" for job in self.read(body)["jobs"]), 1)

    async def test_hierarchical_acceptance_and_targeted_rework_persist_after_restart(self):
        body = await self.send(text="两个团队共同交付")
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "分析需求，分配两名负责人", "teams": [
            {"title": "团队A", "leader": 2, "tasks": [{"member": 3, "task": "实现A", "scope": ["a"]}]},
            {"title": "团队B", "leader": 4, "tasks": [{"member": 5, "task": "实现B", "scope": ["b"]}]},
        ]})
        await self.wait_for(lambda: self.ids[2] in self.active and self.ids[4] in self.active)
        await self.finish(self.ids[2], DONE)
        await self.finish(self.ids[4], DONE)
        await self.wait_for(lambda: self.ids[1] in self.active and self.ids[3] in self.active)
        self.assertNotIn(self.ids[0], self.active)
        team_prompt = next(prompt for tid, prompt, _ in self.sent if tid == self.ids[1])
        self.assertIn("团队A", team_prompt)
        self.assertNotIn("团队B", team_prompt)
        self.assertNotIn("总验收可按团队打回", team_prompt)
        self.assertIn("只能通过 changes", team_prompt)
        await self.finish(self.ids[1], ACCEPT)
        await self.finish(self.ids[3], ACCEPT)
        await self.wait_for(lambda: self.ids[0] in self.active)
        self.assertIn("总验收可按团队打回", self.sent[-1][1])
        team = self.read(body)["teams"][0]
        await self.finish(self.ids[0], {"decision": "rework", "summary": "只退回团队A", "teams": [
            {"teamId": team["id"], "reason": "团队A补充边界核验"},
        ]})
        await self.wait_for(lambda: self.ids[1] in self.active)
        self.assertIn("团队A补充边界核验", self.sent[-1][1])
        await self.finish(self.ids[1], {"decision": "rework", "summary": "退回对应执行分支", "changes": [
            {"member": 3, "reason": "补充A的边界条件"},
        ]})
        await self.wait_for(lambda: self.ids[2] in self.active)
        before = self.read(body)
        rework = before["jobs"][-1]
        self.assertEqual(rework["teamId"], team["id"])
        self.assertEqual(rework["parentReviewId"], before["jobs"][-2]["id"])
        count = len(self.sent)
        await self.service.close()
        await self.service.start()
        await self.wait_for(lambda: (self.ids[2], self.active[self.ids[2]]) in self.service.watching)
        self.assertEqual(len(self.sent), count)
        await self.finish(self.ids[2], DONE)
        await self.wait_for(lambda: self.ids[0] in self.active)
        self.assertNotIn(self.ids[1], self.active)
        await self.accept(body)
        final = self.read(body)
        self.assertEqual([t["status"] for t in final["teams"]], ["accepted", "accepted"])
        self.assertEqual(sum(tid == self.ids[4] for tid, _, _ in self.sent), 1)
        self.assertEqual(sum(tid == self.ids[3] for tid, _, _ in self.sent), 1)
        self.assertEqual(final["mergeCheck"]["status"], "merged")

    async def test_queued_editor_and_scheduler_share_lock_and_edit_is_dispatched(self):
        first = await self.send(mode="chat", targetId=self.ids[1], text="先执行")
        await self.wait_for(lambda: self.ids[1] in self.active)
        second = await self.send(mode="chat", targetId=self.ids[1], text="旧内容")
        self.assertEqual(self.read(second)["status"], "queued")
        self.assertIs(self.service.round_lock(self.group["id"], second["id"]), self.service.round_lock(self.group["id"]))
        path = f'{self.base}/rounds/{second["id"]}/queued-message'
        code, value = await request(self.app, "PATCH", path, {"revision": 1, "requestId": "parallel-edit-1",
                                                            "text": "新的需求内容", "targetId": self.ids[1]})
        self.assertEqual(code, 200, value)
        await self.finish(self.ids[1], "完成第一条")
        await self.wait_for(lambda: self.ids[1] in self.active)
        self.assertIn("新的需求内容", self.sent[-1][1])
        self.assertNotIn("旧内容", self.sent[-1][1])
        await self.finish(self.ids[1], "编辑后执行完成")
        await self.wait_for(lambda: self.read(second)["status"] == "complete")
        self.assertEqual(self.read(first)["status"], "complete")

    async def test_native_approval_restores_and_does_not_consume_another_session(self):
        body = await self.send(mode="chat", targetId=self.ids[0])
        await self.wait_for(lambda: bool(self.service.watching))
        turn_id = self.active[self.ids[0]]
        self.codex._server_requests["restore-approval"] = {"method": "item/commandExecution/requestApproval", "params": {
            "threadId": self.ids[0], "turnId": turn_id,
        }}
        await self.codex._emit({"type": "server_request", "request_id": "restore-approval",
                               "params": {"threadId": self.ids[0], "turnId": turn_id}})
        await self.wait_for(lambda: self.read(body)["jobs"][0].get("phase") == "approval")
        await self.service.close()
        await self.service.start()
        await self.wait_for(lambda: ("server", "restore-approval") in self.service.approval_requests)
        await self.emit(self.ids[0], "item/started", item={"type": "commandExecution"})
        other = await self.send(mode="chat", targetId=self.ids[1])
        await self.wait_for(lambda: self.ids[1] in self.active)
        self.assertEqual(self.read(body)["jobs"][0]["phase"], "approval")
        await self.finish(self.ids[1], "其他会话继续执行")
        self.codex._server_requests.pop("restore-approval")
        await self.codex._emit({"type": "server_request.resolved", "request_id": "restore-approval"})
        await self.wait_for(lambda: self.read(body)["jobs"][0]["phase"] == "reasoning")
        await self.finish(self.ids[0], "审批后完成")
        await self.wait_for(lambda: self.read(body)["status"] == "complete" and self.read(other)["status"] == "complete")

    async def test_old_round_recovery_does_not_replan_or_duplicate_native_turn(self):
        await self.service.close()
        with patch.object(self.service, "schedule"):
            body = await self.send(targetId=self.ids[1])
        run = self.read(body)
        run.pop("workflowVersion", None)
        run.pop("teams", None)
        run.pop("requirement", None)
        run["status"] = "queued"
        run["jobs"] = [workflow.job("work", 2, "旧群需求", ["old"])]
        self.service.store.save(run)
        await self.service.start()
        await self.wait_for(lambda: self.ids[1] in self.active)
        self.assertEqual(self.read(body)["workflowVersion"], 1)
        self.assertEqual(sum(tid == self.ids[0] for tid, _, _ in self.sent), 0)
        count = len(self.sent)
        await self.service.close()
        await self.service.start()
        await self.wait_for(lambda: bool(self.service.watching))
        self.assertEqual(len(self.sent), count)
        await self.finish(self.ids[1], DONE)
        await self.accept(body)

    async def test_stopping_one_requirement_preserves_other_active_delivery(self):
        first = await self.send(text="要停止的需求")
        await self.plan(first, 2, ["a"])
        await self.wait_for(lambda: self.ids[1] in self.active)
        second = await self.send(text="继续交付的需求")
        await self.plan(second, 3, ["b"])
        await self.wait_for(lambda: self.ids[2] in self.active)
        await self.service.control(self.group["id"], first["id"], "stop", self.read(first)["revision"])
        await self.wait_for(lambda: self.read(first)["status"] == "stopped")
        self.assertIn(self.ids[2], self.active)
        self.app.state.deepseek.interrupt.assert_not_awaited()
        self.app.state.claude_code.interrupt.assert_awaited_once()
        await self.finish(self.ids[2], DONE)
        await self.accept(second)

    async def test_stop_during_workspace_preparation_does_not_start_a_native_turn(self):
        entered, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        prepare = self.service.workspaces.prepare

        def delayed(run, item):
            entered.set()
            if not release.wait(timeout=4):
                raise RuntimeError("test workspace preparation timed out")
            return prepare(run, item)

        with patch.object(self.service.workspaces, "prepare", side_effect=delayed):
            body = await self.send()
            await self.plan(body, 2, ["a"])
            await self.wait_for(entered.is_set)
            await self.service.control(self.group["id"], body["id"], "stop", self.read(body)["revision"])
            release.set()
            await self.wait_for(lambda: self.read(body)["status"] == "stopped")
        self.assertEqual([tid for tid, _, _ in self.sent], [self.ids[0]])

    async def test_unknown_delivery_survives_restart_and_reserves_native_session(self):
        self.app.state.claude_code.start_turn.side_effect = TimeoutError()
        first = await self.send()
        await self.plan(first, 2, ["a"])
        await self.wait_for(lambda: self.read(first)["status"] == "blocked")
        self.assertEqual(self.read(first)["jobs"][-1]["status"], "unknown")
        self.app.state.claude_code.start_turn.side_effect = self.start_turn
        await self.service.close()
        await self.service.start()
        second = await self.send()
        await self.plan(second, 2, ["b"])
        await self.wait_for(lambda: self.read(second)["jobs"][-1].get("phase") == "waitingChat")
        self.assertNotIn(self.ids[1], self.active)
        await self.service.control(self.group["id"], first["id"], "stop", self.read(first)["revision"])
        await self.wait_for(lambda: self.ids[1] in self.active)
        self.assertEqual(self.app.state.claude_code.start_turn.await_count, 2)
        await self.finish(self.ids[1], DONE)
        await self.accept(second)

    async def test_native_file_history_uses_actual_capture_and_rejects_scope_violation(self):
        body = await self.send()
        await self.plan(body, 2, ["src"])
        await self.wait_for(lambda: self.ids[1] in self.active)
        turn_id = self.active[self.ids[1]]
        self.threads[self.ids[1]]["devwispWorkspaceChanges"] = {
            turn_id: [{"path": "src/actual.py", "kind": "update", "diff": "+real change"}],
        }
        await self.finish(self.ids[1], DONE)
        await self.accept(body)
        other = await self.send(text="根据真实历史继续安排")
        await self.wait_for(lambda: self.ids[0] in self.active)
        self.assertIn("src/actual.py", self.sent[-1][1])
        await self.finish(self.ids[0], {"summary": "安排受限范围", "tasks": [
            {"member": 3, "task": "只允许safe", "scope": ["safe"]},
        ]})
        await self.wait_for(lambda: self.ids[2] in self.active)
        turn_id = self.active[self.ids[2]]
        self.threads[self.ids[2]]["devwispWorkspaceChanges"] = {
            turn_id: [{"path": "unsafe/file.py", "kind": "update", "diff": "+outside scope"}],
        }
        await self.finish(self.ids[2], DONE)
        await self.wait_for(lambda: self.read(other)["status"] == "blocked")
        self.assertIn("范围外", self.read(other)["jobs"][-1]["brief"])
        self.assertNotIn(self.ids[0], self.active)

    async def test_attempt_screenshots_do_not_change_reviewed_delivery(self):
        body = {"id": str(uuid4()), "mode": "develop", "text": "修复编辑浮窗并验收", "revision": 1}
        code, created = await request(self.app, "POST", self.base + "/messages", body)
        self.assertEqual(code, 200, created)
        await self.plan(body, 2, ["editor.ts"])
        worker = self.ids[1]
        await self.wait_for(lambda: worker in self.active)
        item = workflow.latest_work(self.read(body))[2]
        directory = workflow.screenshot_dir(item["id"])
        self.assertIn(str(directory), self.sent[-1][1])
        (Path(self.threads[worker]["cwd"]) / "editor.ts").write_text("updated")
        turn = self.threads[worker]["turns"][-1]
        turn["items"].append({"id": "edit", "type": "fileChange", "status": "completed", "changes": [
            {"path": "editor.ts", "kind": "update"},
            {"path": str(directory / "before.PNG"), "kind": "add"},
        ]})
        await self.finish(worker, DONE)
        await self.accept(body)
        branch = workflow.latest_work(self.read(body))[2]
        self.assertEqual(branch["changedFiles"], ["editor.ts"])
        self.service.store.attach_changes(worker, turn["id"], [
            {"path": str(directory / "after.webp"), "kind": "add"},
        ])
        await self.service._captured_delivery(item["id"], turn["id"])
        result = self.read(body)
        self.assertEqual(result["status"], "complete")
        self.assertEqual(workflow.latest_work(result)[2]["deliveryVersion"], branch["deliveryVersion"])

    def test_screenshot_exception_is_limited_to_direct_images_for_this_attempt(self):
        job_id = str(uuid4())
        directory = workflow.screenshot_dir(job_id)
        directory.mkdir()
        self.addCleanup(directory.rmdir)
        root = Path(self.threads[self.ids[1]]["cwd"])
        link = directory / "link.png"
        link.symlink_to(root / "outside.png")
        self.addCleanup(link.unlink)
        for change in [
            {"path": str(workflow.screenshot_dir(str(uuid4())) / "other.png")},
            {"path": str(directory / "script.py")},
            {"path": str(directory / "sub" / "nested.jpg")},
            {"path": str(directory / ".." / "outside.png")},
            {"path": str(link)},
            {"path": str(directory / "after.jpeg"), "kind": {"move_path": "outside.ts"}},
        ]:
            with self.subTest(change=change):
                detail = {"devwispWorkspaceChanges": {"turn": [change]}}
                paths = captured_paths(detail, "turn", job_id)
                with self.assertRaises(ValueError):
                    validate_paths(root, ["editor.ts"], paths)

    async def test_native_edits_survive_late_shared_directory_metadata(self):
        body = await self.send()
        await self.plan(body, 2, ["src"])
        worker = self.ids[1]
        await self.wait_for(lambda: worker in self.active)
        turn = self.threads[worker]["turns"][-1]
        turn["items"].append({"id": "edit-1", "type": "fileChange", "status": "completed", "changes": [
            {"path": "src/old.ts", "kind": {"type": "update", "move_path": "src/new.ts"}},
        ]})
        await self.finish(worker, DONE)
        await self.wait_for(lambda: self.ids[0] in self.active)
        item = workflow.latest_work(self.read(body))[2]
        store = self.service.store
        store.attach_changes(worker, turn["id"], [{"path": "pnpm-lock.yaml", "kind": "update"}])
        await self.service._captured_delivery(item["id"], turn["id"])
        branch = workflow.latest_work(self.read(body))[2]
        self.assertEqual(branch["status"], "done")
        self.assertEqual(branch["changedFiles"], ["src/new.ts", "src/old.ts"])
        await self.accept(body)

    async def test_late_scope_failure_keeps_sibling_running_and_rechecks_team(self):
        body = await self.send()
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], {"summary": "分工", "teams": [
            {"title": "输入框", "leader": 2, "tasks": [{"member": 3, "task": "输入", "scope": ["src"]}]},
            {"title": "验收", "leader": 4, "tasks": [{"member": 5, "task": "验收", "scope": ["tests"]}]},
        ]})
        await self.wait_for(lambda: self.ids[2] in self.active and self.ids[4] in self.active)
        other_turn = self.active[self.ids[4]]
        self.threads[self.ids[2]]["turns"][-1]["items"].append({
            "id": "edit-input", "type": "fileChange", "status": "completed",
            "changes": [{"path": "src/input.ts", "kind": "update"}],
        })
        await self.finish(self.ids[2], {**DONE, "next": "等待成员 5 验收"})
        await self.wait_for(lambda: self.ids[1] in self.active)
        item = workflow.latest_work(self.read(body))[3]
        self.service.store.attach_changes(self.ids[2], item["turnId"], [
            {"path": "pnpm-lock.yaml", "kind": "update", "contentVerified": True},
        ])
        await self.service._captured_delivery(item["id"], item["turnId"])
        run = self.read(body)
        self.assertEqual(run["status"], "active")
        branch = workflow.latest_work(run)[3]
        self.assertIn("pnpm-lock.yaml", branch["brief"])
        self.assertFalse(branch["next"])
        await self.finish(self.ids[1], ACCEPT)
        await self.wait_for(lambda: self.read(body)["jobs"][-1]["status"] == "superseded")
        await self.service.control(self.group["id"], body["id"], "retry", self.read(body)["revision"])
        await self.wait_for(lambda: self.ids[2] in self.active)
        self.assertEqual(self.active[self.ids[4]], other_turn)
        await self.finish(self.ids[2], DONE)
        self.assertNotIn(self.ids[1], self.active)
        await self.finish(self.ids[4], DONE)
        self.assertNotIn(self.ids[3], self.active)
        await self.accept(body)

    async def test_git_dispatch_reuses_native_binding_then_restores_single_chat_workspace(self):
        root = Path(self.group["members"][0]["cwd"])
        WorkspaceManager.git(root, "init")
        (root / "a.txt").write_text("base\n")
        WorkspaceManager.git(root, "add", "a.txt")
        WorkspaceManager.git(root, "commit", "-m", "base")
        worker = self.ids[1]

        async def bind(thread_id, cwd):
            self.threads[thread_id]["cwd"] = str(cwd)
            return {"cwd": str(cwd)}
        self.app.state.claude_code.set_workspace = AsyncMock(side_effect=bind)
        captured = []

        async def delayed_start(thread_id, prompt, *args, **kwargs):
            turn_id = await self.start_turn(thread_id, prompt, *args, **kwargs)
            native_input = SimpleNamespace(turn_id=turn_id, ready=asyncio.Event())
            self.app.state.claude_code._turn_inputs[thread_id] = native_input

            async def read_cwd():
                await asyncio.sleep(0.03)
                captured.append(self.threads[thread_id]["cwd"])
                native_input.ready.set()
                self.app.state.claude_code._turn_inputs.pop(thread_id, None)
            asyncio.create_task(read_cwd())
            return turn_id

        self.app.state.claude_code.start_turn.side_effect = delayed_start
        body = await self.send(text="更新a")
        await self.plan(body, 2, ["a.txt"])
        await self.wait_for(lambda: worker in self.active and self.service.queue.store.thread_workspace(worker) == str(root))
        item = self.read(body)["jobs"][-1]
        isolated = Path(item["workspace"]["cwd"])
        self.assertNotEqual(isolated, root)
        self.assertEqual(captured, [str(isolated)])
        self.assertEqual(self.threads[worker]["cwd"], str(root))
        self.assertEqual(self.service.queue.store.thread_workspace(worker), str(root))
        (isolated / "a.txt").write_text("delivered\n")
        await self.finish(worker, DONE)
        await self.wait_for(lambda: self.ids[0] in self.active)
        self.assertEqual((root / "a.txt").read_text(), "base\n")
        self.assertEqual(self.read(body)["mergeCheck"]["status"], "passed")
        await self.finish(self.ids[0], ACCEPT)
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        self.assertEqual((root / "a.txt").read_text(), "delivered\n")
        owner = self.service.store.file_history(self.group["members"])
        self.assertTrue(any(r["path"] == str(root / "a.txt") and r["thread_id"] == worker for r in owner))

    async def test_recovery_finishes_persisted_acceptance_and_removes_terminal_leases(self):
        root = Path(self.group["members"][0]["cwd"])
        WorkspaceManager.git(root, "init")
        (root / "a.txt").write_text("base\n")
        WorkspaceManager.git(root, "add", "a.txt")
        WorkspaceManager.git(root, "commit", "-m", "base")

        async def bind(thread_id, cwd):
            self.threads[thread_id]["cwd"] = str(cwd)
        self.app.state.claude_code.set_workspace = AsyncMock(side_effect=bind)
        body = await self.send()
        await self.plan(body, 2, ["a.txt"])
        await self.wait_for(lambda: self.ids[1] in self.active)
        item = self.read(body)["jobs"][-1]
        (Path(item["workspace"]["cwd"]) / "a.txt").write_text("recovered delivery\n")
        await self.finish(self.ids[1], DONE)
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.service.close()
        await self.finish(self.ids[0], ACCEPT)
        run = self.read(body)
        run["jobs"][-1].update(status="done", verdict="accept", evidence="真实总验收回执已持久化")
        self.service.store.save(run)
        count = len(self.sent)
        await self.service.start()
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        self.assertEqual(len(self.sent), count)
        self.assertEqual((root / "a.txt").read_text(), "recovered delivery\n")
        # A process can exit between saving complete and releasing its lease.
        self.service.store.claim(body["id"], "crash-before-release", [root / "a.txt"])
        await self.service.close()
        await self.service.start()
        self.assertEqual(self.service.store.db.execute("SELECT COUNT(*) FROM workgroup_file_claims").fetchone()[0], 0)

    async def test_restart_before_local_cwd_capture_preserves_isolation_until_ready(self):
        root = Path(self.group["members"][0]["cwd"])
        WorkspaceManager.git(root, "init")
        (root / "a.txt").write_text("base\n")
        WorkspaceManager.git(root, "add", "a.txt")
        WorkspaceManager.git(root, "commit", "-m", "base")
        worker = self.ids[1]
        engine = self.app.state.claude_code
        self.addCleanup(engine._turn_inputs.pop, worker, None)

        async def bind(thread_id, cwd):
            self.threads[thread_id]["cwd"] = str(cwd)

        async def delayed_start(thread_id, prompt, *args, **kwargs):
            turn_id = await self.start_turn(thread_id, prompt, *args, **kwargs)
            engine._turn_inputs[thread_id] = SimpleNamespace(turn_id=turn_id, ready=asyncio.Event())
            return turn_id

        engine.set_workspace = AsyncMock(side_effect=bind)
        engine.start_turn.side_effect = delayed_start
        body = await self.send()
        await self.plan(body, 2, ["a.txt"])
        await self.wait_for(lambda: worker in self.active and self.read(body)["jobs"][-1]["status"] == "running")
        native_input = engine._turn_inputs[worker]
        isolated = self.read(body)["jobs"][-1]["workspace"]["cwd"]
        await self.service.close()
        self.assertEqual(self.threads[worker]["cwd"], isolated)
        await self.service.start()
        await self.wait_for(lambda: bool(self.service.watching))
        self.assertEqual(self.threads[worker]["cwd"], isolated)
        native_input.ready.set()
        await self.wait_for(lambda: self.threads[worker]["cwd"] == str(root))
        engine._turn_inputs.pop(worker, None)
        self.assertEqual(sum(tid == worker for tid, _, _ in self.sent), 1)
        await self.finish(worker, DONE)
        await self.accept(body)

    async def test_team_review_waits_for_actual_delivery_scan_while_other_team_can_review(self):
        root = Path(self.group["members"][0]["cwd"])
        WorkspaceManager.git(root, "init")
        for name in ("a.txt", "b.txt"):
            (root / name).write_text("base\n")
        WorkspaceManager.git(root, "add", "a.txt", "b.txt")
        WorkspaceManager.git(root, "commit", "-m", "base")

        async def bind(thread_id, cwd):
            self.threads[thread_id]["cwd"] = str(cwd)
        for engine in (self.app.state.claude_code, self.app.state.deepseek):
            engine.set_workspace = AsyncMock(side_effect=bind)
        entered, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)
        collect = self.service.workspaces.collect

        def delayed(run, item):
            if item["member"] == 3:
                entered.set()
                if not release.wait(timeout=4):
                    raise RuntimeError("delivery scan timeout")
            return collect(run, item)

        with patch.object(self.service.workspaces, "collect", side_effect=delayed):
            body = await self.send()
            await self.wait_for(lambda: self.ids[0] in self.active)
            await self.finish(self.ids[0], {"summary": "按团队验收真实交付", "teams": [
                {"title": "A", "leader": 2, "tasks": [{"member": 3, "task": "A", "scope": ["a.txt"]}]},
                {"title": "B", "leader": 4, "tasks": [{"member": 5, "task": "B", "scope": ["b.txt"]}]},
            ]})
            await self.wait_for(lambda: self.ids[2] in self.active and self.ids[4] in self.active)
            for item in workflow.latest_work(self.read(body)).values():
                (Path(item["workspace"]["cwd"]) / item["scope"][0]).write_text("delivered\n")
            await self.finish(self.ids[2], DONE)
            await self.wait_for(entered.is_set)
            await self.finish(self.ids[4], DONE)
            await self.wait_for(lambda: self.ids[3] in self.active)
            self.assertNotIn(self.ids[1], self.active)
            branch = workflow.latest_work(self.read(body))[3]
            self.assertEqual((branch["status"], branch["phase"]), ("running", "checkingFiles"))
            release.set()
            await self.wait_for(lambda: self.ids[1] in self.active)
            await self.finish(self.ids[1], ACCEPT)
            await self.finish(self.ids[3], ACCEPT)
            await self.accept(body)


class GitDeliveryTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name) / "repo"
        self.root.mkdir()
        self.manager = WorkspaceManager(Path(directory.name) / "isolated")
        self.git = self.manager.git
        self.git(self.root, "init")
        for name in ("a.txt", "b.txt"):
            (self.root / name).write_text("base\n")
        self.git(self.root, "add", ".")
        self.git(self.root, "commit", "-m", "base")
        members = [{"threadId": str(i), "cwd": str(self.root), "name": str(i), "engine": "codex"} for i in range(3)]
        self.run_data = {"id": str(uuid4()), "groupId": "group", "mode": "develop", "text": "任务",
                         "leader": 1, "target": 0, "status": "active", "members": members, "jobs": []}

    def branch(self, member, scope):
        item = workflow.job("work", member, "修改并检查", scope)
        self.run_data["jobs"].append(item)
        item["workspace"] = self.manager.prepare(self.run_data, item)
        return item, Path(item["workspace"]["cwd"])

    def deliver(self, item):
        changed = self.manager.collect(self.run_data, item)
        item.update(status="done", changedFiles=changed)
        return changed

    def interrupted_integration(self, *, conflicting=False):
        a, aw = self.branch(2, ["a.txt"])
        b, bw = self.branch(3, ["a.txt" if conflicting else "b.txt"])
        (aw / "a.txt").write_text("A\n")
        (bw / ("a.txt" if conflicting else "b.txt")).write_text("B\n")
        self.deliver(a)
        self.deliver(b)
        partial = []

        class InterruptedCheck(BaseException):
            pass

        def interrupt(cwd, *args, **kwargs):
            if args[:2] == ("merge", "--no-edit") and args[-1] == b["workspace"]["head"]:
                partial.append(Path(cwd))
                raise InterruptedCheck()
            return self.git(cwd, *args, **kwargs)

        with patch.object(self.manager, "git", side_effect=interrupt):
            with self.assertRaises(InterruptedCheck):
                self.manager.check(self.run_data)
        self.assertEqual(len(partial), 1)
        self.assertEqual(self.git(partial[0], "status", "--porcelain"), "")
        self.assertEqual(self.git(partial[0], "rev-parse", "HEAD"), a["workspace"]["head"])
        return a, b, partial[0]

    def test_recovery_completes_clean_partial_integration_before_accepting_and_merging(self):
        a, b, integration = self.interrupted_integration()
        recovered = WorkspaceManager(self.manager.directory)
        run = json.loads(json.dumps(self.run_data))
        check = recovered.check(run)
        self.assertEqual(check["status"], "passed", check)
        self.assertEqual(Path(check["repositories"][0]["cwd"]), integration)
        for branch in (a, b):
            head = branch["workspace"]["head"]
            self.assertEqual(self.git(integration, "merge-base", head, "HEAD"), head)
        self.assertEqual((integration / "b.txt").read_text(), "B\n")
        self.assertEqual((self.root / "b.txt").read_text(), "base\n")
        run["mergeCheck"] = json.loads(json.dumps(check))
        self.assertEqual(recovered.merge(run)["status"], "merged")
        self.assertEqual((self.root / "a.txt").read_text(), "A\n")
        self.assertEqual((self.root / "b.txt").read_text(), "B\n")

    def test_final_merge_rejects_persisted_passed_snapshot_missing_a_delivery(self):
        a, b, integration = self.interrupted_integration()
        source_head = self.git(self.root, "rev-parse", "HEAD")
        self.run_data["mergeCheck"] = {"status": "passed", "repositories": [{
            "source": str(self.root), "cwd": str(integration), "sourceHead": source_head,
            "head": a["workspace"]["head"], "status": "passed",
        }]}
        with self.assertRaisesRegex(ValueError, "全部.*交付"):
            WorkspaceManager(self.manager.directory).merge(self.run_data)
        self.assertEqual(self.git(self.root, "rev-parse", "HEAD"), source_head)
        self.assertEqual((self.root / "a.txt").read_text(), "base\n")
        self.assertEqual((self.root / "b.txt").read_text(), "base\n")
        self.assertEqual(self.run_data["mergeCheck"]["status"], "passed")

    def test_resuming_partial_integration_checks_conflicts_in_remaining_delivery(self):
        self.interrupted_integration(conflicting=True)
        check = WorkspaceManager(self.manager.directory).check(self.run_data)
        self.assertEqual(check["status"], "conflict", check)
        self.assertEqual(check["repositories"][0]["conflicts"], ["a.txt"])
        self.assertEqual((self.root / "a.txt").read_text(), "base\n")

    def test_partial_integration_with_uncommitted_changes_is_preserved_for_review(self):
        a, b, integration = self.interrupted_integration()
        (integration / "b.txt").write_text("unverified draft\n")
        check = WorkspaceManager(self.manager.directory).check(self.run_data)
        self.assertEqual(check["status"], "blocked", check)
        self.assertEqual((integration / "b.txt").read_text(), "unverified draft\n")
        self.assertEqual(self.git(integration, "rev-parse", "HEAD"), a["workspace"]["head"])
        self.assertEqual((self.root / "b.txt").read_text(), "base\n")

    def test_disjoint_git_deliveries_are_checked_and_merged_without_touching_source_early(self):
        a, aw = self.branch(2, ["a.txt"])
        b, bw = self.branch(3, ["b.txt"])
        (aw / "a.txt").write_text("A\n")
        (bw / "b.txt").write_text("B\n")
        self.assertEqual(self.deliver(a), ["a.txt"])
        self.assertEqual(self.deliver(b), ["b.txt"])
        self.assertEqual((self.root / "a.txt").read_text(), "base\n")
        check = self.manager.check(self.run_data)
        self.assertEqual(check["status"], "passed", check)
        self.run_data["mergeCheck"] = check
        self.assertEqual(self.manager.merge(self.run_data)["status"], "merged")
        self.assertEqual((self.root / "a.txt").read_text(), "A\n")
        self.assertEqual((self.root / "b.txt").read_text(), "B\n")
        self.assertEqual(self.git(self.root, "status", "--porcelain"), "")

    def test_real_merge_conflict_is_repeatably_blocked_and_source_is_preserved(self):
        item, work = self.branch(2, ["a.txt"])
        (work / "a.txt").write_text("branch\n")
        self.deliver(item)
        (self.root / "a.txt").write_text("source\n")
        self.git(self.root, "add", "a.txt")
        self.git(self.root, "commit", "-m", "concurrent source change")
        source_head = self.git(self.root, "rev-parse", "HEAD")
        for _ in range(2):
            check = self.manager.check(self.run_data)
            self.assertEqual(check["status"], "conflict", check)
            self.assertEqual(check["repositories"][0]["conflicts"], ["a.txt"])
        self.assertEqual(self.git(self.root, "rev-parse", "HEAD"), source_head)
        self.assertEqual((self.root / "a.txt").read_text(), "source\n")

    def test_out_of_scope_delivery_and_symlink_escape_are_rejected(self):
        item, work = self.branch(2, ["a.txt"])
        (work / "b.txt").write_text("outside scope\n")
        with self.assertRaisesRegex(ValueError, "范围外"):
            self.deliver(item)
        self.assertEqual((self.root / "b.txt").read_text(), "base\n")
        (work / "b.txt").write_text("base\n")
        (work / "a.txt").unlink()
        (work / "a.txt").symlink_to(self.root / "b.txt")
        with self.assertRaisesRegex(ValueError, "越过"):
            self.deliver(item)

    def test_dirty_source_and_changed_review_snapshot_cannot_be_accepted(self):
        item, work = self.branch(2, ["a.txt"])
        (work / "a.txt").write_text("delivery\n")
        self.deliver(item)
        (self.root / "a.txt").write_text("user draft\n")
        check = self.manager.check(self.run_data)
        self.assertEqual(check["status"], "blocked", check)
        self.assertEqual((self.root / "a.txt").read_text(), "user draft\n")
        (self.root / "a.txt").write_text("base\n")
        check = self.manager.check(self.run_data)
        self.assertEqual(check["status"], "passed", check)
        self.run_data["mergeCheck"] = check
        (Path(check["repositories"][0]["cwd"]) / "a.txt").write_text("unreviewed change\n")
        with self.assertRaisesRegex(ValueError, "发生变化"):
            self.manager.merge(self.run_data)
        self.assertEqual((self.root / "a.txt").read_text(), "base\n")

    def test_serial_overlapping_branch_sees_predecessor_delivery(self):
        first, aw = self.branch(2, ["a.txt"])
        (aw / "a.txt").write_text("first\n")
        self.deliver(first)
        second, bw = self.branch(3, ["a.txt"])
        self.assertEqual((bw / "a.txt").read_text(), "first\n")
        (bw / "a.txt").write_text("second\n")
        self.deliver(second)
        self.run_data["mergeCheck"] = self.manager.check(self.run_data)
        self.manager.merge(self.run_data)
        self.assertEqual((self.root / "a.txt").read_text(), "second\n")

    def test_clean_unstarted_worktree_is_recovered_but_dirty_orphan_is_preserved(self):
        item = workflow.job("work", 2, "恢复派工", ["a.txt"])
        self.run_data["jobs"].append(item)
        original = self.manager.prepare(self.run_data, item)
        recovered = self.manager.prepare(self.run_data, item)
        self.assertEqual(recovered["cwd"], original["cwd"])
        (Path(original["cwd"]) / "a.txt").write_text("unverified draft\n")
        with self.assertRaisesRegex(ValueError, "未登记或已修改"):
            self.manager.prepare(self.run_data, item)
        self.assertEqual((Path(original["cwd"]) / "a.txt").read_text(), "unverified draft\n")

    def test_unicode_and_whitespace_file_names_are_checked_without_quoting_loss(self):
        item, work = self.branch(2, [" 新文件.txt"])
        (work / " 新文件.txt").write_text("内容\n")
        self.assertEqual(self.deliver(item), [" 新文件.txt"])
        self.run_data["mergeCheck"] = self.manager.check(self.run_data)
        self.manager.merge(self.run_data)
        self.assertEqual((self.root / " 新文件.txt").read_text(), "内容\n")

    def test_sqlite_claims_serialize_sessions_resources_and_overlapping_paths(self):
        stores = []
        for _ in range(2):
            db = sqlite3.connect(self.root.parent / "claims.sqlite3", isolation_level=None, check_same_thread=False)
            db.row_factory = sqlite3.Row
            self.addCleanup(db.close)
            stores.append(GroupStore(db))
        run = {"id": "requirement", "groupId": "group"}
        self.assertEqual(stores[0].claim_session("native", run, "first"), "")
        self.assertEqual(stores[1].claim_session("native", run, "second"), "waitingChat")
        stores[0].release_session("first")
        gate = threading.Barrier(2)

        def reserve(index):
            gate.wait(timeout=3)
            return stores[index].claim_session(f"native-{index}", run, f"job-{index}", global_limit=1, group_limit=1)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(reserve, range(2)))
        self.assertEqual(sorted(results), ["", "waitingResources"])
        gate = threading.Barrier(2)

        def occupy(index):
            gate.wait(timeout=3)
            paths = [self.root / "src"] if index == 0 else [self.root / "src/a.py"]
            return stores[index].claim(f"round-{index}", f"file-job-{index}", paths)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(occupy, range(2)))
        self.assertEqual(sorted(results), [False, True])


if __name__ == "__main__":
    unittest.main()
