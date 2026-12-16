"""File ownership is evidence from native captures, never inferred from prompts."""
from __future__ import annotations

from pathlib import Path

from . import workflow


def _change_paths(change: dict) -> set[str]:
    fields = ("path", "filePath", "filename", "oldPath", "newPath", "move_path", "movePath")
    names = [change.get(field) for field in fields]
    kind = change.get("kind")
    if isinstance(kind, dict):
        names.extend((kind.get("move_path"), kind.get("movePath")))
    return {name for name in names if isinstance(name, str) and name}


def _screenshot_only(paths: set[str], directory: Path) -> bool:
    # A move across the boundary must still be checked at both ends.
    for name in paths:
        path = Path(name)
        if path.parent != directory or path.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}:
            return False
        try:
            if path.resolve() != path:
                return False
        except (OSError, RuntimeError):
            return False
    return bool(paths)


def delivery_capture(detail: dict | None, turn_id: str, job_id: str) -> list[dict]:
    if not detail:
        return []
    directory = workflow.screenshot_dir(job_id)
    # Native edits belong to a specific turn, including both ends of a move.
    # The asynchronous directory scan, in contrast, observes every writer.
    native = []
    for turn in detail.get("turns", []):
        if turn.get("id") != turn_id:
            continue
        for item in turn.get("items", []):
            if item.get("type") != "fileChange" or item.get("status") not in ("completed", "success"):
                continue
            for change in item.get("changes") or []:
                if not isinstance(change, dict):
                    continue
                paths = _change_paths(change)
                if paths and not _screenshot_only(paths, directory):
                    native.append(change)
    changes = (detail.get("devwispWorkspaceChanges") or {}).get(turn_id, [])
    if isinstance(changes, dict):
        changes = changes.get("files", changes.get("changes", []))
    records = native.copy()
    if isinstance(changes, list):
        for change in changes:
            if not isinstance(change, dict) or _screenshot_only(_change_paths(change), directory):
                continue
            # Older scans reported metadata-only updates as just path/kind.
            # They cannot establish authorship alongside a native edit log.
            if (native and change.get("kind") == "update" and not change.get("contentVerified")
                    and change.keys() <= {"path", "kind", "contentVerified"}):
                continue
            records.append(change)
    return records


def captured_paths(detail: dict | None, turn_id: str, job_id: str) -> list[str]:
    records = delivery_capture(detail, turn_id, job_id)
    return sorted({path for change in records for path in _change_paths(change)})


def validate_paths(root: Path, scope: list[str], paths: list[str]) -> list[str]:
    root = root.resolve()
    allowed = [(root / name).resolve() for name in scope] or [root]
    if any(path != root and root not in path.parents for path in allowed):
        raise ValueError("允许修改范围越过工作目录。")
    relative = []
    for name in paths:
        raw = Path(name)
        path = (root / raw).resolve()
        if ".git" in raw.parts or (path != root and root not in path.parents):
            raise ValueError(f"交付路径越过工作目录：{name}")
        if not any(path == base or base in path.parents for base in allowed):
            raise ValueError(f"交付包含范围外文件：{name}")
        relative.append(path.relative_to(root).as_posix())
    return sorted(set(relative))


def record_delivery(store, run: dict, item: dict, paths: list[str]) -> None:
    source = Path(workflow.member_info(run, item)["cwd"]).resolve()
    store.record_files(run, item, [str(source / path) for path in paths])
