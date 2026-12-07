from pathlib import Path
import tempfile
import unittest

from fastapi import FastAPI, Header, HTTPException
from fastapi.testclient import TestClient

from devwisp.features.execution.routes import create_execution_router
from devwisp.features.execution.service import ExecutionError, ExecutionService


class RoutesTests(unittest.TestCase):
    def test_authentication_and_stale_target_apply_to_every_endpoint(self):
        with tempfile.TemporaryDirectory() as directory:
            target = dict(connectionId="local", machineId="machine", workspaceId="workspace", cwd=directory,
                          targetVersion="1", threadId=None, windowId=None)
            def authorize(authorization: str | None = Header(default=None)):
                if authorization != "Bearer test":
                    raise HTTPException(401)
            def resolve(value):
                if value != target:
                    raise ExecutionError("target_invalid", "stale target")
                return value
            app = FastAPI()
            app.include_router(create_execution_router(ExecutionService(Path(directory) / "state"), authorize=authorize, resolve_target=resolve))
            with TestClient(app) as client:
                for suffix in ("actions/read", "runs/read", "runs/missing/read", "runs/missing/logs", "runs/missing/stop"):
                    self.assertEqual(client.post(f"/api/v1/execution/{suffix}", json={"target": target}).status_code, 401)
                    response = client.post(f"/api/v1/execution/{suffix}", json={"target": {**target, "targetVersion": "old"}}, headers={"Authorization": "Bearer test"})
                    self.assertEqual(response.status_code, 409)
                    self.assertEqual(response.json()["detail"]["code"], "target_invalid")
                self.assertEqual(client.post("/api/v1/execution/actions/read", json={"target": target}, headers={"Authorization": "Bearer test"}).json(), {"actions": [], "revision": 0})
