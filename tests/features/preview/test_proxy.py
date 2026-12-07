from __future__ import annotations

import asyncio
import concurrent.futures
import socket
import threading
import time
import unittest
from unittest.mock import patch

import httpx
import uvicorn
from fastapi import FastAPI, HTTPException, Request, WebSocket
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from devwisp.features.preview import PreviewError, PreviewPrincipal, PreviewService, create_preview_router
from devwisp.features.preview.rewrite import rewrite_html, rewrite_javascript, rewrite_css


class ProxyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.upstream = FastAPI()
        cls.received = []

        @cls.upstream.get("/")
        def index():
            return HTMLResponse('<!doctype html><html><head><link href="/app.css"><script type="module" src="/main.js"></script></head><body><img src=/logo.svg><a href="/nested/?a=1&amp;b=2">next</a></body></html>', headers={"set-cookie": "private=secret; Path=/", "content-security-policy": "img-src *"})

        @cls.upstream.get("/main.js")
        def script(): return Response('import value from "/dependency.js"; window.fixtureReady = value;', media_type="application/javascript")

        @cls.upstream.get("/app.css")
        def css(): return Response('body{background:url("/logo.svg")}', media_type="text/css")

        @cls.upstream.get("/logo.svg")
        def image(): return Response('<svg xmlns="http://www.w3.org/2000/svg"/>', media_type="image/svg+xml")

        @cls.upstream.api_route("/echo", methods=["GET", "POST"])
        async def echo(request: Request):
            body = await request.body()
            cls.received.append({"query": request.url.query, "headers": dict(request.headers), "body": body})
            return Response(body or b"echo", headers={"set-cookie": "should-not-escape=1;Path=/"})

        @cls.upstream.get("/redirect")
        def redirect(): return RedirectResponse('/nested/?a=1')

        @cls.upstream.get("/external")
        def external(): return RedirectResponse('http://169.254.169.254/credentials')

        @cls.upstream.websocket("/hmr")
        async def hmr(socket: WebSocket):
            await socket.accept(subprotocol='vite-hmr')
            cls.received.append({"wsHeaders": dict(socket.headers), "wsQuery": socket.url.query})
            try:
                while True:
                    message = await socket.receive()
                    if message['type'] == 'websocket.disconnect': return
                    if message.get('text') is not None: await socket.send_text(message['text'])
                    else: await socket.send_bytes(message['bytes'])
            except Exception: pass

        cls.listener = socket.socket()
        cls.listener.bind(('127.0.0.1', 0))
        cls.port = cls.listener.getsockname()[1]
        cls.server = uvicorn.Server(uvicorn.Config(cls.upstream, log_level='error', lifespan='off'))
        cls.worker = threading.Thread(target=lambda: cls.server.run(sockets=[cls.listener]), daemon=True)
        cls.worker.start()
        for _ in range(200):
            if cls.server.started: break
            time.sleep(.01)
        if not cls.server.started: raise RuntimeError('Fixture server failed')

    @classmethod
    def tearDownClass(cls):
        cls.server.should_exit = True
        cls.worker.join(timeout=5)
        cls.listener.close()
        if cls.worker.is_alive(): raise RuntimeError('Fixture server did not stop')

    def setUp(self):
        self.active = {'owner-a', 'owner-b'}
        self.clock = time.time()
        self.service = PreviewService(owner_active=lambda owner: owner in self.active, now=lambda: self.clock, ttl=30)
        app = FastAPI()
        async def authorize(request):
            token = request.headers.get('authorization')
            if token not in {'Bearer owner-a', 'Bearer owner-b'}: raise HTTPException(401)
            return PreviewPrincipal(token.removeprefix('Bearer '), 'connection-a')
        app.include_router(create_preview_router(self.service, authorize=authorize))
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.body = {'address': f'http://localhost:{self.port}/', 'requestId': 'request-a', 'connectionId': 'connection-a', 'targetRevision': '1'}
        self.headers = {'Authorization': 'Bearer owner-a'}

    def create(self):
        response = self.client.post('/api/v1/preview/sessions', json=self.body, headers=self.headers)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_control_auth_and_target_binding(self):
        self.assertEqual(self.client.post('/api/v1/preview/sessions', json=self.body).status_code, 401)
        self.assertEqual(self.client.post('/api/v1/preview/sessions', json={**self.body, 'connectionId': 'other'}, headers=self.headers).status_code, 409)
        session = self.create()
        self.assertTrue(session['capabilities']['elements'])
        self.assertFalse(session['capabilities']['screenshot'])
        self.assertEqual(self.client.get('/api/v1/preview/sessions/'+session['id'], headers={'Authorization': 'Bearer owner-b'}).status_code, 404)

    def test_idempotency_and_concurrent_creation(self):
        args = dict(owner='owner-a', connection_id='connection-a', target_revision='1', address=self.body['address'], request_id='a')
        with concurrent.futures.ThreadPoolExecutor(8) as pool:
            sessions = list(pool.map(lambda _: self.service.create(**args), range(8)))
        self.assertEqual(len({item.id for item in sessions}), 1)
        self.assertEqual(self.client.post('/api/v1/preview/sessions', json=self.body, headers=self.headers).json(), self.create())
        result = self.client.post('/api/v1/preview/sessions', json={**self.body, 'address': self.body['address']+'different'}, headers=self.headers)
        self.assertEqual(result.status_code, 409)

    def test_html_assets_redirects_and_credential_isolation(self):
        session = self.create(); base = session['resourcePath'].rstrip('/')
        html = self.client.get(session['resourcePath'])
        self.assertEqual(html.status_code, 200)
        self.assertIn(base+'/main.js', html.text)
        self.assertIn(base+'/logo.svg', html.text)
        self.assertIn('?a=1&amp;b=2', html.text)
        self.assertNotIn('&amp;amp;', html.text)
        self.assertIn('sandbox allow-scripts allow-forms', html.headers['content-security-policy'])
        self.assertNotIn('allow-same-origin', html.headers['content-security-policy'])
        self.assertNotIn('set-cookie', html.headers)
        self.assertNotIn('Bearer', html.text)
        script = self.client.get(base+'/main.js')
        self.assertIn(base+'/dependency.js', script.text)
        self.assertIn(base+'/logo.svg', self.client.get(base+'/app.css').text)
        self.assertEqual(self.client.get(base+'/logo.svg').headers['content-type'], 'image/svg+xml')
        result = self.client.post(base+'/echo?query=a%2Fb', content=b'payload', headers={**self.headers, 'Cookie': 'devwisp-private=secret'})
        self.assertEqual(result.content, b'payload')
        forwarded = self.received[-1]
        self.assertEqual(forwarded['query'], 'query=a%2Fb')
        self.assertNotIn('authorization', forwarded['headers']); self.assertNotIn('cookie', forwarded['headers'])
        redirect = self.client.get(base+'/redirect', follow_redirects=False)
        self.assertEqual(redirect.headers['location'], base+'/nested/?a=1')
        self.assertEqual(self.client.get(base+'/external', follow_redirects=False).status_code, 502)

    def test_revocation_expiry_owner_revocation_and_limits(self):
        session = self.create()
        self.assertEqual(self.client.delete('/api/v1/preview/sessions/'+session['id'], headers=self.headers).status_code, 204)
        self.assertEqual(self.client.get(session['resourcePath']).status_code, 410)
        session = self.create(); self.clock += 31
        self.assertEqual(self.client.get(session['resourcePath']).status_code, 410)
        session = self.create(); self.active.remove('owner-a')
        self.assertEqual(self.client.get(session['resourcePath']).status_code, 410)
        self.active.add('owner-a')
        for index in range(8):
            self.body['requestId'] = str(index); self.create()
        self.body['requestId'] = 'over-limit'
        self.assertEqual(self.client.post('/api/v1/preview/sessions', json=self.body, headers=self.headers).status_code, 429)

    def test_no_unapproved_host_privileged_port_or_credentials(self):
        for address in ['file:///etc/passwd', 'http://user:secret@localhost:3000/', 'http://169.254.169.254:8080/', 'http://example.com:3000/', 'http://localhost:18766/', 'http://localhost:26546/', 'http://localhost:80/', 'http://localhost:3000/#fragment', 'http://localhost:3000/\\evil']:
            with self.subTest(address=address):
                response = self.client.post('/api/v1/preview/sessions', json={**self.body, 'address': address}, headers=self.headers)
                self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.get('/api/v1/preview/content/not-a-real-grant/').status_code, 410)

    def test_websocket_text_binary_subprotocol_query_and_header_isolation(self):
        session = self.create(); base = session['resourcePath'].rstrip('/')
        with self.client.websocket_connect(base+'/hmr?hmr-token=dev-server-only', subprotocols=['vite-hmr'], headers={'Origin': 'null', **self.headers, 'Cookie': 'must-not-forward=1'}) as socket:
            self.assertEqual(socket.accepted_subprotocol, 'vite-hmr')
            socket.send_text('hot update'); self.assertEqual(socket.receive_text(), 'hot update')
            socket.send_bytes(b'bytes'); self.assertEqual(socket.receive_bytes(), b'bytes')
            forwarded = next(item for item in reversed(self.received) if 'wsHeaders' in item)
            self.assertNotIn('authorization', forwarded['wsHeaders']); self.assertNotIn('cookie', forwarded['wsHeaders'])
            self.assertEqual(forwarded['wsQuery'], 'hmr-token=dev-server-only')

    def test_websocket_rejects_external_origin(self):
        session = self.create()
        with self.assertRaises(WebSocketDisconnect) as rejected:
            with self.client.websocket_connect(session['resourcePath']+'hmr', headers={'Origin': 'https://other.test'}): pass
        self.assertEqual(rejected.exception.code, 1008)

    def test_websocket_request_size_is_bounded_in_bytes(self):
        with patch('devwisp.features.preview.router.MAX_BODY', 128):
            for payload in [b'x' * 129, '\u754c' * 43]:
                with self.subTest(binary=isinstance(payload, bytes)):
                    session = self.create()
                    with self.client.websocket_connect(session['resourcePath']+'hmr', subprotocols=['vite-hmr'], headers={'Origin': 'null'}) as channel:
                        if isinstance(payload, bytes): channel.send_bytes(payload)
                        else: channel.send_text(payload)
                        with self.assertRaises(WebSocketDisconnect) as closed:
                            channel.receive_text()
                        self.assertEqual(closed.exception.code, 1008)

    def test_active_websocket_closes_when_owner_revoked_or_session_expires(self):
        for change in ['owner', 'expires']:
            with self.subTest(change=change):
                self.active.add('owner-a')
                session = self.create()
                with self.client.websocket_connect(session['resourcePath']+'hmr', subprotocols=['vite-hmr'], headers={'Origin': 'null'}) as channel:
                    channel.send_text('connected')
                    self.assertEqual(channel.receive_text(), 'connected')
                    if change == 'owner': self.active.remove('owner-a')
                    else: self.clock += 31
                    with self.assertRaises(WebSocketDisconnect) as closed:
                        channel.receive_text()
                    self.assertEqual(closed.exception.code, 1008)

    def test_rewrites_preserve_query_bare_imports_and_nested_resource_paths(self):
        from dataclasses import replace
        value = self.create()
        session = next(iter(self.service.sessions.values()))
        nested = replace(session, address=session.origin+'/nested/main.js')
        transformed = rewrite_javascript('import x from "../dependency.js"; import y from "bare-package"; const route="/settings";', nested)
        self.assertIn(session.base_path+'/dependency.js', transformed)
        self.assertIn('"bare-package"', transformed)
        self.assertIn('const route="/settings"', transformed)
        html = rewrite_html('<img srcset="/small.svg 1x, ../large.svg 2x" style="background:url(/image.svg)"><a href="/p?a=1&amp;b=2">next</a>', nested)
        self.assertIn(session.base_path+'/small.svg 1x', html)
        self.assertIn(session.base_path+'/large.svg 2x', html)
        self.assertNotIn('&amp;amp;', html)
        vite = replace(session, address=session.origin+'/@vite/client')
        source = 'const base = "/" || "/"; const base$1 = "/" || "/";'
        self.assertEqual(rewrite_javascript(source, vite).count(session.base_path+'/'), 2)

    def test_html_error_bridge_and_origin_wide_headers_are_contained(self):
        from devwisp.features.preview.router import response_headers
        headers = response_headers({'strict-transport-security': 'max-age=999999', 'clear-site-data': '"*"', 'alt-svc': 'evil', 'set-cookie': 'private=1'})
        self.assertFalse(set(headers) & {'strict-transport-security', 'clear-site-data', 'alt-svc', 'set-cookie'})
        unused = socket.socket(); unused.bind(('127.0.0.1', 0)); port = unused.getsockname()[1]; unused.close()
        self.body['address'] = f'http://127.0.0.1:{port}/'
        value = self.create()
        error = self.client.get(value['resourcePath'], headers={'accept': 'text/html'})
        self.assertEqual(error.status_code, 502)
        self.assertIn('upstream-unavailable', error.text)
        self.assertIn(value['bridgeToken'], error.text)
        self.assertNotIn('Bearer', error.text)

    def test_unavailable_upstream_is_explicit(self):
        unused = socket.socket(); unused.bind(('127.0.0.1', 0)); port = unused.getsockname()[1]; unused.close()
        self.body['address'] = f'http://127.0.0.1:{port}/'
        session = self.create()
        result = self.client.get(session['resourcePath'])
        self.assertEqual(result.status_code, 502); self.assertEqual(result.json()['code'], 'upstream-unavailable')


if __name__ == '__main__': unittest.main()
