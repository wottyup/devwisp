from __future__ import annotations

import asyncio
import copy
import json
import sqlite3
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
from fastapi import FastAPI

from devwisp.features.workgroups import workflow
from devwisp.features.workgroups.queued import queued_router
from devwisp.features.workgroups.service import Workgroups
from devwisp.features.workgroups.store import GroupStore


class QueueEditTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.db = sqlite3.connect(":memory:", isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.store = GroupStore(self.db)
        self.group_id = str(uuid4())
        self.run_id = str(uuid4())
        self.members = [
            {"threadId": "codex:" + str(uuid4()), "name": "Codex", "engine": "codex", "cwd": "/qa"},
            {"threadId": "claude:" + str(uuid4()), "name": "Claude", "engine": "claude-code", "cwd": "/qa"},
            {"threadId": "deepseek:" + str(uuid4()), "name": "DeepSeek", "engine": "deepseek-harness", "cwd": "/qa"},
            {"threadId": "antigravity:" + str(uuid4()), "name": "Antigravity", "engine": "antigravity", "cwd": "/qa"},
        ]
        group = {"id": self.group_id, "revision": 1, "name": "QA", "leaderId": self.members[0]["threadId"], "members": self.members}
        self.store.save_group(group, 0)
        self.run = {
            "id": self.run_id, "groupId": self.group_id, "status": "queued", "revision": 1,
            "mode": "chat", "text": "原始消息", "createdAt": "2026-12-13T00:00:00Z",
            "members": self.members, "leader": 1, "target": 0,
            "settings": {member["threadId"]: {} for member in self.members},
            "attachments": {"images": [], "documents": []}, "attachmentSummary": [],
            "context": [], "reworks": 0, "fingerprint": "original-fingerprint",
        }
        self.run["jobs"] = workflow.initial_jobs(self.run)
        self.store.add(self.run)
        self.service = _EditService(self.store)
        self.app = FastAPI()
        self.app.include_router(queued_router(self.service))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")

    async def asyncTearDown(self):
        await self.client.aclose()
        self.db.close()

    def url(self):
        return f"/api/v1/workgroups/{self.group_id}/rounds/{self.run_id}/queued-message"

    def edit_body(self, **changes):
        return {
            "revision": 1, "requestId": str(uuid4()), "text": "修改后的内容",
            "targetId": self.members[2]["threadId"],
            "settings": {
                self.members[0]["threadId"]: {"model": "codex-model", "effort": "high", "approvalPolicy": "on-request"},
                self.members[1]["threadId"]: {"claudeModel": "claude-model", "claudeEffort": "max", "claudePermissionMode": "acceptEdits"},
                self.members[2]["threadId"]: {"model": "deepseek-model", "effort": "medium", "deepseekAgentPreset": "ptc", "deepseekTeamEnabled": True, "deepseekPermissionMode": "workspace-write"},
                self.members[3]["threadId"]: {"model": "antigravity-model", "effort": "low"},
            },
            "images": [{"name": "image.png", "mediaType": "image/png", "data": "aGVsbG8="}],
            "documents": [{"name": "notes.md", "content": "attached note"}],
            **changes,
        }

    async def test_read_and_atomic_edit_echoes_all_fields_without_changing_run_identity(self):
        before_ids = [job["id"] for job in self.store.read(self.group_id, self.run_id)["jobs"]]
        get = await self.client.get(self.url())
        self.assertEqual(get.status_code, 200, get.text)
        self.assertEqual(get.json()["text"], "原始消息")
        self.assertIsNone(get.json()["targetId"])

        body = self.edit_body()
        response = await self.client.patch(self.url(), json=body)
        self.assertEqual(response.status_code, 200, response.text)
        saved = response.json()
        self.assertEqual(saved["id"], self.run_id)
        self.assertEqual(saved["revision"], 2)
        self.assertEqual(saved["text"], body["text"])
        self.assertEqual(saved["targetId"], self.members[2]["threadId"])
        self.assertEqual(saved["images"], body["images"])
        self.assertEqual(saved["documents"], body["documents"])
        self.assertEqual([job["id"] for job in saved["jobs"]], before_ids)
        selected = [job for job in saved["jobs"] if job["status"] == "pending"]
        self.assertEqual([job["member"] for job in selected], [3])
        self.assertEqual(saved["settings"], body["settings"])
        reloaded = (await self.client.get(self.url())).json()
        self.assertEqual(reloaded["revision"], 2)
        self.assertEqual(reloaded["settings"], body["settings"])
        delete_attachments = {**body, "revision": 2, "requestId": str(uuid4()), "images": [], "documents": []}
        removed = await self.client.patch(self.url(), json=delete_attachments)
        self.assertEqual(removed.status_code, 200, removed.text)
        self.assertEqual(removed.json()["images"], [])
        self.assertEqual(removed.json()["documents"], [])

    async def test_same_request_id_is_idempotent_and_rejects_reused_key_with_other_payload(self):
        body = self.edit_body()
        first = await self.client.patch(self.url(), json=body)
        again = await self.client.patch(self.url(), json=body)
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(again.status_code, 200, again.text)
        self.assertEqual(again.json()["revision"], 2)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM workgroup_queued_edit_requests").fetchone()[0], 1)

        changed = {**body, "text": "different body"}
        conflict = await self.client.patch(self.url(), json=changed)
        self.assertEqual(conflict.status_code, 409)
        self.assertIn("请求编号", conflict.json()["detail"])

    async def test_simultaneous_edits_are_serialized_and_second_editor_keeps_stale_version(self):
        left, right = self.edit_body(text="左侧草稿"), self.edit_body(text="右侧草稿")
        one, two = await asyncio.gather(self.client.patch(self.url(), json=left), self.client.patch(self.url(), json=right))
        statuses = sorted([one.status_code, two.status_code])
        self.assertEqual(statuses, [200, 409])
        self.assertEqual(self.store.read(self.group_id, self.run_id)["revision"], 2)
        self.assertIn(self.store.read(self.group_id, self.run_id)["text"], ("左侧草稿", "右侧草稿"))

    async def test_dispatch_claim_wins_round_lock_and_edit_reports_started_with_draft_intact(self):
        entered = asyncio.Event()
        release = asyncio.Event()

        async def dispatch_claim():
            async with self.service.round_lock(self.group_id):
                entered.set()
                await release.wait()
                run = self.store.read(self.group_id, self.run_id)
                run["status"] = "active"
                self.store.save(run)

        claim = asyncio.create_task(dispatch_claim())
        await entered.wait()
        edit = asyncio.create_task(self.client.patch(self.url(), json=self.edit_body()))
        await asyncio.sleep(0)
        self.assertFalse(edit.done())
        release.set()
        await claim
        response = await edit
        self.assertEqual(response.status_code, 409)
        self.assertIn("已开始", response.json()["detail"])
        self.assertEqual(self.store.read(self.group_id, self.run_id)["text"], "原始消息")

    async def test_all_four_engine_settings_are_forwarded_by_the_existing_dispatch_path(self):
        body = self.edit_body(images=[], documents=[], targetId=None)
        response = await self.client.patch(self.url(), json=body)
        self.assertEqual(response.status_code, 200, response.text)
        run = self.store.read(self.group_id, self.run_id)
        run["status"] = "active"
        queue = _DispatchQueue(self.members)
        driver = _DispatchDriver(self.store, queue)
        for job in run["jobs"]:
            await Workgroups._dispatch(driver, run, job, self.members[job["member"] - 1])
        self.assertEqual([entry[0] for entry in queue.sent], [member["threadId"] for member in self.members])
        forwarded = [entry[1] for entry in queue.sent]
        self.assertEqual((forwarded[0]["model"], forwarded[0]["effort"], forwarded[0]["approvalPolicy"]),
                         ("codex-model", "high", "on-request"))
        self.assertEqual((forwarded[1]["claudeModel"], forwarded[1]["claudeEffort"], forwarded[1]["claudePermissionMode"]),
                         ("claude-model", "max", "acceptEdits"))
        self.assertEqual((forwarded[2]["model"], forwarded[2]["effort"], forwarded[2]["deepseekAgentPreset"],
                          forwarded[2]["deepseekTeamEnabled"], forwarded[2]["deepseekPermissionMode"]),
                         ("deepseek-model", "medium", "ptc", True, "workspace-write"))
        self.assertEqual((forwarded[3]["model"], forwarded[3]["effort"]), ("antigravity-model", "low"))


class _EditService:
    def __init__(self, store):
        self.store = store
        self._round_locks = {}
        self.notify = AsyncMock()

    def round_lock(self, group_id: str):
        return self._round_locks.setdefault(group_id, asyncio.Lock())


class _DispatchQueue:
    class _Store:
        def __init__(self, members):
            self.members = members

        def is_paused(self, _thread_id):
            return False

        def queue(self, _thread_id):
            return []

        def thread_workspace(self, _thread_id):
            return "/qa"

    def __init__(self, members):
        self.store = self._Store(members)
        self.codex = SimpleNamespace(handed_off=False, _emit=AsyncMock())
        self.sent = []
        self._locks = {}
        self.threads = {member["threadId"]: {"id": member["threadId"], "cwd": "/qa", "status": {"type": "idle"}}
                        for member in members}

    def delivery_lock(self, thread_id):
        return self._locks.setdefault(thread_id, asyncio.Lock())

    def _local_engine(self, _thread_id):
        return None

    async def _active_turn_id(self, _thread_id):
        return None

    async def _read_thread(self, thread_id, include_turns=False):
        return self.threads[thread_id]

    async def send(self, thread_id, payload, _steer):
        self.sent.append((thread_id, copy.deepcopy(payload)))
        return "turn-id"


class _DispatchDriver:
    def __init__(self, store, queue):
        self.store = store
        self.queue = queue
        self.sessions = {}
        self.slots = {}
        self.max_concurrency = 8

    def cwd(self, thread):
        return "/qa"

    async def _save(self, _run, progress_only=False):
        return None

    async def _send_in_workspace(self, _run, _item, _member, payload):
        return await self.queue.send(_member["threadId"], payload, False)
