from __future__ import annotations

import hashlib
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from ...codex_app_server import ApprovalPolicy
from ...web_tools_policy import WebToolsPolicy
from .service import Workgroups
from .store import now, public_run
from .workflow import encode, initial_jobs, member_key


class Member(BaseModel):
    threadId: str | None = Field(default=None, min_length=1, max_length=512)
    memberId: str | None = Field(default=None, min_length=1, max_length=512)
    kind: Literal["native", "external_agent"] = "native"
    providerId: UUID | None = None
    defaultProjectId: str | None = Field(default=None, max_length=512)
    resourceIds: list[str] = Field(default_factory=list, max_length=100)
    requiredCapabilities: list[str] = Field(default_factory=list, max_length=100)
    name: str = Field(min_length=1, max_length=80)
    model: str | None = Field(None, max_length=200, pattern=r"\S")
    effort: str | None = Field(None, max_length=50, pattern=r"\S")


class GroupInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    members: list[Member] = Field(default_factory=list)
    leaderId: str | None = None
    revision: int = Field(ge=0)
    executionConcurrency: int = Field(default=4, ge=1, le=32)
    supportsExternalAgents: bool = False


class Preferences(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str | None = Field(None, max_length=200)
    effort: str | None = Field(None, max_length=50)
    memberEffort: str | None = Field(None, max_length=50)
    approvalPolicy: ApprovalPolicy = "on-request"
    claudeModel: str | None = Field(None, max_length=200)
    claudeEffort: Literal["low", "medium", "high", "xhigh", "max"] | None = None
    claudePermissionMode: Literal["default", "manual", "acceptEdits", "auto", "bypassPermissions", "dontAsk", "plan"] = "default"
    deepseekAgentPreset: Literal["standard", "ptc", "minimal", "cordis", "legacy"] | None = None
    deepseekTeamEnabled: bool | None = Field(None, strict=True)
    deepseekPermissionMode: Literal["read-only", "workspace-write", "full-access-ask", "danger-full-access", "plan"] | None = None
    webTools: WebToolsPolicy | None = None


class ImageAttachment(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    mediaType: Literal["image/png", "image/jpeg", "image/webp", "image/gif"]
    data: str = Field(min_length=4, max_length=12_000_000)


class DocumentAttachment(BaseModel):
    name: str = Field(min_length=1, max_length=512)
    content: str = Field(default="", max_length=40_000_000)
    sourceFileId: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{24,64}$")


class Message(BaseModel):
    id: UUID
    revision: int
    mode: Literal["chat", "develop"]
    text: str = Field(default="", max_length=30_000)
    targetId: str | None = None
    settings: dict[str, Preferences] = Field(default_factory=dict)
    images: list[ImageAttachment] = Field(default_factory=list, max_length=8)
    documents: list[DocumentAttachment] = Field(default_factory=list, max_length=8)


class Control(BaseModel):
    action: Literal["retry", "stop"]
    revision: int


def member_settings(member: dict, preferences: Preferences) -> dict:
    if member.get("kind") == "external_agent":
        return {}
    settings = preferences.model_dump(exclude_none=True)
    explicit_member_effort = "memberEffort" in preferences.model_fields_set
    member_effort = preferences.memberEffort
    settings.pop("memberEffort", None)
    model_key, effort_key = ("claudeModel", "claudeEffort") if member["engine"] == "claude-code" else ("model", "effort")
    model = member.get("model")
    if model:
        if model != settings.get(model_key):
            # Reasoning levels supported by the single-chat model may differ.
            settings.pop(effort_key, None)
        settings[model_key] = model
    if member.get("effort"):
        settings[effort_key] = member["effort"]
    if explicit_member_effort:
        settings[effort_key] = member_effort
    return settings


def attachment_summary(images: list[dict], documents: list[dict]) -> list[dict]:
    return [
        {"kind": "image", "name": image["name"], "mediaType": image["mediaType"]}
        for image in images
    ] + [
        {"kind": "document", "name": document["name"],
         "textLength": len(document.get("content", "")), "original": bool(document.get("sourceFileId"))}
        for document in documents
    ]


def router(service: Workgroups) -> APIRouter:
    api = APIRouter(prefix="/api/v1/workgroups")
    store = service.store

    @api.get("")
    async def list_groups():
        return store.groups()

    @api.put("/{group_id}")
    async def configure(group_id: UUID, body: GroupInput):
        if body.revision and "members" not in body.model_fields_set:
            raise HTTPException(422, "请确认群成员列表。")
        ids = {member.memberId or member.threadId for member in body.members}
        if None in ids:
            raise HTTPException(422, "请提供有效的成员编号。")
        if body.revision and not body.supportsExternalAgents and any(m.get("kind") == "external_agent" for m in store.group(str(group_id))["members"]):
            raise HTTPException(409, "该群包含外部 Agent，请更新客户端后修改成员。")
        if len(ids) != len(body.members) or (body.leaderId and body.leaderId not in ids):
            raise HTTPException(422, "请选择不同的成员会话，并指定一名群负责人。")
        names = {member.name.strip() for member in body.members}
        if not body.name.strip() or "" in names or len(names) != len(body.members):
            raise HTTPException(422, "请填写群名，并为每名成员设置不同的名字。")
        previous_models = {}
        previous_efforts = {}
        if body.revision and any("model" not in member.model_fields_set or "effort" not in member.model_fields_set for member in body.members):
            # Older clients omit fields. Only an explicit null clears a selection.
            previous_members = {member_key(m): m for m in store.group(str(group_id))["members"]}
            previous_models = {thread_id: member.get("model") for thread_id, member in previous_members.items()}
            previous_efforts = {thread_id: member.get("effort") for thread_id, member in previous_members.items()}
        members = []
        for member in body.members:
            if member.kind == "external_agent":
                if not body.supportsExternalAgents or not member.memberId or not member.providerId or member.threadId:
                    raise HTTPException(422, "外部成员需要独立的成员编号和 Agent 连接。")
                provider = service.agent_providers.provider(str(member.providerId))
                if not provider["enabled"] or provider.get("probe", {}).get("status") != "ready":
                    raise HTTPException(409, "请先启用并探测 Agent 连接。")
                allowed = sorted(set(provider["allowedCapabilities"]) & set(provider.get("manifest", {}).get("capabilities", [])))
                required = member.requiredCapabilities or allowed
                if not required or not set(required) <= set(allowed):
                    raise HTTPException(422, "请选择已授权的 Agent 能力。")
                if (member.memberId == body.leaderId or any(cap.startswith("project.") for cap in required)):
                    raise HTTPException(422, "第一版外部 Agent 仅作为业务执行成员，代码交付尚未接入。")
                members.append({"memberId": member.memberId, "kind": "external_agent", "name": member.name.strip(),
                                "providerId": str(member.providerId), "engine": "external-agent", "cwd": "",
                                "defaultProjectId": member.defaultProjectId, "resourceIds": member.resourceIds,
                                "capabilities": required, "roles": ["executor"]})
                continue
            if not member.threadId or (member.memberId and member.memberId != member.threadId):
                raise HTTPException(422, "原生成员需要绑定真实会话编号。")
            if member.threadId.startswith("collaboration:"):
                raise HTTPException(422, "请选择原生会话。")
            try:
                thread = await service.queue._read_thread(member.threadId, include_turns=False)
            except RuntimeError as error:
                raise HTTPException(409, f"{member.name} 的会话不可用，请检查后重试。") from error
            if thread.get("id") != member.threadId:
                raise HTTPException(409, "会话编号不匹配。")
            engine = service.queue._local_engine(member.threadId)
            model = member.model if "model" in member.model_fields_set else previous_models.get(member.threadId)
            effort = member.effort if "effort" in member.model_fields_set else previous_efforts.get(member.threadId)
            members.append({"name": member.name.strip(), "threadId": member.threadId,
                            "engine": engine.engine if engine else "codex", "cwd": service.cwd(thread),
                            "model": model.strip() if model else None, "effort": effort.strip() if effort else None})
        native_ids = [m["threadId"] for m in members if m.get("kind") != "external_agent"]
        if len(native_ids) != len(set(native_ids)):
            raise HTTPException(422, "同一原生会话不能重复添加。")
        concurrency = body.executionConcurrency
        if body.revision and "executionConcurrency" not in body.model_fields_set:
            concurrency = store.group(str(group_id)).get("executionConcurrency", 4)
        group = {"id": str(group_id), "revision": body.revision + 1, "members": members,
                 "name": body.name.strip(), "leaderId": body.leaderId or None,
                 "executionConcurrency": concurrency}
        store.save_group(group, body.revision)
        await service.notify(group["id"])
        return group

    @api.get("/{group_id}")
    async def history(group_id: str, before: int | None = None):
        return store.history(group_id, before)

    @api.get("/{group_id}/overview")
    async def overview(group_id: str):
        return service.overview(group_id)

    @api.get("/{group_id}/rounds/{run_id}")
    async def read_round(group_id: str, run_id: str):
        return public_run(store.read(group_id, run_id))

    @api.get("/{group_id}/rounds/{run_id}/images/{image_index}", response_model=ImageAttachment)
    async def read_image(group_id: str, run_id: str, image_index: int, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return store.image(group_id, run_id, image_index)

    @api.post("/{group_id}/messages")
    async def send(group_id: str, body: Message):
        group = store.group(group_id)
        if group["revision"] != body.revision:
            raise HTTPException(409, "成员已变更，请刷新群聊后重新选择。")
        ids = [member_key(m) for m in group["members"]]
        if not ids or group["leaderId"] not in ids:
            raise HTTPException(422, "请先添加成员并指定群负责人。")
        if (not body.text.strip() and not body.images and not body.documents) or (body.targetId is not None and body.targetId not in ids):
            raise HTTPException(422, "请填写消息并选择有效的群成员。")
        if body.mode == "develop" and (body.targetId == group["leaderId"] or len(ids) < 2):
            raise HTTPException(422, "请添加负责人以外的执行成员。")
        settings = {
            member_key(member): member_settings(member, body.settings.get(member_key(member), Preferences()))
            for member in group["members"]
        }
        images = [{"name": image.name, "mediaType": image.mediaType, "data": image.data}
                  for image in body.images]
        documents = [{"name": document.name, "content": document.content,
                      **({"sourceFileId": document.sourceFileId} if document.sourceFileId else {})}
                     for document in body.documents]
        run = {"id": str(body.id), "groupId": group_id, "mode": body.mode, "status": "queued",
               "workflowVersion": 4 if body.mode == "develop" else 3,
               "text": body.text.strip(), "createdAt": now(), "members": group["members"], "revision": 1,
               "leader": ids.index(group["leaderId"]) + 1, "target": ids.index(body.targetId) + 1 if body.targetId else 0,
               "settings": settings, "attachments": {"images": images, "documents": documents},
               "attachmentSummary": attachment_summary(images, documents), "reworks": 0,
               "fingerprint": hashlib.sha256(encode([group_id, body.model_dump(mode="json")]).encode()).hexdigest()}
        run["jobs"] = initial_jobs(run)
        saved = store.add(run)
        service.schedule(group_id)
        await service.notify(group_id)
        return public_run(saved)

    @api.post("/{group_id}/rounds/{run_id}/control")
    async def control(group_id: str, run_id: str, body: Control):
        await service.control(group_id, run_id, body.action, body.revision)
        return public_run(store.read(group_id, run_id))

    @api.get("/{group_id}/rounds/{run_id}/jobs/{job_id}")
    async def detail(group_id: str, run_id: str, job_id: str):
        run = store.read(group_id, run_id)
        item = next((job for job in run["jobs"] if job["id"] == job_id), None)
        if not item:
            raise HTTPException(404, "找不到该任务分支。")
        thread = store.detail(job_id)
        if not thread and item.get("turnId"):
            try:
                thread = await service.snapshot(run["members"][item["member"] - 1]["threadId"], item["turnId"])
            except RuntimeError as error:
                raise HTTPException(503, "暂时无法读取成员的操作记录。") from error
        visible = dict(item)
        visible.pop("scopeBaseline", None)
        if visible["stage"] == "work" and "reviewSnapshot" in visible:
            visible["deliverySnapshot"] = visible.pop("reviewSnapshot")
        return {"job": visible, "thread": thread}

    from .queued import queued_router
    combined = APIRouter()
    combined.include_router(api)
    combined.include_router(queued_router(service))
    return combined
