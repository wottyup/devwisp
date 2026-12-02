from __future__ import annotations

import asyncio
import json

async def request(app, method, path, body=None, authorized=True):
    path, _, query = path.partition('?')
    messages = []
    delivered = False
    payload = json.dumps(body).encode() if body is not None else b''

    async def receive():
        nonlocal delivered
        if not delivered:
            delivered = True
            return {'type': 'http.request', 'body': payload, 'more_body': False}
        await asyncio.Event().wait()

    async def send(message):
        messages.append(message)

    headers = [(b'content-type', b'application/json')]
    if authorized:
        headers.append((b'authorization', b'Bearer fixture-token'))
    scope = {'type': 'http', 'asgi': {'version': '3.0', 'spec_version': '2.3'}, 'http_version': '1.1',
             'method': method, 'scheme': 'http', 'path': path, 'raw_path': path.encode(), 'query_string': query.encode(),
             'root_path': '', 'headers': headers, 'client': ('127.0.0.1', 1234), 'server': ('test', 80)}
    await app(scope, receive, send)
    start = next(message for message in messages if message['type'] == 'http.response.start')
    raw = b''.join(message.get('body', b'') for message in messages if message['type'] == 'http.response.body')
    return start['status'], json.loads(raw) if raw else None
