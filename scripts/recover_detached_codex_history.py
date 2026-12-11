#!/usr/bin/env python3
"""Preserve detached Linux Codex rollout files until their writer closes them.

The original Codex process continues writing the unlinked inode.  Mirror only
complete records to its existing pathname, after verifying the entire existing
file is an exact prefix.  Stop on concurrent writers or divergent history.
"""
from __future__ import annotations

import argparse
import os
import stat
import time
from pathlib import Path


CHUNK_SIZE = 1024 * 1024


def complete_offset(fd: int, size: int, minimum: int = 0) -> int:
    position = size
    while position > minimum:
        start = max(minimum, position - CHUNK_SIZE)
        data = os.pread(fd, position - start, start)
        if len(data) != position - start:
            raise OSError('The live history changed while reading it')
        last = data.rfind(b'\n')
        if last >= 0:
            return start + last + 1
        position = start
    return minimum


def compare_prefix(source: int, destination: int, size: int) -> bool:
    offset = 0
    while offset < size:
        length = min(CHUNK_SIZE, size - offset)
        expected = os.pread(source, length, offset)
        actual = os.pread(destination, length, offset)
        if len(expected) != length or expected != actual:
            return False
        offset += length
    return True


def other_writer_open(target: os.stat_result) -> bool:
    """Detect other accessible writers; fail closed when their FDs cannot be inspected."""
    own_pid, owner = os.getpid(), os.geteuid()
    for process in Path('/proc').iterdir():
        if not process.name.isdecimal() or int(process.name) == own_pid:
            continue
        try:
            if process.stat().st_uid != owner and owner != 0:
                continue
            descriptors = list((process / 'fd').iterdir())
        except FileNotFoundError:
            continue
        except PermissionError as error:
            raise RuntimeError('Cannot safely inspect history writers') from error
        for descriptor in descriptors:
            try:
                current = descriptor.stat()
                if (current.st_dev, current.st_ino) != (target.st_dev, target.st_ino):
                    continue
                fields = (process / 'fdinfo' / descriptor.name).read_text().splitlines()
                flags_line = next(line for line in fields if line.startswith('flags:'))
                flags = int(flags_line.split()[1], 8)
                if flags & os.O_ACCMODE in (os.O_WRONLY, os.O_RDWR):
                    return True
            except FileNotFoundError:
                continue
            except (PermissionError, StopIteration, ValueError) as error:
                raise RuntimeError('Cannot safely inspect a history writer') from error
    return False


class DetachedRollout:
    def __init__(self, process_id: int, descriptor: int, sessions: Path):
        self.link = Path('/proc') / str(process_id) / 'fd' / str(descriptor)
        name = os.readlink(self.link)
        if not name.endswith(' (deleted)'):
            raise ValueError('The requested file is not a detached rollout')
        self.target = Path(name[:-10])
        if not self.target.is_absolute() or not self.target.resolve().is_relative_to(sessions.resolve()) or self.target.suffix != '.jsonl':
            raise ValueError('The detached file is not a Codex session rollout')
        self.source = os.open(self.link, os.O_RDONLY | os.O_CLOEXEC)
        self.source_stat = os.fstat(self.source)
        self.target_identity: tuple[int, int] | None = None
        self.verified_size: int | None = None
        self.verified_mtime: int | None = None
        if self.source_stat.st_nlink != 0 or not stat.S_ISREG(self.source_stat.st_mode):
            self.close()
            raise ValueError('The live rollout is no longer detached')

    def writer_has_source(self) -> bool:
        try:
            info = self.link.stat()
            return (info.st_dev, info.st_ino) == (self.source_stat.st_dev, self.source_stat.st_ino)
        except FileNotFoundError:
            return False

    def sync(self) -> int:
        destination = os.open(self.target, os.O_RDWR | os.O_APPEND | os.O_CLOEXEC | os.O_NOFOLLOW)
        try:
            current = os.fstat(destination)
            identity = (current.st_dev, current.st_ino)
            if not stat.S_ISREG(current.st_mode) or (self.target_identity is not None and identity != self.target_identity):
                raise RuntimeError('The destination history file was replaced')
            source_size = os.fstat(self.source).st_size
            if current.st_size > source_size:
                raise RuntimeError('The destination is longer than the live history')
            if (self.target_identity == identity and self.verified_size == current.st_size
                    and self.verified_mtime == current.st_mtime_ns and current.st_size == source_size):
                return 0
            if other_writer_open(current):
                raise RuntimeError('Another process is writing the destination history')
            if (self.verified_size != current.st_size or self.verified_mtime != current.st_mtime_ns
                    or self.target_identity is None):
                if not compare_prefix(self.source, destination, current.st_size):
                    raise RuntimeError('The destination and live history have diverged')
            end = complete_offset(self.source, source_size, current.st_size)
            offset = current.st_size
            while offset < end:
                data = os.pread(self.source, min(CHUNK_SIZE, end - offset), offset)
                if not data:
                    raise OSError('The live history ended during recovery')
                written = os.write(destination, data)
                if written <= 0:
                    raise OSError('Could not append the recovered history')
                offset += written
            if offset != current.st_size:
                os.fsync(destination)
            final = os.fstat(destination)
            if final.st_size != offset:
                raise RuntimeError('The destination changed during recovery')
            self.target_identity = identity
            self.verified_size, self.verified_mtime = final.st_size, final.st_mtime_ns
            return offset - current.st_size
        finally:
            os.close(destination)

    def close(self) -> None:
        if self.source >= 0:
            os.close(self.source)
            self.source = -1


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pid', required=True, type=int)
    parser.add_argument('--fd', required=True, type=int, action='append')
    parser.add_argument('--interval', type=float, default=1.0)
    parser.add_argument('--sessions', type=Path, default=Path.home() / '.codex' / 'sessions')
    args = parser.parse_args()
    if args.pid <= 0 or args.interval < 0.1:
        parser.error('Invalid PID or interval')
    histories: list[DetachedRollout] = []
    try:
        for descriptor in args.fd:
            histories.append(DetachedRollout(args.pid, descriptor, args.sessions))
        while histories:
            for history in histories[:]:
                count = history.sync()
                if count:
                    print(f'Recovered {count} bytes for {history.target.name}', flush=True)
                if not history.writer_has_source():
                    history.close()
                    histories.remove(history)
            if histories:
                time.sleep(args.interval)
    finally:
        for history in histories:
            history.close()


if __name__ == '__main__':
    main()
