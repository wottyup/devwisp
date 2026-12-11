from __future__ import annotations

import argparse
import os
from pathlib import Path

import uvicorn

from .app import create_app, resolve_default_workspace
from .tls import ensure_certs, install_tls_ca_route


def parse_arguments() -> argparse.Namespace:
    project_root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description="Run the local DevWisp web engine")
    parser.add_argument("--host", default="127.0.0.1", help="Bind address; defaults to loopback only")
    parser.add_argument("--port", type=int, default=18766)
    parser.add_argument("--tls", action="store_true",
                        help="Serve HTTPS with a locally generated self-signed CA (LAN-friendly)")
    configured_workspace = Path(os.environ["DEVWISP_WORKSPACE"]) if os.environ.get("DEVWISP_WORKSPACE") else None
    parser.add_argument(
        "--workspace",
        type=Path,
        default=resolve_default_workspace(project_root, configured=configured_workspace),
    )
    parser.add_argument("--code-command", default=os.environ.get("DEVWISP_COMMAND", "codex"))
    return parser.parse_args()


def main() -> None:
    arguments = parse_arguments()
    loopback = "[::1]" if ":" in arguments.host else "127.0.0.1"
    tls_enabled = arguments.tls or os.environ.get("DEVWISP_TLS") == "1"
    ssl_options = {}
    if tls_enabled:
        cert, key, _ca = ensure_certs()
        ssl_options = {"ssl_certfile": str(cert), "ssl_keyfile": str(key)}
        scheme = "https" if ssl_options else "http"
        print(f"DevWisp 已启用自签 HTTPS：{scheme}://{arguments.host}:{arguments.port}")
        print(f"设备信任 CA（一次性）：{scheme}://{arguments.host}:{arguments.port}/api/v1/ca.pem")
    config = uvicorn.Config(app=None, host=arguments.host, port=arguments.port,
                            log_level="info", **ssl_options)
    # App construction recovers interrupted turns in the shared databases.
    # Reserve the listener first so a duplicate process cannot stop live turns
    # before discovering that another backend already owns this port.
    listener = config.bind_socket()
    try:
        # bind_socket enables SO_REUSEADDR; listen now also excludes another
        # process that is still starting, before either can recover live turns.
        listener.listen(config.backlog)
        app = create_app(arguments.workspace, arguments.code_command,
                         native_gateway_url=f"http://{loopback}:{arguments.port}")
        if tls_enabled:
            install_tls_ca_route(app)
        config.app = app
        uvicorn.Server(config).run(sockets=[listener])
    finally:
        listener.close()


if __name__ == "__main__":
    main()
