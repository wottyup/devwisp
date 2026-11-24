"""Tests for local self-signed TLS certificate generation."""
from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from devwisp.tls import ensure_certs


class TlsTests(unittest.TestCase):
    def test_ensure_certs_creates_valid_chain_with_lan_san(self):
        with tempfile.TemporaryDirectory() as tmp:
            old_env = os.environ.get("DEVWISP_CERT_DIR")
            os.environ["DEVWISP_CERT_DIR"] = tmp
            try:
                cert, key, ca = ensure_certs(extra_hosts=["192.168.50.9"], force=True)
                for path in (cert, key, ca):
                    self.assertTrue(path.is_file(), path)
                check = subprocess.run(
                    ["openssl", "x509", "-in", str(cert), "-noout", "-text"],
                    capture_output=True, text=True, check=True,
                )
                self.assertIn("192.168.50.9", check.stdout)
                self.assertIn("127.0.0.1", check.stdout)
                self.assertIn("DNS:localhost", check.stdout)
                verify = subprocess.run(
                    ["openssl", "verify", "-CAfile", str(ca), str(cert)],
                    capture_output=True, text=True,
                )
                self.assertEqual(verify.returncode, 0, verify.stderr)
            finally:
                if old_env is None:
                    os.environ.pop("DEVWISP_CERT_DIR", None)
                else:
                    os.environ["DEVWISP_CERT_DIR"] = old_env


if __name__ == "__main__":
    unittest.main()
