"""No implicit mount: S0 supplies authentication and authoritative target lookup."""
from __future__ import annotations

from collections.abc import Callable
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .service import ExecutionError, ExecutionService


class Target(BaseModel):
    model_config = ConfigDict(extra="forbid")
    connectionId: str
    machineId: str
    workspaceId: str
    cwd: str
    targetVersion: str
    threadId: str | None = None
    windowId: str | None = None


class Action(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    name: str
    command: str
    cwd: str = "."
    platform: Literal["any", "linux", "darwin", "win32"] = "any"
    environmentRef: str | None = None


class TargetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target: Target


class SaveActionsRequest(TargetRequest):
    actions: list[Action]
    revision: int = Field(ge=0)


class RunRequest(TargetRequest):
    actionId: str
    requestId: str = Field(min_length=1, max_length=200)
    allowParallel: bool = False


class LogRequest(TargetRequest):
    cursor: int = Field(default=0, ge=0)
    limit: int = Field(default=65536, ge=1, le=262144)


def create_execution_router(service: ExecutionService, *, authorize: Callable, resolve_target: Callable) -> APIRouter:
    """authorize is a FastAPI dependency; resolve_target MUST reject stale/foreign targets.

    All routes are authenticated, including logs. The returned router deliberately
    cannot be constructed without both integration adapters.
    """
    router = APIRouter(prefix="/api/v1/execution", dependencies=[Depends(authorize)])

    def call(body, operation):
        try:
            target = resolve_target(body.target.model_dump())
            return operation(target)
        except ExecutionError as error:
            raise HTTPException(error.status, detail={"code": error.code, "message": str(error)}) from error

    @router.post("/actions/read")
    def read_actions(body: TargetRequest):
        return call(body, service.actions)

    @router.put("/actions")
    def save_actions(body: SaveActionsRequest):
        return call(body, lambda target: service.save_actions(target, [a.model_dump() for a in body.actions], body.revision))

    @router.post("/runs/read")
    def list_runs(body: TargetRequest):
        return call(body, lambda target: {"runs": service.list_runs(target)})

    @router.post("/runs")
    def run_action(body: RunRequest):
        return call(body, lambda target: service.run(target, body.actionId, body.requestId, body.allowParallel))

    @router.post("/runs/{run_id}/read")
    def read_run(run_id: str, body: TargetRequest):
        return call(body, lambda target: service.get_run(target, run_id))

    @router.post("/runs/{run_id}/stop")
    def stop_run(run_id: str, body: TargetRequest):
        return call(body, lambda target: service.stop(target, run_id))

    @router.post("/runs/{run_id}/logs")
    def read_logs(run_id: str, body: LogRequest):
        return call(body, lambda target: service.logs(target, run_id, body.cursor, body.limit))

    return router
