"""Remove the CLI's inherited environment before launching the web MCP server."""
from __future__ import annotations

import os
import sys
from pathlib import Path


def main() -> None:
    port = os.environ.get('DEVWISP_WEB_BROKER_PORT', '')
    capability = os.environ.get('DEVWISP_WEB_CAPABILITY', '')
    if not port.isdecimal() or not 1 <= int(port) <= 65535 or not 32 <= len(capability) <= 128:
        raise SystemExit(1)
    env = {'DEVWISP_WEB_BROKER_PORT': port, 'DEVWISP_WEB_CAPABILITY': capability,
           'PYTHONIOENCODING': 'utf-8'}
    if os.environ.get('DEVWISP_WEB_REQUIRE_READY') == '1':
        env['DEVWISP_WEB_REQUIRE_READY'] = '1'
    if os.name == 'nt' and os.environ.get('SystemRoot'):
        env['SystemRoot'] = os.environ['SystemRoot']
    server = Path(__file__).with_name('web_tools_mcp_stdio.py').resolve()
    os.execve(sys.executable, [sys.executable, '-I', '-S', str(server)], env)


if __name__ == '__main__':
    main()
