from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import shlex
import sys
import tempfile
import time
import unittest
import subprocess
from unittest.mock import Mock, patch

from devwisp.features.execution.service import ExecutionError, ExecutionService
from devwisp.features.execution.worker import supervise, write_json


@unittest.skipUnless(os.name == "posix", "real shell process tests require POSIX; Windows is a separate acceptance target")
class ExecutionTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.workspace = self.root / "workspace"
        self.workspace.mkdir()
        self.target = dict(connectionId="local", machineId="machine", workspaceId="workspace", cwd=str(self.workspace),
                           targetVersion="1", threadId="one", windowId="window")
        self.service = ExecutionService(self.root / "state")

    def tearDown(self):
        for run in self.service.list_runs(self.target):
            if run["state"] in {"starting", "running", "stopping"}:
                self.service.stop(self.target, run["runId"])
                self.wait(run["runId"])
        for worker in self.service._workers:
            worker.wait(timeout=5)
        self.temporary.cleanup()

    def action(self, command, **changes):
        value = dict(id="test", name="Test", command=command, cwd=".", platform="any", environmentRef=None)
        value.update(changes)
        revision = self.service.actions(self.target)["revision"]
        self.service.save_actions(self.target, [value], revision)
        return value

    def python(self, source):
        return f"{shlex.quote(sys.executable)} -c {shlex.quote(source)}"

    def wait(self, run_id, states=("succeeded", "failed", "stopped")):
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            run = self.service.get_run(self.target, run_id)
            if run["state"] in states:
                return run
            time.sleep(.03)
        self.fail(f"run did not reach {states}: {run}")

    def test_real_cwd_exit_codes_and_byte_logs(self):
        self.action(self.python("import os,sys; print(os.getcwd()); print('你好🙂'); sys.exit(7)"))
        run = self.service.run(self.target, "test", "nonzero")
        result = self.wait(run["runId"])
        self.assertEqual((result["state"], result["exitCode"]), ("failed", 7))
        cursor, output = 0, ""
        while True:
            page = self.service.logs(self.target, run["runId"], cursor, 5)
            output += page["text"]
            self.assertGreaterEqual(page["nextCursor"], cursor)
            cursor = page["nextCursor"]
            if not page["hasMore"]:
                break
        self.assertIn(str(self.workspace), output)
        self.assertIn("你好🙂", output)
        self.assertEqual(cursor, result["logCursor"])
        with self.assertRaises(ExecutionError):
            self.service.logs(self.target, run["runId"], cursor + 1)

    def test_concurrent_clicks_retry_after_completion_and_explicit_parallel(self):
        self.action(self.python("import time; print('once', flush=True); time.sleep(.5)"))
        with ThreadPoolExecutor(max_workers=5) as pool:
            runs = list(pool.map(lambda n: self.service.run(self.target, "test", f"request-{n}"), range(5)))
        self.assertEqual(len({r["runId"] for r in runs}), 1)
        parallel = self.service.run(self.target, "test", "parallel", True)
        self.assertNotEqual(parallel["runId"], runs[0]["runId"])
        self.wait(runs[0]["runId"])
        self.wait(parallel["runId"])
        self.assertEqual(self.service.run(self.target, "test", "request-3")["runId"], runs[0]["runId"])
        self.assertEqual(len(self.service.list_runs(self.target)), 2)
        with self.assertRaises(ExecutionError) as failure:
            self.service.run(self.target, "test", "request-3", True)
        self.assertEqual(failure.exception.code, "request_conflict")

    def test_reopen_service_finds_live_process_and_stops_tree(self):
        marker = self.workspace / "child-finished"
        source = f"import time,pathlib; time.sleep(3); pathlib.Path({str(marker)!r}).touch()"
        self.action(f"{self.python(source)} & wait")
        run = self.service.run(self.target, "test", "restart")
        self.wait(run["runId"], ("running",))
        reopened = ExecutionService(self.root / "state")
        self.assertEqual(reopened.get_run(self.target, run["runId"])["state"], "running")
        reopened.stop(self.target, run["runId"])
        result = self.wait(run["runId"])
        self.assertEqual(result["state"], "stopped")
        self.assertIsInstance(result["exitCode"], int)
        self.assertFalse(marker.exists())

    def test_worker_survives_real_host_process_exit(self):
        self.action(self.python("import time; time.sleep(.7); print('survived host')"))
        source = (
            "from pathlib import Path; from devwisp.features.execution.service import ExecutionService; "
            f"s=ExecutionService(Path({str(self.root / 'state')!r})); "
            f"print(s.run({self.target!r}, 'test', 'host-exit')['runId'], flush=True)"
        )
        host = subprocess.run([sys.executable, "-c", source], capture_output=True, text=True, check=True, timeout=5)
        run_id = host.stdout.strip()
        result = self.wait(run_id)
        self.assertEqual((result["state"], result["exitCode"]), ("succeeded", 0))
        self.assertIn("survived host", self.service.logs(self.target, run_id)["text"])

    def test_missing_supervisor_is_unknown_and_does_not_rerun(self):
        self.action("echo recorded")
        run = self.service.run(self.target, "test", "unknown")
        self.wait(run["runId"])
        directory = self.root / "state" / run["runId"]
        (directory / "result.json").unlink()
        heartbeat = json.loads((directory / "heartbeat.json").read_text())
        heartbeat["heartbeatAt"] = 0
        (directory / "heartbeat.json").write_text(json.dumps(heartbeat))
        with self.service.database() as db:
            stored = json.loads(db.execute("SELECT data FROM runs WHERE id=?", (run["runId"],)).fetchone()[0])
            stored["createdAt"] = 0
            db.execute("UPDATE runs SET data=? WHERE id=?", (json.dumps(stored), run["runId"]))
        reopened = ExecutionService(self.root / "state")
        result = reopened.get_run(self.target, run["runId"])
        self.assertEqual((result["state"], result["exitCode"]), ("unknown", None))
        self.assertEqual(reopened.run(self.target, "test", "new-click")["runId"], run["runId"])
        self.assertEqual(len(reopened.list_runs(self.target)), 1)

    def test_revision_conflict_workspace_isolation_and_path_escape(self):
        self.action("echo one")
        with self.assertRaises(ExecutionError) as failure:
            self.service.save_actions(self.target, [], 0)
        self.assertEqual(failure.exception.code, "revision_conflict")
        other = {**self.target, "workspaceId": "other"}
        self.assertEqual(self.service.actions(other)["actions"], [])
        for cwd in ("..", str(self.root)):
            with self.assertRaises(ExecutionError):
                self.action("echo escape", cwd=cwd)
        run = self.service.run(self.target, "test", "isolated")
        self.wait(run["runId"])
        with self.assertRaises(ExecutionError):
            self.service.logs(other, run["runId"])

    def test_unsupported_platform_and_environment_fail_before_spawn(self):
        self.action("echo no", platform="win32")
        with self.assertRaises(ExecutionError) as failure:
            self.service.run(self.target, "test", "unsupported")
        self.assertEqual(failure.exception.code, "unsupported")
        self.action("echo no", environmentRef="unwired")
        with self.assertRaises(ExecutionError):
            self.service.run(self.target, "test", "environment")
        self.assertEqual(self.service.list_runs(self.target), [])

    def test_stop_failure_preserves_unconfirmed_state(self):
        directory = self.root / "controlled-supervisor"
        directory.mkdir()
        write_json(directory / "spec.json", {"command": "unused", "cwd": str(self.workspace), "environment": {}})
        process = Mock(pid=123, returncode=None)
        process.poll.return_value = None
        def request_stop(_):
            (directory / "stop").touch()
        with patch("devwisp.features.execution.worker.subprocess.Popen", return_value=process), \
             patch("devwisp.features.execution.worker.time.sleep", side_effect=request_stop), \
             patch("devwisp.features.execution.worker.signal_tree", side_effect=PermissionError("stop denied")):
            supervise(directory)
        result = json.loads((directory / "result.json").read_text())
        self.assertEqual((result["state"], result["exitCode"], result["finishedAt"]), ("unknown", None, None))
        self.assertIn("stop denied", result["error"])

    def test_normal_exit_and_late_stop_keep_real_success(self):
        self.action("printf success")
        run = self.service.run(self.target, "test", "success")
        result = self.wait(run["runId"])
        self.assertEqual((result["state"], result["exitCode"]), ("succeeded", 0))
        self.assertEqual(self.service.stop(self.target, run["runId"])["state"], "succeeded")


if __name__ == "__main__":
    unittest.main()
