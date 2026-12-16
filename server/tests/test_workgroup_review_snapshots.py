"""Per-delivery immutable review snapshots independent of sibling completion."""
from __future__ import annotations

import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from devwisp.features.workgroups import workflow
from devwisp.features.workgroups.workspace_manager import WorkspaceManager


class ReviewSnapshotTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.temp = Path(temporary.name)
        self.root = self.temp / "repo"
        self.root.mkdir()
        self.manager = WorkspaceManager(self.temp / "isolated")
        self.git = self.manager.git
        self.git(self.root, "init")
        for name in ("a.txt", "b.txt"):
            (self.root / name).write_text("base\n")
        self.git(self.root, "add", ".")
        self.git(self.root, "commit", "-m", "base")
        members = [{"threadId": str(index), "cwd": str(self.root), "name": str(index), "engine": "codex"}
                   for index in range(1, 6)]
        self.run = {"id": str(uuid4()), "groupId": "group", "mode": "develop", "text": "任务",
                    "leader": 1, "target": 0, "status": "active", "members": members, "jobs": []}

    def branch(self, member: int, scope: list[str]):
        item = workflow.job("work", member, "独立交付", scope)
        self.run["jobs"].append(item)
        item["workspace"] = self.manager.prepare(self.run, item)
        return item, Path(item["workspace"]["cwd"])

    def deliver(self, item: dict, cwd: Path, filename: str, content: str):
        (cwd / filename).write_text(content)
        paths = self.manager.collect(self.run, item)
        item.update(status="done", changedFiles=paths)
        return paths

    def test_explicit_ignored_test_enters_snapshot_without_neighboring_files(self):
        (self.root / ".gitignore").write_text("/tests/\n")
        self.git(self.root, "add", ".gitignore")
        self.git(self.root, "commit", "-m", "ignore generated tests")
        name = "tests/runtime[1].mjs"
        item, cwd = self.branch(2, [name])
        (cwd / "tests").mkdir()
        (cwd / "tests/runtime1.mjs").write_text("unrelated")
        self.assertEqual(self.deliver(item, cwd, name, "verified"), [name])
        snapshot = self.manager.create_review_snapshot(self.run, item["id"])
        self.assertEqual((Path(snapshot["cwd"]) / name).read_text(), "verified")
        self.assertFalse((Path(snapshot["cwd"]) / "tests/runtime1.mjs").exists())

    def test_completed_a_can_be_reviewed_while_b_runs_and_snapshot_stays_frozen(self):
        a, aw = self.branch(2, ["a.txt"])
        b, bw = self.branch(3, ["b.txt"])
        self.deliver(a, aw, "a.txt", "A delivered\n")
        b.update(status="running")
        (bw / "b.txt").write_text("B still running\n")

        snapshot = self.manager.create_review_snapshot(self.run, a["id"], attempt=1)
        review_cwd = Path(snapshot["cwd"])
        self.assertEqual(snapshot["commit"], a["workspace"]["head"])
        self.assertEqual((review_cwd / "a.txt").read_text(), "A delivered\n")
        self.assertEqual((review_cwd / "b.txt").read_text(), "base\n")
        self.assertEqual((self.root / "a.txt").read_text(), "base\n")
        with self.assertRaisesRegex(ValueError, "未完成"):
            self.manager.check(self.run)

        (aw / "a.txt").write_text("post delivery mutation\n")
        (bw / "b.txt").write_text("B continued\n")
        reused = self.manager.create_review_snapshot(self.run, a["id"])
        self.assertEqual(reused["fileDigests"], snapshot["fileDigests"])
        self.assertEqual((Path(reused["cwd"]) / "a.txt").read_text(), "A delivered\n")

    def test_retry_invalidates_old_snapshot_and_old_job_id_cannot_be_reviewed(self):
        item, cwd = self.branch(2, ["a.txt"])
        self.deliver(item, cwd, "a.txt", "first attempt\n")
        snapshot = self.manager.create_review_snapshot(self.run, item["id"])
        retry = workflow.job("work", 2, item["instruction"], item["scope"], attempt=2)
        retry["workspace"] = item["workspace"]
        self.run["jobs"].append(retry)

        with self.assertRaisesRegex(ValueError, "已被返工"):
            self.manager.create_review_snapshot(self.run, item["id"])
        self.assertFalse(Path(snapshot["worktree"]).exists())

    def test_review_snapshot_does_not_bypass_conflict_or_full_merge_gate(self):
        a, aw = self.branch(2, ["a.txt"])
        b, bw = self.branch(3, ["a.txt"])
        self.deliver(a, aw, "a.txt", "A\n")
        snapshot = self.manager.create_review_snapshot(self.run, a["id"])
        self.assertEqual((Path(snapshot["cwd"]) / "a.txt").read_text(), "A\n")

        self.deliver(b, bw, "a.txt", "B\n")
        check = self.manager.check(self.run)
        self.assertEqual(check["status"], "conflict", check)
        self.assertEqual((self.root / "a.txt").read_text(), "base\n")

    def test_out_of_scope_git_commit_cannot_receive_a_review_snapshot(self):
        item, cwd = self.branch(2, ["a.txt"])
        (cwd / "b.txt").write_text("outside assigned scope\n")
        self.git(item["workspace"]["worktree"], "add", "b.txt")
        self.git(item["workspace"]["worktree"], "commit", "-m", "invalid delivery")
        item["workspace"]["head"] = self.git(item["workspace"]["worktree"], "rev-parse", "HEAD")
        item.update(status="done", changedFiles=["b.txt"])

        with self.assertRaisesRegex(ValueError, "范围外"):
            self.manager.create_review_snapshot(self.run, item["id"])
        self.assertFalse(self.manager._review_path(self.run, item).exists())

    def test_non_git_snapshot_copies_only_delivered_paths_and_survives_source_changes(self):
        source = self.temp / "plain"
        source.mkdir()
        (source / "a.txt").write_text("base\n")
        self.run["members"][1]["cwd"] = str(source)
        item = workflow.job("work", 2, "非 Git 交付", ["a.txt"])
        self.run["jobs"].append(item)
        item["workspace"] = self.manager.prepare(self.run, item)
        (source / "a.txt").write_text("delivered\n")
        item.update(status="done", changedFiles=["a.txt"])

        snapshot = self.manager.create_review_snapshot(self.run, item["id"])
        self.assertEqual(snapshot["kind"], "paths")
        self.assertEqual(snapshot["fileDigests"]["a.txt"],
                         hashlib.sha256(b"delivered\n").hexdigest())
        self.assertEqual((Path(snapshot["cwd"]) / "a.txt").read_text(), "delivered\n")
        (source / "a.txt").write_text("later workspace change\n")
        reused = self.manager.create_review_snapshot(self.run, item["id"])
        self.assertEqual((Path(reused["cwd"]) / "a.txt").read_text(), "delivered\n")
        self.assertNotEqual((source / "a.txt").read_text(), (Path(reused["cwd"]) / "a.txt").read_text())

    def test_interrupt_after_snapshot_worktree_creation_recovers_and_final_merge_includes_all(self):
        a, aw = self.branch(2, ["a.txt"])
        b, bw = self.branch(3, ["b.txt"])
        self.deliver(a, aw, "a.txt", "A\n")

        class SnapshotInterrupted(BaseException):
            pass

        original_git = self.manager.git
        interrupted = False

        def stop_after_add(cwd, *args, **kwargs):
            nonlocal interrupted
            result = original_git(cwd, *args, **kwargs)
            if (not interrupted and args[:3] == ("worktree", "add", "--detach")
                    and args[-1] == a["workspace"]["head"]):
                interrupted = True
                raise SnapshotInterrupted()
            return result

        with patch.object(self.manager, "git", side_effect=stop_after_add):
            with self.assertRaises(SnapshotInterrupted):
                self.manager.create_review_snapshot(self.run, a["id"])

        recovered_manager = WorkspaceManager(self.manager.directory)
        recovered = recovered_manager.create_review_snapshot(self.run, a["id"])
        self.assertEqual((Path(recovered["cwd"]) / "a.txt").read_text(), "A\n")
        self.deliver(b, bw, "b.txt", "B\n")
        self.run["mergeCheck"] = recovered_manager.check(self.run)
        self.assertEqual(self.run["mergeCheck"]["status"], "passed")
        recovered_manager.merge(self.run)
        self.assertEqual((self.root / "a.txt").read_text(), "A\n")
        self.assertEqual((self.root / "b.txt").read_text(), "B\n")


if __name__ == "__main__":
    unittest.main()
