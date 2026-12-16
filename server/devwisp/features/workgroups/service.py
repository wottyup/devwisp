"""Drive durable group rounds through the four native chat engines."""
from __future__ import annotations

import asyncio
import copy
import hashlib
import logging
import os
from datetime import datetime, timezone
from pathlib import Path

from fastapi import HTTPException

from ...browser_payload import browser_changes, browser_thread
from ...claude_code import ClaudeCodeError
from ...codex_app_server import CodexWebToolsUnavailable
from ...shared_state import SharedQueueService, _scheduled_datetime
from . import workflow
from .store import GroupStore, now, public_run
from .file_assignments import captured_paths, delivery_capture, record_delivery, validate_paths
from .workspace_manager import WorkspaceManager

logger = logging.getLogger(__name__)


def _turn_text(turn: dict) -> str:
    for item in reversed(turn.get("items", [])):
        if item.get("type") != "agentMessage":
            continue
        text = item.get("text")
        if isinstance(text, list):
            text = "".join(part.get("text", "") for part in text if isinstance(part, dict))
        if isinstance(text, str) and text.strip():
            return text.strip()
    return ""


def _finish_timing(item: dict) -> None:
    """Freeze the end of an actually started attempt, once."""
    if item.get("startedAt") and not item.get("finishedAt"):
        item["finishedAt"] = now()


class Workgroups:
    def __init__(self, queue: SharedQueueService):
        self.queue = queue
        self.agent_providers = None
        self.store = GroupStore(queue.store.connection)
        self.active: dict[str, dict] = {}
        self.runners: dict[str, asyncio.Task] = {}
        self.watching: dict[tuple[str, str], tuple[dict, dict, asyncio.Event]] = {}
        self.approval_requests: dict[tuple[str, str | int], tuple[str, str]] = {}
        self.writers: dict[str, list[Path]] = {}
        self.listener = None
        self.round_runners: dict[str, asyncio.Task] = {}
        self.round_wake: dict[str, asyncio.Event] = {}
        self._round_locks: dict[tuple[str, str], asyncio.Lock] = {}
        self.sessions: dict[str, str] = {}
        self.slots: dict[str, str] = {}
        self._merge_lock = asyncio.Lock()
        self._files_changed = asyncio.Event()
        self.max_concurrency = max(1, min(64, int(os.environ.get("DEVWISP_GROUP_CONCURRENCY", "8"))))
        database = self.store.db.execute("PRAGMA database_list").fetchone()[2]
        directory = Path(database).parent if database else Path(queue.codex.workspace)
        self.workspaces = WorkspaceManager(directory / "workgroup-workspaces")

    def round_lock(self, groupId: str, roundId: str | None = None) -> asyncio.Lock:
        """Shared by editing and claims; accepts the older group-only caller.

        A short group admission lock also protects aggregate resource counts.
        Native execution never holds it, so independent requirements run freely.
        """
        return self._round_locks.setdefault((groupId, "admission"), asyncio.Lock())

    def overview(self, group_id: str) -> dict:
        group = self.store.group(group_id)
        rounds = [public_run(run) for run in self.store.unfinished(group_id, include_attachments=False)]
        accepted = self.store.db.execute("SELECT COUNT(*) FROM workgroup_rounds WHERE group_id=? AND status='complete' "
                                         "AND json_extract(data,'$.mode')='develop'",
                                         (group_id,)).fetchone()[0]
        finals = [run.get("reviewProgress", {}).get("final", {}).get("status") for run in rounds]
        pending = sum(state == "pending" for state in finals)
        reviewing = sum(state == "running" for state in finals)
        blocked = sum(state == "blocked" for state in finals)
        legacy = [run for run in rounds if run.get("workflowVersion", 1) < 3]
        return {"group": group, "requirements": rounds,
                "teams": [{**team, "roundId": run["id"]} for run in rounds for team in run.get("teams", [])],
                "totalReview": {"coordinator": group.get("leaderId"),
                                "status": "blocked" if blocked or any(run["status"] == "blocked" for run in legacy)
                                else "active" if pending or reviewing or legacy else "idle",
                                "pending": pending + len(legacy), "reviewing": reviewing, "blocked": blocked,
                                "waiting": sum(state in ("waiting", "rework") for state in finals), "accepted": accepted},
                "resources": {"concurrency": min(group.get("executionConcurrency", 4), self.max_concurrency),
                              "running": self.store.session_count(group_id),
                              "memberCount": len(group["members"])}}

    async def start(self):
        events = await self.queue.codex.subscribe()
        self.listener = asyncio.create_task(self._listen(events))
        # Rebuild reservations before admitting any new requirement. Unknown
        # sends keep their conversation reserved until explicitly reconciled.
        self.sessions.clear()
        self.slots.clear()
        self.store.reconcile_claims()
        for run in self.store.unfinished(include_attachments=False):
            if (run["mode"] == "develop" and run["status"] in ("queued", "active")
                    and not workflow.leader_only(run)):
                workflow.restore_leader_review(run)
                self.store.save(run)
            for item in run["jobs"]:
                if item["status"] in ("sending", "running", "unknown") or item.get("checkingDelivery") or item.get("checkingReview"):
                    self.sessions[workflow.member_key(workflow.member_info(run, item))] = item["id"]
                    self.slots[item["id"]] = run["groupId"]
                    self.store.claim_session(workflow.member_key(workflow.member_info(run, item)), run, item["id"])
                    if item["stage"] == "work" and workflow.member_info(run, item).get("kind") != "external_agent":
                        if not self.store.claim(run["id"], item["id"], workflow.write_paths(run, item)):
                            logger.error("Recovered overlapping file leases for job %s", item["id"])
        for group_id in self.store.active_groups():
            self.schedule(group_id)

    async def close(self):
        tasks = [*self.runners.values(), *self.round_runners.values()]
        if self.listener:
            tasks.append(self.listener)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self.runners.clear()
        self.round_runners.clear()
        self.active.clear()
        self.watching.clear()
        self.approval_requests.clear()
        self.listener = None

    async def notify(self, group_id: str):
        await self.queue.codex._emit({"type": "workgroups.changed", "id": group_id})

    async def _save(self, run: dict, *, progress_only: bool = False):
        workflow.normalize(run)
        self.store.save(run)
        if progress_only:
            await self.queue.codex._emit({"type": "workgroups.progress", "id": run["groupId"]})
        else:
            await self.notify(run["groupId"])

    def schedule(self, group_id: str):
        if group_id not in self.runners:
            self.runners[group_id] = asyncio.create_task(self._drive(group_id))

    async def control(self, group_id: str, run_id: str, action: str, revision: int):
        async with self.round_lock(group_id, run_id):
            run = self.active.get(run_id) or self.store.read(group_id, run_id)
            if action == "retry":
                retryable = any(item["status"] == "blocked" and not item.get("invalidated") for item in run["jobs"])
                if (run["status"] != "blocked" and not (run["status"] == "active" and retryable)) or revision != run["revision"]:
                    raise HTTPException(409, "任务状态已变化，请重新核对。")
                if any(item["status"] == "unknown" for item in run["jobs"]):
                    raise HTTPException(409, "发送结果未知，请先核对原会话，结束本轮后再派发。")
                self._restore_retry_files(run)
                workflow.retry(run)
                if run["mode"] == "develop" and not workflow.leader_only(run):
                    workflow.restore_leader_review(run)
            elif run["status"] not in ("complete", "stopped"):
                for item in run["jobs"]:
                    if workflow.member_info(run, item).get("kind") == "external_agent":
                        continue
                    if item["status"] == "unknown" and await self.queue._active_turn_id(workflow.member_key(workflow.member_info(run, item))):
                        raise HTTPException(409, "该会话仍有活动回合，请先在原会话停止并核对结果。")
                running = any(item["status"] in ("running", "sending") for item in run["jobs"])
                run["status"] = "stopping" if run_id in self.active or running else "stopped"
                for item in run["jobs"]:
                    if (workflow.member_info(run, item).get("kind") == "external_agent"
                            and item["status"] in ("pending", "running", "sending", "unknown")):
                        from ..agent_providers.service import AgentError, TERMINAL
                        try:
                            remote = self.agent_providers.task(item.get("externalTaskId") or item["id"])
                        except AgentError as error:
                            if error.code != "task_missing":
                                raise
                        else:
                            item["externalTaskId"] = remote["taskId"]
                            if remote.get("snapshot", {}).get("state") not in TERMINAL:
                                self.agent_providers.request_cancel(remote["taskId"])
                            item["status"] = "running"
                            run["status"] = "stopping"
                            continue
                    if (workflow.member_info(run, item).get("kind") == "external_agent" and item.get("externalTaskId")
                            and item["status"] in ("running", "sending", "unknown")):
                        item["status"] = "running"
                        continue
                    if item["status"] == "pending":
                        item["status"] = "stopped"
                    thread_id = workflow.member_key(workflow.member_info(run, item))
                    if item["status"] == "unknown":
                        if item.get("workspaceBinding"):
                            async with self.queue.delivery_lock(thread_id):
                                await self._restore_binding(run, item, workflow.member_info(run, item))
                        item["status"] = "stopped"
                        _finish_timing(item)
                        self.sessions.pop(thread_id, None)
                        self.slots.pop(item["id"], None)
                        self.store.release_session(item["id"])
                    key = (thread_id, item.get("turnId"))
                    if key in self.watching:
                        self.watching[key][2].set()
                if run["status"] == "stopped":
                    self.store.release_round(run_id)
            else:
                return
            self._wake_file_waiters()
            await self._save(run)
            if run_id in self.round_wake:
                self.round_wake[run_id].set()
        self.schedule(group_id)

    @staticmethod
    def _editing(run: dict) -> bool:
        # queued_router owns the lease payload; expired leases never block
        # recovery forever. It and this claim use the same round_lock.
        lease = run.get("editLease") or run.get("editing")
        if not lease:
            return False
        if isinstance(lease, dict):
            expires = lease.get("expiresAt") or lease.get("expires")
            if isinstance(expires, (int, float)):
                import time
                return expires > time.time()
            if isinstance(expires, str):
                try:
                    return datetime.fromisoformat(expires.replace("Z", "+00:00")) > datetime.now(timezone.utc)
                except ValueError:
                    return False
        return False

    async def _claim_round(self, group_id: str, run_id: str) -> dict | None:
        async with self.round_lock(group_id, run_id):
            run = self.store.read(group_id, run_id)
            if run["status"] == "queued":
                if self._editing(run):
                    return None
                if run["mode"] == "develop" and run.get("workflowVersion", 1) >= 2:
                    # A queued edit can retarget a requirement, but cannot skip
                    # the coordinator's analysis and team assignment checkpoint.
                    for item in run["jobs"]:
                        if item["status"] == "pending":
                            item.update(stage="plan", member=run["leader"], instruction="")
                    run["requirement"]["title"] = workflow.brief(run["text"], 80)
                first = next((item for item in run["jobs"] if item["status"] == "pending"), None)
                if first:
                    thread_id = workflow.member_key(workflow.member_info(run, first))
                    if (thread_id in self.sessions or self.store.session_owner(thread_id)
                            or (workflow.member_info(run, first).get("kind") != "external_agent" and await self.queue._active_turn_id(thread_id))):
                        return None
                    limit = self.store.group(group_id).get("executionConcurrency", 4)
                    if self.store.session_count() >= self.max_concurrency or self.store.session_count(group_id) >= limit:
                        return None
                run.update(status="active", context=self.store.context(group_id),
                           fileHistory=self.store.file_history(run["members"]))
                await self._save(run)
            return run if run["status"] in ("active", "stopping") else None

    async def _drive(self, group_id: str):
        try:
            while True:
                candidates = self.store.runnable_ids(group_id)
                for run_id in candidates:
                    if run_id not in self.round_runners:
                        run = await self._claim_round(group_id, run_id)
                        if run:
                            self.active[run_id] = run
                            self.round_runners[run_id] = asyncio.create_task(self._run_round(run))
                running = [task for run_id, task in self.round_runners.items()
                           if self.active.get(run_id, {}).get("groupId") == group_id]
                if not candidates and not running:
                    return
                # Rescan new requirements while an existing native turn waits
                # for tools, approval, or completion.
                await asyncio.sleep(0.1)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Could not schedule group %s", group_id)
        finally:
            self.runners.pop(group_id, None)

    async def _run_round(self, run: dict):
        tasks: dict[str, asyncio.Task] = {}
        wake = self.round_wake.setdefault(run["id"], asyncio.Event())
        try:
            for item in run["jobs"]:
                if item.get("checkingDelivery") or item.get("checkingReview"):
                    # Older versions could persist a premature native-turn end.
                    item.pop("finishedAt", None)
                if item["status"] == "sending":
                    if workflow.member_info(run, item).get("kind") == "external_agent":
                        item["status"] = "running" if item.get("externalTaskId") else "pending"
                    else:
                        item.update(status="unknown", brief="投递结果未知，请核对原会话。")
                elif item["status"] == "unknown" and workflow.member_info(run, item).get("kind") == "external_agent":
                    item["status"] = "running"
                elif item["status"] == "done" and (item.get("checkingDelivery") or item.get("checkingReview")):
                    item["status"] = "running"
            if (run.get("paused") and run["status"] == "active"
                    and not any(item["status"] == "running" for item in run["jobs"])):
                run["status"] = "blocked"
            await self._save(run)
            while run["status"] in ("active", "stopping"):
                if run["status"] == "stopping":
                    for item in run["jobs"]:
                        if item["status"] == "pending":
                            item["status"] = "stopped"
                for item in list(run["jobs"]):
                    eligible = item["status"] == "running" or (item["status"] == "pending" and not run.get("paused"))
                    if item["id"] not in tasks and eligible:
                        tasks[item["id"]] = asyncio.create_task(self._execute(run, item))
                if tasks:
                    waiter = asyncio.create_task(wake.wait())
                    try:
                        done, _ = await asyncio.wait([*tasks.values(), waiter], return_when=asyncio.FIRST_COMPLETED)
                        wake.clear()
                    finally:
                        waiter.cancel()
                        await asyncio.gather(waiter, return_exceptions=True)
                    for key in [key for key, value in tasks.items() if value in done]:
                        await tasks.pop(key)
                if run["status"] == "stopping" and not tasks:
                    run["status"] = "blocked" if any(j["status"] == "unknown" for j in run["jobs"]) else "stopped"
                elif run["status"] != "stopping":
                    # Recover a crash after persisting a native acceptance but
                    # before persisting the local merge receipt.
                    reviews = [item for item in run["jobs"] if item["stage"] == "review" and not item.get("invalidated")
                               and item["status"] != "superseded"]
                    if (reviews and reviews[-1].get("verdict") == "accept" and reviews[-1]["status"] == "done"
                            and not any(item["status"] in ("pending", "running", "sending") for item in run["jobs"])
                            and run.get("mergeCheck", {}).get("status") != "merged"):
                        await self._finalize_accepted(run, reviews[-1])
                    workflow.advance(run)
                await self._save(run)
                if not tasks and run["status"] == "active" and run.get("paused"):
                    run["status"] = "blocked"
            if run["status"] in ("complete", "stopped"):
                self.store.release_round(run["id"])
                self._wake_file_waiters()
                if run["status"] == "stopped":
                    for team in run.get("teams", []):
                        team["status"] = "stopped"
                await self._save(run)
        except asyncio.CancelledError:
            raise
        except Exception as error:
            logger.exception("Could not advance requirement %s", run["id"])
            run.update(status="blocked", error=workflow.brief(str(error)))
            await self._save(run)
        finally:
            for task in tasks.values():
                task.cancel()
            await asyncio.gather(*tasks.values(), return_exceptions=True)
            self.active.pop(run["id"], None)
            self.round_runners.pop(run["id"], None)
            self.round_wake.pop(run["id"], None)

    def _wake_file_waiters(self):
        self._files_changed.set()
        self._files_changed.clear()

    def _restore_retry_files(self, run: dict) -> None:
        # Older blocked turns saved the native detail but skipped collection.
        # Preserve only verified edits from this branch and its own turn.
        for item in workflow.latest_work(run).values():
            if (item["status"] != "blocked" or not item.get("turnId")
                    or item.get("workspace", {}).get("kind") != "paths"):
                continue
            root = Path(workflow.member_info(run, item)["cwd"])
            paths = captured_paths(self.store.detail(item["id"]), item["turnId"], item["id"])
            if not paths:
                continue
            try:
                item["changedFiles"] = validate_paths(root, item["scope"], [*item.get("changedFiles", []), *paths])
            except ValueError:
                # A scope violation must be corrected in the new attempt.
                continue

    def _delivery_paths(self, run: dict, item: dict) -> list[str]:
        # A corrected receipt can contain no new edits. Preserve native file
        # evidence from earlier malformed replies for this same work branch.
        paths = []
        for source in run["jobs"]:
            if (source["stage"] == "work" and source["member"] == item["member"]
                    and (source["id"] == item["id"] or source.get("brief") == workflow.INVALID_REPORT)):
                paths.extend(captured_paths(self.store.detail(source["id"]), source.get("turnId", ""), source["id"]))
        if run.get("workflowVersion", 1) >= 3 or item.get("reportCorrection"):
            paths.extend(item.get("changedFiles", []))
        member = workflow.member_info(run, item)
        return validate_paths(Path(member["cwd"]), item["scope"], paths)

    async def _execute(self, run: dict, item: dict):
        member = workflow.member_info(run, item)
        if member.get("kind") == "external_agent":
            from .external import execute
            await execute(self, run, item, member)
            return
        thread_id = member["threadId"]
        try:
            while item["status"] == "pending" and run["status"] == "active" and not run.get("paused"):
                if await self._dispatch(run, item, member):
                    break
                if item.get("phase") == "waitingFiles":
                    # A second scheduler can also release files in SQLite.
                    try:
                        await asyncio.wait_for(self._files_changed.wait(), timeout=1)
                    except asyncio.TimeoutError:
                        pass
                else:
                    await asyncio.sleep(0.1)
            if item["status"] == "running":
                await self._monitor(run, item, thread_id)
            if item["status"] == "done" and item["stage"] == "work":
                # Native completion is not delivery completion. Keep dependent
                # reviews waiting while the actual file scan/commit is in flight.
                item.update(status="running", checkingDelivery=True, phase="checkingFiles")
                await self._save(run, progress_only=True)
                if item.get("workspace", {}).get("kind") == "git":
                    paths = await asyncio.to_thread(self.workspaces.collect, run, item)
                else:
                    paths = self._delivery_paths(run, item)
                item["changedFiles"] = paths
                record_delivery(self.store, run, item, paths)
                if run["status"] in ("stopping", "stopped"):
                    item["status"] = "stopped"
                elif run.get("workflowVersion", 1) >= 3:
                    detail = self.store.detail(item["id"]) or {}
                    capture = None if item.get("workspace", {}).get("kind") == "git" else delivery_capture(
                        detail, item["turnId"], item["id"])
                    # Freeze non-Git files while the active path lease still
                    # excludes overlapping siblings, before making review ready.
                    snapshot_run = copy.deepcopy(run)
                    snapshot_item = next(task for task in snapshot_run["jobs"] if task["id"] == item["id"])
                    snapshot_item["status"] = "done"
                    freeze = asyncio.create_task(asyncio.to_thread(
                        self.workspaces.create_review_snapshot, snapshot_run, item["id"], attempt=item["attempt"]))
                    try:
                        snapshot = await asyncio.shield(freeze)
                    except asyncio.CancelledError:
                        await freeze
                        raise
                    if run["status"] in ("stopping", "stopped"):
                        item["status"] = "stopped"
                    else:
                        item["reviewSnapshot"] = snapshot
                        workflow.seal_delivery(run, item, capture)
                        item["status"] = "done"
                else:
                    item["status"] = "done"
                item.pop("checkingDelivery", None)
            if (run.get("workflowVersion", 1) >= 3 and item["stage"] in workflow.REVIEW_STAGES
                    and item.get("verdict") == "accept" and item["status"] == "done"):
                item.update(status="running", checkingReview=True, phase="checkingReview")
                await self._save(run, progress_only=True)
                expected = copy.deepcopy(item.get("reviewSnapshot"))
                actual = await asyncio.to_thread(self._review_snapshot, run, item)
                if (not expected or actual.get("status") != "passed" or actual.get("fingerprint") != expected.get("fingerprint")
                        or actual.get("deliveryRefs") != item.get("deliveryRefs")):
                    raise ValueError("审核快照已变化，不能批准未经核对的新交付。")
                item.pop("checkingReview", None)
                item["status"] = "done"
                if run["status"] in ("stopping", "stopped"):
                    item["status"] = "stopped"
                    item.pop("verdict", None)
                elif not workflow.review_ready(run, item):
                    item.update(status="superseded", invalidated=True, invalidatedReason="交付版本已变化。")
                    item.pop("verdict", None)
            if item["stage"] == "review" and item.get("verdict") == "accept":
                await self._finalize_accepted(run, item)
        except Exception as error:
            logger.warning("Group job %s failed: %s", item["id"], error)
            if item.get("checkingDelivery") or item.get("checkingReview"):
                item.pop("checkingDelivery", None)
                item.pop("checkingReview", None)
                item.pop("verdict", None)
                item.update(status="stopped" if run["status"] in ("stopping", "stopped") else "blocked",
                            brief=workflow.brief(str(error)), evidence=str(error), next="")
            elif item["status"] in ("sending", "running"):
                item.update(status="unknown", brief="无法确认本次执行结果，请核对原会话。")
            elif item["status"] != "stopped":
                item.update(status="blocked", brief=workflow.brief(str(error) or "成员会话不可用。"), evidence=str(error))
        finally:
            if item["status"] in ("done", "blocked", "stopped", "superseded"):
                _finish_timing(item)
            if (item["status"] not in ("running", "sending", "unknown")
                    and not item.get("checkingDelivery") and not item.get("checkingReview")):
                if item.get("workspaceBinding"):
                    async with self.queue.delivery_lock(thread_id):
                        await self._restore_binding(run, item, member)
                self.writers.pop(item["id"], None)
                if item["stage"] == "work":
                    delivered = item["status"] in ("done", "blocked") or item.get("brief") == workflow.INVALID_REPORT
                    self.store.release_claim(item["id"], delivered=delivered and bool(item.get("turnId")))
                    self._wake_file_waiters()
                if self.sessions.get(thread_id) == item["id"]:
                    self.sessions.pop(thread_id, None)
                self.slots.pop(item["id"], None)
                self.store.release_session(item["id"])
            watch_key = (thread_id, item.get("turnId"))
            self.watching.pop(watch_key, None)
            for request_id, approval_key in tuple(self.approval_requests.items()):
                if approval_key == watch_key:
                    self.approval_requests.pop(request_id, None)
        await self._save(run, progress_only=True)

    async def _finalize_accepted(self, run: dict, item: dict):
        async with self._merge_lock:
            if run["status"] in ("stopping", "stopped"):
                item["status"] = "stopped"
                item.pop("verdict", None)
                return
            try:
                if not workflow.final_ready(run, item):
                    raise ValueError("交付版本或审核资格已失效，不能完成总审核。")
                if run.get("mergeCheck", {}).get("status") not in ("passed", "merged"):
                    run["mergeCheck"] = await asyncio.to_thread(self.workspaces.check, run)
                if run["status"] in ("stopping", "stopped"):
                    item["status"] = "stopped"
                    item.pop("verdict", None)
                    return
                run["mergeCheck"] = await asyncio.to_thread(self.workspaces.merge, run)
            except ValueError as error:
                item.pop("verdict", None)
                item.update(status="blocked", brief=workflow.brief(str(error)), evidence=str(error))
                run.setdefault("mergeCheck", {}).update(status="blocked", evidence=str(error))

    def _review_snapshot(self, run: dict, item: dict) -> dict:
        """Adapt the per-delivery snapshots to a version-bound reviewer input.

        Leaf snapshots are created before a writer releases its path claim.
        Existing reviewer inputs are verified, never silently replaced.
        """
        if not workflow.review_ready(run, item):
            raise ValueError("审核绑定的交付或前置结论已失效。")
        existing = item.get("reviewSnapshot")
        deliveries = [self.workspaces.create_review_snapshot(run, ref["jobId"], attempt=ref["attempt"])
                      for ref in item["deliveryRefs"]]
        if existing:
            if existing.get("deliveryRefs") != item["deliveryRefs"]:
                raise ValueError("审核快照绑定了其他交付版本。")
            if [snapshot["seal"] for snapshot in deliveries] != [snapshot["seal"] for snapshot in existing.get("deliveries", [])]:
                raise ValueError("交付文件快照已变化。")
            for repository in existing.get("repositories", []):
                if repository.get("kind", "git") == "git":
                    if (self.workspaces.git(repository["cwd"], "rev-parse", "HEAD") != repository["head"]
                            or self.workspaces.git(repository["cwd"], "status", "--porcelain", "--untracked-files=all")):
                        raise ValueError("审核快照内容已变化，不能复用原审核结论。")
            expected = hashlib.sha256(workflow.encode({key: existing[key] for key in (
                "deliveryRefs", "deliveries", "repositories")}).encode()).hexdigest()
            if existing.get("fingerprint") != expected:
                raise ValueError("审核快照指纹不匹配。")
            return copy.deepcopy(existing)
        if item["stage"] == "branchReview":
            repositories = [{"kind": snapshot["kind"], "source": snapshot.get("repository", snapshot["sourceCwd"]),
                             "cwd": snapshot.get("worktree", snapshot["cwd"]), "sourceHead": snapshot.get("baseCommit", ""),
                             "head": snapshot.get("commit", snapshot["seal"]), "status": "passed"} for snapshot in deliveries]
        else:
            check = self.workspaces.check(run)
            if check["status"] != "passed":
                return {**check, "deliveryRefs": copy.deepcopy(item["deliveryRefs"]), "fingerprint": ""}
            repositories = check["repositories"]
            repositories.extend({"kind": "paths", "source": snapshot["sourceCwd"], "cwd": snapshot["cwd"],
                                 "sourceHead": "", "head": snapshot["seal"], "status": "passed"}
                                for snapshot in deliveries if snapshot["kind"] == "paths")
        snapshot = {"status": "passed", "deliveryRefs": copy.deepcopy(item["deliveryRefs"]),
                    "deliveries": deliveries, "repositories": repositories, "evidence": "审核输入仅来自绑定版本的已交付文件快照。"}
        snapshot["fingerprint"] = hashlib.sha256(workflow.encode({key: snapshot[key] for key in (
            "deliveryRefs", "deliveries", "repositories")}).encode()).hexdigest()
        return snapshot

    async def _dispatch(self, run: dict, item: dict, member: dict) -> bool:
        thread_id = member["threadId"]
        if item["stage"] == "teamReview" and run.get("workflowVersion", 1) >= 3:
            item.update(status="superseded", invalidated=True, invalidatedReason="旧团队审核未绑定逐支交付版本。")
            return True
        if (item["stage"] == "teamReview" or (item["stage"] == "review" and run.get("workflowVersion", 1) < 3)) and not workflow.legacy_reviewer_valid(run, item):
            item.update(status="superseded", invalidated=True, invalidatedReason="审核人无权审核本次交付。")
            return True
        if run.get("workflowVersion", 1) >= 3 and item["stage"] in workflow.REVIEW_STAGES and not workflow.review_ready(run, item):
            item.update(status="superseded", invalidated=True, invalidatedReason="审核前置结论或交付版本已变化。")
            return True
        # Avoid waking native threads or claiming sessions for blocked files.
        # claim() resolves and checks the scope again after the native awaits.
        if item["stage"] == "work" and item.get("phase") == "waitingFiles":
            if not self.store.files_available(run["id"], item["id"], workflow.write_paths(run, item)):
                return False
        async with self.queue.delivery_lock(thread_id):
            if (self.sessions.get(thread_id) not in (None, item["id"])
                    or self.store.session_owner(thread_id) not in (None, item["id"])):
                await self._phase(run, item, "waitingChat")
                return False
            if self.queue._local_engine(thread_id) is None and self.queue.codex.handed_off:
                raise ValueError("Codex 已交给本机，请收回会话后重试。")
            if self.queue.store.is_paused(thread_id):
                raise ValueError("成员会话已暂停，请在单聊中处理后重试。")
            if await self.queue._active_turn_id(thread_id):
                await self._phase(run, item, "waitingChat")
                return False
            queued = self.queue.store.queue(thread_id)
            if queued:
                first = queued[0]
                if first.get("blockedReason") or first.get("deliveryState") == "unverified":
                    raise ValueError("成员会话有待处理的消息，请在单聊中核对后重试。")
                scheduled = _scheduled_datetime(first)
                if not scheduled or scheduled <= datetime.now(timezone.utc) or first.get("sendAttempt"):
                    return False
            thread = await self.queue._read_thread(thread_id, include_turns=False)
            if (thread.get("status") or {}).get("type") == "notLoaded":
                await self.queue._resume_thread(thread_id)
                thread = await self.queue._read_thread(thread_id, include_turns=False)
            if (thread.get("status") or {}).get("type") in ("active", "inProgress", "running", "started", "notLoaded"):
                return False
            if self.cwd(thread) != member["cwd"]:
                raise ValueError("成员工作目录已变更，请核对群设置后重新派发。")
            if run["status"] != "active":
                item["status"] = "stopped"
                return True
            limit = self.store.group(run["groupId"]).get("executionConcurrency", 4)
            if item["id"] not in self.slots and (len(self.slots) >= self.max_concurrency
                    or sum(g == run["groupId"] for g in self.slots.values()) >= limit):
                await self._phase(run, item, "waitingResources")
                return False
            phase = self.store.claim_session(thread_id, run, item["id"], global_limit=self.max_concurrency, group_limit=limit)
            if phase:
                await self._phase(run, item, phase)
                return False
            if item["stage"] == "work":
                paths = workflow.write_paths(run, item)
                if not self.store.claim(run["id"], item["id"], paths, run=run):
                    self.store.release_session(item["id"])
                    await self._phase(run, item, "waitingFiles")
                    return False
                self.writers[item["id"]] = paths
            self.sessions[thread_id] = item["id"]
            self.slots[item["id"]] = run["groupId"]
            if item["stage"] == "work":
                item["workspace"] = await asyncio.to_thread(self.workspaces.prepare, run, item)
                if run.get("workflowVersion", 1) >= 3 and item["workspace"]["kind"] == "paths":
                    item["scopeBaseline"] = await asyncio.to_thread(self.workspaces.scope_digests, run, item)
            if run.get("workflowVersion", 1) >= 3 and item["stage"] in workflow.REVIEW_STAGES:
                await self._phase(run, item, "reviewSnapshot")
                async with self._merge_lock:
                    snapshot = await asyncio.to_thread(self._review_snapshot, run, item)
                item["reviewSnapshot"] = snapshot
                if snapshot.get("status") != "passed":
                    item.update(status="blocked", brief=workflow.brief(snapshot.get("evidence", "部分交付快照未通过。")))
                    return True
                if snapshot.get("deliveryRefs") != item.get("deliveryRefs") or not snapshot.get("fingerprint"):
                    raise ValueError("部分交付快照未绑定当前 job、attempt 和交付版本。")
            if item["stage"] == "review":
                await self._phase(run, item, "merging")
                async with self._merge_lock:
                    try:
                        run["mergeCheck"] = await asyncio.to_thread(self.workspaces.check, run)
                    except ValueError as error:
                        run["mergeCheck"] = {"status": "blocked", "evidence": str(error)}
                if run["mergeCheck"]["status"] != "passed":
                    item.update(status="blocked", brief=workflow.brief(run["mergeCheck"]["evidence"]),
                                evidence=run["mergeCheck"]["evidence"])
                    return True
            if run["status"] != "active" or item["status"] != "pending" or run.get("paused"):
                if run["status"] in ("stopping", "stopped"):
                    item["status"] = "stopped"
                return True
            if run.get("workflowVersion", 1) >= 3 and item["stage"] in workflow.REVIEW_STAGES and not workflow.review_ready(run, item):
                item.update(status="superseded", invalidated=True, invalidatedReason="创建快照期间交付版本已变化。")
                return True
            message = workflow.prompt(run, item)
            attachments = run.get("attachments", {})
            images = attachments.get("images", [])
            documents = attachments.get("documents", [])
            document_text = "".join(
                f'\n\n[附件文档：{document.get("name", "")}]\n{document.get("content", "")}\n[/附件文档]'
                for document in documents if not document.get("sourceFileId")
            )
            request_text = f"{message}{document_text}".strip()
            payload = {**run["settings"].get(thread_id, {}), "id": item["id"], "images": images,
                       "documents": documents, "text": message, "requestText": request_text, "createdAt": now()}
            item.update(status="sending", phase="starting", startedAt=now())
            await self._save(run, progress_only=True)
            try:
                turn_id = await self._send_in_workspace(run, item, member, payload)
            except (ClaudeCodeError, CodexWebToolsUnavailable, HTTPException) as error:
                # Admission checks rejected this request before a turn started.
                reason = error.detail if isinstance(error, HTTPException) else error
                item.pop("startedAt", None)
                item.update(status="blocked", brief=workflow.brief(str(reason)))
                return True
            if not turn_id:
                raise ValueError("原生会话没有返回回合编号。")
            item.update(status="running", turnId=turn_id,
                        phase="approval" if item.get("phase") == "approval" else "reasoning")
            await self._save(run, progress_only=True)
            return True

    async def _send_in_workspace(self, run: dict, item: dict, member: dict, payload: dict) -> str | None:
        """Reuse native cwd binding, waiting for asynchronous local cwd capture.

        The delivery lock is held throughout admission. A stop during startup
        is handled here too, before the normal turn monitor takes over.
        """
        cwd = item.get("workspace", {}).get("cwd", member["cwd"])
        if item["stage"] in workflow.REVIEW_STAGES:
            source = Path(member["cwd"]).resolve()
            snapshot = item.get("reviewSnapshot") or run.get("mergeCheck", {})
            for repository in snapshot.get("repositories", []):
                root = Path(repository["source"])
                if source == root or root in source.parents:
                    cwd = str(Path(repository["cwd"]) / source.relative_to(root))
                    break
        item["executionCwd"] = cwd
        thread_id = member["threadId"]
        engine = self.queue._local_engine(thread_id)
        original = self.queue.store.thread_workspace(thread_id) or member["cwd"]
        changed = cwd != member["cwd"]
        captured = not engine
        if changed:
            item["workspaceBinding"] = {"original": original, "cwd": cwd}
            await self._save(run, progress_only=True)
            if engine:
                await engine.set_workspace(thread_id, Path(cwd))
            self.queue.store.set_thread_workspace(thread_id, cwd)
        try:
            turn_id = await self.queue.send(thread_id, payload, False)
            if changed and engine and turn_id:
                native_input = engine._turn_inputs.get(thread_id)
                if native_input and native_input.turn_id == turn_id:
                    item.update(status="running", turnId=turn_id)
                    self.watching[thread_id, turn_id] = (run, item, asyncio.Event())
                    await self._save(run, progress_only=True)
                    stopped = False
                    while not native_input.ready.is_set():
                        if run["status"] == "stopping" and not stopped:
                            await engine.interrupt(thread_id, turn_id)
                            stopped = True
                        try:
                            await asyncio.wait_for(native_input.ready.wait(), timeout=0.25)
                        except asyncio.TimeoutError:
                            pass
                    captured = True
                else:
                    # A completed or rejected turn can already have removed its
                    # transient input; no later local task will read this cwd.
                    captured = True
            elif changed and engine:
                captured = True
            return turn_id
        except (ClaudeCodeError, CodexWebToolsUnavailable, HTTPException):
            captured = True
            raise
        finally:
            # Cancellation before local readiness keeps the isolated binding
            # and its durable restore receipt for _monitor after recovery.
            if changed and captured:
                await self._restore_binding(run, item, member)

    async def _restore_binding(self, run: dict, item: dict, member: dict):
        binding = item.get("workspaceBinding")
        if not binding:
            return
        thread_id = member["threadId"]
        engine = self.queue._local_engine(thread_id)
        if engine:
            await engine.set_workspace(thread_id, Path(binding["original"]))
        self.queue.store.set_thread_workspace(thread_id, binding["original"])
        item.pop("workspaceBinding", None)
        await self._save(run, progress_only=True)

    def cwd(self, thread: dict) -> str:
        return str(self.queue.store.thread_workspace(thread["id"]) or thread.get("cwd") or self.queue.codex.workspace)

    async def _phase(self, run: dict, item: dict, phase: str):
        if item.get("phase") != phase:
            item["phase"] = phase
            await self._save(run, progress_only=True)

    def _has_pending_approvals(self, watch_key: tuple[str, str]) -> bool:
        return any(key == watch_key for key in self.approval_requests.values())

    async def _event_phase(self, watch_key: tuple[str, str], run: dict, item: dict, phase: str):
        await self._phase(run, item, "approval" if self._has_pending_approvals(watch_key) else phase)

    @staticmethod
    def _approval_request_key(event_type: str, event: dict, params: dict) -> tuple[str, str | int] | None:
        if event_type in ("server_request", "server_request.resolved"):
            request_id = event.get("request_id")
            if isinstance(request_id, (str, int)) and not isinstance(request_id, bool):
                return "server", request_id
        if event_type.endswith(("/permission/request", "/permission/resolved",
                                "/question/request", "/question/resolved")):
            request_id = (params.get("permissionId") or params.get("questionId")
                          or params.get("requestId") or params.get("id"))
            if isinstance(request_id, (str, int)) and not isinstance(request_id, bool):
                return event_type.rsplit("/", 1)[0], request_id
        return None

    async def _listen(self, events: asyncio.Queue):
        try:
            while True:
                event = await events.get()
                params = event.get("params") or {}
                if not isinstance(params, dict):
                    continue
                turn = params.get("turn") if isinstance(params.get("turn"), dict) else {}
                event_type = event.get("type", "")
                thread_id = params.get("threadId") or turn.get("threadId") or event.get("threadId")
                turn_id = turn.get("id") or params.get("turnId")
                method = event.get("method")

                is_approval_request = event_type == "server_request" or event_type.endswith(
                    ("/permission/request", "/question/request"))
                is_approval_resolution = event_type == "server_request.resolved" or event_type.endswith(
                    ("/permission/resolved", "/question/resolved"))
                approval_key = self._approval_request_key(event_type, event, params)
                if is_approval_resolution:
                    watch_key = self.approval_requests.pop(approval_key, None) if approval_key else None
                    watched = self.watching.get(watch_key) if watch_key else None
                    if watched and not self._has_pending_approvals(watch_key):
                        await self._phase(watched[0], watched[1], "reasoning")
                    continue
                if not isinstance(thread_id, str):
                    continue
                if method == "turn/workspaceChanges" and isinstance(turn_id, str):
                    changes = browser_changes(params.get("changes", []))
                    job_id = self.store.attach_changes(thread_id, turn_id, changes)
                    if job_id:
                        await self._captured_delivery(job_id, turn_id)
                        await self.queue.codex._emit({"type": "workgroups.detail", "id": job_id})
                    continue
                if not turn_id and (event_type.startswith("claude/permission/") or is_approval_request):
                    # Native approval events can omit the turn ID. Resolve them
                    # only to the currently watched turn for this conversation.
                    turn_id = next((tid for source, tid in self.watching if source == thread_id), None)
                if not isinstance(turn_id, str):
                    continue
                key = (thread_id, turn_id)
                if key not in self.watching:
                    continue
                run, item, wake = self.watching[key]
                if is_approval_request:
                    if approval_key:
                        self.approval_requests[approval_key] = key
                    await self._phase(run, item, "approval")
                elif method == "turn/completed":
                    wake.set()
                elif method == "item/started" and isinstance(params.get("item"), dict):
                    await self._event_phase(key, run, item, params["item"].get("type", "working"))
                elif method == "item/completed":
                    await self._event_phase(key, run, item, "reasoning")
                elif method == "turn/plan/updated":
                    steps = params.get("plan")
                    if isinstance(steps, list):
                        current = next((step.get("step") for step in steps if isinstance(step, dict)
                                        and step.get("status") in ("inProgress", "in_progress")), None)
                        item["progress"] = workflow.brief(current, 72) if isinstance(current, str) else ""
                    item["phase"] = "approval" if self._has_pending_approvals(key) else "plan"
                    await self._save(run, progress_only=True)
                elif method == "item/agentMessage/delta" and item.get("phase") != "agentMessage":
                    await self._event_phase(key, run, item, "agentMessage")
        finally:
            self.queue.codex.unsubscribe(events)

    async def _captured_delivery(self, job_id: str, turn_id: str):
        found = self.store.find_job(job_id)
        if not found:
            return
        stored, stored_item = found
        run = self.active.get(stored["id"], stored)
        item = next(task for task in run["jobs"] if task["id"] == job_id)
        latest = workflow.latest_work(run).get(item["member"])
        if (item["stage"] == "work" and item["status"] == "superseded" and item.get("brief") == workflow.INVALID_REPORT
                and item.get("turnId") == turn_id and latest):
            item = latest
            turn_id = item.get("turnId", "")
        if (item["stage"] != "work" or item.get("workspace", {}).get("kind") == "git"
                or item.get("turnId") != turn_id or item["status"] in ("stopped", "superseded")
                or workflow.latest_work(run).get(item["member"]) is not item):
            return
        member = workflow.member_info(run, item)
        previous_status = run["status"]
        incremental = run.get("workflowVersion", 1) >= 3
        try:
            detail = self.store.detail(item["id"])
            paths = self._delivery_paths(run, item)
            item["changedFiles"] = sorted(set(item.get("changedFiles", [])) | set(paths))
            record_delivery(self.store, run, item, paths)
            if incremental and item["status"] == "done":
                workflow.seal_delivery(run, item, delivery_capture(detail, turn_id, item["id"]))
                frozen = item.get("reviewSnapshot")
                if frozen and sorted(frozen.get("changedFiles", [])) != item["changedFiles"]:
                    item.update(status="blocked", brief="交付文件记录已更新，请重新核验此分支。", next="")
        except ValueError as error:
            item.update(status="blocked", brief=workflow.brief(str(error)), evidence=str(error), next="")
            if not incremental:
                workflow.invalidate_legacy_reviews(run, item)
                if previous_status == "complete":
                    run.update(status="blocked", acceptanceInvalidated=True)
                elif previous_status == "active":
                    # Leave sibling monitors alive and let the normal fan-in
                    # decide when the entire round is blocked.
                    workflow.advance(run)
                    if run["id"] in self.round_wake:
                        self.round_wake[run["id"]].set()
        if incremental:
            if item["status"] == "blocked":
                workflow.invalidate_reviews(run, {item["member"]}, reason=item["brief"])
            if previous_status == "complete":
                # Late captures can revoke completion, but must not silently
                # launch more native turns after the user received acceptance.
                if run["status"] != "complete" or item["status"] == "blocked":
                    run.update(status="blocked", acceptanceInvalidated=True)
            elif previous_status not in ("stopping", "stopped"):
                workflow.advance(run)
                if run["id"] in self.round_wake:
                    self.round_wake[run["id"]].set()
                elif run["status"] == "active":
                    self.schedule(run["groupId"])
        await self._save(run, progress_only=True)

    async def _monitor(self, run: dict, item: dict, thread_id: str):
        turn_id = item["turnId"]
        wake = asyncio.Event()
        self.watching[thread_id, turn_id] = (run, item, wake)
        binding = item.get("workspaceBinding")
        if binding:
            engine = self.queue._local_engine(thread_id)
            native_input = engine._turn_inputs.get(thread_id) if engine else None
            if native_input and native_input.turn_id == turn_id:
                while not native_input.ready.is_set():
                    if run["status"] == "stopping":
                        await engine.interrupt(thread_id, turn_id)
                    try:
                        await asyncio.wait_for(native_input.ready.wait(), timeout=0.25)
                    except asyncio.TimeoutError:
                        pass
            async with self.queue.delivery_lock(thread_id):
                await self._restore_binding(run, item, workflow.member_info(run, item))
        self._restore_approvals(thread_id, turn_id)
        if self._has_pending_approvals((thread_id, turn_id)):
            await self._phase(run, item, "approval")
        elif item.get("phase") == "approval":
            await self._phase(run, item, "reasoning")
        stopping = False
        misses = 0
        while True:
            if run["status"] == "stopping" and not stopping:
                async with self.queue.delivery_lock(thread_id):
                    if await self.queue._active_turn_id(thread_id) == turn_id:
                        engine = self.queue._local_engine(thread_id) or self.queue.codex
                        await engine.interrupt(thread_id, turn_id)
                stopping = True
            try:
                detail = await self.snapshot(thread_id, turn_id)
            except RuntimeError:
                detail = None
            turn = detail["turns"][0] if detail else None
            status = turn.get("status") if turn else None
            # A stop may arrive while snapshot() is awaiting the native turn.
            stop_requested = stopping or run["status"] in ("stopping", "stopped")
            failed = status in ("failed", "interrupted", "cancelled", "canceled", "stopped")
            completed = status in ("completed", "complete", "success")
            if failed or (completed and (stop_requested or _turn_text(turn))):
                self.store.save_detail(item["id"], detail)
                try:
                    # Capture command-written files before a blocked report, retry
                    # or correction can release the lease or replace the job.
                    if not stop_requested and "scopeBaseline" in item:
                        current = await asyncio.to_thread(self.workspaces.scope_digests, run, item)
                        baseline = item.pop("scopeBaseline")
                        changed = {path for path in current.keys() | baseline.keys()
                                   if current.get(path) != baseline.get(path)}
                        paths = [*item.get("changedFiles", []), *changed, *captured_paths(detail, turn_id, item["id"])]
                        root = Path(workflow.member_info(run, item)["cwd"])
                        item["changedFiles"] = validate_paths(root, item["scope"], paths)
                    if stop_requested or run["status"] in ("stopping", "stopped"):
                        item["status"] = "stopped"
                    elif failed:
                        item.update(status="blocked", brief="成员执行失败或已中断。")
                    else:
                        workflow.finish(run, item, _turn_text(turn))
                except workflow.ReportFormatError as error:
                    workflow.correct_report(run, item, str(error), malformed=True)
                except (ValueError, OSError) as error:
                    item.update(status="stopped" if run["status"] in ("stopping", "stopped") else "blocked",
                                brief=str(error), next="")
                return
            if stopping or not turn or completed:
                misses += 1
                if misses >= 5:
                    raise RuntimeError("未能核对原生回合。")
            else:
                misses = 0
            try:
                await asyncio.wait_for(wake.wait(), timeout=1 if misses else 8)
            except asyncio.TimeoutError:
                pass
            wake.clear()

    def _restore_approvals(self, thread_id: str, turn_id: str):
        """Replay live brokers after a service restart, without resolving them."""
        key = (thread_id, turn_id)
        for request_id, request in self.queue.codex._server_requests.items():
            params = request.get("params", {})
            if params.get("threadId") == thread_id and params.get("turnId", turn_id) == turn_id:
                self.approval_requests["server", request_id] = key
        engine = self.queue._local_engine(thread_id)
        broker = getattr(engine, "_permission_broker", None)
        if broker:
            for request in broker.pending_requests():
                if request.get("threadId") == thread_id:
                    self.approval_requests["claude/permission", request["permissionId"]] = key
        questions = getattr(engine, "questions", None)
        if questions:
            prefix = "deepseek" if engine.engine == "deepseek-harness" else "agent"
            for request in questions.requests(thread_id):
                if request.get("turnId") == turn_id:
                    self.approval_requests[prefix + "/question", request["questionId"]] = key

    async def snapshot(self, thread_id: str, turn_id: str) -> dict | None:
        """Read only the bound turn, including local engines' transient operations."""
        engine = self.queue._local_engine(thread_id)
        for tail in (3, None):
            if engine:
                thread = self.queue.codex._live_activity.overlay(await engine.read_thread(thread_id, tail_turns=tail))
            else:
                thread = await self.queue.codex.read_thread(thread_id, tail_turns=tail, compact=True, include_activity=True)
            target = next((turn for turn in thread.get("turns", []) if turn.get("id") == turn_id), None)
            if target:
                changes = thread.get("devwispWorkspaceChanges") or thread.get("codexRemoteWorkspaceChanges") or {}
                detail = browser_thread({"id": thread_id, "turns": [target], "historyPartial": True,
                                         "devwispWorkspaceChanges": {turn_id: changes[turn_id]} if turn_id in changes else {}})
                turn = detail["turns"][0]
                turn["items"] = [i for i in turn["items"] if i.get("type") != "userMessage"]
                return detail
        return None
