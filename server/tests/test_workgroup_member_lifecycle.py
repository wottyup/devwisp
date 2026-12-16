"""Member lifecycle checks: group members ARE existing single chats.

Verifies on isolated test data that:
- members reference native single-chat threads by their real thread id;
- group rounds write their history into the member's native thread and the
  thread can afterwards continue as an ordinary single chat;
- removing a member (or emptying the whole roster) only edits the group
  config and never deletes or converts the underlying conversations;
- there is currently no disband/delete group endpoint, so the only supported
  way to "dissolve" a group today is emptying its member list, and every
  member conversation survives as a single chat.
"""
from __future__ import annotations

import asyncio
import copy
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from api_fixture import request
from devwisp.app import create_app


class WorkgroupMemberLifecycleTests(unittest.IsolatedAsyncioTestCase):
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
        for prefix, engine in (("", state.codex), ("claude:", state.claude_code),
                               ("deepseek:", state.deepseek), ("antigravity:", state.antigravity)):
            thread_id = prefix + str(uuid4())
            self.threads[thread_id] = {"id": thread_id, "cwd": str(root), "turns": [], "status": {"type": "idle"}}
            engine.read_thread = AsyncMock(side_effect=lambda tid, **kwargs: copy.deepcopy(self.threads[tid]))
            engine.start_turn = AsyncMock(side_effect=self.start_turn)
            if engine == state.codex:
                engine._active_turn_id = AsyncMock(side_effect=self.active.get)
            else:
                engine.active_turn_id = AsyncMock(side_effect=self.active.get)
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

    async def finish(self, tid, report, status="completed"):
        turn = self.threads[tid]["turns"][-1]
        turn["status"] = status
        text = report if isinstance(report, str) else __import__("json").dumps(report, ensure_ascii=False)
        turn["items"].append({"type": "agentMessage", "id": "reply", "text": text})
        await self.emit(tid, "turn/completed", turn=turn)
        del self.active[tid]

    async def wait_for(self, predicate):
        async def poll():
            while not predicate():
                await asyncio.sleep(0.01)
        await asyncio.wait_for(poll(), timeout=4)

    def read_group(self):
        return self.service.store.group(self.group["id"])

    async def send_round(self, **overrides):
        body = {"id": str(uuid4()), "mode": "chat", "text": "讨论一下", "revision": 1, **overrides}
        code, run = await request(self.app, "POST", self.base + "/messages", body)
        self.assertEqual(code, 200, run)
        return body

    def thread_texts(self, tid):
        return [turn["items"][0]["content"][0]["text"] for turn in self.threads[tid]["turns"]]

    async def continue_single_chat(self, tid, text):
        """Send directly to the thread, exactly like the ordinary chat composer."""
        payload = {"id": str(uuid4()), "text": text, "requestText": text, "images": []}
        self.assertTrue(await self.service.queue.submit(tid, payload))
        await self.wait_for(lambda: tid in self.active)
        await self.finish(tid, f"回复：{text}")
        await self.wait_for(lambda: tid not in self.active)

    async def test_members_reference_existing_single_chats_by_thread_id(self):
        # Every member is a reference to one of the pre-registered native chats.
        self.assertEqual([m["threadId"] for m in self.group["members"]], self.ids)
        self.assertEqual(self.group["leaderId"], self.ids[0])
        for member in self.group["members"]:
            thread = await self.service.queue._read_thread(member["threadId"], include_turns=False)
            self.assertEqual(thread["id"], member["threadId"])
        # The group config holds only member metadata — never conversation payload.
        for member in self.group["members"]:
            self.assertTrue({"threadId", "name", "engine", "cwd"} <= set(member))

    async def test_round_history_persists_in_member_thread_and_can_continue_as_single_chat(self):
        tid = self.ids[1]
        body = await self.send_round(targetId=tid)
        await self.wait_for(lambda: tid in self.active)
        await self.finish(tid, "群聊回复")
        await self.wait_for(lambda: self.service.store.read(self.group["id"], body["id"])["status"] == "complete")

        # The group turn lives in the member's native thread history.
        self.assertEqual(len(self.threads[tid]["turns"]), 1)
        self.assertTrue(any("讨论一下" in text for text in self.thread_texts(tid)))
        thread = await self.service.queue._read_thread(tid)
        self.assertEqual([t["id"] for t in thread["turns"]], [t["id"] for t in self.threads[tid]["turns"]])

        # The same thread continues as an ordinary single chat, appending a
        # new turn without losing the group round's history.
        await self.continue_single_chat(tid, "单独继续问")
        self.assertEqual(len(self.threads[tid]["turns"]), 2)
        self.assertEqual(self.thread_texts(tid)[1], "单独继续问")

    async def test_removing_a_member_keeps_thread_intact_as_single_chat(self):
        removed = self.ids[1]
        config = {**self.config, "revision": 1, "leaderId": self.ids[0],
                  "members": [{"threadId": self.ids[0], "name": "成员1"}]}
        code, group = await request(self.app, "PUT", self.base, config)
        self.assertEqual(code, 200, group)
        self.assertNotIn(removed, [m["threadId"] for m in group["members"]])

        # The removed conversation still exists and is fully usable as a single chat.
        thread = await self.service.queue._read_thread(removed, include_turns=False)
        self.assertEqual(thread["id"], removed)
        await self.continue_single_chat(removed, "移出群后继续单聊")
        self.assertEqual(len(self.threads[removed]["turns"]), 1)
        self.assertIn("移出群后继续单聊", self.thread_texts(removed)[0])

    async def test_empty_roster_is_the_only_disband_path_and_conversations_survive(self):
        # Produce one completed round so the group has readable history.
        body = await self.send_round(targetId=self.ids[0])
        await self.wait_for(lambda: self.ids[0] in self.active)
        await self.finish(self.ids[0], "收到")
        await self.wait_for(lambda: self.service.store.read(self.group["id"], body["id"])["status"] == "complete")

        # The closest thing to "disband" today is emptying the member list.
        config = {**self.config, "revision": 1, "leaderId": None, "members": []}
        code, group = await request(self.app, "PUT", self.base, config)
        self.assertEqual(code, 200, group)
        self.assertEqual(group["members"], [])
        self.assertIsNone(group["leaderId"])

        # Every formerly-membered conversation remains an ordinary single chat.
        for tid in self.ids:
            thread = await self.service.queue._read_thread(tid, include_turns=False)
            self.assertEqual(thread["id"], tid)
        await self.continue_single_chat(self.ids[2], "解散后继续单聊")
        self.assertEqual(len(self.threads[self.ids[2]]["turns"]), 1)
        self.assertIn("解散后继续单聊", self.thread_texts(self.ids[2])[0])

        # The group record still exists and its past rounds are still readable.
        code, page = await request(self.app, "GET", self.base)
        self.assertEqual(code, 200)
        self.assertEqual(page["group"]["members"], [])
        self.assertTrue(page["rounds"])

    async def test_no_disband_endpoint_exists(self):
        # No disband/delete API is registered: DELETE is not allowed on the
        # group collection or on a single group.
        code, _ = await request(self.app, "DELETE", self.base)
        self.assertEqual(code, 405)
        code, _ = await request(self.app, "DELETE", "/api/v1/workgroups")
        self.assertEqual(code, 405)
        # The group is untouched by the rejected request.
        code, page = await request(self.app, "GET", self.base)
        self.assertEqual(code, 200)
        self.assertEqual(page["group"]["members"], self.group["members"])
