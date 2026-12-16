"""Published wire models shared with the runnable reference Agent."""
from __future__ import annotations

from typing import Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field


class WireModel(BaseModel):
    model_config = ConfigDict(extra="allow")


class Features(WireModel):
    durableTasks: bool
    events: bool
    cancel: bool
    decisions: bool = False
    artifacts: bool = False
    inlineInputs: bool = False


class Manifest(WireModel):
    protocol: Literal["devwisp.external-agent.http"]
    protocolVersion: Literal["1.0"]
    agentId: str = Field(min_length=1, max_length=512)
    name: str
    agentVersion: str
    machineId: str | None = None
    features: Features
    capabilities: list[str]
    maxConcurrentTasks: int = Field(ge=1, le=128, strict=True)
    eventRetentionDays: int | None = Field(default=None, ge=1)


class Artifact(WireModel):
    artifactId: str = Field(min_length=1, max_length=512)
    kind: str = "file"
    name: str = Field(min_length=1, max_length=512)
    mediaType: str
    bytes: int = Field(ge=0, strict=True)
    sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class TaskResult(WireModel):
    summary: str
    outcome: Literal["success", "partial", "failure"]
    actions: list[dict[str, Any]] = Field(default_factory=list)
    artifacts: list[Artifact] = Field(default_factory=list)
    checks: list[dict[str, Any]] = Field(default_factory=list)
    changedResources: list[Any] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class Decision(WireModel):
    decisionId: str = Field(min_length=1, max_length=512)
    kind: Literal["question", "approval"]
    title: str
    form: dict[str, Any] = Field(alias="schema")
    expiresAt: AwareDatetime | None = None


class TaskSnapshot(WireModel):
    taskId: UUID
    agentId: str
    revision: int = Field(ge=1, strict=True)
    state: Literal["queued", "running", "waiting_input", "cancelling", "succeeded", "failed", "cancelled", "interrupted"]
    createdAt: AwareDatetime
    updatedAt: AwareDatetime
    lastHeartbeatAt: AwareDatetime | None = None
    phase: str = ""
    progress: float | None = None
    lastEventCursor: str | None = None
    pendingDecisions: list[Decision] = Field(default_factory=list)
    result: TaskResult | None = None
    error: dict[str, Any] | None = None


class TaskEvent(WireModel):
    eventId: str = Field(min_length=1, max_length=512)
    sequence: int = Field(ge=1, strict=True)
    time: AwareDatetime
    type: str
    data: dict[str, Any]


class EventPage(WireModel):
    taskId: UUID
    events: list[TaskEvent]
    nextCursor: str | None
    hasMore: bool
