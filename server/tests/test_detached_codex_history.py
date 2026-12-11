from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from scripts.recover_detached_codex_history import DetachedRollout


@unittest.skipUnless(sys.platform.startswith('linux'), 'Linux procfs recovery')
class DetachedCodexHistoryTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.path = self.root / 'rollout-example.jsonl'
        self.first = b'{"type":"start"}\n'
        self.path.write_bytes(self.first)
        self.writer = os.open(self.path, os.O_RDWR | os.O_APPEND)
        self.addCleanup(os.close, self.writer)
        self.path.unlink()
        self.path.write_bytes(self.first)
        self.recovery = DetachedRollout(os.getpid(), self.writer, self.root)
        self.addCleanup(self.recovery.close)

    def test_recovers_complete_records_and_follows_the_original_writer(self):
        os.write(self.writer, b'{"type":"completed"}\n')
        self.assertGreater(self.recovery.sync(), 0)
        self.assertEqual(self.path.read_bytes(), self.first + b'{"type":"completed"}\n')
        os.write(self.writer, b'{"type":"incomplete"')
        self.assertEqual(self.recovery.sync(), 0)
        os.write(self.writer, b'}\n')
        self.assertGreater(self.recovery.sync(), 0)
        self.assertEqual(self.path.read_bytes(), self.first + b'{"type":"completed"}\n{"type":"incomplete"}\n')
        self.assertTrue(self.recovery.writer_has_source())

    def test_divergent_history_is_never_overwritten(self):
        os.write(self.writer, b'{"type":"live"}\n')
        self.path.write_bytes(b'{"type":"other"}\n')
        with self.assertRaisesRegex(RuntimeError, 'diverged'):
            self.recovery.sync()
        self.assertEqual(self.path.read_bytes(), b'{"type":"other"}\n')

    def test_replaced_destination_is_rejected_after_initial_sync(self):
        self.recovery.sync()
        replacement = self.root / 'replacement'
        replacement.write_bytes(self.first)
        os.replace(replacement, self.path)
        with self.assertRaisesRegex(RuntimeError, 'replaced'):
            self.recovery.sync()

    def test_refuses_to_append_while_another_process_has_destination_open_for_writing(self):
        os.write(self.writer, b'{"type":"live"}\n')
        process = subprocess.Popen(
            [sys.executable, '-u', '-c', 'import sys,time; f=open(sys.argv[1], "ab"); print("ready", flush=True); time.sleep(60)', str(self.path)],
            stdout=subprocess.PIPE, text=True,
        )
        try:
            self.assertEqual(process.stdout.readline().strip(), 'ready')
            with self.assertRaisesRegex(RuntimeError, 'Another process'):
                self.recovery.sync()
            self.assertEqual(self.path.read_bytes(), self.first)
        finally:
            process.terminate()
            process.wait(timeout=5)
            process.stdout.close()

    def test_bridge_recovers_later_appends_then_exits_when_writer_closes(self):
        path = self.root / 'rollout-follow.jsonl'
        path.write_bytes(self.first)
        code = ('import os,sys; fd=os.open(sys.argv[1], os.O_WRONLY|os.O_APPEND); '
                'print(fd, flush=True); sys.stdin.readline(); os.write(fd, b"{\\"type\\":\\"new\\"}\\n"); '
                'print("written", flush=True); sys.stdin.readline(); os.close(fd)')
        writer = subprocess.Popen([sys.executable, '-u', '-c', code, str(path)],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        bridge = None
        try:
            descriptor = int(writer.stdout.readline())
            path.unlink()
            path.write_bytes(self.first)
            script = Path(__file__).resolve().parents[2] / 'scripts/recover_detached_codex_history.py'
            bridge = subprocess.Popen([sys.executable, str(script), '--pid', str(writer.pid), '--fd', str(descriptor),
                                       '--sessions', str(self.root), '--interval', '0.1'],
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            writer.stdin.write('write\n'); writer.stdin.flush()
            self.assertEqual(writer.stdout.readline().strip(), 'written')
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline and path.read_bytes() != self.first + b'{"type":"new"}\n':
                time.sleep(0.02)
            self.assertEqual(path.read_bytes(), self.first + b'{"type":"new"}\n')
            writer.stdin.write('close\n'); writer.stdin.flush()
            self.assertEqual(writer.wait(timeout=5), 0)
            self.assertEqual(bridge.wait(timeout=5), 0, bridge.stderr.read())
        finally:
            for process in (bridge, writer):
                if process and process.poll() is None:
                    process.terminate()
                    process.wait(timeout=5)
                if process:
                    for stream in (process.stdin, process.stdout, process.stderr):
                        if stream:
                            stream.close()


if __name__ == '__main__':
    unittest.main()
