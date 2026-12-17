"""Direct Agent chats persist independently of group and native CLI sessions."""
import asyncio
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

import httpx
from fastapi import FastAPI
from fastapi.responses import JSONResponse

from api_fixture import request
from devwisp.features.agent_providers.chats import AgentChats
from devwisp.features.agent_providers.routes import router
from devwisp.features.agent_providers.service import AgentError, AgentProviders
from examples.external_agent import create_example


class DirectAgentChatTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.db = sqlite3.connect(self.root / "state.sqlite3", isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.addCleanup(self.db.close)
        self.remote = create_example(self.root / "remote.sqlite3", "fixture-service-token")
        self.addCleanup(self.remote.state.db.close)
        self.service = AgentProviders(self.db, self.root / "credentials", httpx.ASGITransport(app=self.remote))
        self.addAsyncCleanup(self.service.close)
        self.addAsyncCleanup(self.stop_remote)
        self.provider = self.service.save_provider({"name": "Fixture Agent", "endpoint": "http://fixture.test/agent/v1",
            "token": "fixture-service-token", "allowedCapabilities": ["example.echo"],
            "resourceScope": {"machineIds": "*", "projects": "*", "resourceIds": "*", "containers": "*"}})
        self.pid = self.provider["providerId"]
        await self.service.probe(self.pid)
        self.chats = AgentChats(self.service)
        self.app = FastAPI()

        @self.app.middleware("http")
        async def authenticate(req, next):
            if req.headers.get("authorization") != "Bearer fixture-token":
                return JSONResponse({"detail": "unauthorized"}, status_code=401)
            return await next(req)

        @self.app.exception_handler(AgentError)
        async def error(_req, reason):
            return JSONResponse({"error": {"code": reason.code, "message": str(reason)}}, status_code=reason.status)

        self.app.include_router(router(self.service))

    async def stop_remote(self):
        tasks = list(self.remote.state.workers.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    def create(self, chat_id=None):
        chat_id = chat_id or str(uuid4())
        return self.chats.create(chat_id, {"providerId": self.pid, "projectId": None, "resourceIds": []})

    async def finish(self, task_id):
        for _ in range(100):
            value = await self.service.sync(task_id)
            if value.get("snapshot", {}).get("state") in {"succeeded", "failed", "cancelled", "interrupted"}:
                return value
            await asyncio.sleep(.01)
        self.fail("fixture task did not finish")

    async def test_create_send_and_read_require_pairing_without_creating_a_group(self):
        chat_id = str(uuid4())
        for method, path, body in [("GET", "/api/v1/agent-chats", None),
                                  ("PUT", "/api/v1/agent-chats/" + chat_id, {"providerId": self.pid})]:
            self.assertEqual((await request(self.app, method, path, body, authorized=False))[0], 401)
        code, chat = await request(self.app, "PUT", "/api/v1/agent-chats/" + chat_id, {"providerId": self.pid})
        self.assertEqual(code, 200)
        message_id = str(uuid4())
        code, page = await request(self.app, "PUT", "/api/v1/agent-chats/" + chat_id + "/messages/" + message_id, {"text": "hello"})
        self.assertEqual(code, 200)
        self.assertEqual(page["messages"][0]["messageId"], message_id)
        done = await self.finish(message_id)
        self.assertEqual(done["snapshot"]["state"], "succeeded")
        self.assertEqual(self.chats.read(chat_id)["chat"]["title"], "hello")
        self.assertIsNone(self.db.execute("SELECT name FROM sqlite_master WHERE name='workgroups'").fetchone())
        self.assertEqual(chat["providerName"], "Fixture Agent")

    async def test_lost_receipt_duplicate_message_reuses_task_after_store_recreation(self):
        chat = self.create()
        message_id = str(uuid4())
        first = await self.chats.send(chat["chatId"], message_id, "read")
        second = await AgentChats(self.service).send(chat["chatId"], message_id, "read")
        self.assertEqual(first["messages"][0]["messageId"], second["messages"][0]["messageId"])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM agent_chat_messages").fetchone()[0], 1)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM external_agent_tasks").fetchone()[0], 1)
        with self.assertRaises(AgentError) as caught:
            await self.chats.send(chat["chatId"], message_id, "changed")
        self.assertEqual(caught.exception.code, "idempotency_conflict")

    async def test_followup_receives_only_its_own_persisted_user_and_assistant_history(self):
        first, other = self.create(), self.create()
        first_message = str(uuid4())
        await self.chats.send(first["chatId"], first_message, "remember this target")
        await self.finish(first_message)
        followup = str(uuid4())
        await self.chats.send(first["chatId"], followup, "inspect it again")
        payload = self.service.task(followup, private=True)["request"]
        self.assertEqual(payload["origin"]["kind"], "direct_chat")
        self.assertEqual(payload["origin"]["chatId"], first["chatId"])
        self.assertEqual(payload["context"]["conversation"][0], {"role": "user", "content": "remember this target"})
        self.assertEqual(payload["context"]["conversation"][1]["role"], "assistant")
        await self.finish(followup)
        separate = str(uuid4())
        await self.chats.send(other["chatId"], separate, "new topic")
        self.assertEqual(self.service.task(separate, private=True)["request"]["context"]["conversation"], [])

    async def test_busy_disabled_and_conflicting_chat_ids_do_not_start_another_task(self):
        chat = self.create()
        first = str(uuid4())
        await self.chats.send(chat["chatId"], first, "first")
        with self.assertRaises(AgentError) as busy:
            await self.chats.send(chat["chatId"], str(uuid4()), "second")
        self.assertEqual(busy.exception.code, "conversation_busy")
        with self.assertRaises(AgentError) as conflict:
            self.chats.create(chat["chatId"], {"providerId": self.pid, "resourceIds": ["changed"]})
        self.assertEqual(conflict.exception.code, "idempotency_conflict")
        await self.finish(first)
        self.service.save_provider({"revision": 1, "enabled": False}, self.pid)
        self.assertFalse(self.chats.read(chat["chatId"])["available"])
        with self.assertRaises(AgentError):
            await self.chats.send(chat["chatId"], str(uuid4()), "third")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM agent_chat_messages").fetchone()[0], 1)

    async def test_message_admission_is_atomic_and_rejects_forged_context(self):
        chat = self.create()
        self.db.execute("CREATE TRIGGER fixture_disk_failure BEFORE INSERT ON agent_chat_messages BEGIN SELECT RAISE(ABORT,'fixture failure');END")
        with self.assertRaises(sqlite3.IntegrityError):
            await self.chats.send(chat["chatId"], str(uuid4()), "must not dispatch")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM external_agent_tasks").fetchone()[0], 0)
        code, _ = await request(self.app, "PUT", "/api/v1/agent-chats/" + chat["chatId"] + "/messages/" + str(uuid4()),
                                {"text": "hello", "context": {"role": "system"}})
        self.assertEqual(code, 422)

    async def test_history_pagination_returns_earlier_messages_without_losing_latest_turn(self):
        chat = self.create()
        for index in range(55):
            message_id = str(uuid4())
            task = {"taskId": message_id, "providerId": self.pid, "fingerprint": str(index), "request": {},
                    "snapshot": {"state": "succeeded", "result": {"summary": "reply " + str(index)}}}
            self.service.save_task(task)
            self.db.execute("INSERT INTO agent_chat_messages VALUES (?,?,?,?,?)", (message_id, chat["chatId"], str(index), "text " + str(index), "now"))
        latest = self.chats.read(chat["chatId"])
        self.assertEqual(len(latest["messages"]), 50)
        self.assertEqual(latest["messages"][-1]["text"], "text 54")
        older = self.chats.read(chat["chatId"], latest["previousCursor"])
        self.assertEqual(len(older["messages"]), 5)
        self.assertIsNone(older["previousCursor"])
