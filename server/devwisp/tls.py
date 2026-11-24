"""Optional local HTTPS for DevWisp (self-signed CA, LAN-friendly).

No domain or public server is needed: a private CA issues a server
certificate for localhost and the machine's LAN IPs. Devices that trust
the CA once can then use the microphone in the web UI over HTTPS.

Usage:
    DEVWISP_TLS=1 python -m devwisp.main --host 0.0.0.0
    # or
    python -m devwisp.main --host 0.0.0.0 --tls

Certificates live under the DevWisp state directory (certs/). Download
the CA on a phone at: https://<lan-ip>:<port>/api/v1/ca.pem
"""
from __future__ import annotations

import logging
import os
import socket
import subprocess
import tempfile
from pathlib import Path

from fastapi import APIRouter

logger = logging.getLogger(__name__)

CA_CN = "DevWisp Local CA"
SERVER_CN = "DevWisp"
CA_DAYS = 3650
SERVER_DAYS = 825


def cert_dir() -> Path:
    configured = os.environ.get("DEVWISP_CERT_DIR")
    if configured:
        return Path(configured).expanduser()
    if os.name == "nt":
        local_app_data = os.environ.get("LOCALAPPDATA")
        base = Path(local_app_data) / "DevWisp" if local_app_data else Path.home() / ".devwisp"
    else:
        base = Path.home() / ".devwisp"
    return base / "certs"


def _is_private_ipv4(ip: str) -> bool:
    try:
        octets = ip.split(".")
        if len(octets) != 4:
            return False
        return (
            ip.startswith("10.")
            or ip.startswith("192.168.")
            or (ip.startswith("172.") and 16 <= int(octets[1]) <= 31)
        )
    except ValueError:
        return False


def private_ipv4_addresses() -> list[str]:
    """Discover this machine's LAN IPv4 addresses for certificate SANs."""
    addresses: list[str] = []
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if ip not in addresses and _is_private_ipv4(ip):
                addresses.append(ip)
    except OSError:
        pass
    if not addresses and os.name != "nt":
        # Fallback for containers/hosts where gethostname() only yields loopback.
        try:
            result = subprocess.run(["ip", "-4", "addr", "show"], capture_output=True, text=True)
            if result.returncode == 0:
                for line in result.stdout.splitlines():
                    line = line.strip()
                    if line.startswith("inet "):
                        ip = line.split()[1].split("/")[0]
                        if ip not in addresses and _is_private_ipv4(ip):
                            addresses.append(ip)
        except OSError:
            pass
    return addresses


def _openssl_candidates() -> list[str]:
    candidates = [os.environ.get("DEVWISP_OPENSSL") or "openssl"]
    if os.name == "nt":
        program_files = os.environ.get("ProgramFiles", r"C:\Program Files")
        candidates.append(str(Path(program_files) / "Git" / "usr" / "bin" / "openssl.exe"))
        candidates.append(str(Path(program_files) / "OpenSSL-Win64" / "bin" / "openssl.exe"))
    return candidates


def _run(args: list[str]) -> None:
    last_error: Exception | None = None
    for openssl in _openssl_candidates():
        try:
            result = subprocess.run([openssl, *args[1:]], capture_output=True, text=True)
        except OSError as exc:
            last_error = exc
            continue
        if result.returncode == 0:
            return
        last_error = RuntimeError(f"openssl failed: {openssl} {' '.join(args[1:])}\n{result.stderr}")
    raise last_error or RuntimeError("openssl not found")


def ensure_certs(extra_hosts: list[str] | None = None, force: bool = False) -> tuple[Path, Path, Path]:
    """Generate (or reuse) CA + server certificate. Returns (cert, key, ca)."""
    directory = cert_dir()
    directory.mkdir(parents=True, exist_ok=True)
    ca_key = directory / "ca.key"
    ca_cert = directory / "ca.crt"
    server_key = directory / "server.key"
    server_cert = directory / "server.crt"
    marker = directory / "san.txt"

    env_hosts = [host.strip() for host in os.environ.get("DEVWISP_LAN_IPS", "").split(",") if host.strip()]
    hosts = sorted(set(["127.0.0.1", "localhost", *(extra_hosts or []), *env_hosts, *private_ipv4_addresses()]))
    if not force and server_cert.is_file() and ca_cert.is_file() and marker.is_file():
        existing = marker.read_text(encoding="utf-8").splitlines()
        if all(host in existing for host in hosts):
            return server_cert, server_key, ca_cert

    if not (ca_key.is_file() and ca_cert.is_file()):
        _run(["openssl", "genrsa", "-out", str(ca_key), "2048"])
        _run(["openssl", "req", "-x509", "-new", "-key", str(ca_key), "-sha256",
              "-days", str(CA_DAYS), "-subj", f"/CN={CA_CN}", "-out", str(ca_cert)])
    _run(["openssl", "genrsa", "-out", str(server_key), "2048"])
    with tempfile.NamedTemporaryFile("w", suffix=".csr", delete=False) as csr:
        csr_path = Path(csr.name)
        csr.write("")
    try:
        _run(["openssl", "req", "-new", "-key", str(server_key), "-subj", f"/CN={SERVER_CN}",
              "-out", str(csr_path)])
        with tempfile.NamedTemporaryFile("w", suffix=".ext", delete=False) as ext:
            ext_path = Path(ext.name)
            ext.write("subjectAltName=" + ",".join(f"{'DNS' if host == 'localhost' else 'IP'}:{host}" for host in hosts))
        try:
            _run(["openssl", "x509", "-req", "-in", str(csr_path), "-CA", str(ca_cert),
                  "-CAkey", str(ca_key), "-CAcreateserial", "-out", str(server_cert),
                  "-days", str(SERVER_DAYS), "-sha256", "-extfile", str(ext_path)])
        finally:
            ext_path.unlink(missing_ok=True)
    finally:
        csr_path.unlink(missing_ok=True)
    marker.write_text("\n".join(hosts), encoding="utf-8")
    logger.info("DevWisp TLS certificates ready in %s (CA: %s)", directory, ca_cert)
    return server_cert, server_key, ca_cert


def install_tls_ca_route(app) -> None:
    """Serve the CA certificate for one-time trust on phones/computers."""
    router = APIRouter(prefix="/api/v1", tags=["tls"])

    @router.get("/ca.pem")
    async def download_ca():
        from fastapi.responses import FileResponse

        ca = cert_dir() / "ca.crt"
        if not ca.is_file():
            from fastapi import HTTPException

            raise HTTPException(404, "TLS 未启用")
        return FileResponse(ca, media_type="application/x-pem-file", filename="devwisp-ca.crt")

    app.include_router(router)
