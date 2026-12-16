"""Persist group metadata and compact rounds separately from native turn details."""
from __future__ import annotations

import json
import copy
import base64
import binascii
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from fastapi import HTTPException

from .workflow import brief, encode, latest_work, member_info, member_key, normalize, overlaps, write_paths


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _pending_scopes(run: dict) -> dict[str, list[Path]]:
    pending = {}
    for task in latest_work(run).values():
        if task["status"] != "pending":
            continue
        try:
            pending[task["id"]] = write_paths(run, task)
        except (OSError, RuntimeError, ValueError):
            # A path may have become invalid since planning. Its own dispatch
            # validates it again and reports the failure on that branch.
            continue
    return pending


def public_run(run: dict) -> dict:
    # Read projections must not rewrite the historical round held by the scheduler.
    run = copy.deepcopy(run)
    normalize(run)
    result = {key: value for key, value in run.items() if key not in ("context", "settings", "fingerprint", "jobs", "attachments", "attachmentSummary", "fileHistory")}
    result["attachments"] = run.get("attachmentSummary", [])
    # Show the model resolved at dispatch, even when the group follows chat settings.
    result["members"] = []
    for member in run["members"]:
        settings = run.get("settings", {}).get(member_key(member), {})
        model_key = "claudeModel" if member["engine"] == "claude-code" else "model"
        effort_key = "claudeEffort" if member["engine"] == "claude-code" else "effort"
        result["members"].append({**member, "model": settings.get(model_key) or member.get("model"),
                                   "effort": settings.get(effort_key) or member.get("effort")})
    result["jobs"] = [
        {key: value for key, value in item.items() if key not in ("scope", "scopeBaseline", "evidence", "instruction", "reason", "retryContext")
         and not (key == "reviewSnapshot" and item["stage"] == "work")}
        | {"title": brief(item["instruction"], 64), "feedback": brief(item["reason"])}
        | ({"next": ""} if item["status"] == "blocked" and item.get("phase") in ("checkingFiles", "checkingReview")
           and item.get("brief") else {})
        | ({"deliverySnapshot": item["reviewSnapshot"]} if item["stage"] == "work" and item.get("reviewSnapshot") else {})
        for item in run["jobs"]
    ]
    jobs_by_id = {item["id"]: item for item in run["jobs"]}
    for item in result["jobs"]:
        if item["stage"] not in ("branchReview", "teamReview", "requirementReview", "review"):
            continue
        refs = item.get("deliveryRefs") or []
        reviewed = [jobs_by_id[ref["jobId"]] for ref in refs if ref.get("jobId") in jobs_by_id]
        if not refs and item["stage"] == "teamReview":
            reviewed = [branch for branch in latest_work(run).values() if branch.get("teamId") == item.get("teamId")]
        if not reviewed:
            continue
        reviewer_thread = member_info(run, item).get("threadId")
        if reviewer_thread and any(member_info(run, branch).get("threadId") == reviewer_thread for branch in reviewed):
            item["selfCheck"] = True
            item["selfCheckVerdict"] = item.pop("verdict", None)
    return result


class GroupStore:
    def __init__(self, connection: sqlite3.Connection):
        self.db = connection
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS workgroups (
                id TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS workgroup_rounds (
                seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, group_id TEXT NOT NULL,
                status TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS workgroup_history ON workgroup_rounds(group_id, seq);
            CREATE INDEX IF NOT EXISTS workgroup_active ON workgroup_rounds(status, group_id);
            CREATE TABLE IF NOT EXISTS workgroup_details (
                job_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, turn_id TEXT NOT NULL, data TEXT NOT NULL,
                UNIQUE(thread_id, turn_id)
            );
            CREATE TABLE IF NOT EXISTS workgroup_round_attachments (
                round_id TEXT PRIMARY KEY, data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS workgroup_file_claims (
                job_id TEXT PRIMARY KEY, round_id TEXT NOT NULL, data TEXT NOT NULL, state TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS workgroup_file_history (
                job_id TEXT NOT NULL, path TEXT NOT NULL, thread_id TEXT NOT NULL,
                round_id TEXT NOT NULL, recorded TEXT NOT NULL, PRIMARY KEY(job_id,path)
            );
            CREATE TABLE IF NOT EXISTS workgroup_session_claims (
                thread_id TEXT PRIMARY KEY, job_id TEXT NOT NULL UNIQUE,
                round_id TEXT NOT NULL, group_id TEXT NOT NULL
            );
        """)

    def groups(self) -> list[dict]:
        rows = self.db.execute("""
            SELECT data, (SELECT status FROM workgroup_rounds r WHERE r.group_id = g.id
                AND status NOT IN ('complete','stopped') ORDER BY seq LIMIT 1) AS status
            FROM workgroups g ORDER BY updated DESC
        """)
        return [dict(json.loads(row["data"]), status=row["status"]) for row in rows]

    def group(self, group_id: str) -> dict:
        row = self.db.execute("SELECT data FROM workgroups WHERE id=?", (group_id,)).fetchone()
        if not row:
            raise HTTPException(404, "找不到该群聊。")
        return json.loads(row[0])

    def save_group(self, group: dict, revision: int) -> None:
        data = encode(group)
        if revision == 0:
            changed = self.db.execute("INSERT OR IGNORE INTO workgroups VALUES (?,1,?,?)",
                                      (group["id"], data, now()))
        else:
            changed = self.db.execute("UPDATE workgroups SET data=?,revision=revision+1,updated=? WHERE id=? AND revision=?",
                                      (data, now(), group["id"], revision))
        if not changed.rowcount and self.group(group["id"]) != group:
            raise HTTPException(409, "群成员已变更，请重新打开群设置。")

    def active_groups(self) -> list[str]:
        return [row[0] for row in self.db.execute(
            "SELECT DISTINCT group_id FROM workgroup_rounds WHERE status IN ('queued','active','stopping')")]

    def runnable_ids(self, group_id: str) -> list[str]:
        return [row[0] for row in self.db.execute(
            "SELECT id FROM workgroup_rounds WHERE group_id=? AND status IN ('queued','active','stopping') ORDER BY seq",
            (group_id,))]

    def head(self, group_id: str) -> dict | None:
        row = self.db.execute("""
            SELECT data FROM workgroup_rounds WHERE group_id=? AND status NOT IN ('complete','stopped')
            ORDER BY seq LIMIT 1
        """, (group_id,)).fetchone()
        if not row:
            return None
        run = json.loads(row[0])
        return self._with_attachments(run)

    def read(self, group_id: str, run_id: str) -> dict:
        row = self.db.execute("SELECT data FROM workgroup_rounds WHERE group_id=? AND id=?",
                              (group_id, run_id)).fetchone()
        if not row:
            raise HTTPException(404, "找不到这条群消息。")
        return self._with_attachments(json.loads(row[0]))

    def image(self, group_id: str, run_id: str, index: int) -> dict:
        """Read one persisted image by its position in this round's image array."""
        row = self.db.execute("""
            SELECT r.data AS round_data, a.data AS attachment_data
            FROM workgroup_rounds r LEFT JOIN workgroup_round_attachments a ON a.round_id=r.id
            WHERE r.group_id=? AND r.id=?
        """, (group_id, run_id)).fetchone()
        if not row:
            raise HTTPException(404, "找不到这条群消息。")
        try:
            attachments = (json.loads(row["attachment_data"]) if row["attachment_data"] is not None
                           else json.loads(row["round_data"]).get("attachments", {}))
            images = attachments.get("images", [])
            if not isinstance(images, list) or index < 0 or index >= len(images):
                raise ValueError("图片索引无效")
            image = images[index]
            if not isinstance(image, dict):
                raise ValueError("图片数据无效")
            name, media_type, data = image.get("name"), image.get("mediaType"), image.get("data")
            if (not isinstance(name, str) or not 1 <= len(name) <= 255
                    or media_type not in ("image/png", "image/jpeg", "image/webp", "image/gif")
                    or not isinstance(data, str) or not 4 <= len(data) <= 12_000_000):
                raise ValueError("图片数据无效")
            decoded = base64.b64decode(data.encode("ascii"), validate=True)
            if not decoded or len(decoded) > 8 * 1024 * 1024:
                raise ValueError("图片数据无效")
        except (AttributeError, TypeError, UnicodeEncodeError, ValueError, binascii.Error):
            raise HTTPException(404, "找不到有效的群消息图片。") from None
        return {"name": name, "mediaType": media_type, "data": data}

    def _with_attachments(self, run: dict) -> dict:
        row = self.db.execute("SELECT data FROM workgroup_round_attachments WHERE round_id=?", (run["id"],)).fetchone()
        # Older rounds can carry their attachments directly in the round data.
        data = json.loads(row[0]) if row else run.get("attachments", {"images": [], "documents": []})
        return normalize({**run, "attachments": data})

    def unfinished(self, group_id: str | None = None, *, include_blocked: bool = True,
                   include_attachments: bool = True) -> list[dict]:
        states = ('queued', 'active', 'stopping', 'blocked') if include_blocked else ('queued', 'active', 'stopping')
        marks = ','.join('?' for _ in states)
        rows = self.db.execute(f"SELECT data FROM workgroup_rounds WHERE status IN ({marks}) "
                               "AND (? IS NULL OR group_id=?) ORDER BY seq", (*states, group_id, group_id))
        load = self._with_attachments if include_attachments else normalize
        return [load(json.loads(row[0])) for row in rows]

    def reconcile_claims(self) -> None:
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            self.db.execute("DELETE FROM workgroup_file_claims WHERE round_id IN "
                            "(SELECT id FROM workgroup_rounds WHERE status IN ('complete','stopped'))")
            self.db.execute("DELETE FROM workgroup_session_claims WHERE round_id IN "
                            "(SELECT id FROM workgroup_rounds WHERE status IN ('complete','stopped'))")
            self._recover_partial_plans()

    def _recover_partial_plans(self) -> None:
        # Older schedulers acquired one file set at a time. A later failed
        # attempt can own B while waiting for A from the earlier owner of A.
        held: dict[str, dict[str, list[Path]]] = {}
        delivered = set()
        for row in self.db.execute("SELECT * FROM workgroup_file_claims WHERE state != 'reserved'"):
            held.setdefault(row["round_id"], {})[row["job_id"]] = [Path(p) for p in json.loads(row["data"])]
            if row["state"] == "delivered":
                delivered.add(row["job_id"])
        if not held:
            return

        waiting = {}
        for run in self.unfinished(include_attachments=False):
            owner = run["id"]
            if owner not in held or run["status"] != "active":
                continue
            work = latest_work(run)
            pending = _pending_scopes(run)
            failed = [task["id"] for task in run["jobs"] if task["stage"] == "work"
                      and task["id"] in delivered and task["status"] in ("blocked", "superseded")
                      and work[task["member"]]["status"] in ("blocked", "pending")
                      and task.get("workspace", {}).get("kind") == "paths"]
            for earlier, requested in waiting.items():
                if not any(overlaps(a, b) for a in held[earlier].values() for b in pending.values()):
                    continue
                stale = [key for key in failed if any(overlaps(held[owner][key], scope) for scope in requested.values())]
                if not stale:
                    continue
                for key in stale:
                    self.release_claim(key)
            # Older plans can already own a delivery but have no reservations
            # for busy siblings. Fill those gaps before admitting new plans.
            for key, scope in pending.items():
                self._reserve(owner, key, scope)
            waiting[owner] = pending

    def _reserve(self, run_id: str, job_id: str, paths: list[Path]) -> None:
        self.db.execute("INSERT OR IGNORE INTO workgroup_file_claims VALUES (?,?,?,'reserved')",
                        (job_id, run_id, encode([str(path) for path in paths])))

    def claim_session(self, thread_id: str, run: dict, job_id: str, *,
                      global_limit: int | None = None, group_limit: int | None = None) -> str:
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            owner = self.db.execute("SELECT job_id FROM workgroup_session_claims WHERE thread_id=?", (thread_id,)).fetchone()
            if owner:
                return "" if owner[0] == job_id else "waitingChat"
            total, group = self.db.execute("SELECT COUNT(*),COALESCE(SUM(group_id=?),0) FROM workgroup_session_claims",
                                            (run['groupId'],)).fetchone()
            if ((global_limit is not None and total >= global_limit)
                    or (group_limit is not None and group >= group_limit)):
                return "waitingResources"
            self.db.execute("INSERT INTO workgroup_session_claims VALUES (?,?,?,?)",
                            (thread_id, job_id, run['id'], run['groupId']))
            return ""

    def release_session(self, job_id: str) -> None:
        self.db.execute("DELETE FROM workgroup_session_claims WHERE job_id=?", (job_id,))

    def session_count(self, group_id: str | None = None) -> int:
        return self.db.execute("SELECT COUNT(*) FROM workgroup_session_claims WHERE ? IS NULL OR group_id=?",
                               (group_id, group_id)).fetchone()[0]

    def session_owner(self, thread_id: str) -> str | None:
        row = self.db.execute("SELECT job_id FROM workgroup_session_claims WHERE thread_id=?", (thread_id,)).fetchone()
        return row[0] if row else None

    def files_available(self, run_id: str, job_id: str, paths: list[Path]) -> bool:
        # Check actual writers and deliveries before the FIFO reservations.
        # Each plan queues its siblings together, including busy members.
        rows = self.db.execute(
            "SELECT job_id,round_id,data,state FROM workgroup_file_claims ORDER BY state='reserved',rowid")
        unreserved = paths
        for row in rows:
            scope = [Path(path) for path in json.loads(row["data"])]
            if row["round_id"] == run_id:
                if row["state"] == "active" and row["job_id"] != job_id and overlaps(paths, scope):
                    return False
                # Existing ownership protects rework. An earlier reservation
                # wins only for the paths it actually covers.
                unreserved = [path for path in unreserved
                              if not any(root == path or root in path.parents for root in scope)]
            elif overlaps(unreserved if row["state"] == "reserved" else paths, scope):
                return False
        return True

    def claim(self, run_id: str, job_id: str, paths: list[Path], *, run: dict | None = None) -> bool:
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            if not self.files_available(run_id, job_id, paths):
                return False
            if run and not self.db.execute("SELECT 1 FROM workgroup_file_claims WHERE round_id=?", (run_id,)).fetchone():
                for sibling, scope in _pending_scopes(run).items():
                    if sibling != job_id:
                        self._reserve(run_id, sibling, scope)
            self.db.execute("INSERT OR REPLACE INTO workgroup_file_claims VALUES (?,?,?,'active')",
                            (job_id, run_id, encode([str(path) for path in paths])))
            return True

    def release_claim(self, job_id: str, *, delivered: bool = False) -> None:
        if delivered:
            self.db.execute("UPDATE workgroup_file_claims SET state='delivered' WHERE job_id=?", (job_id,))
        else:
            self.db.execute("DELETE FROM workgroup_file_claims WHERE job_id=?", (job_id,))

    def release_round(self, run_id: str) -> None:
        self.db.execute("DELETE FROM workgroup_file_claims WHERE round_id=?", (run_id,))
        self.db.execute("DELETE FROM workgroup_session_claims WHERE round_id=?", (run_id,))

    def record_files(self, run: dict, item: dict, paths: list[str]) -> None:
        thread_id = member_info(run, item)['threadId']
        self.db.executemany("INSERT OR IGNORE INTO workgroup_file_history VALUES (?,?,?,?,?)",
                            [(item['id'], path, thread_id, run['id'], item.get('startedAt') or run.get('createdAt') or now()) for path in paths])

    def file_history(self, members: list[dict]) -> list[dict]:
        ids = {member['threadId'] for member in members if member.get('threadId')}
        # Earlier group versions persisted real native file captures in details.
        # Backfill ownership from those captures rather than task scope claims.
        from .file_assignments import captured_paths
        for row in self.db.execute("SELECT data FROM workgroup_rounds ORDER BY seq DESC LIMIT 100"):
            run = json.loads(row[0])
            for item in run.get('jobs', []):
                member = member_info(run, item)
                if item['stage'] != 'work' or member.get('threadId') not in ids or not item.get('turnId'):
                    continue
                paths = captured_paths(self.detail(item['id']), item['turnId'], item['id'])
                source = Path(member['cwd']).resolve()
                absolute = []
                for path in paths:
                    candidate = (source / path).resolve()
                    if source in candidate.parents:
                        absolute.append(str(candidate))
                if absolute:
                    self.record_files(run, item, absolute)
        rows = self.db.execute("SELECT * FROM workgroup_file_history ORDER BY recorded DESC LIMIT 500")
        return [dict(row) for row in rows if row['thread_id'] in ids]

    def find_job(self, job_id: str) -> tuple[dict, dict] | None:
        for row in self.db.execute("SELECT data FROM workgroup_rounds WHERE data LIKE ?", ('%' + job_id + '%',)):
            run = self._with_attachments(json.loads(row[0]))
            item = next((item for item in run['jobs'] if item['id'] == job_id), None)
            if item:
                return run, item
        return None

    def history(self, group_id: str, before: int | None = None) -> dict:
        rows = self.db.execute("""
            SELECT seq,data FROM workgroup_rounds WHERE group_id=? AND (? IS NULL OR seq<?)
            ORDER BY seq DESC LIMIT 31
        """, (group_id, before, before)).fetchall()
        runs = [public_run(json.loads(row["data"])) for row in reversed(rows[:30])]
        return {"group": self.group(group_id), "rounds": runs, "before": rows[29]["seq"] if len(rows) > 30 else None}

    def context(self, group_id: str) -> list[dict]:
        rows = self.db.execute("""
            SELECT data FROM workgroup_rounds WHERE group_id=? AND status='complete' ORDER BY seq DESC LIMIT 6
        """, (group_id,))
        context = []
        for row in rows:
            run = json.loads(row[0])
            reports = [item for item in run["jobs"] if item["stage"] in ("chat", "review") and item["status"] == "done"]
            attachments = ", ".join(item["name"] for item in run.get("attachmentSummary", []))
            user = run["text"] or (f"[已附加：{attachments}]" if attachments else "[仅附件]")
            context.append({"user": brief(user, 400), "replies": [
                [member_info(run, item)["name"], item["brief"]] for item in reports[-6:]
            ]})
        return context[::-1]

    def add(self, run: dict) -> dict:
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            current = self.db.execute("SELECT data FROM workgroup_rounds WHERE id=?", (run["id"],)).fetchone()
            if current:
                previous = json.loads(current[0])
                if previous["fingerprint"] != run["fingerprint"]:
                    raise HTTPException(409, "该消息编号已用于其他请求。")
                return self.read(run["groupId"], run["id"])
            persisted = {key: value for key, value in run.items() if key != "attachments"}
            self.db.execute("INSERT INTO workgroup_rounds(id,group_id,status,revision,data) VALUES (?,?,?,?,?)",
                            (run["id"], run["groupId"], run["status"], run["revision"], encode(persisted)))
            self.db.execute("INSERT INTO workgroup_round_attachments(round_id,data) VALUES (?,?)",
                            (run["id"], encode(run.get("attachments", {"images": [], "documents": []}))))
            self.db.execute("UPDATE workgroups SET updated=? WHERE id=?", (now(), run["groupId"]))
        return run

    def save(self, run: dict) -> None:
        revision = run["revision"]
        run["revision"] += 1
        persisted = {key: value for key, value in run.items() if key != "attachments"}
        changed = self.db.execute("""
            UPDATE workgroup_rounds SET data=?,status=?,revision=revision+1 WHERE id=? AND revision=?
        """, (encode(persisted), run["status"], run["id"], revision))
        if not changed.rowcount:
            raise HTTPException(409, "任务状态已变化，请刷新进度。")

    def detail(self, job_id: str) -> dict | None:
        row = self.db.execute("SELECT data FROM workgroup_details WHERE job_id=?", (job_id,)).fetchone()
        return json.loads(row[0]) if row else None

    def save_detail(self, job_id: str, thread: dict) -> None:
        self.db.execute("INSERT OR REPLACE INTO workgroup_details VALUES (?,?,?,?)",
                        (job_id, thread["id"], thread["turns"][0]["id"], encode(thread)))

    def attach_changes(self, thread_id: str, turn_id: str, changes: list | dict) -> str | None:
        # Codex's filesystem watcher may finish after the native completion.
        row = self.db.execute("SELECT job_id,data FROM workgroup_details WHERE thread_id=? AND turn_id=?",
                              (thread_id, turn_id)).fetchone()
        if row:
            detail = json.loads(row["data"])
            detail["devwispWorkspaceChanges"] = {turn_id: changes}
            self.save_detail(row["job_id"], detail)
            return row["job_id"]
        return None
