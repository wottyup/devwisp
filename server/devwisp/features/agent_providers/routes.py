from __future__ import annotations

import re
from typing import Any, Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Query, Response
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from .service import AgentError, AgentProviders, PROTOCOL


class ProviderInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")
    endpoint: str = Field(min_length=1, max_length=2048)
    token: str = Field(min_length=1, max_length=8192)
    protocol: str = PROTOCOL
    protocolVersion: str = "1.0"
    resourceScope: dict[str, list[str] | Literal["*"]] = Field(default_factory=dict)
    allowedCapabilities: list[str] = Field(default_factory=list, max_length=100)
    enabled: bool = True


class ProviderPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=1)
    name: str | None = Field(default=None, min_length=1, max_length=80, pattern=r"\S")
    endpoint: str | None = Field(default=None, min_length=1, max_length=2048)
    token: str | None = Field(default=None, min_length=1, max_length=8192)
    resourceScope: dict[str, list[str] | Literal["*"]] | None = None
    allowedCapabilities: list[str] | None = Field(default=None, max_length=100)
    enabled: bool | None = None


class TaskTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")
    machineId: str | None = None
    projectId: str | None = None
    expectedRevision: str | None = None
    resourceIds: list[str] = Field(default_factory=list, max_length=100)


class TaskScope(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operations: list[str] = Field(default_factory=list, max_length=100)
    writePaths: list[str] = Field(default_factory=list, max_length=100)


class TaskInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    protocolVersion: Literal["1.0"] = "1.0"
    origin: dict[str, Any] = Field(default_factory=dict)
    instruction: str = Field(min_length=1, max_length=30000, pattern=r"\S")
    requiredCapabilities: list[str] = Field(min_length=1, max_length=100)
    target: TaskTarget = Field(default_factory=TaskTarget)
    scope: TaskScope = Field(default_factory=TaskScope)
    context: dict[str, Any] = Field(default_factory=dict)
    inputs: list[dict[str, Any]] = Field(default_factory=list, max_length=16)
    completionCriteria: list[str] = Field(default_factory=list)
    deadlineAt: AwareDatetime | None = None


class DecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requestId: UUID
    expectedRevision: int = Field(ge=1)
    answer: dict[str, str | bool]


def router(service: AgentProviders):
    api = APIRouter(prefix="/api/v1")

    @api.get("/agent-providers")
    async def providers():
        return service.providers()

    @api.post("/agent-providers", status_code=201)
    async def add(body: ProviderInput):
        return service.save_provider(body.model_dump())

    @api.get("/agent-providers/{provider_id}")
    async def read(provider_id: UUID):
        return service.provider(str(provider_id))

    @api.patch("/agent-providers/{provider_id}")
    async def update(provider_id: UUID, body: ProviderPatch):
        return service.save_provider(body.model_dump(exclude_none=True), str(provider_id))

    @api.post("/agent-providers/{provider_id}/probe")
    async def probe(provider_id: UUID):
        return await service.probe(str(provider_id))

    @api.get("/agent-providers/{provider_id}/projects")
    async def projects(provider_id: UUID, cursor: str | None = Query(None, max_length=2048), limit: int = Query(50, ge=1, le=200)):
        connection = service.provider(str(provider_id), private=True)
        page = await service.request(connection, "GET", "/projects?limit=" + str(limit) + ("&cursor=" + quote(cursor, safe="") if cursor else ""))
        scope = connection.get("resourceScope", {})
        items = page.get("items")
        if not isinstance(items, list):
            raise AgentError(502, "invalid_response", "Agent 项目清单无效。")
        # Never expose resources excluded by this connector's narrower authorization.
        visible = []
        for project in items:
            if not isinstance(project, dict) or not all(scope.get(key) == "*" or project.get(field) in scope.get(key, [])
                    for key, field in (("machineIds", "machineId"), ("projects", "projectId"))):
                continue
            public = {key: project[key] for key in ("projectId", "machineId", "name", "workspace", "revision") if key in project}
            public["allowedCapabilities"] = sorted(set(project.get("allowedCapabilities", [])) & set(connection["allowedCapabilities"]))
            public["containers"] = []
            for container in project.get("containers", []):
                if not isinstance(container, dict) or not all(scope.get(key) == "*" or container.get("resourceId") in scope.get(key, [])
                        for key in ("containers", "resourceIds")):
                    continue
                public["containers"].append({key: container[key] for key in ("resourceId", "containerId", "name", "composeProject", "composeService", "state") if key in container})
            visible.append(public)
        page = {"items": visible, "nextCursor": page.get("nextCursor")}
        return page

    @api.put("/agent-providers/{provider_id}/tasks/{task_id}")
    async def submit(provider_id: UUID, task_id: UUID, body: TaskInput):
        result = service.prepare(str(provider_id), str(task_id), body.model_dump(mode="json", exclude_none=True))
        return result

    @api.get("/agent-providers/{provider_id}/tasks")
    async def tasks(provider_id: UUID):
        service.provider(str(provider_id))
        return [service.task(row[0]) for row in service.db.execute(
            "SELECT id FROM external_agent_tasks WHERE provider_id=? ORDER BY rowid DESC LIMIT 50", (str(provider_id),))]

    @api.get("/agent-tasks/{task_id}")
    async def task(task_id: UUID):
        return service.task(str(task_id))

    @api.post("/agent-tasks/{task_id}/sync")
    async def sync(task_id: UUID):
        return await service.sync(str(task_id))

    @api.get("/agent-tasks/{task_id}/events")
    async def events(task_id: UUID, after: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=200)):
        return service.events(str(task_id), after, limit)

    @api.post("/agent-tasks/{task_id}/cancel")
    async def cancel(task_id: UUID):
        return await service.cancel(str(task_id))

    @api.post("/agent-tasks/{task_id}/decisions/{decision_id}")
    async def decide(task_id: UUID, decision_id: str, body: DecisionInput):
        return await service.decide(str(task_id), decision_id, body.model_dump(mode="json"))

    @api.get("/agent-tasks/{task_id}/artifacts/{artifact_id}")
    async def artifact(task_id: UUID, artifact_id: str):
        content, metadata = await service.artifact(str(task_id), artifact_id)
        name = re.sub(r'[\x00-\x1f\x7f/\\]', '_', str(metadata.get("name", "artifact")))[:200]
        media = metadata.get("mediaType", "application/octet-stream")
        if not isinstance(media, str) or not re.fullmatch(r"[a-zA-Z0-9.+-]+/[a-zA-Z0-9.+-]+", media):
            media = "application/octet-stream"
        return Response(content, media_type=media, headers={"Content-Disposition": "attachment; filename*=UTF-8''" + quote(name, safe=""),
                        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})

    from .chats import router as chats_router
    api.include_router(chats_router(service))
    return api
