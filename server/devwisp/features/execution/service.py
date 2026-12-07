from __future__ import annotations

from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import platform
import sqlite3
import subprocess
import sys
import time
import uuid

from .worker import write_json

ACTIVE = {"starting", "running", "stopping", "unknown"}


class ExecutionError(Exception):
    def __init__(self, code: str, message: str, status: int = 409):
        super().__init__(message)
        self.code, self.status = code, status


def encoded(value) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def checked_target(value: dict, *, require_directory: bool = False) -> dict:
    for key in ("connectionId", "machineId", "workspaceId", "cwd", "targetVersion"):
        if not isinstance(value.get(key), str) or not value[key].strip():
            raise ExecutionError("target_invalid", f"Missing target field: {key}", 422)
    cwd = Path(value["cwd"]).resolve()
    if require_directory and not cwd.is_dir():
        raise ExecutionError("target_invalid", "Workspace directory no longer exists", 409)
    return {**value, "cwd": str(cwd)}


def workspace_key(target: dict) -> str:
    return hashlib.sha256(encoded([target[k] for k in ("connectionId", "machineId", "workspaceId", "cwd")]).encode()).hexdigest()


class ExecutionService:
    """Own SQLite store, no application DB migration. Construction never re-runs jobs.

    The caller MUST authorize and resolve targets against the current connection
    and workspace registry before passing them here. IDs are not permissions.
    """
    def __init__(self, directory: Path, environment_resolver=None):
        self.directory = directory.resolve()
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.environment_resolver = environment_resolver
        self._workers: list[subprocess.Popen] = []
        with self.database() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS actions (scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, scope TEXT NOT NULL, data TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS requests (scope TEXT NOT NULL, request_id TEXT NOT NULL,
                    fingerprint TEXT NOT NULL, run_id TEXT NOT NULL, PRIMARY KEY(scope, request_id));
                CREATE INDEX IF NOT EXISTS runs_scope ON runs(scope);
            """)

    @contextmanager
    def database(self):
        with sqlite3.connect(self.directory / "execution.sqlite3", timeout=10) as db:
            db.row_factory = sqlite3.Row
            yield db

    @property
    def supported(self) -> bool:
        if os.name != "nt":
            return True
        try:
            import psutil  # noqa: F401
            return True
        except ImportError:
            return False

    def actions(self, target: dict) -> dict:
        target = checked_target(target)
        with self.database() as db:
            row = db.execute("SELECT * FROM actions WHERE scope=?", (workspace_key(target),)).fetchone()
        return {"revision": row["revision"] if row else 0, "actions": json.loads(row["data"]) if row else []}

    def save_actions(self, target: dict, actions: list[dict], revision: int) -> dict:
        target = checked_target(target)
        identifiers = set()
        if len(actions) > 100:
            raise ExecutionError("invalid_action", "At most 100 actions per workspace", 422)
        for action in actions:
            for key in ("id", "name", "command", "cwd"):
                if not isinstance(action.get(key), str) or not action[key].strip() or len(action[key]) > 16000:
                    raise ExecutionError("invalid_action", f"Invalid action {key}", 422)
            if action["id"] in identifiers or Path(action["cwd"]).is_absolute():
                raise ExecutionError("invalid_action", "Action IDs must be unique; cwd must be relative", 422)
            if action.get("platform", "any") not in ("any", "linux", "darwin", "win32"):
                raise ExecutionError("invalid_action", "Unknown platform", 422)
            if action.get("environmentRef") is not None and not isinstance(action["environmentRef"], str):
                raise ExecutionError("invalid_action", "Invalid environment reference", 422)
            identifiers.add(action["id"])
            self._action_directory(target, action)
        scope = workspace_key(target)
        with self.database() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT revision FROM actions WHERE scope=?", (scope,)).fetchone()
            if (row[0] if row else 0) != revision:
                raise ExecutionError("revision_conflict", "Actions changed in another window; reload before saving")
            db.execute("INSERT OR REPLACE INTO actions VALUES (?, ?, ?)", (scope, revision + 1, encoded(actions)))
        return {"revision": revision + 1, "actions": actions}

    def _action_directory(self, target: dict, action: dict) -> Path:
        root = Path(target["cwd"])
        cwd = (root / action["cwd"]).resolve()
        if not cwd.is_relative_to(root) or not cwd.is_dir():
            raise ExecutionError("target_invalid", "Action directory must exist inside the workspace")
        return cwd

    def _read(self, path: Path) -> dict | None:
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def _snapshot(self, stored: dict) -> dict:
        directory = self.directory / stored["runId"]
        result = self._read(directory / "result.json")
        heartbeat = self._read(directory / "heartbeat.json")
        snapshot = {**stored, "state": "starting", "exitCode": None, "startedAt": None, "finishedAt": None, "error": None}
        if result:
            snapshot.update(result)
        elif heartbeat and time.time() - heartbeat["heartbeatAt"] < 5:
            snapshot.update(state="stopping" if heartbeat["stopping"] or (directory / "stop").exists() else "running",
                            startedAt=heartbeat["startedAt"])
        elif time.time() - stored["createdAt"] > 5:
            snapshot.update(state="unknown", error="Supervisor is unreachable; the command has not been re-run")
        snapshot["logCursor"] = (directory / "output.log").stat().st_size if (directory / "output.log").exists() else 0
        return snapshot

    def list_runs(self, target: dict) -> list[dict]:
        target = checked_target(target)
        self._workers = [worker for worker in self._workers if worker.poll() is None]
        with self.database() as db:
            rows = db.execute("SELECT data FROM runs WHERE scope=? ORDER BY rowid DESC", (workspace_key(target),)).fetchall()
        return [self._snapshot(json.loads(row[0])) for row in rows]

    def run(self, target: dict, action_id: str, request_id: str, allow_parallel: bool = False) -> dict:
        target = checked_target(target)
        if not request_id or len(request_id) > 200:
            raise ExecutionError("invalid_request", "A stable request ID is required", 422)
        scope = workspace_key(target)
        fingerprint = encoded([target, action_id, allow_parallel])
        with self.database() as db:
            db.execute("BEGIN IMMEDIATE")
            previous = db.execute("SELECT * FROM requests WHERE scope=? AND request_id=?", (scope, request_id)).fetchone()
            if previous:
                if previous["fingerprint"] != fingerprint:
                    raise ExecutionError("request_conflict", "Request ID was already used for another target or action")
                stored = json.loads(db.execute("SELECT data FROM runs WHERE id=?", (previous["run_id"],)).fetchone()[0])
                return self._snapshot(stored)
            action_row = db.execute("SELECT data FROM actions WHERE scope=?", (scope,)).fetchone()
            action = next((item for item in json.loads(action_row[0]) if item["id"] == action_id), None) if action_row else None
            if not action:
                raise ExecutionError("action_missing", "Project action no longer exists", 404)
            checked_target(target, require_directory=True)
            if not self.supported or action.get("platform", "any") not in ("any", sys.platform):
                raise ExecutionError("unsupported", f"Action is not supported on {platform.system()}", 422)
            existing = None
            if not allow_parallel:
                for row in db.execute("SELECT data FROM runs WHERE scope=? ORDER BY rowid DESC", (scope,)):
                    candidate = json.loads(row[0])
                    if candidate["action"]["id"] == action_id and self._snapshot(candidate)["state"] in ACTIVE:
                        existing = candidate
                        break
            if existing:
                db.execute("INSERT INTO requests VALUES (?, ?, ?, ?)", (scope, request_id, fingerprint, existing["runId"]))
                return self._snapshot(existing)
            cwd = self._action_directory(target, action)
            environment = {}
            if action.get("environmentRef"):
                if not self.environment_resolver:
                    raise ExecutionError("unsupported", "Environment reference resolver is not connected", 422)
                environment = self.environment_resolver(action["environmentRef"], target)
                if not isinstance(environment, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in environment.items()):
                    raise ExecutionError("invalid_environment", "Environment could not be resolved", 422)
            run_id = str(uuid.uuid4())
            stored = {"runId": run_id, "requestId": request_id, "target": target, "action": action,
                      "cwd": str(cwd), "createdAt": time.time()}
            directory = self.directory / run_id
            directory.mkdir(mode=0o700)
            write_json(directory / "spec.json", {"command": action["command"], "cwd": str(cwd), "environment": environment})
            db.execute("INSERT INTO runs VALUES (?, ?, ?)", (run_id, scope, encoded(stored)))
            db.execute("INSERT INTO requests VALUES (?, ?, ?, ?)", (scope, request_id, fingerprint, run_id))
        # Commit identity before spawn. A crash here remains unknown, never retried.
        try:
            worker = subprocess.Popen(
                [sys.executable, str(Path(__file__).with_name("worker.py")), str(directory)],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                start_new_session=os.name != "nt",
                creationflags=(subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP) if os.name == "nt" else 0,
            )
            self._workers.append(worker)
        except OSError as error:
            write_json(directory / "result.json", {"state": "failed", "exitCode": None, "startedAt": None,
                                                  "finishedAt": time.time(), "error": str(error)})
        return self._snapshot(stored)

    def get_run(self, target: dict, run_id: str) -> dict:
        target = checked_target(target)
        with self.database() as db:
            row = db.execute("SELECT data FROM runs WHERE id=? AND scope=?", (run_id, workspace_key(target))).fetchone()
        if not row:
            raise ExecutionError("run_missing", "Run does not belong to this workspace", 404)
        return self._snapshot(json.loads(row[0]))

    def stop(self, target: dict, run_id: str) -> dict:
        snapshot = self.get_run(target, run_id)
        if snapshot["state"] in ACTIVE:
            (self.directory / run_id / "stop").touch()
        return self.get_run(target, run_id)

    def logs(self, target: dict, run_id: str, cursor: int = 0, limit: int = 65536) -> dict:
        snapshot = self.get_run(target, run_id)
        if cursor < 0 or cursor > snapshot["logCursor"] or limit < 1 or limit > 262144:
            raise ExecutionError("invalid_cursor", "Log cursor or page size is outside the available range", 422)
        path = self.directory / run_id / "output.log"
        data = b""
        if path.exists():
            with path.open("rb") as stream:
                stream.seek(cursor)
                data = stream.read(limit)
                # Complete a UTF-8 character crossing the byte page boundary.
                for _ in range(3):
                    try:
                        data.decode("utf-8")
                        break
                    except UnicodeDecodeError as error:
                        if error.reason != "unexpected end of data":
                            break
                        extra = stream.read(1)
                        if not extra:
                            if snapshot["state"] in ACTIVE:
                                data = data[:error.start]
                            break
                        data += extra
        return {"runId": run_id, "cursor": cursor, "nextCursor": cursor + len(data),
                "text": data.decode("utf-8", errors="replace"), "state": snapshot["state"],
                "hasMore": cursor + len(data) < path.stat().st_size if path.exists() else False}
