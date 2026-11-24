"""Isolated development snapshots with checked, repeatable file integration."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import stat
import subprocess
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

from .collaboration_groups import CollaborationError
from .collaboration_plan import RESERVED, file_path

LOCAL_BUILD_CACHES = {'.gradle', '.kotlin', '.cxx', '.externalNativeBuild'}
IGNORED = RESERVED | LOCAL_BUILD_CACHES | {'.cache', '.pytest_cache', '.pnpm-store', '.git-history-backups', 'dist', 'build', 'coverage'}
PROJECT_MARKERS = {'.git', 'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts'}
MAX_FILES = 20000
MAX_BYTES = 512 * 1024 * 1024
MAX_SECONDS = 120


class IntegrationConflict(CollaborationError):
    def __init__(self, names: list[str]):
        self.files = names
        super().__init__('源文件在开发期间已变化，成果已保留，未覆盖：' + ', '.join(names))


class IntegrationScopeError(CollaborationError):
    def __init__(self, names: list[str]):
        self.files = names
        super().__init__('成员修改超出分工范围，成果已保留，未合入：' + ', '.join(names[:8]))


class PreparationCancelled(CollaborationError):
    pass


class PreparationGuard:
    def __init__(self, cancelled: Callable[[], bool] | None = None) -> None:
        self.cancelled = cancelled
        self.started = time.monotonic()

    def check(self) -> None:
        if self.cancelled and self.cancelled():
            raise PreparationCancelled('开发目录准备已停止。')
        if time.monotonic() - self.started > MAX_SECONDS:
            raise CollaborationError('开发目录准备超时，请将群聊工作目录缩小到目标项目后重试。')


def normalize_plan_paths(cwd: str, plan: dict) -> dict:
    """Repair omitted project prefixes only with unambiguous existing-file evidence.

    Keep the selected workspace as the integration root. Rewriting the plan,
    rather than just the snapshot source, keeps worker allowlists, previews and
    integration paths consistent. Call only before any development job starts.
    """
    source = Path(cwd).resolve(strict=True)
    names = {name for task in plan['tasks'] for name in task['files']}
    paths = {name: checked_path(source, name) for name in names}
    if any((source / marker).is_file() for marker in PROJECT_MARKERS - {'.git'}):
        return plan
    unresolved = [name for name, path in paths.items()
                  if len(Path(name).parts) > 1 and not path.exists() and not path.parent.exists()]
    if not unresolved:
        return plan
    guard = PreparationGuard()
    matches, possible = [], []
    for index, candidate in enumerate(source.iterdir()):
        guard.check()
        if index > MAX_FILES:
            raise CollaborationError('工作目录包含过多项目，请将群聊工作目录缩小到目标项目。')
        if (candidate.name in IGNORED or candidate.is_symlink() or not candidate.is_dir()
                or not any((candidate / marker).exists() for marker in PROJECT_MARKERS)):
            continue
        # Package manifests or a common README alone cannot identify a project.
        # Only concrete nested paths missing from the selected root are anchors.
        try:
            anchors = [checked_path(candidate, name) for name in unresolved]
        except CollaborationError:
            continue
        if any(path.is_file() for path in anchors):
            matches.append(candidate)
        if any(path.parent.is_dir() for path in anchors):
            possible.append(candidate)
    if len(matches) > 1:
        projects = ', '.join(sorted(path.name for path in matches))
        raise CollaborationError(f'分工文件缺少项目路径前缀，匹配多个项目：{projects}。请使用相对于群聊工作目录的完整路径。')
    if not matches:
        # A real project root can legitimately introduce new directories. At a
        # project container, directory names alone are insufficient to choose.
        if possible:
            raise CollaborationError('分工文件可能缺少项目路径前缀，但没有已有文件能唯一确认目标项目。请使用相对于群聊工作目录的完整路径。')
        return plan
    project = matches[0]
    if any(path.exists() for path in paths.values()):
        raise CollaborationError(f'分工同时包含上层目录已有文件和可能属于 {project.name} 的文件，未自动更改路径。请补齐项目路径前缀。')
    prefix = project.relative_to(source).as_posix()
    tasks = []
    for task in plan['tasks']:
        corrected = [f'{prefix}/{name}' for name in task['files']]
        for name in corrected:
            checked_path(source, name)
        tasks.append({**task, 'files': corrected})
    return {**plan, 'tasks': tasks}


def project_roots(source: Path, planned_files: list[str]) -> list[Path]:
    """Keep plan paths relative to the selected workspace, but omit sibling projects."""
    selected = set()
    for name in planned_files:
        path = checked_path(source, name)
        directory = path.parent
        project = None
        while directory != source:
            if any((directory / marker).exists() for marker in PROJECT_MARKERS):
                project = directory
                break
            directory = directory.parent
        selected.add(project or source)
    return sorted(root for root in selected if not any(parent in selected for parent in root.parents))


def git(cwd: Path, *args: str) -> bytes:
    result = subprocess.run(['git', '-c', f'core.hooksPath={os.devnull}', '-C', str(cwd), *args],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
    if result.returncode:
        raise CollaborationError('无法准备独立开发目录，请检查项目 Git 状态。')
    return result.stdout


def checked_path(root: Path, name: str) -> Path:
    target = root / file_path(name)
    current = root
    for part in target.relative_to(root).parts:
        current = current / part
        if current.is_symlink():
            raise CollaborationError(f'开发文件包含符号链接，未自动合入：{name}')
    if target.exists() and not target.is_file():
        raise CollaborationError(f'开发文件不是普通文件，未自动合入：{name}')
    return target


def fingerprint(path: Path) -> dict | None:
    if not path.exists():
        return None
    if not path.is_file() or path.is_symlink():
        raise CollaborationError('文件类型已变化，未自动合入。')
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(block)
    return {'sha256': digest.hexdigest(), 'mode': stat.S_IMODE(path.stat().st_mode)}


def contains_link(root: Path, name: str) -> bool:
    current = root
    for part in Path(name).parts:
        current = current / part
        if current.is_symlink():
            return True
    return False


def local_build_cache(name: str) -> bool:
    return any(part in LOCAL_BUILD_CACHES for part in Path(name).parts[:-1])


def files(root: Path, use_git: bool, *, skip_source_links: bool = False, guard=None) -> list[str]:
    if guard:
        guard.check()
    if use_git:
        names = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').decode('utf-8').split('\0')
        selected = set()
        for name in names:
            if guard:
                guard.check()
            if (name and not local_build_cache(name) and not any(part in RESERVED for part in Path(name).parts)
                    and (not skip_source_links or not contains_link(root, name))):
                selected.add(name)
                if guard and len(selected) > MAX_FILES:
                    raise CollaborationError('开发目录文件过多，请将群聊工作目录缩小到目标项目后重试。')
        return sorted(selected)
    names = []
    for directory, children, entries in os.walk(root, followlinks=False):
        if guard:
            guard.check()
        kept = []
        for name in children:
            if name in IGNORED:
                continue
            candidate = Path(directory) / name
            if candidate.is_symlink():
                if skip_source_links:
                    continue
                raise CollaborationError('开发目录包含符号链接，未自动合入：' + candidate.relative_to(root).as_posix())
            kept.append(name)
        children[:] = kept
        names.extend((Path(directory) / name).relative_to(root).as_posix() for name in entries
                     if name != '.git' and (not skip_source_links or not (Path(directory) / name).is_symlink()))
        if guard and len(names) > MAX_FILES:
            raise CollaborationError('开发目录文件过多，请将群聊工作目录缩小到目标项目后重试。')
    return sorted(names)


def remove_snapshot_links(root: Path) -> None:
    # A Git worktree may reproduce tracked source links. Remove them from the
    # snapshot itself, without following them or changing the source project.
    for directory, children, entries in os.walk(root, followlinks=False):
        kept = []
        for name in children:
            candidate = Path(directory) / name
            if candidate.is_symlink():
                candidate.unlink()
            elif name not in RESERVED:
                kept.append(name)
        children[:] = kept
        for name in entries:
            candidate = Path(directory) / name
            if candidate.is_symlink():
                candidate.unlink()


def reuse_dependencies(source: Path, target: Path) -> None:
    # Mirror package entries, keeping writable build caches local to each task.
    # No dependency installation or writes to the source environment are needed.
    for parent in (source, *source.parents):
        modules = parent / 'node_modules'
        if not modules.is_dir():
            continue
        destination = target / 'node_modules'
        destination.mkdir(exist_ok=True)
        for package in modules.iterdir():
            if package.name.startswith('.') and package.name not in {'.bin', '.pnpm'}:
                continue
            link = destination / package.name
            if (package.name.startswith('@') or package.name == '.bin') and package.is_dir() and not link.is_symlink():
                link.mkdir(exist_ok=True)
                for scoped in package.iterdir():
                    scoped_link = link / scoped.name
                    if not scoped_link.exists() and not scoped_link.is_symlink():
                        scoped_link.symlink_to(scoped.resolve(), target_is_directory=scoped.is_dir())
            elif not link.exists() and not link.is_symlink():
                link.symlink_to(package.resolve(), target_is_directory=package.is_dir())
    environment = source / '.venv'
    if environment.is_dir() and not (target / '.venv').exists():
        (target / '.venv').symlink_to(environment.resolve(), target_is_directory=True)


def prepare(cwd: str, planned_files: list[str] | None = None, *, cancelled=None, progress=None) -> dict:
    source = Path(cwd).resolve(strict=True)
    guard = PreparationGuard(cancelled)
    guard.check()
    scopes = project_roots(source, planned_files) if planned_files else [source]
    names, total_bytes = [], 0
    for scope in scopes:
        guard.check()
        try:
            git(scope, 'rev-parse', '--show-toplevel')
            use_git = True
        except (CollaborationError, FileNotFoundError):
            use_git = False
        for name in files(scope, use_git, skip_source_links=True, guard=guard):
            guard.check()
            origin = checked_path(scope, name)
            if not origin.exists():
                continue
            total_bytes += origin.stat().st_size
            names.append(origin.relative_to(source).as_posix())
            if len(names) > MAX_FILES or total_bytes > MAX_BYTES:
                raise CollaborationError('开发目录超过快照容量限制，请排除大文件或将群聊工作目录缩小到目标项目后重试。')
    # Explicit plan files include accepted dependency artifacts. Git-ignored
    # APKs and other assigned outputs must not silently disappear from later
    # snapshots. Unassigned build outputs and caches stay excluded.
    for name in planned_files or []:
        if name not in names:
            guard.check()
            origin = checked_path(source, name)
            if origin.exists():
                names.append(name)
                total_bytes += origin.stat().st_size
    if len(names) > MAX_FILES or total_bytes > MAX_BYTES:
        raise CollaborationError('开发目录超过快照容量限制，请排除大文件或将群聊工作目录缩小到目标项目后重试。')
    if progress:
        progress({'files': 0, 'totalFiles': len(names), 'bytes': 0, 'totalBytes': total_bytes,
                  'projects': [scope.relative_to(source).as_posix() for scope in scopes]})
    root = Path(tempfile.mkdtemp(prefix='devwisp-team-work-'))
    worktree, repository = root / 'work', None
    try:
        if scopes == [source]:
            try:
                repository = Path(git(source, 'rev-parse', '--show-toplevel').decode().strip())
                git(source, 'rev-parse', '--verify', 'HEAD')
                # A nested project must not check out its parent repository.
                if repository != source:
                    repository = None
            except (CollaborationError, FileNotFoundError):
                repository = None
        if repository is not None:
            git(repository, 'worktree', 'add', '--detach', str(worktree), 'HEAD')
            target = worktree / source.relative_to(repository)
            target.mkdir(parents=True, exist_ok=True)
        else:
            target = worktree
            target.mkdir()
        guard.check()
        if repository is not None:
            remove_snapshot_links(target)
            # Remove deleted source files and HEAD files now hidden behind a
            # source link, so they cannot appear as unrelated worker changes.
            included = set(names)
            for name in files(target, True):
                candidate = checked_path(target, name)
                if name not in included and candidate.exists():
                    candidate.unlink()
        baseline = {}
        copied_bytes, last_progress = 0, 0.0
        for index, name in enumerate(names):
            guard.check()
            origin = checked_path(source, name)
            if not origin.exists():
                continue
            destination = checked_path(target, name)
            destination.parent.mkdir(parents=True, exist_ok=True)
            # Bounded blocks let pause/exit stop preparation between reads.
            with origin.open('rb') as incoming, destination.open('wb') as outgoing:
                while block := incoming.read(1024 * 1024):
                    guard.check()
                    copied_bytes += len(block)
                    if copied_bytes > MAX_BYTES:
                        raise CollaborationError('开发目录超过快照容量限制，请排除大文件后重试。')
                    outgoing.write(block)
            shutil.copystat(origin, destination)
            baseline[name] = fingerprint(destination)
            if not planned_files or name in planned_files:
                base = checked_path(root / 'base', name)
                base.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(destination, base)
            if progress and time.monotonic() - last_progress >= 0.5:
                last_progress = time.monotonic()
                progress({'files': index + 1, 'totalFiles': len(names), 'bytes': copied_bytes, 'totalBytes': total_bytes,
                          'projects': [scope.relative_to(source).as_posix() for scope in scopes]})
        guard.check()
        for scope in scopes:
            dependency_target = target / scope.relative_to(source)
            dependency_target.mkdir(parents=True, exist_ok=True)
            reuse_dependencies(scope, dependency_target)
        context = {'root': str(root), 'cwd': str(target), 'source': str(source),
                   'repository': str(repository) if repository is not None else None}
        (root / 'baseline.json').write_text(json.dumps(baseline), encoding='utf-8')
        return context
    except BaseException:
        cleanup({'root': str(root), 'repository': str(repository) if repository else None})
        raise


def integrate(context: dict, allowed: list[str]) -> list[str]:
    root, source = Path(context['cwd']), Path(context['source'])
    baseline = json.loads((Path(context['root']) / 'baseline.json').read_text(encoding='utf-8'))
    allowed_files = set(allowed)
    # Older snapshots may already contain tool caches in their manifest. Ignore
    # their changes/deletions too, without touching either retained directory.
    baseline = {name: value for name, value in baseline.items()
                if not local_build_cache(name) or name in allowed_files}
    names = (set(files(root, bool(context['repository']))) | set(baseline)
             | {name for name in allowed_files if local_build_cache(name)})
    current = {name: fingerprint(checked_path(root, name)) for name in names
               if checked_path(root, name).exists()}
    changes = sorted(name for name in baseline.keys() | current.keys() if baseline.get(name) != current.get(name))
    outside = set(changes) - allowed_files
    if outside:
        raise IntegrationScopeError(sorted(outside))
    receipt_path = checked_path(Path(context['root']), 'integration.json')
    receipt = json.loads(receipt_path.read_text(encoding='utf-8')) if receipt_path.exists() else {}
    originals, replacements, expected = {}, {}, {}
    accepted = {}
    for name in changes:
        target = checked_path(source, name)
        observed, before, after = fingerprint(target), baseline.get(name), current.get(name)
        if observed == after:
            continue  # Recover an integration accepted before service shutdown.
        previous = receipt.get(name, {})
        if previous.get('worker') == after and previous.get('result') == observed:
            accepted[name] = previous
            continue  # A three-way result may differ from the worker's file.
        replacement = (checked_path(root, name).read_bytes(), after['mode']) if after else None
        if observed != before:
            replacement = merge_text(context, name, before, observed, after)
        expected[name] = observed
        originals[name] = (target.read_bytes(), observed['mode']) if observed else None
        replacements[name] = replacement
        accepted[name] = {'worker': after, 'result': value_fingerprint(replacement)}
    # Persist expected results before writes, so an interrupted successful merge
    # can be acknowledged without applying the same worker patch a second time.
    replace_file(receipt_path, (json.dumps(accepted).encode('utf-8'), 0o600))
    written = []
    try:
        for name, replacement in replacements.items():
            target = checked_path(source, name)
            if fingerprint(target) != expected[name]:
                raise IntegrationConflict([name])
            replace_file(target, replacement)
            written.append(name)
    except BaseException:
        for name in reversed(written):
            target = checked_path(source, name)
            if fingerprint(target) == value_fingerprint(replacements[name]):
                replace_file(target, originals[name])
        raise
    return changes


def value_fingerprint(value: tuple[bytes, int] | None) -> dict | None:
    return {'sha256': hashlib.sha256(value[0]).hexdigest(), 'mode': value[1]} if value else None


def merge_text(context: dict, name: str, before: dict | None,
               observed: dict | None, after: dict | None) -> tuple[bytes, int]:
    base = checked_path(Path(context['root']) / 'base', name)
    if not before or not observed or not after or fingerprint(base) != before:
        raise IntegrationConflict([name])
    if observed['mode'] != before['mode'] and after['mode'] not in {before['mode'], observed['mode']}:
        raise IntegrationConflict([name])
    target = checked_path(Path(context['source']), name)
    worker = checked_path(Path(context['cwd']), name)
    if any(b'\0' in path.read_bytes() for path in (target, base, worker)):
        raise IntegrationConflict([name])
    try:
        result = subprocess.run(['git', '-c', f'core.hooksPath={os.devnull}', 'merge-file', '-p',
                                 str(target), str(base), str(worker)],
                                capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise IntegrationConflict([name]) from error
    if result.returncode:
        raise IntegrationConflict([name])
    mode = observed['mode'] if after['mode'] == before['mode'] else after['mode']
    return result.stdout, mode


def recovery_material(context: dict, previous: dict, allowed: list[str]) -> list[str]:
    """Copy only the previous job's changed files, never dependency/source links."""
    (Path(context['root']) / 'recovery').mkdir(exist_ok=True)
    baseline = json.loads((Path(previous['root']) / 'baseline.json').read_text(encoding='utf-8'))
    recovered = []
    for name in allowed:
        origin = checked_path(Path(previous['cwd']), name)
        after = fingerprint(origin)
        if after == baseline.get(name):
            continue
        if after:
            destination = checked_path(Path(context['root']) / 'recovery', name)
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(origin, destination)
        recovered.append({'file': name, 'deleted': after is None})
    (Path(context['root']) / 'recovery.json').write_text(json.dumps(recovered), encoding='utf-8')
    return [entry['file'] for entry in recovered]


def replace_file(target: Path, value: tuple[bytes, int] | None) -> None:
    if value is None:
        target.unlink(missing_ok=True)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(prefix='.devwisp-merge-', dir=target.parent)
    temporary = Path(name)
    try:
        with os.fdopen(descriptor, 'wb') as output:
            output.write(value[0])
        temporary.chmod(value[1])
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def cleanup(context: dict) -> None:
    root = Path(context['root'])
    if root.parent != Path(tempfile.gettempdir()) or not root.name.startswith('devwisp-team-work-'):
        raise CollaborationError('独立开发目录位置无效，未执行清理。')
    if context.get('repository') and (root / 'work').exists():
        git(Path(context['repository']), 'worktree', 'remove', '--force', str(root / 'work'))
    shutil.rmtree(root, ignore_errors=True)
