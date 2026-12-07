"""Production bindings for the independently delivered S1--S4 modules."""
from __future__ import annotations

import asyncio
import contextvars
from dataclasses import replace
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
from contextlib import suppress
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .features.execution.routes import create_execution_router
from .features.execution.service import ExecutionError, ExecutionService
from .features.navigation.index import Access, Message, MessageIndex, Source
from .features.navigation.routes import create_router
from .features.preview.router import PreviewPrincipal, create_preview_router
from .features.preview.service import PreviewService


def plain_text(value):
    if isinstance(value, str):
        return value
    return ''.join(p.get('text', '') for p in value if isinstance(p, dict) and isinstance(p.get('text'), str)) if isinstance(value, list) else ''


def structured_questions(groups):
    if not isinstance(groups, list) or not 1 <= len(groups) <= 3:
        return ''
    parsed = []
    for group in groups:
        if not isinstance(group, dict):
            return ''
        title = group.get('title') or group.get('question')
        options = group.get('options') or []
        if not isinstance(title, str) or not title.strip() or len(title.strip()) > 1000 or not isinstance(options, list) or len(options) > 12:
            return ''
        labels = [o.get('label') if isinstance(o, dict) else o for o in options]
        if any(not isinstance(label, str) or not label.strip() or len(label.strip()) > 500 for label in labels):
            return ''
        parsed.append('\n'.join([title.strip(), *['- ' + label.strip() for label in labels]]))
    return '\n\n'.join(parsed)


def canonical_messages(thread: dict) -> list[Message]:
    """Same stable IDs and assistant grouping as messagesFromThread; no images in the index."""
    messages = []
    for turn in thread.get('turns', []):
        if not isinstance(turn, dict):
            continue
        assistant = None
        for item in turn.get('items', []):
            if not isinstance(item, dict):
                continue
            kind = re.sub('[-_]', '', str(item.get('type', ''))).lower()
            if kind not in ('usermessage', 'agentmessage'):
                continue
            text = plain_text(item.get('content') if kind == 'usermessage' else item.get('text'))
            if kind == 'agentmessage' and not text:
                groups = item.get('questions') or []
                text = structured_questions(groups)
            has_attachments = False
            if kind == 'usermessage':
                before = text
                for marker in ('FILE', 'PDF'):
                    text = re.sub(r'\[\[CODEX_REMOTE_'+marker+r'_BEGIN id=([A-Za-z0-9_-]{24,64}) name=[^\]\r\n]+\]\][\s\S]*?\[\[CODEX_REMOTE_'+marker+r'_END id=\1\]\]', '', text).strip()
                text = re.sub(r'\[附件文档：[^\r\n]+\]\r?\n[\s\S]*?\r?\n\[/附件文档\]', '', text).strip()
                parts = item.get('content') if isinstance(item.get('content'), list) else []
                has_attachments = text != before or any(isinstance(p, dict) and p.get('type') in ('image', 'localImage', 'local_image') for p in parts)
            if not text and not has_attachments:
                continue
            if kind == 'agentmessage' and assistant is not None:
                previous = messages[assistant]
                messages[assistant] = Message(previous.message_id, previous.turn_id, previous.role, previous.original + ('\n\n' if previous.original else '') + text, ordinal=previous.ordinal)
                continue
            identity = item.get('id')
            if not isinstance(identity, str) or not identity:
                raise ValueError('历史缺少稳定消息 ID，不能建立可定位索引。')
            messages.append(Message(identity, turn.get('id'), 'user' if kind == 'usermessage' else 'assistant', text, ordinal=len(messages)))
            assistant = len(messages)-1 if kind == 'agentmessage' else None
    return messages


class TargetInput(BaseModel):
    threadId: str | None = Field(default=None, max_length=512)
    cwd: str | None = Field(default=None, max_length=4096)
    windowId: str = Field(min_length=1, max_length=128)


class WorkbenchService:
    def __init__(self, directory: Path, auth, workspace: Path, read_thread, list_threads, translated_inputs=lambda _: []):
        self.auth, self.workspace = auth, workspace
        self.read_thread, self.list_threads = read_thread, list_threads
        self.translated_inputs = translated_inputs
        self.index_lock = asyncio.Lock()
        self.events = None
        self.event_task = None
        self.event_server = None
        self.catalog_epoch = 0
        directory.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(directory / 'identity.sqlite3') as db:
            db.execute('CREATE TABLE IF NOT EXISTS identity(key TEXT PRIMARY KEY,value TEXT NOT NULL)')
            db.execute('INSERT OR IGNORE INTO identity VALUES (?,?)', ('machine', secrets.token_hex(16)))
            db.execute('INSERT OR IGNORE INTO identity VALUES (?,?)', ('secret', secrets.token_hex(32)))
            self.machine = db.execute("SELECT value FROM identity WHERE key='machine'").fetchone()[0]
            self.secret = bytes.fromhex(db.execute("SELECT value FROM identity WHERE key='secret'").fetchone()[0])
        self.index = MessageIndex(directory / 'messages.sqlite3')
        self.execution = ExecutionService(directory / 'execution')
        self.preview = PreviewService(owner_active=self.owner_active)
        self.current_target = contextvars.ContextVar('workbench_target', default=None)
        self.scan = None
        self.progress = {'state': 'idle', 'done': 0, 'total': 0, 'failed': 0}
        self.router = APIRouter(prefix='/api/v1/workbench')
        self.install_routes()

    def digest(self, value):
        return hmac.new(self.secret, json.dumps(value, ensure_ascii=False, sort_keys=True).encode(), hashlib.sha256).hexdigest()

    def owner_for_hash(self, value):
        return self.digest(['paired-device', value])

    def owner_active(self, owner):
        return any(hmac.compare_digest(owner, self.owner_for_hash(value)) for value in self.auth.token_hashes)

    def principal(self, request):
        token = request.headers.get('authorization', '').removeprefix('Bearer ').strip()
        if not self.auth.accepts(token):
            raise HTTPException(401, '需要配对码')
        owner = self.owner_for_hash(self.auth._token_hash(token))
        return {'ownerId': owner, 'machineId': self.machine, 'connectionId': self.machine + ':' + owner[:32]}

    async def target(self, principal, thread_id, cwd, window_id):
        if thread_id:
            thread = await self.read_thread(thread_id, include_images=False, tail_turns=1)
            cwd = thread.get('cwd') or str(self.workspace)
        path = Path(cwd or self.workspace).expanduser().resolve()
        if not path.is_dir():
            raise HTTPException(409, '原工作目录已不可用')
        actual = str(path)
        workspace_id = self.digest(['workspace', actual])
        version = self.digest([principal['connectionId'], workspace_id, thread_id])
        return {'connectionId': principal['connectionId'], 'machineId': self.machine, 'workspaceId': workspace_id,
                'cwd': actual, 'targetVersion': version, 'threadId': thread_id, 'windowId': window_id}

    async def execution_authorize(self, request: Request):
        principal = self.principal(request)
        try:
            body = await request.json()
        except ValueError:
            raise HTTPException(422, '无效的项目动作请求') from None
        submitted = body.get('target') if isinstance(body, dict) else None
        if not isinstance(submitted, dict) or not isinstance(submitted.get('windowId'), str):
            raise HTTPException(422, '缺少实际项目目标')
        actual = await self.target(principal, submitted.get('threadId'), submitted.get('cwd'), submitted.get('windowId'))
        binding = self.current_target.set(actual)
        try:
            yield principal
        finally:
            self.current_target.reset(binding)

    def resolve_target(self, submitted):
        actual = self.current_target.get()
        if actual is None or submitted != actual:
            raise ExecutionError('target_invalid', '目标已变化，请重新打开项目工具。', 409)
        return actual

    async def preview_authorize(self, request: Request):
        p = self.principal(request)
        if request.url.port:
            self.preview.blocked_ports = self.preview.blocked_ports | {request.url.port}
        return PreviewPrincipal(p['ownerId'], p['connectionId'])

    async def navigation_authorize(self, request: Request):
        self.principal(request)
        # Pairing grants control of this single-user host, including its existing project chooser.
        return Access(self.machine, None)

    def source(self, thread):
        from .claude_code import is_claude_thread_id
        from .deepseek_harness import is_deepseek_thread_id
        from .antigravity import is_antigravity_thread_id
        identity = thread['id']
        engine = thread.get('engine') or ('claude-code' if is_claude_thread_id(identity) else 'deepseek-harness' if is_deepseek_thread_id(identity) else 'antigravity' if is_antigravity_thread_id(identity) else 'codex')
        return Source(self.machine, engine, thread['id'])

    def index_thread(self, thread, translated=None):
        messages = canonical_messages(thread)
        # Only server-persisted user translations are authoritative. Assistant
        # display translations remain browser-local and are not advertised here.
        entries = translated or []
        by_id = {entry['requestId']: entry for entry in entries}
        direct = {m.message_id for m in messages if m.role == 'user'}
        used = set()
        for i, message in enumerate(messages):
            if message.role != 'user':
                continue
            entry = by_id.get(message.message_id)
            if not entry:
                entry = next((entry for entry in entries if entry['requestId'] not in used and entry['requestId'] not in direct
                              and entry['turnId'] == message.turn_id and entry['sentText'] == message.original), None)
            if entry:
                used.add(entry['requestId'])
                messages[i] = replace(message, original=entry['originalText'], translation=message.original)
        source = self.source(thread)
        self.index.declare(source, cwd=thread.get('cwd'), title=thread.get('name') or thread.get('preview') or thread['id'])
        self.index.mark_stale(source)
        version = self.index.declare(source, cwd=thread.get('cwd'), title=thread.get('name') or thread.get('preview') or thread['id'])
        revision = hashlib.sha256(json.dumps([m.revision() for m in messages]).encode()).hexdigest()
        token = self.index.begin(source, revision, expected_version=version, expected_count=len(messages))
        try:
            page, batch, characters = 0, [], 0
            for message in messages:
                size = len(message.original) + len(message.translation or '')
                if batch and (len(batch) == 128 or characters + size > self.index.MAX_BATCH_CHARS):
                    self.index.append(token, page, batch)
                    page, batch, characters = page + 1, [], 0
                batch.append(message); characters += size
            self.index.append(token, page, batch)
            self.index.finish(token, last_page=page)
        except BaseException:
            self.index.mark_stale(source)
            raise
        return messages

    async def read_and_index(self, thread_id):
        async with self.index_lock:
            thread = await self.read_thread(thread_id, include_images=False)
            translated = self.translated_inputs(thread_id)
            messages = await self.index_io(self.index_thread, thread, translated)
            return thread, messages

    async def index_io(self, operation, *args, **kwargs):
        # Cancelling an await does not stop SQLite in its worker. Keep the
        # caller's index_lock until it finishes, including during shutdown.
        task = asyncio.create_task(asyncio.to_thread(operation, *args, **kwargs))
        try:
            return await asyncio.shield(task)
        except asyncio.CancelledError:
            await task
            raise

    def catalog_sources(self):
        with self.index._connection() as db:
            return [Source(self.machine, row['source_id'], row['thread_id'], row['branch_id']) for row in db.execute(
                'SELECT source_id,thread_id,branch_id FROM sources WHERE machine_id=?', (self.machine,))]

    async def start(self, event_server):
        # Histories may have changed while this process was stopped.
        async with self.index_lock:
            await self.index_io(self.index.invalidate, self.machine, catalog_changed=True)
        self.event_server = event_server
        self.events = await event_server.subscribe()
        self.event_task = asyncio.create_task(self.watch_events())

    async def watch_events(self):
        while True:
            event = await self.events.get()
            kind = event.get('method') or event.get('type')
            if kind not in {'threads.changed', 'thread.history.changed', 'thread/deleted', 'thread/archived', 'turn/started', 'turn/completed', 'item/started', 'item/completed'}:
                continue
            params = event.get('params') or event
            thread = params.get('thread') if isinstance(params.get('thread'), dict) else {}
            identity = params.get('threadId') or params.get('thread_id') or thread.get('id')
            if kind == 'thread/deleted' and not identity:
                continue
            async with self.index_lock:
                if kind == 'threads.changed':
                    self.catalog_epoch += 1
                await self.index_io(self.index.invalidate, self.machine, thread_id=identity,
                                    deleted=kind == 'thread/deleted', catalog_changed=kind == 'threads.changed')

    def reconcile_catalog(self, threads):
        self.index.set_catalog_complete(self.machine, False)
        current = set()
        for thread in threads:
            source = self.source(thread)
            current.add(source.key())
            self.index.declare(source, cwd=thread.get('cwd'), title=thread.get('name') or thread.get('preview') or thread['id'])
        # Only an authoritative catalog may remove sources from search.
        for source in self.catalog_sources():
            if source.key() not in current:
                self.index.remove(source)

    async def build_index(self):
        self.progress = {'state': 'running', 'done': 0, 'total': 0, 'failed': 0}
        try:
            epoch = self.catalog_epoch
            threads = await self.list_threads()
            # Catalog declarations/removals must not invalidate an in-flight
            # history snapshot being written by read_and_index in a worker.
            async with self.index_lock:
                await self.index_io(self.reconcile_catalog, threads)
            self.progress['total'] = len(threads)
            for metadata in threads:
                try:
                    await self.read_and_index(metadata['id'])
                except asyncio.CancelledError:
                    raise
                except Exception:
                    self.progress['failed'] += 1
                    async with self.index_lock:
                        with suppress(Exception):
                            await self.index_io(self.index.mark_stale, self.source(metadata))
                self.progress['done'] += 1
                await asyncio.sleep(0)
            async with self.index_lock:
                await self.index_io(self.index.set_catalog_complete, self.machine, epoch == self.catalog_epoch)
            self.progress['state'] = 'partial' if self.progress['failed'] or epoch != self.catalog_epoch else 'complete'
        except asyncio.CancelledError:
            self.progress['state'] = 'interrupted'
            raise
        except Exception:
            self.progress['state'] = 'failed'

    def install_routes(self):
        @self.router.get('/context')
        async def context(request: Request):
            return {**self.principal(request), 'workspace': str(self.workspace.resolve()), 'label': self.workspace.name}

        @self.router.post('/target')
        async def target(body: TargetInput, request: Request):
            return await self.target(self.principal(request), body.threadId, body.cwd, body.windowId)

        @self.router.post('/index')
        async def refresh(request: Request):
            self.principal(request)
            if self.scan is None or self.scan.done():
                self.scan = asyncio.create_task(self.build_index())
            return {'state': 'running'}

        @self.router.get('/index')
        async def status(request: Request):
            self.principal(request)
            return self.progress

        @self.router.get('/messages/window')
        async def window(request: Request, thread_id: str, message_id: str, revision: str):
            self.principal(request)
            try:
                thread, messages = await self.read_and_index(thread_id)
            except ValueError as error:
                raise HTTPException(409, str(error)) from None
            found = next((i for i,m in enumerate(messages) if m.message_id == message_id), None)
            if found is None or messages[found].revision() != revision:
                raise HTTPException(409, '来源消息已变化，请更新索引。')
            if len(messages[found].translation or messages[found].original) > 1_000_000:
                raise HTTPException(413, '消息过大，请直接打开原对话。')
            around = [messages[found]]
            characters = len(messages[found].translation or messages[found].original)
            for distance in range(1, 21):
                for index in (found-distance, found+distance):
                    if 0 <= index < len(messages):
                        size = len(messages[index].translation or messages[index].original)
                        if characters + size <= 2_000_000:
                            around.append(messages[index]); characters += size
            around.sort(key=lambda message: message.ordinal)
            # Only canonical, bounded text goes to the browser, retaining real IDs.
            turns = []
            for m in around:
                if not turns or turns[-1]['id'] != m.turn_id:
                    turns.append({'id': m.turn_id, 'status': 'completed', 'items': []})
                turns[-1]['items'].append({'id': m.message_id, 'type': 'userMessage' if m.role == 'user' else 'agentMessage',
                    **({'content': [{'type': 'text', 'text': m.translation or m.original}]} if m.role == 'user' else {'text': m.translation or m.original})})
            return {'machineId': self.machine, 'sourceId': self.source(thread).source_id, 'threadId': thread_id, 'branchId': None,
                    'messages': [{'id': m.message_id, 'revision': m.revision()} for m in around],
                    'thread': {**{k:v for k,v in thread.items() if k in {'id', 'engine', 'cwd', 'name', 'preview', 'updatedAt', 'createdAt', 'status', 'canInterrupt', 'historyRevision'}}, 'turns': turns, 'historyPartial': True}}

    def mount(self, app):
        app.include_router(self.router)
        app.include_router(create_execution_router(self.execution, authorize=self.execution_authorize, resolve_target=self.resolve_target))
        app.include_router(create_preview_router(self.preview, authorize=self.preview_authorize))
        app.include_router(create_router(self.index, self.navigation_authorize))

    async def close(self):
        if self.event_task:
            self.event_task.cancel()
            with suppress(asyncio.CancelledError):
                await self.event_task
            self.event_server.unsubscribe(self.events)
        if self.scan and not self.scan.done():
            self.scan.cancel()
            with suppress(asyncio.CancelledError):
                await self.scan
