"""Watchdog owns this database; application business tables are never opened."""
from __future__ import annotations

from datetime import datetime
import json
import os
from pathlib import Path
import sqlite3
import time
from zoneinfo import ZoneInfo

from .models import Settings
from .ipc import ConflictError


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        os.chmod(path, 0o600)
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS observations (key TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS events (
                seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
                incident TEXT NOT NULL, target TEXT NOT NULL, category TEXT NOT NULL,
                status TEXT NOT NULL, opened REAL NOT NULL, updated REAL NOT NULL,
                closed REAL, data TEXT NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS open_incident ON events(incident) WHERE closed IS NULL;
            CREATE TABLE IF NOT EXISTS briefings (date TEXT PRIMARY KEY, created REAL NOT NULL, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS checks (
                seq INTEGER PRIMARY KEY AUTOINCREMENT, checked REAL NOT NULL,
                mode TEXT NOT NULL, targets INTEGER NOT NULL, error TEXT
            );
        """)

    def close(self):
        self.db.close()

    def get(self, key, default=None):
        row = self.db.execute("SELECT data FROM metadata WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def put(self, key, value):
        self.db.execute("INSERT OR REPLACE INTO metadata VALUES (?,?)", (key, json.dumps(value, ensure_ascii=False)))
        self.db.commit()

    def configuration(self):
        return self.get("configuration", {"revision": 0, "settings": Settings().model_dump()})

    def configure(self, settings: Settings, revision: int, now: float):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            current = self.configuration()
            if current["revision"] != revision:
                raise ConflictError("Configuration changed; refresh before saving")
            result = {"revision": revision + 1, "settings": settings.model_dump()}
            self.db.execute("INSERT OR REPLACE INTO metadata VALUES ('configuration',?)", (json.dumps(result),))
            allowed = {target.key for target in settings.targets} if settings.instanceId else set()
            for row in self.db.execute("SELECT seq,target,data FROM events WHERE closed IS NULL").fetchall():
                if row["target"] not in allowed and row["target"] != "system:watchdog":
                    data = {**json.loads(row["data"]), "resolution": "已撤销监控"}
                    self.db.execute("UPDATE events SET status='resolved',closed=?,updated=?,data=? WHERE seq=?",
                                    (now, now, json.dumps(data, ensure_ascii=False), row["seq"]))
            if current["settings"].get("instanceId") != settings.instanceId:
                self.db.execute("DELETE FROM observations")
        return result

    def observation(self, key):
        row = self.db.execute("SELECT data FROM observations WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    def observe(self, key, value):
        self.db.execute("INSERT OR REPLACE INTO observations VALUES (?,?)", (key, json.dumps(value)))
        self.db.commit()

    def incident(self, target, unit, category, status, title, source, now, **evidence):
        import uuid
        key = json.dumps([target, unit, category])
        data = {"title": title, "source": source, **evidence}
        row = self.db.execute("SELECT seq FROM events WHERE incident=? AND closed IS NULL", (key,)).fetchone()
        with self.db:
            if row:
                self.db.execute("UPDATE events SET updated=?,status=?,data=? WHERE seq=?",
                                (now, status, json.dumps(data, ensure_ascii=False), row[0]))
            else:
                self.db.execute("INSERT INTO events(id,incident,target,category,status,opened,updated,data) VALUES (?,?,?,?,?,?,?,?)",
                                (str(uuid.uuid4()), key, target, category, status, now, now, json.dumps(data, ensure_ascii=False)))
        return key

    def resolve(self, target, keep, now, resolution="异常已消失，已核对当前状态"):
        with self.db:
            for row in self.db.execute("SELECT seq,incident,data FROM events WHERE target=? AND closed IS NULL", (target,)).fetchall():
                if row["incident"] in keep:
                    continue
                data = {**json.loads(row["data"]), "resolution": resolution}
                self.db.execute("UPDATE events SET closed=?,updated=?,status='resolved',data=? WHERE seq=?",
                                (now, now, json.dumps(data, ensure_ascii=False), row["seq"]))

    def events(self, before=None, view="all"):
        clauses = {"all": "1=1", "attention": "closed IS NULL AND status='attention'", "resolved": "status='resolved'", "completed": "status='completed'"}
        if view not in clauses:
            raise ValueError("Invalid event filter")
        rows = self.db.execute(f"SELECT * FROM events WHERE seq<? AND {clauses[view]} ORDER BY seq DESC LIMIT 101", (before or 2**63 - 1,)).fetchall()
        return {"events": [{**dict(row), "data": json.loads(row["data"])} for row in rows[:100]],
                "before": rows[99]["seq"] if len(rows) > 100 else None}

    def completed(self, key, accepted, count, now):
        self.incident(key, str(accepted), "accepted", "completed", f"{count} 项需求已由原工作流验收", {"groupId": key.split(":", 1)[1]}, now, count=count)
        with self.db:
            self.db.execute("UPDATE events SET closed=? WHERE target=? AND category='accepted' AND closed IS NULL", (now, key))

    def attention(self):
        return self.db.execute("SELECT COUNT(*) FROM events WHERE closed IS NULL AND status='attention'").fetchone()[0]

    def brief(self, settings, now):
        local = datetime.fromtimestamp(now, ZoneInfo(settings["timezone"]))
        if local.strftime("%H:%M") < settings["briefingTime"]:
            return
        date = local.strftime("%Y-%m-%d")
        previous = self.get("briefingCheckpoint", now - 86400)
        counts = {"accepted": 0, "running": 0, "unknown": 0}
        selected = {item["key"] for item in settings["targets"] if not item["paused"]}
        for row in self.db.execute("SELECT data FROM observations"):
            record = json.loads(row[0])
            if record.get("target") not in selected or record.get("unit") != "target":
                continue
            counts["accepted"] += sum(item["count"] for item in record.get("acceptedHistory", []) if previous <= item["at"] <= now)
            kind = record.get("summary")
            if kind in {"running", "unknown"}:
                counts[kind] += 1
        gaps = self.db.execute("SELECT COUNT(*) FROM events WHERE category='gap' AND opened>=?", (previous,)).fetchone()[0]
        data = {"date": date, "targets": len(selected), "attention": self.attention(), **counts,
                "gaps": gaps, "diagnoses": 0, "retries": 0}
        with self.db:
            inserted = self.db.execute("INSERT OR IGNORE INTO briefings VALUES (?,?,?)", (date, now, json.dumps(data))).rowcount
        if inserted:
            self.put("briefingCheckpoint", now)

    def prune(self, now):
        with self.db:
            self.db.execute("DELETE FROM events WHERE closed<?", (now - 30 * 86400,))
            self.db.execute("DELETE FROM briefings WHERE created<?", (now - 30 * 86400,))
            self.db.execute("DELETE FROM checks WHERE checked<?", (now - 30 * 86400,))
            # Observation units can outlive their task. Keep only current/recent evidence.
            for row in self.db.execute("SELECT key,data FROM observations").fetchall():
                record = json.loads(row["data"])
                open_event = self.db.execute("SELECT 1 FROM events WHERE target=? AND closed IS NULL LIMIT 1", (record.get("target"),)).fetchone()
                if not open_event and record.get("observedAt", 0) < now - 30 * 86400:
                    self.db.execute("DELETE FROM observations WHERE key=?", (row["key"],))

    def checked(self, now, mode, targets, error):
        with self.db:
            self.db.execute("INSERT INTO checks(checked,mode,targets,error) VALUES (?,?,?,?)", (now, mode, targets, error))

    def checks(self, before=None):
        rows = self.db.execute("SELECT * FROM checks WHERE seq<? ORDER BY seq DESC LIMIT 101", (before or 2**63 - 1,)).fetchall()
        return {"checks": [dict(row) for row in rows[:100]], "before": rows[99]["seq"] if len(rows) > 100 else None}

    def status(self, now=None):
        now = now or time.time()
        heartbeat = self.get("heartbeat")
        return {**self.configuration(), "lastCheckAt": heartbeat, "nextCheckAt": self.get("nextCheckAt"),
                "lastSuccessAt": self.get("lastSuccessAt"), "stale": not heartbeat or now - heartbeat > 90,
                "attention": self.attention(), "error": self.get("error"),
                "observations": [json.loads(row[0]) for row in self.db.execute("SELECT data FROM observations")
                                 if json.loads(row[0]).get("unit") == "target"],
                "briefings": [json.loads(row[0]) for row in self.db.execute("SELECT data FROM briefings ORDER BY created DESC LIMIT 7")],
                "capabilities": {"observation": True, "diagnosis": False, "targetedRetry": False, "webhook": False},
                **self.events()}
