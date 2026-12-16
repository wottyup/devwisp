#!/usr/bin/env python3
"""Activate a backend update after all local engine turns finish."""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import subprocess
import time
import urllib.request
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
CODEX_HOME = Path(os.environ.get("CODEX_HOME", Path.home() / ".codex")).expanduser()
CLAUDE_DATABASES = tuple(CODEX_HOME / directory / filename
    for directory in ("devwisp", "codex-remote")
    for filename in ("claude-code.sqlite3", "deepseek-harness.sqlite3", "antigravity.sqlite3"))


def service_pid(unit: str) -> int:
    result = subprocess.run(
        ["systemctl", "show", unit, "--property=MainPID", "--value"],
        capture_output=True, text=True, check=True, timeout=10,
    )
    return int(result.stdout.strip() or "0")


def reverse_records(path: Path):
    """Read complete JSONL records backwards without projecting conversation text."""
    with path.open("rb") as source:
        position = source.seek(0, os.SEEK_END)
        carry = b""
        skip_tail = True
        while position:
            size = min(position, 65536)
            position -= size
            source.seek(position)
            parts = (source.read(size) + carry).split(b"\n")
            carry = parts[0]
            for record in reversed(parts[1:]):
                if skip_tail:
                    # Discard the unfinished EOF record, or the empty segment
                    # after a newline. Never trust a partial completion.
                    skip_tail = False
                else:
                    yield record
        if carry and not skip_tail:
            yield carry


def rollout_active(path: Path) -> bool:
    completed = set()
    for raw in reverse_records(path):
        if not any(event in raw for event in (b'task_started', b'task_complete', b'turn_aborted', b'turn_failed')):
            continue
        envelope = json.loads(raw)
        payload = envelope.get("payload", {})
        if envelope.get("type") != "event_msg" or not isinstance(payload, dict):
            continue
        event, turn_id = payload.get("type"), payload.get("turn_id")
        if not turn_id:
            continue
        if event in {"task_complete", "turn_aborted", "turn_failed"}:
            completed.add(turn_id)
        elif event == "task_started":
            return turn_id not in completed
    return False


def group_work_active(path: Path) -> bool:
    """A parked file waiter can resume on startup, a native turn cannot."""
    with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=5) as database:
        tables = {row[0] for row in database.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "workgroup_session_claims" in tables and database.execute(
                "SELECT 1 FROM workgroup_session_claims LIMIT 1").fetchone():
            return True
        if "queued_messages" in tables and database.execute(
                "SELECT 1 FROM queued_messages WHERE state IN ('submitting','sending') LIMIT 1").fetchone():
            return True
        if "workgroup_rounds" not in tables:
            return False
        for status, data in database.execute(
                "SELECT status,data FROM workgroup_rounds WHERE status IN ('active','stopping')"):
            if status == "stopping":
                return True
            jobs = json.loads(data)["jobs"]
            pending = [job for job in jobs if job["status"] == "pending"]
            if not pending or any(job.get("phase") != "waitingFiles" for job in pending):
                return True
            if any(job["status"] in ("running", "sending", "unknown") or job.get("checkingDelivery")
                   or job.get("checkingReview") for job in jobs):
                return True
    return False


def native_threads() -> list[tuple[str, str, int | None]]:
    with sqlite3.connect(f"file:{(CODEX_HOME / 'state_5.sqlite').as_posix()}?mode=ro", uri=True, timeout=5) as database:
        columns = {row[1] for row in database.execute("PRAGMA table_info(threads)")}
        updated = "updated_at" if "updated_at" in columns else "NULL"
        return list(database.execute(f"SELECT id, rollout_path, {updated} FROM threads"))


def missing_histories(pid: int) -> set[tuple[str, str, int]]:
    """Remember only absent histories whose last update predates this service."""
    try:
        with Path("/proc/stat").open() as stats:
            boot = next(int(line.split()[1]) for line in stats if line.startswith("btime "))
        fields = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
        started = boot + int(fields[19]) // os.sysconf("SC_CLK_TCK")
    except (OSError, ValueError, IndexError, StopIteration):
        return set()
    if not (CODEX_HOME / "state_5.sqlite").is_file():
        return set()
    missing = set()
    for thread_id, path, updated in native_threads():
        if not path or not isinstance(updated, int) or not 0 < updated < started:
            continue
        try:
            Path(path).stat()
        except FileNotFoundError:
            missing.add((thread_id, path, updated))
        except OSError:
            continue
    return missing


def active_turns(historical: set[tuple[str, str, int]] | None = None) -> list[str]:
    active = []
    for thread_id, rollout_path, updated in native_threads():
        path = Path(rollout_path) if rollout_path else None
        # A newly missing, changed or unreadable rollout still blocks restart.
        if path and historical and (thread_id, rollout_path, updated) in historical:
            try:
                path.stat()
            except FileNotFoundError:
                continue
            except OSError:
                active.append(thread_id)
                continue
        if path is None or not path.is_file() or rollout_active(path):
            active.append(thread_id)
    for path in dict.fromkeys(path.resolve() for path in CLAUDE_DATABASES if path.is_file()):
        with sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True, timeout=5) as database:
            active.extend(row[0] for row in database.execute(
                "SELECT thread_id FROM claude_threads WHERE running_turn_id IS NOT NULL AND running_turn_id != ''"
            ))
    for state in {(CODEX_HOME / directory / "shared-state.sqlite3").resolve()
                  for directory in ("devwisp", "codex-remote")}:
        if state.is_file() and group_work_active(state):
            active.append("pending-work")
    return active


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--unit", default="devwisp.service")
    parser.add_argument("--expected-pid", type=int, required=True)
    parser.add_argument("--wait-seconds", type=int, default=1800)
    parser.add_argument("--check-only", action="store_true")
    parser.add_argument("--report-path", type=Path)
    parser.add_argument("--expected-version", default=json.loads((PROJECT_ROOT / "package.json").read_text())["version"])
    args = parser.parse_args()

    def report(status: str, **values) -> None:
        if args.report_path is None:
            return
        data = json.loads(args.report_path.read_text()) if args.report_path.exists() else {}
        data["activation"] = {"status": status, "expectedVersion": args.expected_version,
                              "expectedPid": args.expected_pid, "unit": args.unit,
                              "updatedAt": time.time(), **values}
        temporary = args.report_path.with_name(args.report_path.name + ".activation.tmp")
        temporary.write_text(json.dumps(data, indent=2))
        temporary.replace(args.report_path)

    historical = missing_histories(args.expected_pid)
    if args.check_only:
        print(f"active_turn_count={len(active_turns(historical))}")
        return

    deadline = time.monotonic() + args.wait_seconds
    last_count = None
    while time.monotonic() < deadline:
        if service_pid(args.unit) != args.expected_pid:
            report("service_changed", actualPid=service_pid(args.unit))
            print("Service changed before activation; skipping restart.")
            return
        active_count = len(active_turns(historical))
        if active_count != last_count:
            report("waiting_for_idle", activeTurnCount=active_count)
            last_count = active_count
        if not active_count:
            time.sleep(2)
            if service_pid(args.unit) == args.expected_pid and not active_turns(historical):
                report("restarting", activeTurnCount=0)
                try:
                    subprocess.run(["systemctl", "restart", args.unit], check=True, timeout=90)
                except (OSError, subprocess.SubprocessError) as error:
                    report("restart_failed", errorType=type(error).__name__)
                    raise
                for attempt in range(30):
                    try:
                        with urllib.request.urlopen("http://127.0.0.1:18766/health", timeout=3) as response:
                            healthy = response.status == 200 and json.load(response).get("status") == "ready"
                        with urllib.request.urlopen("http://127.0.0.1:18766/openapi.json", timeout=3) as response:
                            version = json.load(response).get("info", {}).get("version")
                        if healthy and version == args.expected_version:
                            break
                    except OSError:
                        pass
                    time.sleep(1)
                else:
                    report("health_check_failed")
                    raise RuntimeError("Backend did not become healthy after restart")
                report("activated", actualPid=service_pid(args.unit), actualVersion=version,
                       healthVerifiedAfterRestart=True)
                print(f"Backend update {args.expected_version} activated and verified after all turns completed.", flush=True)
                return
        time.sleep(0.5)
    report("waiting_timeout", activeTurnCount=last_count)
    raise TimeoutError("A turn remained active; backend was not restarted.")


if __name__ == "__main__":
    main()
