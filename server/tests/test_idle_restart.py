from __future__ import annotations

import importlib.util
import json
import io
import sys
from contextlib import redirect_stdout
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


class IdleRestartTests(unittest.TestCase):
    def test_running_claude_turns_in_both_state_directories_block_restart(self):
        script = Path(__file__).resolve().parents[2] / "scripts/restart-devwisp-when-idle.py"
        spec = importlib.util.spec_from_file_location("idle_restart", script)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with sqlite3.connect(root / "state_5.sqlite") as database:
                database.execute("CREATE TABLE threads (id TEXT, rollout_path TEXT)")
            paths = []
            for name in ("devwisp", "codex-remote"):
                path = root / name / "claude-code.sqlite3"
                path.parent.mkdir()
                with sqlite3.connect(path) as database:
                    database.execute("CREATE TABLE claude_threads (thread_id TEXT, running_turn_id TEXT)")
                    database.execute("INSERT INTO claude_threads VALUES (?, 'active-turn')", (name,))
                    database.execute("INSERT INTO claude_threads VALUES ('idle', NULL)")
                paths.append(path)
            with patch.object(module, "CODEX_HOME", root), patch.object(module, "CLAUDE_DATABASES", paths):
                self.assertEqual(set(module.active_turns()), {"devwisp", "codex-remote"})


    def load_script(self):
        script = Path(__file__).resolve().parents[2] / "scripts/restart-devwisp-when-idle.py"
        spec = importlib.util.spec_from_file_location("idle_restart", script)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def test_rollout_lifecycle_ignores_messages_and_partial_completion(self):
        module = self.load_script()
        with tempfile.TemporaryDirectory() as directory:
            rollout = Path(directory) / "rollout.jsonl"
            def event(kind, turn="a"):
                return json.dumps({"type": "event_msg", "payload": {"type": kind, "turn_id": turn}}).encode()
            rollout.write_bytes(event("task_started") + b"\n" + json.dumps({"type":"response_item", "payload":{"text":"task_complete" * 20000}}).encode() + b"\n" + event("task_complete"))
            self.assertTrue(module.rollout_active(rollout), "incomplete EOF completion cannot trigger restart")
            with rollout.open("ab") as stream: stream.write(b"\n")
            self.assertFalse(module.rollout_active(rollout))
            with rollout.open("ab") as stream:
                stream.write(event("task_started", "b") + b"\n" + event("task_complete", "a") + b"\n")
            self.assertTrue(module.rollout_active(rollout), "completion of an older turn must not hide a new active turn")
            for terminal in ("turn_aborted", "turn_failed", "task_complete"):
                rollout.write_bytes(event("task_started") + b"\n" + event(terminal) + b"\n")
                self.assertFalse(module.rollout_active(rollout))

    def test_scan_detects_new_native_threads_and_missing_rollouts_without_projection(self):
        module = self.load_script()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            rollout = root / "rollout.jsonl"
            rollout.write_text(json.dumps({"type":"event_msg", "payload":{"type":"task_started", "turn_id":"active"}}) + "\n")
            database = sqlite3.connect(root / "state_5.sqlite")
            self.addCleanup(database.close)
            database.execute("CREATE TABLE threads (id TEXT, rollout_path TEXT)")
            with patch.object(module, "CODEX_HOME", root), patch.object(module, "CLAUDE_DATABASES", ()):
                self.assertEqual(module.active_turns(), [])
                database.execute("INSERT INTO threads VALUES ('new-thread', ?)", (str(rollout),))
                database.commit()
                self.assertEqual(module.active_turns(), ["new-thread"])
                rollout.unlink()
                self.assertEqual(module.active_turns(), ["new-thread"], "unreadable history blocks activation")

    def test_activation_requires_new_backend_version_in_addition_to_health(self):
        module = self.load_script()
        def response(data):
            stream = io.StringIO(json.dumps(data))
            stream.status = 200
            return stream
        responses = [response({"status":"ready"}), response({"info":{"version":"old"}}),
                     response({"status":"ready"}), response({"info":{"version":"expected"}})]
        with patch.object(sys, "argv", ["idle-restart", "--expected-pid", "123", "--expected-version", "expected"]), \
             patch.object(module, "service_pid", return_value=123), \
             patch.object(module, "active_turns", return_value=[]), \
             patch.object(module.subprocess, "run") as restart, \
             patch.object(module.time, "sleep"), \
             patch.object(module.urllib.request, "urlopen", side_effect=responses) as fetch, \
             redirect_stdout(io.StringIO()) as output:
            module.main()
        restart.assert_called_once()
        self.assertEqual(fetch.call_count, 4)
        self.assertIn("expected activated and verified", output.getvalue())
