from __future__ import annotations

import importlib.util
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


spec = importlib.util.spec_from_file_location('idle_activation', Path(__file__).resolve().parents[2] / 'scripts/restart-devwisp-when-idle.py')
activation = importlib.util.module_from_spec(spec)
spec.loader.exec_module(activation)


class IdleActivationTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.report = Path(self.directory.name) / 'verification.json'
        self.report.write_text(json.dumps({'tests': {'passed': True}}))
        self.argv = ['activate', '--unit', 'fixture.service', '--expected-pid', '41',
                     '--expected-version', '0.147.24-dev.1', '--wait-seconds', '1',
                     '--report-path', str(self.report)]

    def test_active_turns_prevent_restart_and_leave_a_durable_wait_result(self):
        with patch('sys.argv', self.argv), patch.object(activation, 'service_pid', return_value=41), \
                patch.object(activation, 'active_turns', return_value=['active']), \
                patch.object(activation.time, 'monotonic', side_effect=[0, 0, 2]), \
                patch.object(activation.time, 'sleep'), patch.object(activation.subprocess, 'run') as run:
            with self.assertRaises(TimeoutError):
                activation.main()
        run.assert_not_called()
        data = json.loads(self.report.read_text())
        self.assertEqual(data['activation']['status'], 'waiting_timeout')
        self.assertEqual(data['activation']['activeTurnCount'], 1)
        self.assertTrue(data['tests']['passed'])

    def test_idle_update_is_marked_active_only_after_health_and_version_match(self):
        class Response(io.BytesIO):
            status = 200

        def response(url, **kwargs):
            payload = {'status': 'ready'} if url.endswith('/health') else {'info': {'version': '0.147.24-dev.1'}}
            return Response(json.dumps(payload).encode())

        with patch('sys.argv', self.argv), patch.object(activation, 'service_pid', side_effect=[41, 41, 42]), \
                patch.object(activation, 'active_turns', return_value=[]), \
                patch.object(activation.time, 'sleep'), patch.object(activation.subprocess, 'run') as run, \
                patch.object(activation.urllib.request, 'urlopen', side_effect=response):
            activation.main()
        self.assertEqual(run.call_args.args[0], ['systemctl', 'restart', 'fixture.service'])
        result = json.loads(self.report.read_text())['activation']
        self.assertEqual(result['status'], 'activated')
        self.assertEqual(result['actualPid'], 42)
        self.assertTrue(result['healthVerifiedAfterRestart'])

    def test_a_different_running_service_is_never_replaced(self):
        with patch('sys.argv', self.argv), patch.object(activation, 'service_pid', return_value=99), \
                patch.object(activation.subprocess, 'run') as run:
            activation.main()
        run.assert_not_called()
        self.assertEqual(json.loads(self.report.read_text())['activation']['status'], 'service_changed')

    def test_failed_restart_is_reported_without_claiming_activation(self):
        with patch('sys.argv', self.argv), patch.object(activation, 'service_pid', return_value=41), \
                patch.object(activation, 'active_turns', return_value=[]), \
                patch.object(activation.time, 'sleep'), patch.object(activation.subprocess, 'run',
                side_effect=subprocess.CalledProcessError(1, ['systemctl', 'restart', 'fixture.service'])), \
                patch.object(activation.urllib.request, 'urlopen') as health:
            with self.assertRaises(subprocess.CalledProcessError):
                activation.main()
        health.assert_not_called()
        data = json.loads(self.report.read_text())
        self.assertEqual(data['activation']['status'], 'restart_failed')
        self.assertTrue(data['tests']['passed'])
