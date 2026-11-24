#!/usr/bin/env bash
# Start DevWisp with the LAN-friendly self-signed HTTPS mode.
# Usage: ./scripts/start-devwisp-tls.sh [--host 0.0.0.0] [--port 18766]
set -euo pipefail
cd "$(dirname "$0")/.."
export DEVWISP_TLS=1
if [[ -n "${DEVWISP_LAN_IPS:-}" ]]; then
  export DEVWISP_LAN_IPS
fi
if [[ -n "${DEVWISP_HOME:-}" ]]; then
  export DEVWISP_HOME
fi
exec pnpm --filter devwisp start "$@"
