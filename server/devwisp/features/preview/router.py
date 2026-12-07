from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass, replace
from typing import Awaitable, Callable
from urllib.parse import quote, urljoin, urlsplit

import httpx
from fastapi import APIRouter, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, WebSocketException

from .rewrite import resource_url, rewrite_css, rewrite_html, rewrite_javascript
from .service import PreviewError, PreviewService, PreviewSession


@dataclass(frozen=True)
class PreviewPrincipal:
    owner_id: str
    connection_id: str


class CreatePreview(BaseModel):
    address: str = Field(min_length=1, max_length=4096)
    requestId: str = Field(min_length=1, max_length=256)
    connectionId: str = Field(min_length=1, max_length=256)
    targetRevision: str = Field(min_length=1, max_length=256)


_HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"}
_PRIVATE = {"authorization", "cookie", "set-cookie", "referer", "origin", "host", "content-length", "accept-encoding"}
MAX_BODY = 16 * 1024 * 1024


def request_headers(headers, session: PreviewSession) -> dict[str, str]:
    nominated = set(headers.get("connection", "").lower().replace(" ", "").split(","))
    output = {key: value for key, value in headers.items() if key.lower() not in _HOP | _PRIVATE | nominated
              and not key.lower().startswith(("x-forwarded-", "sec-", "proxy-"))}
    output.update({"host": urlsplit(session.origin).netloc, "origin": session.origin, "accept-encoding": "identity"})
    return output


def response_headers(headers) -> dict[str, str]:
    nominated = set(headers.get("connection", "").lower().replace(" ", "").split(","))
    output = {key: value for key, value in headers.items() if key.lower() not in _HOP | nominated | {
        "content-length", "content-encoding", "set-cookie", "access-control-allow-origin", "access-control-allow-credentials",
        "access-control-allow-headers", "access-control-allow-methods", "clear-site-data", "service-worker-allowed", "refresh",
        "strict-transport-security", "alt-svc", "report-to", "nel", "accept-ch", "critical-ch", "origin-trial",
    }}
    # Enforced even in an external tab; preview scripts cannot read app storage.
    sandbox = "sandbox allow-scripts allow-forms"
    output["content-security-policy"] = (output.get("content-security-policy", "") + "; " + sandbox).lstrip("; ")
    output.update({"cache-control": "no-store", "referrer-policy": "no-referrer", "access-control-allow-origin": "null",
                   "x-content-type-options": "nosniff"})
    return output


def content_error(failure: PreviewError, session: PreviewSession | None, request: Request) -> Response:
    if session and 'text/html' in request.headers.get('accept', ''):
        detail = json.dumps({"channel": "devwisp-preview", "sessionId": session.id, "token": session.bridge_token,
                             "type": "error", "code": failure.code}).replace('<', '\\u003c')
        page = '<!doctype html><meta charset="utf-8"><p>预览暂不可用 / Preview unavailable</p><script>parent.postMessage(' + detail + ',"*")</script>'
        return Response(page, status_code=failure.status, media_type='text/html', headers=response_headers({}))
    return JSONResponse({"code": failure.code}, status_code=failure.status, headers={"Cache-Control": "no-store"})


def create_preview_router(service: PreviewService, *, authorize: Callable[[Request], Awaitable[PreviewPrincipal]]) -> APIRouter:
    """S0 supplies the existing bearer authority and mounts this router once.

    Only content routes bypass bearer middleware: their limited capability and
    owner validity are checked here on every request. Never exempt the prefix.
    """
    router = APIRouter(prefix=service.prefix)

    def error(result: PreviewError):
        return JSONResponse({"code": result.code}, status_code=result.status, headers={"Cache-Control": "no-store"})

    @router.post("/sessions")
    async def create(body: CreatePreview, request: Request):
        principal = await authorize(request)
        if principal.connection_id != body.connectionId:
            return error(PreviewError("target-changed", 409))
        try:
            session = await asyncio.to_thread(service.create, owner=principal.owner_id, connection_id=body.connectionId,
                                             target_revision=body.targetRevision, address=body.address, request_id=body.requestId)
            return JSONResponse(session.public(), headers={"Cache-Control": "no-store"})
        except PreviewError as failure:
            return error(failure)

    @router.get("/sessions/{identity}")
    async def status(identity: str, request: Request):
        principal = await authorize(request)
        try:
            session = service.owned(principal.owner_id, identity)
            if session.connection_id != principal.connection_id:
                raise PreviewError("target-changed", 409)
            return JSONResponse(session.public(), headers={"Cache-Control": "no-store"})
        except PreviewError as failure:
            return error(failure)

    @router.delete("/sessions/{identity}")
    async def revoke(identity: str, request: Request):
        principal = await authorize(request)
        try:
            session = service.owned(principal.owner_id, identity)
            if session.connection_id != principal.connection_id:
                raise PreviewError("target-changed", 409)
            service.revoke(principal.owner_id, identity)
            return Response(status_code=204)
        except PreviewError as failure:
            return error(failure)

    @router.api_route("/content/{capability}/{path:path}", methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
    async def content(capability: str, path: str, request: Request):
        session = None
        try:
            session = service.resolve(capability)
            if request.method == "OPTIONS":
                return Response(status_code=204, headers={**response_headers({}), "access-control-allow-methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
                    "access-control-allow-headers": "content-type, x-requested-with", "access-control-max-age": "0"})
            payload = bytearray()
            async for chunk in request.stream():
                payload.extend(chunk)
                if len(payload) > MAX_BODY:
                    raise PreviewError("request-too-large", 413)
            url = session.upstream_origin + "/" + quote(path, safe="/%:@!$&'()*+,;=-._~")
            if request.url.query:
                url += "?" + request.url.query
            async with httpx.AsyncClient(trust_env=False, timeout=15, follow_redirects=False) as client:
                async with client.stream(request.method, url, headers=request_headers(request.headers, session), content=bytes(payload),
                                         extensions={"sni_hostname": urlsplit(session.origin).hostname}) as upstream:
                    headers = response_headers(upstream.headers)
                    if upstream.headers.get("location"):
                        destination = urljoin(session.origin + "/" + path, upstream.headers["location"])
                        rewritten = resource_url(destination, session)
                        if not rewritten.startswith(session.base_path + "/"):
                            raise PreviewError("redirect-outside-session", 502)
                        headers["location"] = rewritten
                    body = bytearray()
                    async for chunk in upstream.aiter_bytes():
                        body.extend(chunk)
                        if len(body) > MAX_BODY:
                            raise PreviewError("response-too-large", 502)
                    mime = upstream.headers.get("content-type", "").split(";")[0].strip().lower()
                    charset = upstream.encoding or "utf-8"
                    transform = rewrite_html if mime == "text/html" else rewrite_javascript if mime in {"application/javascript", "text/javascript"} else rewrite_css if mime == "text/css" else None
                    if transform and request.method != "HEAD":
                        try:
                            current = replace(session, address=session.origin + "/" + quote(path, safe="/%:@!$&'()*+,;=-._~") + ("?" + request.url.query if request.url.query else ""))
                            body = transform(bytes(body).decode(charset), current).encode("utf-8")
                        except (UnicodeError, LookupError):
                            raise PreviewError("unsupported-encoding", 502) from None
                        headers["content-type"] = mime + "; charset=utf-8"
                        headers.pop("etag", None)
                        headers.pop("content-md5", None)
                    return Response(content=bytes(body), status_code=upstream.status_code, headers=headers)
        except PreviewError as failure:
            return content_error(failure, session, request)
        except (httpx.HTTPError, OSError):
            return content_error(PreviewError("upstream-unavailable", 502), session, request)

    @router.websocket("/content/{capability}/{path:path}")
    async def websocket(capability: str, path: str, socket: WebSocket):
        tasks: list[asyncio.Task] = []
        try:
            session = service.resolve(capability)
            if socket.headers.get("origin") not in {None, "null"}:
                raise PreviewError("origin-not-allowed", 403)
            scheme = "wss" if session.upstream_origin.startswith("https:") else "ws"
            url = scheme + session.upstream_origin[session.upstream_origin.index(":"):]+ "/" + quote(path, safe="/%:@!$&'()*+,;=-._~")
            if socket.url.query: url += "?" + socket.url.query
            protocols = [value.strip() for value in socket.headers.get("sec-websocket-protocol", "").split(",") if value.strip()][:10]
            async with connect(url, origin=session.origin, subprotocols=protocols or None, open_timeout=10,
                               max_size=MAX_BODY, proxy=None, **({"server_hostname": urlsplit(session.origin).hostname} if scheme == "wss" else {})) as upstream:
                await socket.accept(subprotocol=upstream.subprotocol)

                async def to_upstream():
                    while True:
                        message = await socket.receive()
                        if message["type"] == "websocket.disconnect": return
                        data = message.get("text") if message.get("text") is not None else message.get("bytes")
                        if data is not None:
                            if len(data.encode("utf-8") if isinstance(data, str) else data) > MAX_BODY:
                                raise PreviewError("request-too-large", 413)
                            await upstream.send(data)

                async def to_browser():
                    async for data in upstream:
                        if isinstance(data, bytes): await socket.send_bytes(data)
                        else: await socket.send_text(data)

                async def expires():
                    while True:
                        await asyncio.sleep(min(1, max(0.01, session.expires_at - service.now())))
                        service.resolve(capability)

                tasks = [asyncio.create_task(to_upstream()), asyncio.create_task(to_browser()), asyncio.create_task(expires())]
                finished, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in finished: task.result()
                await socket.close(code=1000)
        except PreviewError:
            await socket.close(code=1008)
        except (WebSocketDisconnect, ConnectionClosed, RuntimeError):
            pass
        except (OSError, TimeoutError, WebSocketException):
            await socket.close(code=1013)
        finally:
            for task in tasks: task.cancel()
            if tasks: await asyncio.gather(*tasks, return_exceptions=True)

    return router
