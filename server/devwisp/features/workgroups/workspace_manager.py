"""Durable Git worktrees and checked, local-only integration of group deliveries.

Non-Git workspaces use the scheduler's persisted path leases. Nothing here pushes,
resets an existing checkout, or removes a user's working tree modifications.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

from . import workflow
from .file_assignments import validate_paths


class WorkspaceManager:
    def __init__(self, directory: Path):
        self.directory = directory.resolve()

    @staticmethod
    def git(cwd: Path | str, *args: str, check: bool = True) -> str:
        result = subprocess.run(["git", "-c", "core.hooksPath=" + os.devnull,
                                 "-c", "commit.gpgSign=false", "-c", "user.name=DevWisp",
                                 "-c", "user.email=workgroups@localhost", *args],
                                cwd=cwd, capture_output=True, text=True, timeout=45,
                                env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
        if check and result.returncode:
            raise ValueError(workflow.brief(result.stderr or result.stdout or "Git 检查失败。", 1200))
        return result.stdout.rstrip("\r\n") if result.returncode == 0 else ""

    def _path(self, identity: str) -> Path:
        return self.directory / hashlib.sha256(identity.encode()).hexdigest()[:32]

    def prepare(self, run: dict, item: dict) -> dict:
        previous = item.get("workspace")
        if previous:
            if not Path(previous["cwd"]).is_dir():
                raise ValueError("独立工作区已丢失，需恢复后重试，不能重新投递到源目录。")
            return previous
        source = Path(workflow.member_info(run, item)["cwd"]).resolve()
        if not source.is_dir():
            raise ValueError("成员工作目录不存在。")
        repository = self.git(source, "rev-parse", "--show-toplevel", check=False)
        if not repository:
            return {"kind": "paths", "sourceCwd": str(source), "cwd": str(source), "mergeStatus": "notRequired"}
        repository = Path(repository).resolve()
        head = self.git(repository, "rev-parse", "HEAD")
        worktree = self._path(item["id"])
        self.directory.mkdir(parents=True, exist_ok=True)
        if worktree.exists():
            # A pending job cannot have sent a native turn: sending is saved
            # before delivery. Adopt only our clean, deterministic worktree
            # when a crash interrupted preparation before its metadata save.
            common = Path(self.git(repository, "rev-parse", "--git-common-dir"))
            common = (repository / common).resolve()
            other_common = Path(self.git(worktree, "rev-parse", "--git-common-dir"))
            other_common = (worktree / other_common).resolve()
            if (self.git(worktree, "rev-parse", "--show-toplevel") != str(worktree.resolve())
                    or common != other_common or self.git(worktree, "status", "--porcelain")):
                raise ValueError("存在未登记或已修改的独立工作区，请核对记录后再重试。")
        else:
            self.git(repository, "worktree", "add", "--detach", str(worktree), head)
        try:
            # Serial, overlapping branches in one requirement see delivered
            # predecessors; other requirements retain their own lifecycle.
            for sibling in workflow.latest_work(run).values():
                other = sibling.get("workspace", {})
                if (sibling is not item and sibling["status"] == "done" and other.get("repository") == str(repository)
                        and other.get("head")):
                    self.git(worktree, "merge", "--no-edit", other["head"])
            base = self.git(worktree, "rev-parse", "HEAD")
        except Exception:
            self.git(repository, "worktree", "remove", "--force", str(worktree), check=False)
            raise
        return {"kind": "git", "sourceCwd": str(source), "cwd": str(worktree / source.relative_to(repository)),
                "repository": str(repository), "worktree": str(worktree), "baseHead": base,
                "mergeStatus": "pending"}

    def collect(self, run: dict, item: dict) -> list[str]:
        workspace = item["workspace"]
        if workspace["kind"] != "git":
            return []
        root = Path(workspace["worktree"])
        cwd = Path(workspace["cwd"])
        base = workspace["baseHead"]
        if not self.git(root, "merge-base", base, "HEAD") == base:
            raise ValueError("独立工作区历史已偏离派工基线，不能合并。")
        names = set(self.git(root, "diff", "--name-only", "--no-renames", "-z", base, "--").split("\0"))
        names.update(self.git(root, "ls-files", "--others", "--exclude-standard", "-z").split("\0"))
        # A plan may name a new test inside an ignored directory. Only take
        # explicitly assigned files, never the rest of that ignored directory.
        assigned = []
        for name in item["scope"]:
            path = cwd / name
            if path.is_file() and path.resolve() == path:
                assigned.append(path.relative_to(root).as_posix())
        ignored = []
        if assigned:
            ignored = self.git(root, "--literal-pathspecs", "ls-files", "--others", "--ignored",
                               "--exclude-standard", "-z", "--", *assigned).split("\0")
            ignored = [name for name in ignored if name in assigned]
            names.update(ignored)
        names.discard("")
        # Check paths against member cwd, including deleted files and renames.
        relative = []
        for name in names:
            candidate = root / name
            try:
                relative.append(candidate.relative_to(cwd).as_posix())
            except ValueError as error:
                raise ValueError(f"交付修改了成员目录外文件：{name}") from error
        changed = validate_paths(cwd, item["scope"], relative)
        self.git(root, "add", "-A", "--", ".")
        if ignored:
            self.git(root, "--literal-pathspecs", "add", "--force", "--", *ignored)
        if self.git(root, "diff", "--cached", "--name-only"):
            self.git(root, "commit", "-m", f"workgroup delivery {item['id']}")
        workspace.update(head=self.git(root, "rev-parse", "HEAD"), mergeStatus="checked")
        return changed

    def create_review_snapshot(self, run: dict, job_id: str, *, attempt: int | None = None) -> dict:
        """Freeze one completed work delivery for review, without waiting for siblings.

        The scheduler must call this while the non-Git delivery path lease is still
        held. Git deliveries are bound to their actual checked commit and copied to
        a separate detached worktree. The returned ``cwd`` is the review input;
        callers must not substitute the member's active workspace.
        """
        matches = [item for item in run.get("jobs", []) if item.get("id") == job_id]
        if len(matches) != 1:
            raise ValueError("找不到唯一的交付任务，不能创建审核快照。")
        item = matches[0]
        latest = workflow.latest_work(run).get(item.get("member"))
        if latest is None or latest.get("id") != job_id:
            self._remove_review_snapshot(run, item)
            item.pop("reviewSnapshot", None)
            raise ValueError("该交付已被返工的新尝试取代，旧审核快照已失效。")
        if item.get("stage") != "work" or item.get("status") != "done":
            raise ValueError("审核快照只接受已完成交付的工作分支。")
        if type(item.get("attempt")) is not int or item["attempt"] < 1:
            raise ValueError("交付缺少有效的尝试版本。")
        if attempt is not None and attempt != item["attempt"]:
            raise ValueError("交付尝试版本已变化，请重新读取最新任务。")
        workspace = item.get("workspace") or {}
        existing = item.get("reviewSnapshot")
        if workflow.member_info(run, item).get("kind") == "external_agent":
            result = item.get("externalResult")
            if not isinstance(result, dict) or result.get("outcome") != "success":
                raise ValueError("外部 Agent 缺少成功交付结果。")
            snapshot = {"kind": "external", "roundId": run["id"], "jobId": job_id, "attempt": item["attempt"],
                        "providerId": workflow.member_info(run, item)["providerId"], "taskId": item["externalTaskId"],
                        "result": result, "sourceCwd": "", "cwd": "", "changedFiles": [], "fileDigests": {}}
            snapshot["seal"] = self._snapshot_seal(snapshot)
            if existing and existing != snapshot:
                raise ValueError("外部交付快照已变化。")
            item["reviewSnapshot"] = snapshot
            return json.loads(json.dumps(snapshot))
        if existing:
            if (existing.get("roundId") != run["id"] or existing.get("jobId") != job_id
                    or existing.get("attempt") != item["attempt"]
                    or existing.get("seal") != self._snapshot_seal(existing)):
                raise ValueError("审核快照与当前交付尝试不匹配。")
            if existing.get("kind") == "git":
                snapshot_root = self._review_path(run, item)
                try:
                    snapshot_cwd = Path(existing["cwd"]).resolve()
                except (KeyError, OSError, RuntimeError) as error:
                    raise ValueError("Git 审核快照路径无效。") from error
                if (existing.get("worktree") != str(snapshot_root)
                        or (snapshot_cwd != snapshot_root and snapshot_root not in snapshot_cwd.parents)
                        or sorted(existing.get("changedFiles", [])) != sorted(item.get("changedFiles", []))):
                    raise ValueError("Git 审核快照路径与当前交付不匹配。")
                self._verify_git_snapshot_worktree(snapshot_root, Path(existing["repository"]), existing["commit"])
                if self._digest_files(snapshot_cwd, existing.get("changedFiles", [])) != existing.get("fileDigests"):
                    raise ValueError("Git 审核快照文件已变化，请重新核对交付。")
                return json.loads(json.dumps(existing))
            if existing.get("kind") == "paths":
                self._verify_paths_snapshot(existing, run, item, self._review_path(run, item) / "workspace")
                return json.loads(json.dumps(existing))
            raise ValueError("审核快照类型无效，请重新核对交付。")
        if workspace.get("kind") == "git":
            snapshot = self._create_git_review_snapshot(run, item, workspace)
        elif workspace.get("kind") == "paths":
            snapshot = self._create_paths_review_snapshot(run, item, workspace)
        else:
            raise ValueError("交付缺少可隔离的工作区信息。")
        item["reviewSnapshot"] = snapshot
        return json.loads(json.dumps(snapshot))

    def _review_path(self, run: dict, item: dict) -> Path:
        return self._path(f"review:{run['id']}:{item['id']}:{item['attempt']}")

    @staticmethod
    def _snapshot_seal(snapshot: dict) -> str:
        fields = ("roundId", "jobId", "attempt", "kind", "sourceCwd", "cwd", "repository",
                  "worktree", "baseCommit", "commit", "changedFiles", "fileDigests")
        if snapshot.get("kind") == "external":
            fields += ("providerId", "taskId", "result")
        content = {key: snapshot.get(key) for key in fields}
        encoded = json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(encoded.encode()).hexdigest()

    @staticmethod
    def _digest_files(cwd: Path, paths: list[str]) -> dict[str, str | None]:
        digests = {}
        for relative in sorted(paths):
            path = cwd / relative
            if not path.exists() and not path.is_symlink():
                digests[relative] = None
                continue
            if path.is_dir():
                raise ValueError(f"审核快照需要具体文件路径：{relative}")
            try:
                digest = hashlib.sha256()
                with path.open("rb") as source:
                    for chunk in iter(lambda: source.read(1024 * 1024), b""):
                        digest.update(chunk)
                digests[relative] = digest.hexdigest()
            except OSError as error:
                raise ValueError(f"无法读取审核快照文件：{relative}") from error
        return digests

    def scope_digests(self, run: dict, item: dict) -> dict[str, str | None]:
        """Fingerprint leased files and directories without following symlinks."""
        root = Path(workflow.member_info(run, item)["cwd"]).resolve()
        files = []
        for name, path in zip(item["scope"], workflow.write_paths(run, item)):
            if path != root / name or ".git" in path.relative_to(root).parts:
                continue
            if path.is_dir() and path != root:
                for directory, children, names in os.walk(path):
                    children[:] = [child for child in children
                                   if child not in {".git", "node_modules", ".venv", "__pycache__"}]
                    for filename in names:
                        child = Path(directory, filename)
                        if filename != ".git" and child.is_file() and not child.is_symlink():
                            files.append(child.relative_to(root).as_posix())
            elif not path.exists() or path.is_file():
                files.append(path.relative_to(root).as_posix())
        return self._digest_files(root, files)

    def _verified_changed_paths(self, run: dict, item: dict, workspace: dict) -> list[str]:
        root = Path(workspace["worktree"]).resolve()
        cwd = Path(workspace["cwd"]).resolve()
        base = workspace.get("baseHead")
        if not base or self.git(root, "merge-base", base, "HEAD") != base:
            raise ValueError("独立工作区历史已偏离派工基线，不能创建审核快照。")
        names = set(self.git(root, "diff", "--name-only", "--no-renames", "-z", base, "--").split("\0"))
        names.discard("")
        relative = []
        for name in names:
            try:
                relative.append((root / name).relative_to(cwd).as_posix())
            except ValueError as error:
                raise ValueError(f"交付修改了成员目录外文件：{name}") from error
        changed = validate_paths(cwd, item["scope"], relative)
        recorded = item.get("changedFiles")
        if not isinstance(recorded, list) or sorted(set(recorded)) != changed:
            raise ValueError("任务记录的交付文件与实际提交不一致，不能创建审核快照。")
        return changed

    def _create_git_review_snapshot(self, run: dict, item: dict, workspace: dict) -> dict:
        self._check_delivery(workspace)
        changed = self._verified_changed_paths(run, item, workspace)
        repository = Path(workspace["repository"]).resolve()
        source_worktree = Path(workspace["worktree"]).resolve()
        source_cwd = Path(workspace["cwd"]).resolve()
        try:
            member_path = source_cwd.relative_to(source_worktree)
        except ValueError as error:
            raise ValueError("交付成员目录不在独立工作区内。") from error
        snapshot_root = self._review_path(run, item)
        self.directory.mkdir(parents=True, exist_ok=True)
        if os.path.lexists(snapshot_root):
            self._verify_git_snapshot_worktree(snapshot_root, repository, workspace["head"])
        else:
            self.git(repository, "worktree", "add", "--detach", str(snapshot_root), workspace["head"])
            self._verify_git_snapshot_worktree(snapshot_root, repository, workspace["head"])
        snapshot_cwd = snapshot_root / member_path
        digests = self._digest_files(snapshot_cwd, changed)
        record = {
            "roundId": run["id"], "jobId": item["id"], "attempt": item["attempt"],
            "kind": "git", "sourceCwd": str(source_cwd), "cwd": str(snapshot_cwd),
            "repository": str(repository), "worktree": str(snapshot_root),
            "baseCommit": workspace["baseHead"], "commit": workspace["head"],
            "changedFiles": changed, "fileDigests": digests,
            "evidence": "审核输入来自已交付 Git 提交；独立快照工作区与成员活动工作区隔离。",
        }
        record["seal"] = self._snapshot_seal(record)
        return record

    def _verify_git_snapshot_worktree(self, snapshot: Path, repository: Path, commit: str) -> None:
        if self.git(snapshot, "rev-parse", "--show-toplevel") != str(snapshot.resolve()):
            raise ValueError("存在未登记的审核快照工作区，请核对后再继续。")
        common = Path(self.git(repository, "rev-parse", "--git-common-dir"))
        common = (repository / common).resolve()
        snapshot_common = Path(self.git(snapshot, "rev-parse", "--git-common-dir"))
        snapshot_common = (snapshot / snapshot_common).resolve()
        if common != snapshot_common:
            raise ValueError("审核快照不属于交付仓库，请核对后再继续。")
        if self.git(snapshot, "rev-parse", "HEAD") != commit:
            raise ValueError("审核快照提交与实际交付提交不一致。")
        if self.git(snapshot, "status", "--porcelain", "--untracked-files=all"):
            raise ValueError("审核快照工作区存在修改，请核对后再继续。")

    def _create_paths_review_snapshot(self, run: dict, item: dict, workspace: dict) -> dict:
        source = Path(workflow.member_info(run, item)["cwd"]).resolve()
        if (Path(workspace.get("sourceCwd", "")).resolve() != source
                or Path(workspace.get("cwd", "")).resolve() != source):
            raise ValueError("非 Git 交付路径与成员工作目录不一致。")
        recorded = item.get("changedFiles")
        if not isinstance(recorded, list):
            raise ValueError("非 Git 交付缺少实际文件记录。")
        changed = validate_paths(source, item["scope"], recorded)
        if sorted(set(recorded)) != changed:
            raise ValueError("非 Git 交付文件记录不是有效的相对路径。")

        snapshot_root = self._review_path(run, item)
        snapshot_cwd = snapshot_root / "workspace"
        metadata_path = snapshot_root / "snapshot.json"
        if snapshot_root.exists():
            if not metadata_path.is_file():
                raise ValueError("存在不完整的非 Git 审核快照，请核对后再继续。")
            try:
                record = json.loads(metadata_path.read_text(encoding="utf-8"))
            except (OSError, ValueError) as error:
                raise ValueError("非 Git 审核快照记录无法恢复。") from error
            self._verify_paths_snapshot(record, run, item, snapshot_cwd)
            return record

        pending = snapshot_root.with_name(snapshot_root.name + ".pending")
        if os.path.lexists(pending):
            if pending.is_symlink():
                pending.unlink()
            elif pending.is_dir():
                shutil.rmtree(pending)
            else:
                pending.unlink()
        pending.mkdir(parents=True, exist_ok=False)
        pending_cwd = pending / "workspace"
        pending_cwd.mkdir()
        try:
            for relative in changed:
                source_path = source / relative
                if not source_path.exists() and not source_path.is_symlink():
                    continue  # A deleted delivery path is represented by a null digest.
                resolved = source_path.resolve()
                if resolved != source and source not in resolved.parents:
                    raise ValueError(f"非 Git 交付路径越过成员工作目录：{relative}")
                if resolved.is_dir():
                    raise ValueError(f"审核快照需要具体文件路径：{relative}")
                destination = pending_cwd / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(resolved, destination)
            digests = self._digest_files(pending_cwd, changed)
            record = {
                "roundId": run["id"], "jobId": item["id"], "attempt": item["attempt"],
                "kind": "paths", "sourceCwd": str(source), "cwd": str(snapshot_cwd),
                "changedFiles": changed, "fileDigests": digests,
                "evidence": "审核输入为按本任务 changedFiles 复制的文件快照，并附逐文件 SHA-256 校验值。",
            }
            record["seal"] = self._snapshot_seal(record)
            (pending / "snapshot.json").write_text(
                json.dumps(record, ensure_ascii=False, sort_keys=True, indent=2), encoding="utf-8")
            os.replace(pending, snapshot_root)
        except BaseException:
            if os.path.lexists(pending):
                shutil.rmtree(pending, ignore_errors=True)
            raise
        self._verify_paths_snapshot(record, run, item, snapshot_cwd)
        return record

    def _verify_paths_snapshot(self, record: dict, run: dict, item: dict, cwd: Path) -> None:
        source = Path(workflow.member_info(run, item)["cwd"]).resolve()
        if (record.get("roundId") != run["id"] or record.get("jobId") != item["id"]
                or record.get("attempt") != item["attempt"] or record.get("kind") != "paths"
                or record.get("sourceCwd") != str(source) or record.get("cwd") != str(cwd)
                or sorted(record.get("changedFiles", [])) != sorted(item.get("changedFiles", []))
                or record.get("seal") != self._snapshot_seal(record)):
            raise ValueError("非 Git 审核快照与当前交付尝试不匹配。")
        if self._digest_files(cwd, record.get("changedFiles", [])) != record.get("fileDigests"):
            raise ValueError("非 Git 审核快照文件已变化，请重新核对交付。")

    def _remove_review_snapshot(self, run: dict, item: dict) -> None:
        path = self._review_path(run, item)
        if path.parent.resolve() != self.directory.resolve() or not os.path.lexists(path):
            return
        workspace = item.get("workspace", {})
        if workspace.get("kind") == "git" and workspace.get("repository"):
            self.git(workspace["repository"], "worktree", "remove", "--force", str(path), check=False)
        elif path.is_symlink():
            path.unlink()
        elif path.is_dir():
            shutil.rmtree(path)

    def _deliveries(self, run: dict) -> dict[str, list[dict]]:
        repositories: dict[str, list[dict]] = {}
        for item in workflow.latest_work(run).values():
            workspace = item.get("workspace", {})
            if item["status"] != "done":
                raise ValueError("仍有未完成的分支，不能进入总验收。")
            if workspace.get("kind") == "git":
                if not workspace.get("head"):
                    raise ValueError("分支缺少实际交付提交。")
                self._check_delivery(workspace)
                repositories.setdefault(workspace["repository"], []).append(workspace)
        return repositories

    def _contains_commits(self, cwd: Path | str, head: str, commits: list[str]) -> bool:
        return all(self.git(cwd, "merge-base", commit, head) == commit for commit in commits)

    def check(self, run: dict) -> dict:
        repositories = self._deliveries(run)
        result = {"status": "passed", "repositories": [], "evidence": "实际交付文件范围与合并检查通过。"}
        for repository, branches in sorted(repositories.items()):
            source = Path(repository)
            source_head = self.git(source, "rev-parse", "HEAD")
            integration = self._path(run["id"] + repository + source_head + workflow.encode([b["head"] for b in branches]))
            record = {"source": repository, "cwd": str(integration), "sourceHead": source_head, "head": "", "status": "passed"}
            result["repositories"].append(record)
            if not integration.exists():
                self.directory.mkdir(parents=True, exist_ok=True)
                self.git(source, "worktree", "add", "--detach", str(integration), source_head)
            if self.git(integration, "status", "--porcelain"):
                result.update(status="blocked", evidence="验收工作区存在未登记修改，请核对实际交付。")
                return result
            if not self._contains_commits(integration, "HEAD", [source_head]):
                result.update(status="blocked", evidence="验收工作区缺少源目录基线，请重新核对合并检查。")
                return result
            try:
                # A clean cache can be the durable result of only the first
                # few merges. Resume missing deliveries on every check.
                for branch in branches:
                    if not self._contains_commits(integration, "HEAD", [branch["head"]]):
                        self.git(integration, "merge", "--no-edit", branch["head"])
            except ValueError as error:
                record["status"] = "conflict"
                record["conflicts"] = list(filter(None, self.git(integration, "diff", "--name-only", "-z", "--diff-filter=U").split("\0")))
                self.git(integration, "merge", "--abort", check=False)
                # A failed check must not be reused as a successful cache.
                self.git(source, "worktree", "remove", "--force", str(integration), check=False)
                result.update(status="conflict", evidence=str(error))
                return result
            record["head"] = self.git(integration, "rev-parse", "HEAD")
            if not self._contains_commits(integration, record["head"], [branch["head"] for branch in branches]):
                result.update(status="blocked", evidence="验收工作区尚未纳入全部分支交付，请重新执行合并检查。")
                return result
            # Git refuses overwriting dirty paths at final merge. Check early,
            # without touching the original index or working tree.
            if not self._source_clear(record):
                result.update(status="blocked", evidence="源目录有与交付重叠的未提交修改，保留原文件并等待处理。")
                return result
        return result

    def _check_delivery(self, workspace: dict):
        if (self.git(workspace["worktree"], "status", "--porcelain")
                or self.git(workspace["worktree"], "rev-parse", "HEAD") != workspace["head"]):
            raise ValueError("分支交付后又发生修改，请重新核对实际交付。")

    def _source_clear(self, record: dict) -> bool:
        source = Path(record["source"])
        dirty = set(filter(None, self.git(source, "diff", "--name-only", "-z", "HEAD", "--").split("\0")))
        dirty.update(filter(None, self.git(source, "ls-files", "--others", "--exclude-standard", "-z").split("\0")))
        incoming = list(filter(None, self.git(record["cwd"], "diff", "--name-only", "-z", record["sourceHead"], record["head"]).split("\0")))
        return not any(workflow.overlaps([source / path], [source / local]) for path in incoming for local in dirty)

    def merge(self, run: dict) -> dict:
        check = run.get("mergeCheck", {})
        if check.get("status") not in ("passed", "merged"):
            raise ValueError("实际合并检查尚未通过。")
        records = check.get("repositories", [])
        repositories = self._deliveries(run)
        if len(records) != len(repositories) or {record["source"] for record in records} != set(repositories):
            raise ValueError("合并记录未覆盖全部交付仓库，请重新执行合并检查和总验收。")
        # Validate every repository before changing the first one. Per-repo
        # receipts make a retry safe after a crash between repositories.
        for record in records:
            head = self.git(record["source"], "rev-parse", "HEAD")
            integrated = self.git(record["source"], "merge-base", record["head"], head) == record["head"]
            if head not in (record["sourceHead"], record["head"]) and not integrated:
                raise ValueError("总验收期间源目录已有新提交，请重新执行合并检查和总验收。")
            if (self.git(record["cwd"], "status", "--porcelain")
                    or self.git(record["cwd"], "rev-parse", "HEAD") != record["head"]):
                raise ValueError("验收后的交付内容发生变化，请重新核对。")
            commits = [record["sourceHead"], *[branch["head"] for branch in repositories[record["source"]]]]
            if not self._contains_commits(record["cwd"], record["head"], commits):
                raise ValueError("验收工作区尚未纳入全部分支交付，请重新执行合并检查和总验收。")
            if not integrated and not self._source_clear(record):
                raise ValueError("总验收期间源目录出现重叠的未提交修改，已保留原文件。")
        for record in records:
            current = self.git(record["source"], "rev-parse", "HEAD")
            if self.git(record["source"], "merge-base", record["head"], current) != record["head"]:
                self.git(record["source"], "merge", "--ff-only", record["head"])
            current = self.git(record["source"], "rev-parse", "HEAD")
            commits = [record["head"], *[branch["head"] for branch in repositories[record["source"]]]]
            if not self._contains_commits(record["source"], current, commits):
                raise ValueError("源目录尚未纳入全部分支交付，请重新核对实际合并结果。")
            record["status"] = "merged"
        check.update(status="merged", evidence="总负责人验收通过，交付已通过 Git 合并并落入源目录。" if records else "实际交付范围校验和负责人验收通过。")
        return check
