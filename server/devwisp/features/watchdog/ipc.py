"""Private, bounded Unix RPC. Both ends verify the peer's OS identity."""
from __future__ import annotations

import asyncio
from contextlib import suppress
import json
import os
from pathlib import Path
import socket
import struct

LIMIT = 4 * 1024 * 1024


class ConflictError(ValueError):
    pass


class RpcError(ValueError):
    def __init__(self, message, status=503):
        super().__init__(message)
        self.status = status


def check_peer(writer: asyncio.StreamWriter) -> None:
    peer = writer.get_extra_info("socket")
    if not hasattr(socket, "SO_PEERCRED"):
        raise PermissionError("Watchdog requires Linux peer credentials")
    _pid, uid, _gid = struct.unpack("3i", peer.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    if uid != os.getuid():
        raise PermissionError("Watchdog peer identity mismatch")


async def rpc(path: Path, request: dict, *, timeout: float = 20) -> dict:
    async with asyncio.timeout(timeout):
        reader, writer = await asyncio.open_unix_connection(str(path), limit=LIMIT)
        try:
            check_peer(writer)
            writer.write(json.dumps(request, ensure_ascii=False).encode() + b"\n")
            await writer.drain()
            response = json.loads(await reader.readline())
            if not isinstance(response, dict):
                raise ValueError("Invalid watchdog response")
            if response.get("error"):
                raise RpcError(response["error"], response.get("status", 503))
            return response
        finally:
            writer.close()
            with suppress(ConnectionError, OSError):
                await writer.wait_closed()


async def serve(path: Path, handler) -> asyncio.AbstractServer:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    # A live socket is never stolen by a second process.
    if path.exists():
        try:
            reader, writer = await asyncio.open_unix_connection(str(path))
        except ConnectionRefusedError:
            path.unlink()
        else:
            writer.close()
            await writer.wait_closed()
            raise RuntimeError("Watchdog socket already in use")

    async def connected(reader, writer):
        try:
            check_peer(writer)
            async with asyncio.timeout(25):
                request = json.loads(await reader.readline())
                if not isinstance(request, dict):
                    raise ValueError("Invalid watchdog request")
                response = await handler(request)
        except ConflictError:
            response = {"error": "值班设置已在其他窗口更新，请重新载入并核对。", "status": 409}
        except PermissionError:
            response = {"error": "本机实例或进程身份不匹配，请核对绑定。", "status": 403}
        except ValueError:
            response = {"error": "值班配置或请求无效，请核对字段和时间阈值。", "status": 422}
        except (TimeoutError, OSError):
            response = {"error": "本机值班连接暂不可用，请稍后重试。", "status": 503}
        except Exception:
            import logging
            logging.getLogger(__name__).exception("Watchdog RPC failed")
            response = {"error": "值班请求未完成，请刷新后重试。"}
        try:
            writer.write(json.dumps(response, ensure_ascii=False).encode() + b"\n")
            await writer.drain()
        except (ConnectionError, OSError):
            pass
        finally:
            writer.close()
            with suppress(ConnectionError, OSError):
                await writer.wait_closed()

    server = await asyncio.start_unix_server(connected, str(path), limit=LIMIT)
    os.chmod(path, 0o600)
    return server
