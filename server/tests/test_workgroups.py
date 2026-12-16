"""Exercise the paired HTTP entry points, native delivery adapters and event bus."""
from __future__ import annotations

import asyncio
import copy
import json
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from api_fixture import request
from devwisp.app import create_app


class WorkgroupTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        with patch.dict(os.environ, {"DEVWISP_AUTH_FILE": str(root / "auth.json"),
                                     "DEVWISP_STATE_FILE": str(root / "state.sqlite3")}):
            self.app = create_app(root)
        state = self.app.state
        state.auth.accepts = lambda token: token == "fixture-token"
        self.addCleanup(state.shared_state.close)
        self.addCleanup(state.local_usage.close)
        self.codex = state.codex
        self.service = state.workgroups
        self.threads = {}
        self.sent = []
        self.active = {}

        async def bind_workspace(tid, cwd):
            self.threads[tid]["cwd"] = str(cwd)
            return {"cwd": str(cwd)}
        for prefix, engine in (("", state.codex), ("claude:", state.claude_code),
                               ("deepseek:", state.deepseek), ("antigravity:", state.antigravity),
                               ("claude:", state.claude_code)):
            thread_id = prefix + str(uuid4())
            self.threads[thread_id] = {"id": thread_id, "cwd": str(root), "turns": [], "status": {"type": "idle"}}
            engine.read_thread = AsyncMock(side_effect=lambda tid, **kwargs: copy.deepcopy(self.threads[tid]))
            engine.start_turn = AsyncMock(side_effect=self.start_turn)
            engine.interrupt = AsyncMock(side_effect=self.interrupt)
            if engine == state.codex:
                engine._active_turn_id = AsyncMock(side_effect=self.active.get)
            else:
                engine.active_turn_id = AsyncMock(side_effect=self.active.get)
                engine.set_workspace = AsyncMock(side_effect=bind_workspace)
        for engine in (state.codex, state.claude_code, state.deepseek, state.antigravity):
            self.addAsyncCleanup(engine.close)
        await self.service.start()
        self.addAsyncCleanup(self.service.close)
        self.ids = list(self.threads)
        self.base = "/api/v1/workgroups/" + str(uuid4())
        self.config = {"revision": 0, "name": "开发群", "leaderId": self.ids[0],
                       "members": [{"threadId": tid, "name": f"成员{i}"} for i, tid in enumerate(self.ids, 1)]}
        code, self.group = await request(self.app, "PUT", self.base, self.config)
        self.assertEqual(code, 200, self.group)

    async def start_turn(self, tid, prompt, *args, **kwargs):
        turn_id = str(uuid4())
        self.sent.append((tid, prompt, kwargs))
        self.active[tid] = turn_id
        turn = {"id": turn_id, "status": "inProgress", "items": [
            {"type": "userMessage", "id": "prompt", "content": [{"text": prompt}]}]}
        self.threads[tid]["turns"].append(turn)
        await self.emit(tid, "turn/started", turn=turn)
        return {"turn": turn} if ":" not in tid else turn_id

    async def emit(self, tid, method, **payload):
        await self.codex._emit({"type": "notification", "method": method,
                                "params": {"threadId": tid, "turnId": self.active[tid], **payload}})

    async def interrupt(self, tid, turn_id):
        self.assertEqual(self.active[tid], turn_id)
        await self.finish(tid, "", "interrupted")

    async def finish(self, tid, report, status="completed"):
        turn = self.threads[tid]["turns"][-1]
        turn["status"] = status
        text = report if isinstance(report, str) else json.dumps(report, ensure_ascii=False)
        turn["items"].append({"type": "agentMessage", "id": "reply", "text": text})
        await self.emit(tid, "turn/completed", turn=turn)
        del self.active[tid]

    async def wait_for(self, predicate):
        async def poll():
            while not predicate():
                await asyncio.sleep(0.01)
        await asyncio.wait_for(poll(), timeout=4)

    async def send(self, **overrides):
        body = {"id": str(uuid4()), "mode": "develop", "text": "实现功能并验证", "revision": 1, **overrides}
        # Keep the existing native-engine regression fixture on persisted v2
        # rounds. Incremental-review tests submit through the real v3 route.
        add = self.service.store.add
        with patch.object(self.service.store, "add", side_effect=lambda run: add({**run, "workflowVersion": 2})):
            code, run = await request(self.app, "POST", self.base + "/messages", body)
        self.assertEqual(code, 200, run)
        return body

    async def plan_target(self, body):
        """Targeted requirements still require the coordinator's analysis."""
        lead = self.ids[self.read(body)["leader"] - 1]
        target = self.read(body)["target"]
        await self.wait_for(lambda: lead in self.active)
        self.assertIn("只拆分派工", self.sent[-1][1])
        await self.finish(lead, {"summary": "确认需求与执行成员", "tasks": [
            {"member": target, "task": body["text"], "scope": []},
        ]})

    def read(self, body):
        return self.service.store.read(self.group["id"], body["id"])

    async def test_create_by_name_then_add_members_models_and_choose_the_second_as_lead(self):
        path = "/api/v1/workgroups/" + str(uuid4())
        config = {"name": "新群", "revision": 0}
        code, empty = await request(self.app, "PUT", path, config)
        self.assertEqual(code, 200, empty)
        self.assertEqual(empty["members"], [])
        self.assertIsNone(empty["leaderId"])
        self.assertEqual((await request(self.app, "PUT", path, config))[1], empty)
        _, groups = await request(self.app, "GET", "/api/v1/workgroups")
        self.assertIn(empty["id"], [group["id"] for group in groups])
        message = {"id": str(uuid4()), "mode": "chat", "text": "讨论", "revision": 1}
        self.assertEqual((await request(self.app, "POST", path + "/messages", message))[0], 422)

        config.update(revision=1, members=self.config["members"][:2])
        code, added = await request(self.app, "PUT", path, config)
        self.assertEqual(code, 200, added)
        self.assertIsNone(added["leaderId"])
        config.update(revision=2)
        config["members"][0]["model"] = "worker-model"
        config["members"][1]["model"] = "lead-model"
        code, models = await request(self.app, "PUT", path, config)
        self.assertEqual(code, 200, models)
        self.assertIsNone(models["leaderId"])
        _, page = await request(self.app, "GET", path)
        self.assertEqual(page["group"], models)
        self.assertEqual(page["rounds"], [])
        message.update(mode="develop", revision=3)
        self.assertEqual((await request(self.app, "POST", path + "/messages", message))[0], 422)
        self.assertFalse(self.sent)
        code, ready = await request(self.app, "PUT", path, {**config, "revision": 3, "leaderId": self.ids[1]})
        self.assertEqual(code, 200, ready)
        self.assertEqual(ready["leaderId"], self.ids[1])
        code, run = await request(self.app, "POST", path + "/messages", {**message, "revision": 4})
        self.assertEqual(code, 200, run)
        await self.wait_for(lambda: self.ids[1] in self.active)
        self.assertEqual(self.sent[0][2]["model"], "lead-model")
        await self.finish(self.ids[1], {"summary": "分工", "requirementLeader": 2, "taskLeader": 2,
                                      "tasks": [{"member": 1, "task": "执行"}]})
        await self.wait_for(lambda: self.ids[0] in self.active)
        self.assertEqual(self.codex.start_turn.await_args.args[3], "worker-model")
        await self.finish(self.ids[0], {"decision": "done", "summary": "完成", "evidence": "测试通过"})
        await self.wait_for(lambda: self.ids[1] in self.active)
        await self.finish(self.ids[1], {"decision": "accept", "summary": "通过", "evidence": "复查通过"})
        await self.wait_for(lambda: self.service.store.read(ready["id"], run["id"])["status"] == "complete")

    async def test_codex_models_are_specific_to_each_member_and_round(self):
        lead, worker = self.ids[0], str(uuid4())
        self.threads[worker] = {**self.threads[lead], "id": worker, "turns": []}
        members = [{"threadId": lead, "name": "负责人", "model": "lead-model", "effort": "medium"},
                   {"threadId": worker, "name": "开发", "model": "worker-model", "effort": "max"}]
        config = {**self.config, "revision": 1, "members": members}
        code, group = await request(self.app, "PUT", self.base, config)
        self.assertEqual(code, 200, group)
        _, history = await request(self.app, "GET", self.base)
        self.assertEqual([(m["model"], m["effort"]) for m in history["group"]["members"]],
                         [("lead-model", "medium"), ("worker-model", "max")])
        defaults = {tid: {"model": "chat-model", "effort": "high"} for tid in (lead, worker)}
        body = await self.send(revision=2, settings=defaults)
        await self.wait_for(lambda: lead in self.active)
        self.assertEqual(self.codex.start_turn.await_args.args[3:5], ("lead-model", "medium"))

        # An old client omits model. An explicit null returns the worker to chat settings.
        members[0].pop("model")
        members[0].pop("effort")
        members[1]["model"] = None
        members[1]["effort"] = None
        code, edited = await request(self.app, "PUT", self.base, {**config, "revision": 2})
        self.assertEqual(code, 200, edited)
        self.assertEqual([m["model"] for m in edited["members"]], ["lead-model", None])
        self.assertEqual([m["effort"] for m in edited["members"]], ["medium", None])
        await self.finish(lead, {"summary": "分工", "tasks": [{"member": 2, "task": "实现", "scope": ["src"]}]})
        await self.wait_for(lambda: worker in self.active)
        self.assertEqual(self.codex.start_turn.await_args.args[3:5], ("worker-model", "max"))
        await self.finish(worker, {"decision": "done", "summary": "完成", "evidence": "测试通过"})
        await self.wait_for(lambda: lead in self.active)
        self.assertEqual(self.codex.start_turn.await_args.args[3:5], ("lead-model", "medium"))
        await self.finish(lead, {"decision": "accept", "summary": "通过", "evidence": "复查通过"})
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        await self.send(revision=3, mode="chat", targetId=worker, settings=defaults)
        await self.wait_for(lambda: worker in self.active)
        self.assertEqual(self.codex.start_turn.await_args.args[3:5], ("chat-model", "high"))
        await self.finish(worker, "收到")
        _, page = await request(self.app, "GET", self.base)
        self.assertIsNone(page["group"]["members"][1]["model"])
        self.assertIsNone(page["group"]["members"][1]["effort"])
        self.assertEqual([r["members"][1]["model"] for r in page["rounds"]], ["worker-model", "chat-model"])
        self.assertEqual([r["members"][1]["effort"] for r in page["rounds"]], ["max", "high"])
        self.assertNotIn("settings", page["rounds"][-1])

    async def test_dispatch_uses_the_composer_validated_effort_for_a_stale_member_choice(self):
        lead = self.ids[0]
        worker = self.ids[1]
        members = [dict(member) for member in self.config["members"]]
        members[0]["effort"] = "legacy-level"
        code, configured = await request(self.app, "PUT", self.base,
                                         {**self.config, "revision": 1, "members": members})
        self.assertEqual(code, 200, configured)
        body = await self.send(revision=2, mode="chat", targetId=lead, settings={
            lead: {"model": "codex-model", "effort": "low", "memberEffort": "high"},
            worker: {"model": "worker-model", "effort": "low"},
        })
        await self.wait_for(lambda: lead in self.active)
        self.assertEqual(self.codex.start_turn.await_args.args[3:5], ("codex-model", "high"))
        await self.finish(lead, "收到")
        await self.wait_for(lambda: self.read(body)["status"] == "complete")

    async def test_saved_reasoning_can_return_to_follow_session_and_dispatch_its_level(self):
        lead = self.ids[0]
        members = [dict(member) for member in self.config["members"]]
        code, _ = await request(self.app, "PUT", self.base,
                                {**self.config, "revision": 1, "members": members})
        self.assertEqual(code, 200)
        members[0]["effort"] = "high"
        code, configured = await request(self.app, "PUT", self.base,
                                         {**self.config, "revision": 2, "members": members})
        self.assertEqual(code, 200, configured)
        _, reopened = await request(self.app, "GET", self.base)
        self.assertEqual(reopened["group"]["members"][0]["effort"], "high")

        explicit = await self.send(revision=3, mode="chat", targetId=lead, settings={
            lead: {"model": "model-with-low-default", "effort": "low"},
        })
        await self.wait_for(lambda: lead in self.active)
        self.assertEqual(self.codex.start_turn.await_args.args[3:5], ("model-with-low-default", "high"))
        await self.finish(lead, "显式等级生效")
        await self.wait_for(lambda: self.read(explicit)["status"] == "complete")

        members[0]["effort"] = None
        code, followed = await request(self.app, "PUT", self.base,
                                       {**configured, "revision": 3, "members": members})
        self.assertEqual(code, 200, followed)
        _, reopened = await request(self.app, "GET", self.base)
        self.assertIsNone(reopened["group"]["members"][0]["effort"])
        inherited = await self.send(revision=4, mode="chat", targetId=lead, settings={
            lead: {"model": "model-with-low-default", "effort": "high"},
        })
        await self.wait_for(lambda: lead in self.active)
        self.assertEqual(self.codex.start_turn.await_args.args[3:5], ("model-with-low-default", "high"))
        await self.finish(lead, "跟随会话等级生效")
        await self.wait_for(lambda: self.read(inherited)["status"] == "complete")

    async def test_pure_attachment_delivery_reuses_request_id_and_history_keeps_only_summary(self):
        lead = self.ids[0]
        image = {"name": "pixel.png", "mediaType": "image/png", "data": "aGVsbG8="}
        document = {"name": "notes.txt", "content": "group attachment body"}
        body = await self.send(mode="chat", targetId=lead, text="", images=[image], documents=[document])
        await self.wait_for(lambda: lead in self.active)
        await self.send(**body)
        self.assertEqual(len(self.sent), 1)
        call = self.codex.start_turn.await_args
        self.assertIn("group attachment body", call.args[1])
        self.assertEqual(call.args[2][0].read_bytes(), b"hello")
        stored = self.read(body)
        self.assertEqual(stored["attachments"], {"images": [image], "documents": [document]})
        persisted = self.service.store.db.execute(
            "SELECT data FROM workgroup_rounds WHERE id=?", (body["id"],)
        ).fetchone()[0]
        self.assertNotIn(image["data"], persisted)
        await self.finish(lead, "收到附件")
        await self.wait_for(lambda: stored["id"] and self.read(body)["status"] == "complete")
        _, page = await request(self.app, "GET", self.base)
        self.assertEqual(page["rounds"][0]["attachments"], [
            {"kind": "image", "name": "pixel.png", "mediaType": "image/png"},
            {"kind": "document", "name": "notes.txt", "textLength": len(document["content"]), "original": False},
        ])
        self.assertNotIn(image["data"], json.dumps(page))

    async def test_attachments_are_readable_during_work_review_and_rework(self):
        lead, worker = self.ids[:2]
        image = {"name": "issue.png", "mediaType": "image/png", "data": "aGVsbG8="}
        document = {"name": "brief.md", "content": "keep this context through review"}
        body = await self.send(targetId=worker, images=[image], documents=[document])
        await self.plan_target(body)
        await self.wait_for(lambda: worker in self.active)
        self.assertIn("keep this context through review", self.sent[-1][1])
        self.assertEqual(self.app.state.claude_code.start_turn.await_args.kwargs["image_paths"][0].read_bytes(), b"hello")
        await self.finish(worker, {"decision": "done", "summary": "已完成", "evidence": "检查通过"})
        await self.wait_for(lambda: lead in self.active)
        self.assertIn("keep this context through review", self.sent[-1][1])
        self.assertEqual(self.codex.start_turn.await_args.args[2][0].read_bytes(), b"hello")
        await self.finish(lead, {"decision": "rework", "summary": "补充细节", "changes": [{"member": 2, "reason": "核对附件里的边界"}]})
        await self.wait_for(lambda: worker in self.active)
        self.assertIn("核对附件里的边界", self.sent[-1][1])
        self.assertIn("keep this context through review", self.sent[-1][1])
        self.assertEqual(self.app.state.claude_code.start_turn.await_args.kwargs["image_paths"][0].read_bytes(), b"hello")
        await self.finish(worker, {"decision": "done", "summary": "已补充", "evidence": "复查通过"})
        await self.wait_for(lambda: lead in self.active)
        self.assertIn("keep this context through review", self.sent[-1][1])
        self.assertEqual(self.codex.start_turn.await_args.args[2][0].read_bytes(), b"hello")
        await self.finish(lead, {"decision": "accept", "summary": "通过", "evidence": "附件可读"})
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        self.assertEqual(len(self.read(body)["attachments"]["images"]), 1)

    async def test_group_models_use_the_correct_engine_fields(self):
        members = [{**member, "model": f"model-{i}"} for i, member in enumerate(self.config["members"])]
        for member, effort in zip(members, ("high", "max", "high", "low", "medium")):
            member["effort"] = effort
        code, group = await request(self.app, "PUT", self.base, {**self.config, "revision": 1, "members": members, "executionConcurrency": 8})
        self.assertEqual(code, 200, group)
        defaults = {tid: {"model": "original", "claudeModel": "original", "claudeEffort": "high"} for tid in self.ids}
        body = await self.send(revision=2, mode="chat", settings=defaults)
        await self.wait_for(lambda: len(self.active) == len(self.ids))
        for tid, _, kwargs in self.sent:
            if tid != self.ids[0]:
                member = members[self.ids.index(tid)]
                self.assertEqual(kwargs["model"], member["model"])
                self.assertEqual(kwargs["effort"], member["effort"])
            await self.finish(tid, "收到")
        codex = next(call for call in self.codex.start_turn.await_args_list if call.args[0] == self.ids[0])
        self.assertEqual(codex.args[3:5], (members[0]["model"], members[0]["effort"]))
        await self.wait_for(lambda: self.read(body)["status"] == "complete")

    async def test_parallel_work_rework_join_and_compact_transcript(self):
        lead, claude, deep, agy, other = self.ids
        self.assertEqual([m["engine"] for m in self.group["members"]],
                         ["codex", "claude-code", "deepseek-harness", "antigravity", "claude-code"])
        configured_members = [dict(member) for member in self.config["members"]]
        configured_members[2]["effort"] = "high"
        code, configured = await request(self.app, "PUT", self.base, {**self.config, "revision": 1, "members": configured_members})
        self.assertEqual(code, 200, configured)
        self.group = configured
        body = await self.send(revision=2, settings={deep: {"effort": "low", "deepseekPermissionMode": "read-only"},
                                         claude: {"claudePermissionMode": "manual"}})
        await self.wait_for(lambda: lead in self.active)
        await self.finish(lead, {"summary": "拆成四项", "tasks": [
            {"member": i, "task": "检查模块", "scope": [f"src/{i}"]} for i in range(2, 6)
        ]})
        await self.wait_for(lambda: len(self.active) == 4)
        self.assertEqual(next(options for tid, _, options in self.sent if tid == deep)["deepseek_permission_mode"], "read-only")
        self.assertEqual(next(options for tid, _, options in self.sent if tid == deep)["effort"], "high")
        self.assertEqual(next(options for tid, _, options in self.sent if tid == claude)["permission_mode"], "manual")
        await self.codex._emit({"type": "claude/permission/request", "params": {"threadId": claude}})
        await self.wait_for(lambda: self.read(body)["jobs"][1].get("phase") == "approval")
        await self.emit(deep, "turn/plan/updated", plan=[{"step": "校验接口参数", "status": "in_progress"}])
        await self.wait_for(lambda: self.read(body)["jobs"][2].get("progress") == "校验接口参数")
        await self.emit(deep, "item/started", item={"type": "commandExecution", "id": "tool", "command": "pnpm test"})
        await self.wait_for(lambda: self.read(body)["jobs"][2].get("phase") == "commandExecution")
        await self.emit(deep, "item/completed", item={"type": "commandExecution", "id": "tool", "command": "pnpm test"})
        result = {"decision": "done", "summary": "完成", "next": "请复核", "evidence": "仅详情里的长记录" * 90}
        for tid in (claude, deep, agy):
            await self.finish(tid, result)
        self.assertNotIn(lead, self.active)
        await self.finish(other, result)
        await self.wait_for(lambda: lead in self.active)
        self.assertIn("仅详情里的长记录", self.sent[-1][1])
        await self.finish(lead, {"decision": "rework", "summary": "有一项待改", "changes": [{"member": 3, "reason": "补充空态"}]})
        await self.wait_for(lambda: deep in self.active)
        self.assertEqual(set(self.active), {deep})
        self.assertIn("补充空态", self.sent[-1][1])
        self.assertEqual(self.sent[-1][2]["effort"], "high")
        await self.finish(deep, result)
        await self.wait_for(lambda: lead in self.active)
        await self.finish(lead, {"decision": "accept", "summary": "全部通过", "next": "可以试用", "evidence": "复查通过"})
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        review = self.read(body)["jobs"][-1]
        await self.codex._emit({"type": "notification", "method": "turn/workspaceChanges", "params": {
            "threadId": lead, "turnId": review["turnId"], "changes": [{"path": "src/late.ts", "diff": "+late"}],
        }})
        await self.wait_for(lambda: "src/late.ts" in str(self.service.store.detail(review["id"])))
        _, history = await request(self.app, "GET", self.base)
        self.assertNotIn("仅详情里的长记录", str(history))
        self.assertNotIn("src/late.ts", str(history))
        self.assertNotIn("pnpm test", str(history))
        jobs = history["rounds"][0]["jobs"]
        self.assertEqual(jobs[-1]["verdict"], "accept")
        self.assertEqual(len(jobs), 8)
        _, detail = await request(self.app, "GET", f'{self.base}/rounds/{body["id"]}/jobs/{jobs[2]["id"]}')
        self.assertIn("pnpm test", str(detail))
        self.assertIn("仅详情里的长记录", str(detail))
        self.assertNotIn("userMessage", str(detail))
        self.assertEqual(len(detail["thread"]["turns"]), 1)

    async def test_codex_approval_progress_reaches_history_and_late_events_do_not_change_next_round(self):
        worker = self.ids[1]
        events = await self.codex.subscribe()
        self.addCleanup(self.codex.unsubscribe, events)

        def take_progress_events():
            progress = []
            while not events.empty():
                event = events.get_nowait()
                if event.get("type") == "workgroups.progress" and event.get("id") == self.group["id"]:
                    progress.append(event)
            return progress

        first = await self.send(mode="chat", targetId=worker, text="执行受审批保护的工具")
        await self.wait_for(lambda: worker in self.active and (worker, self.active[worker]) in self.service.watching)
        first_turn = self.active[worker]
        await self.codex._emit({
            "type": "server_request", "request_id": "group-approval-1",
            "method": "item/commandExecution/requestApproval",
            "params": {"threadId": worker, "itemId": "tool-1"},
        })
        await self.codex._emit({
            "type": "server_request", "request_id": "group-approval-2",
            "method": "item/fileChange/requestApproval",
            "params": {"threadId": worker, "itemId": "file-1"},
        })
        await self.wait_for(lambda: self.read(first)["jobs"][0].get("phase") == "approval")
        watch_key = (worker, first_turn)
        await self.wait_for(lambda: sum(key == watch_key for key in self.service.approval_requests.values()) == 2)
        self.assertEqual(sum(key == watch_key for key in self.service.approval_requests.values()), 2)
        self.assertTrue(take_progress_events(), "approval phase must broadcast a group progress event")
        _, history = await request(self.app, "GET", self.base)
        self.assertEqual(history["rounds"][-1]["jobs"][0]["phase"], "approval")

        await self.codex._emit({
            "type": "server_request.resolved", "request_id": "group-approval-1",
            "decision": "accept", "threadId": worker,
        })
        await self.wait_for(lambda: ("server", "group-approval-1") not in self.service.approval_requests)
        self.assertIn(("server", "group-approval-2"), self.service.approval_requests)
        await self.emit(worker, "item/started", item={"type": "commandExecution", "id": "tool-1"})
        await self.emit(worker, "turn/plan/updated", plan=[{"step": "仍在审批等待内", "status": "in_progress"}])
        await self.wait_for(lambda: self.read(first)["jobs"][0].get("progress") == "仍在审批等待内")
        self.assertEqual(self.read(first)["jobs"][0]["phase"], "approval",
                         "tool and plan events must not clear another pending approval")

        await self.codex._emit({
            "type": "server_request.resolved", "request_id": "group-approval-2",
            "decision": "accept", "threadId": worker,
        })
        await self.wait_for(lambda: self.read(first)["jobs"][0].get("phase") == "reasoning")
        self.assertTrue(take_progress_events(), "approval resolution must also refresh the chat summary")
        await self.emit(worker, "item/started", item={"type": "commandExecution", "id": "tool-1"})
        await self.wait_for(lambda: self.read(first)["jobs"][0].get("phase") == "commandExecution")
        self.assertTrue(take_progress_events(), "tool execution phase must reach the chat summary")

        await self.finish(worker, "工具执行完成")
        await self.wait_for(lambda: self.read(first)["status"] == "complete")
        await self.wait_for(lambda: self.group["id"] not in self.service.runners)
        self.assertNotIn(("server", "group-approval-1"), self.service.approval_requests)
        self.assertNotIn(("server", "group-approval-2"), self.service.approval_requests)
        _, history = await request(self.app, "GET", self.base)
        completed = history["rounds"][-1]["jobs"][0]
        self.assertEqual((completed["status"], completed["brief"]), ("done", "工具执行完成"))
        await self.service.close()
        await self.service.start()
        _, restored = await request(self.app, "GET", self.base)
        self.assertEqual(restored["rounds"][-1]["jobs"][0]["brief"], "工具执行完成")

        second = await self.send(mode="chat", targetId=worker, text="开始下一条群任务")
        await self.wait_for(lambda: worker in self.active and (worker, self.active[worker]) in self.service.watching)
        second_turn = self.active[worker]
        self.assertNotEqual(first_turn, second_turn)
        await self.emit(worker, "item/started", item={"type": "commandExecution", "id": "tool-2"})
        await self.wait_for(lambda: self.read(second)["jobs"][0].get("phase") == "commandExecution")
        await self.codex._emit({
            "type": "server_request", "request_id": "group-approval-next-round",
            "method": "item/commandExecution/requestApproval",
            "params": {"threadId": worker, "itemId": "tool-3"},
        })
        await self.wait_for(lambda: self.read(second)["jobs"][0].get("phase") == "approval")
        second_revision = self.read(second)["revision"]
        take_progress_events()

        # The resolved approval and a native notification from the old turn
        # arrive after a new turn has started on the same member conversation.
        await self.codex._emit({
            "type": "server_request.resolved", "request_id": "group-approval-1",
            "decision": "accept", "threadId": worker,
        })
        await self.codex._emit({
            "type": "notification", "method": "item/started",
            "params": {"threadId": worker, "turnId": first_turn,
                       "item": {"type": "approval", "id": "late-old-item"}},
        })
        await asyncio.sleep(0.05)
        self.assertEqual(self.read(second)["jobs"][0]["phase"], "approval")
        self.assertEqual(self.read(second)["revision"], second_revision)
        self.assertIn(("server", "group-approval-next-round"), self.service.approval_requests)
        self.assertFalse(take_progress_events(), "late events from a finished turn must not broadcast new state")

        await self.codex._emit({
            "type": "server_request.resolved", "request_id": "group-approval-next-round",
            "decision": "accept", "threadId": worker,
        })
        await self.wait_for(lambda: self.read(second)["jobs"][0].get("phase") == "reasoning")
        await self.finish(worker, "新任务完成")
        await self.wait_for(lambda: self.read(second)["status"] == "complete")
        self.assertNotIn(("server", "group-approval-next-round"), self.service.approval_requests)
        _, recovered = await request(self.app, "GET", self.base)
        self.assertEqual([round_["jobs"][0]["brief"] for round_ in recovered["rounds"]],
                         ["工具执行完成", "新任务完成"])

    async def test_harness_question_ids_hold_and_release_group_approval_by_turn(self):
        state = self.app.state

        async def ask_question(target, broker, turn_id, question_id):
            task = asyncio.create_task(broker.ask(target, turn_id, [{
                "id": question_id, "question": "选择方案", "options": [{"label": "A"}],
            }], threading.Event()))
            await self.wait_for(lambda: any(request["turnId"] == turn_id
                                            and request["questions"][0]["id"] == question_id
                                            for request in broker.requests(target)))
            request = next(request for request in broker.requests(target)
                           if request["turnId"] == turn_id and request["questions"][0]["id"] == question_id)
            return request, task

        engines = [
            (self.ids[2], state.deepseek.questions, "deepseek"),
            (self.ids[3], state.antigravity.questions, "agent"),
        ]
        for index, (target, broker, event_prefix) in enumerate(engines):
            engine = state.deepseek if event_prefix == "deepseek" else state.antigravity
            session_id = target.removeprefix(engine.thread_prefix)
            created = "2026-01-01T00:00:00+00:00"
            with engine._connection:
                engine._connection.execute(
                    "INSERT INTO claude_threads(thread_id,session_id,name,preview,cwd,created_at,updated_at,messages_json) "
                    "VALUES (?,?,?,?,?,?,?,'[]')",
                    (target, session_id, "群聊问答测试", "", self.threads[target]["cwd"], created, created),
                )
            body = await self.send(mode="chat", targetId=target, text="需要群成员选择方案")
            await self.wait_for(lambda: target in self.active
                                and (target, self.active[target]) in self.service.watching)
            turn_id = self.active[target]
            namespace = (f"{event_prefix}/question",)
            first_request, first_task = await ask_question(target, broker, turn_id, f"choice-{index}-1")
            second_request = second_task = None
            if index == 0:
                second_request, second_task = await ask_question(target, broker, turn_id, "choice-0-2")

            await self.wait_for(lambda: self.read(body)["jobs"][0].get("phase") == "approval")
            first_key = (*namespace, first_request["questionId"])
            await self.wait_for(lambda: first_key in self.service.approval_requests)
            broker.respond(target, first_request["questionId"], {
                "answers": [{"id": first_request["questions"][0]["id"], "selected": ["A"]}],
            })
            await first_task
            await self.wait_for(lambda: first_key not in self.service.approval_requests)

            if second_request is not None:
                second_key = (*namespace, second_request["questionId"])
                await self.wait_for(lambda: second_key in self.service.approval_requests)
                self.assertEqual(self.read(body)["jobs"][0]["phase"], "approval")
                await self.emit(target, "item/started", item={"type": "commandExecution", "id": "question-tool"})
                await self.emit(target, "turn/plan/updated", plan=[{
                    "step": "工具执行期间仍等待回答", "status": "in_progress",
                }])
                await self.wait_for(lambda: self.read(body)["jobs"][0].get("progress") == "工具执行期间仍等待回答")
                self.assertEqual(self.read(body)["jobs"][0]["phase"], "approval")
                broker.respond(target, second_request["questionId"], {
                    "answers": [{"id": second_request["questions"][0]["id"], "selected": ["A"]}],
                })
                await second_task
            await self.wait_for(lambda: self.read(body)["jobs"][0].get("phase") == "reasoning")
            await self.finish(target, "成员已回答")
            await self.wait_for(lambda: self.read(body)["status"] == "complete")
            await self.wait_for(lambda: self.group["id"] not in self.service.runners)
            self.assertNotIn(first_key, self.service.approval_requests)
            if second_request is not None:
                self.assertNotIn(second_key, self.service.approval_requests)

            if index == 0:
                previous_turn = turn_id
                previous_question = first_request["questionId"]
                next_body = await self.send(mode="chat", targetId=target, text="新回合继续选择方案")
                await self.wait_for(lambda: target in self.active
                                    and (target, self.active[target]) in self.service.watching)
                next_turn = self.active[target]
                request, task = await ask_question(target, broker, next_turn, "choice-next-round")
                await self.wait_for(lambda: self.read(next_body)["jobs"][0].get("phase") == "approval")
                revision = self.read(next_body)["revision"]
                await self.app.state.codex._emit({
                    "type": "deepseek/question/resolved",
                    "params": {"threadId": target, "questionId": previous_question},
                })
                await self.emit(target, "turn/plan/updated", plan=[{
                    "step": "新回合仍待回答", "status": "in_progress",
                }])
                await self.wait_for(lambda: self.read(next_body)["jobs"][0].get("progress") == "新回合仍待回答")
                self.assertEqual(self.read(next_body)["jobs"][0]["phase"], "approval")
                self.assertEqual(self.read(next_body)["revision"], revision + 1)
                self.assertNotEqual(previous_turn, next_turn)
                broker.respond(target, request["questionId"], {
                    "answers": [{"id": request["questions"][0]["id"], "selected": ["A"]}],
                })
                await task
                await self.wait_for(lambda: self.read(next_body)["jobs"][0].get("phase") == "reasoning")
                await self.finish(target, "新回合已回答")
                await self.wait_for(lambda: self.read(next_body)["status"] == "complete")
                await self.wait_for(lambda: self.group["id"] not in self.service.runners)

    async def test_chat_queue_idempotency_recovery_and_exact_turn(self):
        tid = self.ids[1]
        body = await self.send(mode="chat", targetId=tid)
        await self.wait_for(lambda: tid in self.active)
        await self.send(**body)
        second = await self.send(mode="chat", targetId=tid, text="再讨论")
        self.assertEqual(len(self.sent), 1)
        await self.service.close()
        await self.service.start()
        await self.wait_for(lambda: bool(self.service.watching))
        wrong = {"id": "other", "status": "completed", "items": [{"type": "agentMessage", "text": "错误回复"}]}
        await self.emit(tid, "turn/completed", turn=wrong)
        self.assertEqual(self.read(body)["status"], "active")
        await self.finish(tid, "回复要点" * 100)
        await self.wait_for(lambda: len(self.sent) == 2)
        self.assertLessEqual(len(self.read(body)["jobs"][0]["brief"]), 140)
        self.assertIn("回复要点", self.sent[-1][1])
        await self.finish(tid, "讨论完成")
        await self.wait_for(lambda: self.read(second)["status"] == "complete")
        self.assertEqual(len(self.sent), 2)
        conflict = await request(self.app, "POST", self.base + "/messages", {**body, "text": "其他任务"})
        self.assertEqual(conflict[0], 409)

    async def test_invalid_review_cannot_accept_or_dispatch_unassigned_members(self):
        lead, tid = self.ids[:2]
        body = await self.send(targetId=tid)
        await self.plan_target(body)
        await self.wait_for(lambda: tid in self.active)
        await self.finish(tid, {"decision": "done", "summary": "已修复", "evidence": "检查通过"})
        await self.wait_for(lambda: lead in self.active)
        await self.finish(lead, {"decision": "rework", "summary": "打回", "changes": [{"member": 4, "reason": "不在分支内"}]})
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        self.assertEqual(len(self.sent), 3)
        path = f'{self.base}/rounds/{body["id"]}/control'
        revision = self.read(body)["revision"]
        self.assertEqual((await request(self.app, "POST", path, {"action": "retry", "revision": revision}))[0], 200)
        await self.wait_for(lambda: lead in self.active)
        await self.finish(lead, "验收通过")
        await self.wait_for(lambda: lead in self.active)
        self.assertEqual(self.read(body)["jobs"][-1]["stage"], "review")
        self.assertIn("补交同一任务", self.sent[-1][1])
        await self.finish(lead, "验收通过")
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        self.assertEqual((await request(self.app, "POST", path, {"action": "retry", "revision": revision}))[0], 409)
        self.assertEqual(len(self.sent), 5)

    async def test_blocked_retry_rechecks_current_state_and_preserves_scope_after_restart(self):
        lead, delivered, blocked = self.ids[:3]
        body = await self.send()
        await self.wait_for(lambda: lead in self.active)
        await self.finish(lead, {"summary": "分工", "tasks": [
            {"member": 2, "task": "实现输入区", "scope": ["src/composer"]},
            {"member": 3, "task": "验收群布局", "scope": ["src/group"]},
        ]})
        await self.wait_for(lambda: delivered in self.active and blocked in self.active)
        original_prompt = next(prompt for tid, prompt, _ in self.sent if tid == blocked)
        await self.finish(delivered, {"decision": "done", "summary": "已交付", "evidence": "输入区检查通过"})
        evidence = "调用方未传入 models，旧检查结果仅留在详情"
        await self.finish(blocked, {"decision": "blocked", "summary": "依赖未接入", "evidence": evidence,
                                    "next": "核对调用方接入"})
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        previous = self.read(body)["jobs"][-1]
        self.assertEqual(previous["evidence"], evidence)
        _, detail = await request(self.app, "GET", f'{self.base}/rounds/{body["id"]}/jobs/{previous["id"]}')
        self.assertEqual(detail["job"]["evidence"], evidence)
        queued = await self.send(mode="chat", targetId=lead, text="后续消息")
        await self.wait_for(lambda: lead in self.active)
        await self.finish(lead, "收到后续消息")
        await self.wait_for(lambda: self.read(queued)["status"] == "complete")
        await self.service.close()
        await self.service.start()
        path = f'{self.base}/rounds/{body["id"]}/control'
        code, response = await request(self.app, "POST", path,
                                       {"action": "retry", "revision": self.read(body)["revision"]})
        self.assertEqual(code, 200, response)
        await self.wait_for(lambda: blocked in self.active)
        self.assertEqual(set(self.active), {blocked})
        self.assertEqual(sum(tid == delivered for tid, _, _ in self.sent), 1)
        retried = self.read(body)["jobs"][-1]
        self.assertEqual(retried["scope"], previous["scope"])
        self.assertEqual(retried["instruction"], previous["instruction"])
        self.assertEqual(retried["attempt"], previous["attempt"] + 1)
        prompt = self.sent[-1][1]
        self.assertNotEqual(prompt, original_prompt)
        self.assertIn(evidence, prompt)
        self.assertIn("重新读取相关文件", prompt)
        self.assertIn("不扩大原任务和允许修改范围", prompt)
        _, history = await request(self.app, "GET", self.base)
        self.assertNotIn(evidence, str(history))
        self.assertNotIn("retryContext", str(history))
        await self.finish(blocked, {"decision": "done", "summary": "重新核验通过", "evidence": "本次文件和检查结果通过"})
        await self.wait_for(lambda: lead in self.active)
        self.assertIn("本次文件和检查结果通过", self.sent[-1][1])
        await self.finish(lead, {"decision": "accept", "summary": "验收通过", "evidence": "重新检查通过"})
        await self.wait_for(lambda: self.read(body)["status"] == "complete")
        self.assertEqual(self.read(queued)["status"], "complete")

    async def test_same_files_wait_and_stop_cancels_only_the_bound_turn(self):
        lead, first, second = self.ids[:3]
        body = await self.send()
        await self.wait_for(lambda: lead in self.active)
        await self.finish(lead, {"summary": "分工", "tasks": [
            {"member": 2, "task": "实现", "scope": ["src"]},
            {"member": 3, "task": "检查", "scope": ["src/a.ts"]},
        ]})
        await self.wait_for(lambda: first in self.active
                            and self.read(body)["jobs"][-1].get("phase") == "waitingFiles")
        self.assertIn(first, self.active)
        self.assertNotIn(second, self.active)
        await request(self.app, "POST", f'{self.base}/rounds/{body["id"]}/control', {"action": "stop", "revision": 1})
        await self.wait_for(lambda: self.read(body)["status"] == "stopped")
        self.assertFalse(self.active)
        self.assertEqual(len(self.sent), 2)

    async def test_repeated_rejection_needs_confirmation_before_more_work(self):
        lead, worker = self.ids[:2]
        body = await self.send(targetId=worker)
        await self.plan_target(body)
        for _ in range(3):
            await self.wait_for(lambda: worker in self.active)
            await self.finish(worker, {"decision": "done", "summary": "提交", "evidence": "检查结果"})
            await self.wait_for(lambda: lead in self.active)
            await self.finish(lead, {"decision": "rework", "summary": "打回",
                                     "changes": [{"member": 2, "reason": "补充边界条件"}]})
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        paused = self.read(body)
        self.assertTrue(paused["paused"])
        self.assertFalse(self.active)
        # Simulate shutdown between saving the verdict and saving the round status.
        await self.service.close()
        paused["status"] = "active"
        self.service.store.save(paused)
        await self.service.start()
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        self.assertEqual(len(self.sent), 7)
        path = f'{self.base}/rounds/{body["id"]}/control'
        code, _ = await request(self.app, "POST", path, {"action": "retry", "revision": self.read(body)["revision"]})
        self.assertEqual(code, 200)
        await self.wait_for(lambda: worker in self.active)
        self.assertIn("补充边界条件", self.sent[-1][1])
        await self.finish(worker, {"decision": "done", "summary": "已修复", "evidence": "用例通过"})
        await self.wait_for(lambda: lead in self.active)
        await self.finish(lead, {"decision": "accept", "summary": "已通过", "evidence": "复核通过"})
        await self.wait_for(lambda: self.read(body)["status"] == "complete")

    async def test_pairing_membership_and_unknown_delivery(self):
        self.assertEqual((await request(self.app, "GET", self.base, authorized=False))[0], 401)
        invalid = {**self.config, "leaderId": "stranger", "revision": 1}
        self.assertEqual((await request(self.app, "PUT", self.base, invalid))[0], 422)
        self.app.state.claude_code.start_turn.side_effect = TimeoutError()
        body = await self.send(targetId=self.ids[1])
        await self.plan_target(body)
        await self.wait_for(lambda: self.read(body)["status"] == "blocked")
        run = self.read(body)
        self.assertEqual(run["jobs"][-1]["status"], "unknown")
        code, _ = await request(self.app, "POST", f'{self.base}/rounds/{body["id"]}/control',
                                {"action": "retry", "revision": run["revision"]})
        self.assertEqual(code, 409)
        self.app.state.claude_code.start_turn.assert_awaited_once()
