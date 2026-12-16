"""Read and edit group rounds that have not started yet."""
from __future__ import annotations

import hashlib
import json
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from ...codex_app_server import ApprovalPolicy
from ...web_tools_policy import WebToolsPolicy
from . import workflow
from .service import Workgroups
from .store import encode, public_run


class Preferences(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str | None = Field(None, max_length=200)
    effort: str | None = Field(None, max_length=50)
    approvalPolicy: ApprovalPolicy | None = None
    claudeModel: str | None = Field(None, max_length=200)
    claudeEffort: Literal["low", "medium", "high", "xhigh", "max"] | None = None
    claudePermissionMode: Literal["default", "manual", "acceptEdits", "auto", "bypassPermissions", "dontAsk", "plan"] | None = None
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


class QueuedMessageEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=1)
    requestId: str = Field(min_length=8, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")
    text: str = Field(max_length=30_000)
    targetId: str | None = Field(default=None, max_length=512)
    settings: dict[str, Preferences] | None = None
    images: list[ImageAttachment] | None = Field(default=None, max_length=8)
    documents: list[DocumentAttachment] | None = Field(default=None, max_length=8)


def _attachment_payload(run: dict) -> dict:
    return run.get("attachments", {"images": [], "documents": []})


def _response(run: dict) -> dict:
    public = public_run(run)
    public["targetId"] = workflow.member_key(run["members"][run["target"] - 1]) if run.get("target") else None
    public["settings"] = run.get("settings", {})
    public["images"] = _attachment_payload(run).get("images", [])
    public["documents"] = _attachment_payload(run).get("documents", [])
    return public


def _edit_conflict(detail: str, *, latest: int | None = None) -> HTTPException:
    headers = {"X-Workgroup-Edit-State": "changed"}
    if latest is not None:
        headers["X-Workgroup-Revision"] = str(latest)
    return HTTPException(409, detail, headers=headers)


def _update_jobs(run: dict, target: int, text: str) -> None:
    """Retarget only the still-pending work while keeping existing job IDs where possible."""
    members = len(run["members"])
    if run["mode"] == "develop":
        if not run.get("jobs"):
            run["jobs"] = workflow.initial_jobs({**run, "target": target})
        item = next((job for job in run["jobs"] if job.get("status") == "pending"), run["jobs"][0])
        if run.get("workflowVersion", 1) >= 2:
            item.update(stage="plan", member=run["leader"], instruction="")
        else:
            item.update(stage="plan" if target == 0 else "work", member=target or run["leader"], instruction=text)
        return

    desired = list(range(1, members + 1)) if target == 0 else [target]
    jobs = run.get("jobs", [])
    editable = [job for job in jobs if job.get("stage") == "chat" and job.get("status") in ("pending", "superseded")]
    unused = editable[:]
    for member in desired:
        selected = next((job for job in unused if job.get("member") == member), None)
        if selected is None and unused:
            selected = unused[0]
            selected["member"] = member
        if selected is None:
            selected = workflow.job("chat", member)
            jobs.append(selected)
        else:
            unused.remove(selected)
        selected["status"] = "pending"
    for job in unused:
        job["status"] = "superseded"
    run["jobs"] = jobs


def queued_router(service: Workgroups) -> APIRouter:
    """Expose queued-round editing; Workgroups.round_lock guards it against dispatch."""
    api = APIRouter(prefix="/api/v1/workgroups")
    db = service.store.db
    db.execute("""
        CREATE TABLE IF NOT EXISTS workgroup_queued_edit_requests (
            round_id TEXT NOT NULL, request_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
            revision INTEGER NOT NULL, PRIMARY KEY(round_id, request_id)
        )
    """)

    @api.get("/{group_id}/rounds/{run_id}/queued-message")
    async def read_queued_message(group_id: UUID, run_id: UUID):
        async with service.round_lock(str(group_id)):
            run = service.store.read(str(group_id), str(run_id))
            if run["status"] != "queued":
                raise _edit_conflict("这条群消息已开始，无法编辑。草稿仍保留在编辑框中。", latest=run["revision"])
            return _response(run)

    @api.patch("/{group_id}/rounds/{run_id}/queued-message")
    async def edit_queued_message(group_id: UUID, run_id: UUID, body: QueuedMessageEdit):
        group_key, round_key = str(group_id), str(run_id)
        request_body = body.model_dump(mode="json", exclude={"revision", "requestId"})
        fingerprint = hashlib.sha256(encode(request_body).encode()).hexdigest()

        async with service.round_lock(group_key):
            try:
                db.execute("BEGIN IMMEDIATE")
                row = db.execute(
                    "SELECT data,status,revision FROM workgroup_rounds WHERE group_id=? AND id=?",
                    (group_key, round_key),
                ).fetchone()
                if row is None:
                    raise HTTPException(404, "找不到这条群消息。")

                receipt = db.execute(
                    "SELECT fingerprint FROM workgroup_queued_edit_requests WHERE round_id=? AND request_id=?",
                    (round_key, body.requestId),
                ).fetchone()
                if receipt:
                    if receipt["fingerprint"] != fingerprint:
                        raise _edit_conflict("编辑请求编号已用于其他内容，请保留草稿并重新尝试。", latest=row["revision"])
                    db.execute("COMMIT")
                    return _response(service.store.read(group_key, round_key))

                if row["status"] != "queued":
                    raise _edit_conflict("这条群消息已开始，无法编辑。草稿仍保留在编辑框中。", latest=row["revision"])
                if body.revision != row["revision"]:
                    raise _edit_conflict("群消息版本已变化，请重新载入后再编辑。草稿仍保留在编辑框中。", latest=row["revision"])

                run = json.loads(row["data"])
                attachment_row = db.execute(
                    "SELECT data FROM workgroup_round_attachments WHERE round_id=?", (round_key,),
                ).fetchone()
                attachments = json.loads(attachment_row["data"]) if attachment_row else {"images": [], "documents": []}
                images = [item.model_dump() for item in body.images] if body.images is not None else attachments.get("images", [])
                documents = [item.model_dump(exclude_none=True) for item in body.documents] if body.documents is not None else attachments.get("documents", [])
                if not body.text.strip() and not images and not documents:
                    raise HTTPException(422, "请输入消息正文，或至少保留一个附件。")

                member_ids = {workflow.member_key(member) for member in run["members"]}
                if body.targetId is not None and body.targetId not in member_ids:
                    raise HTTPException(422, "接收成员已不在本轮群聊中。")
                target = 0
                if body.targetId:
                    target = next(index for index, member in enumerate(run["members"], 1)
                                  if workflow.member_key(member) == body.targetId)
                if run["mode"] == "develop" and target == run["leader"]:
                    raise HTTPException(422, "派任务时请选择负责人以外的执行成员，或改为负责人分工。")

                settings = {key: dict(value) for key, value in run.get("settings", {}).items()}
                if body.settings is not None:
                    unknown = set(body.settings) - member_ids
                    if unknown:
                        raise HTTPException(422, "模型设置中包含不属于本轮的成员。")
                    for thread_id, preferences in body.settings.items():
                        current = settings.setdefault(thread_id, {})
                        current.update(preferences.model_dump(exclude_unset=True))

                run.update(text=body.text, target=target, settings=settings,
                           attachmentSummary=service_attachment_summary(images, documents))
                _update_jobs(run, target, body.text)
                run["attachments"] = {"images": images, "documents": documents}
                workflow.normalize(run)
                next_revision = row["revision"] + 1
                run["revision"] = next_revision
                persisted = {key: value for key, value in run.items() if key != "attachments"}
                changed = db.execute(
                    "UPDATE workgroup_rounds SET data=?,status='queued',revision=? WHERE group_id=? AND id=? AND revision=? AND status='queued'",
                    (encode(persisted), next_revision, group_key, round_key, row["revision"]),
                )
                if not changed.rowcount:
                    raise _edit_conflict("这条群消息已开始或版本已变化。草稿仍保留在编辑框中。")
                if attachment_row:
                    db.execute("UPDATE workgroup_round_attachments SET data=? WHERE round_id=?",
                                (encode(run["attachments"]), round_key))
                else:
                    db.execute("INSERT INTO workgroup_round_attachments(round_id,data) VALUES (?,?)",
                                (encode(run["attachments"]), round_key))
                db.execute(
                    "INSERT INTO workgroup_queued_edit_requests(round_id,request_id,fingerprint,revision) VALUES (?,?,?,?)",
                    (round_key, body.requestId, fingerprint, next_revision),
                )
                db.execute("COMMIT")
            except Exception:
                if db.in_transaction:
                    db.execute("ROLLBACK")
                raise

            await service.notify(group_key)
            return _response(run)

    return api


def service_attachment_summary(images: list[dict], documents: list[dict]) -> list[dict]:
    return [
        {"kind": "image", "name": image["name"], "mediaType": image["mediaType"]}
        for image in images
    ] + [
        {"kind": "document", "name": document["name"],
         "textLength": len(document.get("content", "")), "original": bool(document.get("sourceFileId"))}
        for document in documents
    ]
