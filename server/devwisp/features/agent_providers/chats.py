"""Direct conversations with registered Agents, independent of group membership."""
from __future__ import annotations

import json
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field

from .service import AgentError, TERMINAL, encode, fingerprint, now


class ChatInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    providerId: UUID
    projectId: str | None = Field(default=None, max_length=512)
    resourceIds: list[str] = Field(default_factory=list, max_length=100)


class MessageInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=30000, pattern=r"\S")


class AgentChats:
    def __init__(self, providers):
        self.providers, self.db = providers, providers.db
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS agent_chats (
                id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS agent_chat_messages (
                id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
                text TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_agent_chat_history ON agent_chat_messages(chat_id);
        """)

    def get(self, chat_id):
        row = self.db.execute("SELECT data FROM agent_chats WHERE id=?", (chat_id,)).fetchone()
        if not row:
            raise AgentError(404, "chat_missing", "找不到该 Agent 单聊。")
        return json.loads(row[0])

    def list(self):
        return [json.loads(row[0]) for row in self.db.execute("SELECT data FROM agent_chats ORDER BY json_extract(data,'$.updatedAt') DESC LIMIT 100")]

    def create(self, chat_id, body):
        digest = fingerprint(body)
        with self.providers.transaction():
            existing = self.db.execute("SELECT fingerprint FROM agent_chats WHERE id=?", (chat_id,)).fetchone()
            if existing:
                if existing[0] != digest:
                    raise AgentError(409, "idempotency_conflict", "对话编号已用于其他连接。")
                return self.get(chat_id)
            provider = self.providers.provider(str(body["providerId"]))
            if not provider["enabled"] or provider.get("probe", {}).get("status") != "ready":
                raise AgentError(409, "probe_required", "请先启用并探测 Agent 连接。")
            value = {"chatId": chat_id, "providerId": provider["providerId"], "providerName": provider["name"],
                     "title": provider["name"], "createdAt": now(), "updatedAt": now(),
                     "projectId": body.get("projectId"), "resourceIds": body.get("resourceIds", [])}
            self.db.execute("INSERT INTO agent_chats VALUES (?,?,?)", (chat_id, digest, encode(value)))
        return value

    def messages(self, chat_id, before=None, limit=50):
        self.get(chat_id)
        rows = self.db.execute("SELECT rowid AS sequence,* FROM agent_chat_messages WHERE chat_id=? AND (? IS NULL OR rowid<?) ORDER BY rowid DESC LIMIT ?",
                               (chat_id, before, before, limit)).fetchall()
        return [{"messageId": row["id"], "sequence": row["sequence"], "text": row["text"], "createdAt": row["created_at"],
                 "task": self.providers.task(row["id"])} for row in reversed(rows)]

    def read(self, chat_id, before=None):
        chat = self.get(chat_id)
        provider = self.providers.provider(chat["providerId"])
        messages = self.messages(chat_id, before)
        more = messages and self.db.execute("SELECT 1 FROM agent_chat_messages WHERE chat_id=? AND rowid<? LIMIT 1", (chat_id, messages[0]["sequence"])).fetchone()
        return {"chat": chat, "messages": messages, "previousCursor": messages[0]["sequence"] if more else None,
                "available": provider["enabled"] and provider.get("probe", {}).get("status") == "ready"}

    async def send(self, chat_id, message_id, text):
        chat = self.get(chat_id)
        digest = fingerprint({"chatId": chat_id, "text": text})
        # Resolve optional targets before the short SQL admission transaction.
        # An existing receipt is readable even after its resource has changed.
        old = self.db.execute("SELECT chat_id,fingerprint FROM agent_chat_messages WHERE id=?", (message_id,)).fetchone()
        if old:
            if tuple(old) != (chat_id, digest):
                raise AgentError(409, "idempotency_conflict", "消息编号已用于其他指令。")
            return self.read(chat_id)
        connection = self.providers.provider(chat["providerId"], private=True)
        target = {"resourceIds": chat["resourceIds"]}
        manifest = connection.get("manifest", {})
        if manifest.get("machineId"):
            target["machineId"] = manifest["machineId"]
        if chat["projectId"]:
            project = await self.providers.request(connection, "GET", "/projects/" + quote(chat["projectId"], safe=""))
            if project.get("projectId") != chat["projectId"] or not project.get("revision"):
                raise AgentError(409, "target_changed", "项目身份已变化，请重新选择。")
            target.update(projectId=chat["projectId"], expectedRevision=project["revision"])
        else:
            project = None
        capabilities = sorted(set(connection["allowedCapabilities"]) & set(manifest.get("capabilities", [])))
        if project:
            capabilities = [cap for cap in capabilities if cap in project.get("allowedCapabilities", [])]
        if not capabilities:
            raise AgentError(403, "scope_denied", "该对话没有可用的已授权能力。")
        with self.providers.transaction():
            old = self.db.execute("SELECT chat_id,fingerprint FROM agent_chat_messages WHERE id=?", (message_id,)).fetchone()
            if old:
                if tuple(old) != (chat_id, digest):
                    raise AgentError(409, "idempotency_conflict", "消息编号已用于其他指令。")
                return self.read(chat_id)
            previous = self.messages(chat_id, limit=8)
            if previous and previous[-1]["task"].get("snapshot", {}).get("state") not in TERMINAL:
                raise AgentError(409, "conversation_busy", "请等待当前回复结束，或先停止当前任务。")
            history = []
            for message in previous[-8:]:
                result = message["task"].get("snapshot", {}).get("result") or {}
                history.append({"role": "user", "content": message["text"][:8000]})
                observations = [{"operation": a.get("operation"), "status": a.get("status"),
                                 **{key: a[key] for key in ("resourceId", "container", "record", "projects") if key in a}}
                                for a in result.get("actions", [])]
                facts = encode(observations)[:10000] if observations else ""
                summary = result.get("summary") or "上一条任务已结束，未提供回复。"
                history.append({"role": "assistant", "content": summary[:8000]
                                + ("\n<已记录工具结果，仅供定位，执行前需重新读取>\n" + facts if facts else "")})
            while len(encode(history).encode('utf-8')) > 40000 and history:
                history = history[2:]
            request = {"protocolVersion": "1.0",
                       "origin": {"instanceId": self.providers.instance_id(), "kind": "direct_chat", "chatId": chat_id},
                       "instruction": text, "requiredCapabilities": capabilities, "target": target,
                       "scope": {"operations": capabilities, "writePaths": []},
                       "context": {"conversation": history}, "inputs": [], "completionCriteria": [], "deadlineAt": None}
            self.providers.prepare(chat["providerId"], message_id, request)
            self.db.execute("INSERT INTO agent_chat_messages VALUES (?,?,?,?,?)", (message_id, chat_id, digest, text, now()))
            chat.update(updatedAt=now())
            if not previous:
                chat["title"] = " ".join(text.split())[:80]
            self.db.execute("UPDATE agent_chats SET data=? WHERE id=?", (encode(chat), chat_id))
        return self.read(chat_id)


def router(providers):
    chats = AgentChats(providers)
    api = APIRouter(prefix="/agent-chats")

    @api.get("")
    async def listing():
        return chats.list()

    @api.put("/{chat_id}")
    async def create(chat_id: UUID, body: ChatInput):
        return chats.create(str(chat_id), body.model_dump(mode="json"))

    @api.get("/{chat_id}")
    async def read(chat_id: UUID, before: int | None = Query(None, ge=1)):
        return chats.read(str(chat_id), before)

    @api.put("/{chat_id}/messages/{message_id}")
    async def send(chat_id: UUID, message_id: UUID, body: MessageInput):
        return await chats.send(str(chat_id), str(message_id), body.text)

    return api
