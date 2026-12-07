"""Local QA only: real create_app/workbench routes, controlled native history."""
import asyncio
import copy
import json
import os
import socket
import sys
import threading
from contextlib import asynccontextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import uvicorn
from fastapi import HTTPException, Request
from devwisp.app import create_app

root=Path(sys.argv[1])
os.environ['DEVWISP_AUTH_FILE']=str(root/'auth.json')
os.environ['DEVWISP_STATE_FILE']=str(root/'state.sqlite3')
app=create_app(root/'project')
auth=app.state.auth
auth.token_hashes={auth._token_hash('s0-test')}
state={'threads':json.loads((root/'threads.json').read_text()),'hold':False,'targets':0}
async def read(identity, **_):
    result=next((thread for thread in state['threads'] if thread['id']==identity),None)
    if not result:
        raise HTTPException(404,'Source removed')
    return copy.deepcopy(result)
async def catalog():
    return [{key:value for key,value in thread.items() if key!='turns'} for thread in state['threads']]
app.state.workbench.read_thread=read
app.state.workbench.list_threads=catalog
@app.post('/qa/control')
async def control(request:Request):
    body=await request.json()
    if body.get('revoke'):
        auth.token_hashes.clear()
    if 'threads' in body:
        state['threads']=body['threads']
    return {'ok':True}

class Site(BaseHTTPRequestHandler):
    def do_GET(self):
        body=b'<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#edf3fe}button{margin:40px;padding:35px;background:#eb7549;border:0;font-size:22px}</style><h1>S0 local preview</h1><button id="feedback-target">Review this element</button><p>Real local page pixels</p>'
        self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
    def log_message(self,*_):
        pass
site=ThreadingHTTPServer(('127.0.0.1',0),Site)
threading.Thread(target=site.serve_forever,daemon=True).start()
@asynccontextmanager
async def lifespan(_):
    await app.state.workbench.start(app.state.codex)
    try:
        yield
    finally:
        await app.state.workbench.close()
        for engine in ('codex','claude_code','deepseek','antigravity'):
            await getattr(app.state,engine).close()
        app.state.shared_state.close()
        site.shutdown();site.server_close()
app.router.lifespan_context=lifespan
sock=socket.socket();sock.bind(('127.0.0.1',0));sock.listen(128)
print(json.dumps({'api':f'http://127.0.0.1:{sock.getsockname()[1]}','site':f'http://127.0.0.1:{site.server_port}'}),flush=True)
asyncio.run(uvicorn.Server(uvicorn.Config(app,log_level='error',access_log=False)).serve(sockets=[sock]))
