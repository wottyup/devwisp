"""Isolated authenticated host for E1 browser QA, never imported by the product."""
from __future__ import annotations

import json
import os
import socket
import sys
import time
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from devwisp.features.preview import PreviewPrincipal, PreviewService, create_preview_router

app = FastAPI()
service = PreviewService(owner_active=lambda owner: owner == 'qa-owner')


async def authorize(request: Request):
    if request.headers.get('authorization') != 'Bearer qa-only': raise HTTPException(401)
    return PreviewPrincipal('qa-owner', 'connection-a')


app.include_router(create_preview_router(service, authorize=authorize))


if os.environ.get('DEVWISP_PREVIEW_DIAGNOSTICS') == '1':
    @app.websocket('/__s4_diagnostics__/echo')
    async def echo(socket: WebSocket):
        await socket.accept(subprotocol='vite-hmr')
        try:
            while True:
                await socket.send_text(await socket.receive_text())
        except WebSocketDisconnect:
            pass


class TraceWebSockets:
    def __init__(self, app): self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'websocket':
            return await self.app(scope, receive, send)
        headers = dict(scope['headers'])
        def log(kind, **detail):
            print(json.dumps({'s4Trace': kind, 'at': int(time.time() * 1000), **detail}), flush=True)
        log('websocket-request', path=scope['path'], origin=headers.get(b'origin', b'').decode(), protocol=headers.get(b'sec-websocket-protocol', b'').decode())
        async def traced_send(message):
            if message['type'] in {'websocket.accept', 'websocket.close'}:
                log(message['type'], subprotocol=message.get('subprotocol'), code=message.get('code'))
            await send(message)
        await self.app(scope, receive, traced_send)


assets = Path(sys.argv[1])
app.mount('/assets', StaticFiles(directory=assets / 'assets'), name='qa-assets')


@app.get('/')
def index(): return FileResponse(assets / 'index.html')


listener = socket.socket()
listener.bind(('127.0.0.1', 0))
print(json.dumps({'port': listener.getsockname()[1]}), flush=True)
server = uvicorn.Server(uvicorn.Config(TraceWebSockets(app), log_level='error', lifespan='off'))
try: server.run(sockets=[listener])
finally: listener.close()
