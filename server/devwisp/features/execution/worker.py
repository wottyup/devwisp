"""A detached supervisor; never tied to an HTTP request or server lifespan."""
from __future__ import annotations

import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time


def write_json(path: Path, value: dict) -> None:
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    temporary.replace(path)


def signal_tree(process: subprocess.Popen, force: bool) -> None:
    if os.name == "nt":
        # Windows support is exposed only when psutil can verify the whole tree.
        import psutil
        try:
            parent = psutil.Process(process.pid)
            children = parent.children(recursive=True)
            for child in reversed(children):
                try:
                    child.kill() if force else child.terminate()
                except psutil.NoSuchProcess:
                    pass
            parent.kill() if force else parent.terminate()
        except psutil.NoSuchProcess:
            pass
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL if force else signal.SIGTERM)
        except ProcessLookupError:
            pass


def supervise(directory: Path) -> None:
    specification = json.loads((directory / "spec.json").read_text(encoding="utf-8"))
    # Resolved environment values must not remain in the persistent run store.
    (directory / "spec.json").unlink()
    process = None
    stop_at = None
    started_at = time.time()
    try:
        if (directory / "stop").exists():
            write_json(directory / "result.json", {
                "state": "stopped", "exitCode": None, "startedAt": None,
                "finishedAt": time.time(), "error": None,
            })
            return
        argv = ([os.environ.get("COMSPEC", "cmd.exe"), "/d", "/s", "/c", specification["command"]]
                if os.name == "nt" else ["/bin/sh", "-c", specification["command"]])
        with (directory / "output.log").open("ab", buffering=0) as output:
            process = subprocess.Popen(
                argv, cwd=specification["cwd"], env={**os.environ, **specification["environment"]},
                stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                start_new_session=os.name != "nt",
                creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0,
            )
            while True:
                now = time.time()
                write_json(directory / "heartbeat.json", {
                    "pid": process.pid, "workerPid": os.getpid(), "startedAt": started_at,
                    "heartbeatAt": now, "stopping": stop_at is not None,
                })
                # Read the actual exit before handling a late stop request.
                code = process.poll()
                if code is not None:
                    break
                if (directory / "stop").exists():
                    if stop_at is None:
                        signal_tree(process, False)
                        stop_at = now
                    elif now - stop_at > 2:
                        signal_tree(process, True)
                time.sleep(.1)
            if stop_at is not None:
                # The shell may exit on TERM while a descendant ignores it.
                signal_tree(process, True)
            write_json(directory / "result.json", {
                "state": "stopped" if stop_at is not None else "succeeded" if code == 0 else "failed",
                "exitCode": code, "startedAt": started_at, "finishedAt": time.time(), "error": None,
            })
    except BaseException as error:
        cleanup_error = None
        if process is not None:
            try:
                signal_tree(process, True)
                process.wait(timeout=3)
            except Exception as failure:
                cleanup_error = str(failure)
        unconfirmed = process is not None and process.poll() is None
        write_json(directory / "result.json", {
            "state": "unknown" if unconfirmed else "failed", "exitCode": process.returncode if process is not None else None,
            "startedAt": started_at, "finishedAt": None if unconfirmed else time.time(),
            "error": f"{error}; {cleanup_error}" if cleanup_error else str(error),
        })


if __name__ == "__main__":
    supervise(Path(sys.argv[1]).resolve())
