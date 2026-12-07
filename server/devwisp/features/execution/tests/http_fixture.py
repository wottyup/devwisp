"""Local browser fixture: real router, durable service, Git diff and shell command."""
from contextlib import asynccontextmanager
from pathlib import Path
import shlex
import socket
import subprocess
import sys

from fastapi import Depends, FastAPI, Header, HTTPException
import uvicorn

from devwisp.features.execution.routes import create_execution_router
from devwisp.features.execution.service import ExecutionError, ExecutionService


def main():
    root = Path(sys.argv[1]).resolve()
    workspace = root / "workspace"
    workspace.mkdir()

    def git(*args):
        return subprocess.check_output(["git", *args], cwd=workspace, text=True)

    git("init", "-q")
    source = workspace / "sample.txt"
    source.write_text("old value\ncontext\n", encoding="utf-8")
    git("add", "sample.txt")
    git("-c", "user.name=S3 Fixture", "-c", "user.email=s3-fixture@example.invalid", "commit", "-qm", "fixture baseline")
    baseline = git("rev-parse", "HEAD").strip()
    source.write_text("new value\ncontext\n", encoding="utf-8")
    patch = git("diff", "--no-ext-diff", "--no-color", "--", "sample.txt")
    target = dict(connectionId="http-fixture", machineId="fixture-machine", workspaceId="fixture-workspace",
                  cwd=str(workspace), targetVersion="1", threadId="fixture-thread", windowId="fixture-window")
    service = ExecutionService(root / "state")
    command_source = 'from pathlib import Path; f = Path("executions.txt").open("a"); f.write("once\\n"); f.close(); print("HTTP action completed", flush=True)'
    command = f"{shlex.quote(sys.executable)} -c {shlex.quote(command_source)}"

    def authorize(authorization: str | None = Header(default=None)):
        if authorization != "Bearer s3-http-fixture":
            raise HTTPException(401)

    def resolve(value):
        if value != target:
            raise ExecutionError("target_invalid", "Fixture target changed", 409)
        return target

    @asynccontextmanager
    async def lifespan(_app):
        try:
            yield
        finally:
            for run in service.list_runs(target):
                if run["state"] in {"starting", "running", "stopping"}:
                    service.stop(target, run["runId"])
            for worker in service._workers:
                worker.wait(timeout=8)

    app = FastAPI(lifespan=lifespan)
    app.include_router(create_execution_router(service, authorize=authorize, resolve_target=resolve))

    @app.get("/qa/input", dependencies=[Depends(authorize)])
    def input_data():
        return dict(target=target, command=command, review=dict(
            target={**target, "draftScopeId": "fixture-draft"},
            source=dict(threadId=target["threadId"], turnId="fixture-turn", messageId=None, sequence=0),
            baseline=dict(kind="commit", ref=baseline),
            files=[dict(path="sample.txt", kind="modified", patch=patch)]))

    @app.get("/qa/state", dependencies=[Depends(authorize)])
    def state():
        marker = workspace / "executions.txt"
        return dict(runs=service.list_runs(target), executions=marker.read_text().splitlines() if marker.exists() else [])

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        print(f"HTTP_FIXTURE_ORIGIN=http://127.0.0.1:{listener.getsockname()[1]}", flush=True)
        uvicorn.Server(uvicorn.Config(app, log_level="error")).run(sockets=[listener])


if __name__ == "__main__":
    main()
