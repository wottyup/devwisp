"""Private web-tools broker with immutable native-turn grants and stdio MCP clients.

The application owns all identity and grant lifecycle. Model-supplied arguments
can contain only a query list or URL and can never select a thread or turn.
"""
from __future__ import annotations

import asyncio
import copy
import inspect
import json
import os
import secrets
import sys
import weakref
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable

from .web_activity import MAX_URL, normalize_activity
from .web_tools import MAX_QUERIES, MAX_QUERY_LENGTH, WebToolsError, WebToolsService
from .web_tools_mcp_stdio import MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES, NAME, _encoded

MAX_CONNECTIONS = 64
MAX_IN_FLIGHT = 8
_cancelled_tasks: weakref.WeakSet[asyncio.Task] = weakref.WeakSet()


def _cancel(task: asyncio.Task) -> None:
    # Avoid interrupting asynchronous socket cleanup with a second cancellation.
    if not task.done() and task not in _cancelled_tasks:
        _cancelled_tasks.add(task)
        task.cancel()


def _identity(value: Any, *, optional: bool = False) -> bool:
    if value is None:
        return optional
    return (isinstance(value, str) and 0 < len(value) <= 256 and bool(value.strip())
            and not any(ord(char) < 32 or ord(char) == 127 for char in value))


@dataclass(frozen=True)
class WebTurnGrant:
    thread_id: str
    request_id: str
    turn_id: str
    search: bool
    fetch: bool
    def __post_init__(self) -> None:
        if not all(_identity(value) for value in (self.thread_id, self.request_id, self.turn_id)):
            raise ValueError('A native thread, request, and turn ID are required.')
        if type(self.search) is not bool or type(self.fetch) is not bool:
            raise ValueError('Search and fetch permissions must be booleans.')



@dataclass(eq=False)
class _Turn:
    grant: WebTurnGrant
    capability: str
    active: bool = True
    tasks: set[asyncio.Task] = field(default_factory=set)
    handlers: set[asyncio.Task] = field(default_factory=set)
    tools_listed: asyncio.Event = field(default_factory=asyncio.Event)
    registrations: set[asyncio.Task] = field(default_factory=set)


class WebToolsBroker:
    def __init__(self, service: WebToolsService, *, on_activity: Callable[[dict[str, Any]], Any] | None = None,
                 max_in_flight: int = MAX_IN_FLIGHT) -> None:
        if type(max_in_flight) is not int or not 1 <= max_in_flight <= MAX_IN_FLIGHT:
            raise ValueError('Invalid concurrent request limit.')
        self.service = service
        self.on_activity = on_activity
        self.codex_call: Callable[[str, Any, Any, Any], Awaitable[dict[str, Any]]] | None = None
        self._semaphore = asyncio.Semaphore(max_in_flight)
        self._server: asyncio.AbstractServer | None = None
        self._closed = False
        self._close_task: asyncio.Task | None = None
        self._handlers: set[asyncio.Task] = set()
        self._thread_tokens: dict[str, str] = {}
        self._thread_bindings: dict[str, _Turn] = {}
        self._thread_tasks: dict[str, set[asyncio.Task]] = {}
        self._turn_tokens: dict[str, _Turn] = {}
        self._active: dict[str, _Turn] = {}
        self._locks: dict[str, asyncio.Lock] = {}
        self.port: int | None = None

    async def start(self) -> None:
        if self._closed or self._server is not None:
            raise RuntimeError('Web tools broker has already started or closed.')
        self._server = await asyncio.start_server(self._handle, '127.0.0.1', 0, limit=MAX_REQUEST_BYTES)
        self.port = self._server.sockets[0].getsockname()[1]

    def thread_capability(self, thread_id: str) -> str:
        """Issue a reusable connection capability; no turn is authorized yet."""
        if self._closed or self._server is None or not _identity(thread_id):
            raise ValueError('A running broker and native thread ID are required.')
        token = secrets.token_urlsafe(32)
        self._thread_tokens[token] = thread_id
        return token

    def arm_thread_capability(self, capability: str, turn_capability: str) -> None:
        """Bind a reusable client after the application establishes a turn boundary.

        A reused MCP connection does not itself carry a trustworthy turn ID.
        The engine adapter must establish a barrier against old input before
        calling this method; use a turn-scoped client when it cannot do that.
        """
        thread_id = self._thread_tokens.get(capability) if isinstance(capability, str) else None
        state = self._turn_tokens.get(turn_capability) if isinstance(turn_capability, str) else None
        if (self._closed or thread_id is None or state is None or not state.active
                or state.grant.thread_id != thread_id or self._active.get(thread_id) is not state
                or self._thread_tasks.get(capability)):
            raise ValueError('The reusable capability and active native-turn grant must match.')
        self._thread_bindings[capability] = state

    async def revoke_thread_capability(self, capability: str) -> bool:
        """Close one reusable connection capability without revoking other grants."""
        if not isinstance(capability, str) or self._thread_tokens.pop(capability, None) is None:
            return False
        self._thread_bindings.pop(capability, None)
        tasks = tuple(task for task in self._thread_tasks.pop(capability, set()) if task is not asyncio.current_task())
        for task in tasks:
            _cancel(task)
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        return True

    def _authorized(self, token: str, state: _Turn) -> bool:
        return (not self._closed and state.active and self._active.get(state.grant.thread_id) is state
                and (self._turn_tokens.get(token) is state or
                     (self._thread_tokens.get(token) == state.grant.thread_id and self._thread_bindings.get(token) is state)))

    async def bind_turn(self, grant: WebTurnGrant) -> str:
        """Replace a thread's current grant and return a unique turn capability.

        The capability remains valid for this turn only and may be used for
        multiple calls. Old work is cancelled and awaited before replacement.
        """
        if not isinstance(grant, WebTurnGrant) or self._closed or self._server is None:
            raise ValueError('A running broker and valid native-turn grant are required.')
        lock = self._locks.setdefault(grant.thread_id, asyncio.Lock())
        async with lock:
            old = self._active.pop(grant.thread_id, None)
            if old is not None:
                await self._revoke(old)
            if self._closed:
                raise RuntimeError('The web tools broker is closed.')
            state = _Turn(grant, secrets.token_urlsafe(32))
            self._active[grant.thread_id] = state
            self._turn_tokens[state.capability] = state
            return state.capability

    async def _revoke(self, state: _Turn) -> None:
        state.active = False
        self._turn_tokens.pop(state.capability, None)
        registrations = tuple(state.registrations)
        for registration in registrations:
            _cancel(registration)
        if registrations:
            await asyncio.gather(*registrations, return_exceptions=True)
        for token, binding in tuple(self._thread_bindings.items()):
            if binding is state:
                self._thread_bindings.pop(token, None)
        current = asyncio.current_task()
        called_from_work = current in state.tasks
        tasks = tuple(task for task in state.tasks if task is not current)
        for task in tasks:
            _cancel(task)
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        # Complete old broker replies before allowing a later grant. Avoid
        # waiting on the handler that is awaiting a re-entrant callback.
        if not called_from_work:
            handlers = tuple(handler for handler in state.handlers if handler is not current)
            if handlers:
                await asyncio.gather(*handlers, return_exceptions=True)

    async def revoke_turn(self, capability: str) -> bool:
        """Revoke this exact grant; an old capability cannot revoke a later turn."""
        state = self._turn_tokens.get(capability) if isinstance(capability, str) else None
        if state is None:
            return False
        async with self._locks[state.grant.thread_id]:
            if self._active.get(state.grant.thread_id) is not state or not state.active:
                return False
            self._active.pop(state.grant.thread_id, None)
            await self._revoke(state)
            return True

    async def wait_for_tools_list(self, capability: str, timeout: float = 5) -> bool:
        """Wait until the turn's stdio peer has answered the host's tools/list."""
        state = self._turn_tokens.get(capability) if isinstance(capability, str) else None
        if state is None or not self._authorized(capability, state):
            return False
        try:
            await asyncio.wait_for(state.tools_listed.wait(), timeout)
        except asyncio.TimeoutError:
            return False
        return bool(state.registrations) and state.tools_listed.is_set() and self._authorized(capability, state)

    def stdio_config(self, capability: str, *, codex: bool = False) -> dict[str, Any]:
        """Return an explicit minimal child environment, not the parent environment."""
        if self._closed or self.port is None or (not codex and capability not in self._thread_tokens and capability not in self._turn_tokens):
            raise ValueError('The capability is unknown or expired.')
        env = {'DEVWISP_WEB_BROKER_PORT': str(self.port), 'DEVWISP_WEB_CAPABILITY': capability,
               'PYTHONIOENCODING': 'utf-8'}
        if codex:
            env['DEVWISP_WEB_CODEX'] = '1'
        # Windows needs SystemRoot to load system libraries; do not inherit secrets.
        if os.name == 'nt' and os.environ.get('SystemRoot'):
            env['SystemRoot'] = os.environ['SystemRoot']
        return {'name': NAME, 'command': sys.executable, 'args': [str(Path(__file__).with_name('web_tools_mcp_stdio.py').resolve())],
                'env': env}

    async def _emit(self, grant: WebTurnGrant, call_id: str, status: str, activity: dict[str, Any]) -> None:
        if self.on_activity is None:
            return
        event = {'threadId': grant.thread_id, 'requestId': grant.request_id, 'turnId': grant.turn_id,
                 'callId': call_id, 'status': status, 'webActivity': copy.deepcopy(activity)}
        try:
            result = self.on_activity(event)
            if inspect.isawaitable(result):
                await result
        except Exception:
            # Observability must not turn a successful HTTP operation into a leak.
            pass

    @staticmethod
    def _activity(name: str, arguments: dict[str, Any], *, error: str | None = None) -> dict[str, Any]:
        kind = 'search' if name == 'web_search' else 'fetch'
        return normalize_activity({'kind': kind, 'sources': [], 'queries': arguments.get('queries'),
                                   'requestedUrl': arguments.get('url'), 'error': error}, kind)

    @staticmethod
    def _activity_with_error(activity: dict[str, Any], error: str) -> dict[str, Any]:
        previous = activity.get('error')
        message = f'{previous}; {error}' if previous and previous != error else error
        return normalize_activity({**activity, 'error': message}, activity['kind'])

    @staticmethod
    def _valid_arguments(name: str, arguments: Any) -> bool:
        if not isinstance(arguments, dict):
            return False
        if name == 'web_search':
            queries = arguments.get('queries')
            return (set(arguments) == {'queries'} and isinstance(queries, list) and 1 <= len(queries) <= MAX_QUERIES
                    and all(isinstance(query, str) and bool(query.strip()) and len(query) <= MAX_QUERY_LENGTH for query in queries))
        if name == 'web_fetch':
            url = arguments.get('url')
            return set(arguments) == {'url'} and isinstance(url, str) and 0 < len(url) <= MAX_URL
        return False

    def native_call(self, capability: str, name: str, arguments: dict[str, Any]) -> asyncio.Task | None:
        """Run one independently verified native item under its exact turn grant."""
        state = self._turn_tokens.get(capability)
        if not state or not self._authorized(capability, state) or not self._valid_arguments(name, arguments):
            return None
        if not (state.grant.search if name == 'web_search' else state.grant.fetch):
            return None
        task = asyncio.create_task(self._execute(state, capability, name, arguments, secrets.token_hex(16)))
        state.tasks.add(task)
        task.add_done_callback(state.tasks.discard)
        return task

    async def _execute(self, state: _Turn, token: str, name: str, arguments: dict[str, Any], call_id: str) -> dict[str, Any]:
        grant = state.grant
        activity = self._activity(name, arguments)
        try:
            try:
                await self._emit(grant, call_id, 'queued', activity)
                async with self._semaphore:
                    if not self._authorized(token, state):
                        raise asyncio.CancelledError
                    await self._emit(grant, call_id, 'started', activity)
                    if not self._authorized(token, state):
                        raise asyncio.CancelledError
                    if name == 'web_search':
                        result = await self.service.search(arguments['queries'])
                    else:
                        result = await self.service.fetch(arguments['url'])
                    if not self._authorized(token, state):
                        raise asyncio.CancelledError
                    kind = 'search' if name == 'web_search' else 'fetch'
                    if not isinstance(result, dict) or not (verified := normalize_activity(result.get('webActivity'), kind)):
                        raise RuntimeError('Invalid web tools result.')
                    activity = verified
                    safe_result = {**result, 'webActivity': activity, 'callId': call_id}
                    # The stdio MCP envelope JSON-encodes the result a second time.
                    # Check that complete wire representation before reporting success.
                    text = json.dumps(safe_result, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
                    wrapped = {'jsonrpc': '2.0', 'id': '\x01' * 128, 'result': {'content': [{'type': 'text', 'text': text}], 'isError': False}}
                    if len(_encoded(wrapped)) > MAX_RESPONSE_BYTES:
                        activity = self._activity_with_error(activity, 'The tool response exceeds the allowed size.')
                        await self._emit(grant, call_id, 'failed', activity)
                        if not self._authorized(token, state):
                            raise asyncio.CancelledError
                        return {'ok': False, 'code': 'response_too_large', 'message': 'The tool response exceeds the allowed size.', 'callId': call_id, 'webActivity': activity}
                    await self._emit(grant, call_id, 'completed', activity)
                    if not self._authorized(token, state):
                        raise asyncio.CancelledError
                    return {'ok': True, 'data': safe_result}
            except WebToolsError as error:
                activity = self._activity_with_error(activity, error.message)
                await self._emit(grant, call_id, 'failed', activity)
                if not self._authorized(token, state):
                    raise asyncio.CancelledError
                return {'ok': False, 'code': error.code, 'message': error.message, 'callId': call_id, 'webActivity': activity}
            except Exception:
                activity = self._activity_with_error(activity, 'Web tool failed.')
                await self._emit(grant, call_id, 'failed', activity)
                if not self._authorized(token, state):
                    raise asyncio.CancelledError
                return {'ok': False, 'code': 'internal_error', 'message': 'Web tool failed.', 'callId': call_id, 'webActivity': activity}
        except asyncio.CancelledError:
            await self._emit(grant, call_id, 'cancelled', activity)
            raise

    async def _send(self, writer: asyncio.StreamWriter, value: dict[str, Any]) -> None:
        try:
            raw = _encoded(value)
        except (TypeError, ValueError, UnicodeError, RecursionError):
            raw = _encoded({'ok': False, 'code': 'internal_error', 'message': 'Invalid web tool response.'})
        if len(raw) > MAX_RESPONSE_BYTES:
            raw = _encoded({'ok': False, 'code': 'response_too_large', 'message': 'The tool response exceeds the allowed size.'})
        writer.write(raw)
        await writer.drain()

    async def _handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        handler = asyncio.current_task()
        if self._closed or len(self._handlers) >= MAX_CONNECTIONS:
            if not self._closed:
                with suppress(OSError, ConnectionError):
                    await self._send(writer, {'ok': False, 'code': 'busy', 'message': 'Too many web tool connections.'})
            writer.close()
            with suppress(OSError):
                await writer.wait_closed()
            return
        self._handlers.add(handler)
        task = watcher = None
        thread_tasks = None
        state = None
        try:
            try:
                raw = await asyncio.wait_for(reader.readline(), 8)
                if not raw or len(raw) > MAX_REQUEST_BYTES or not raw.endswith(b'\n'):
                    raise ValueError('Invalid request size.')
                data = json.loads(raw)
            except (ValueError, UnicodeError, RecursionError, asyncio.TimeoutError):
                await self._send(writer, {'ok': False, 'code': 'invalid_request', 'message': 'Invalid or oversized request.'})
                return
            token = data.get('token') if isinstance(data, dict) else None
            if isinstance(token, str) and 'codex' in data and self.codex_call is not None:
                result = await self.codex_call(token, data['codex'], data.get('name'), data.get('arguments'))
                await self._send(writer, result)
                return
            state = self._turn_tokens.get(token) if isinstance(token, str) else None
            if state is None and isinstance(token, str) and token in self._thread_tokens:
                state = self._thread_bindings.get(token)
            if state is None or not self._authorized(token, state):
                await self._send(writer, {'ok': False, 'code': 'unauthorized', 'message': 'No active native-turn authorization.'})
                return
            name, arguments = data.get('name'), data.get('arguments')
            if name == '__tools_listed__' and arguments == {} and self._turn_tokens.get(token) is state:
                state.registrations.add(handler)
                try:
                    await self._send(writer, {'ok': True})
                    state.tools_listed.set()
                    # A dead MCP process cannot continue to prove readiness.
                    await reader.read(1)
                finally:
                    state.registrations.discard(handler)
                    if not state.registrations:
                        state.tools_listed.clear()
                return
            if name not in ('web_search', 'web_fetch') or not self._valid_arguments(name, arguments):
                await self._send(writer, {'ok': False, 'code': 'invalid_arguments', 'message': 'Unknown tool or invalid arguments.'})
                return
            if not (state.grant.search if name == 'web_search' else state.grant.fetch):
                await self._send(writer, {'ok': False, 'code': 'unauthorized', 'message': 'This tool is not authorized for the current turn.'})
                return
            call_id = secrets.token_hex(16)
            task = asyncio.create_task(self._execute(state, token, name, arguments, call_id))
            state.tasks.add(task)
            state.handlers.add(handler)
            if token in self._thread_tokens:
                thread_tasks = self._thread_tasks.setdefault(token, set())
                thread_tasks.add(task)
            watcher = asyncio.create_task(reader.read(1))
            done, _ = await asyncio.wait((task, watcher), return_when=asyncio.FIRST_COMPLETED)
            if watcher in done:
                _cancel(task)
                await asyncio.gather(task, return_exceptions=True)
                # A byte is an explicit cancellation request. EOF means the
                # stdio process disappeared and there is no client to reply to.
                if watcher.result():
                    await self._send(writer, {'ok': False, 'code': 'cancelled',
                                              'message': 'The web tool request was cancelled.', 'callId': call_id})
                return
            if not self._authorized(token, state) or task.cancelled():
                await self._send(writer, {'ok': False, 'code': 'cancelled', 'message': 'The web tool request was cancelled.', 'callId': call_id})
                return
            result = task.result()
            if not self._authorized(token, state):
                await self._send(writer, {'ok': False, 'code': 'cancelled', 'message': 'The web tool request was cancelled.', 'callId': call_id})
                return
            await self._send(writer, result)
        except (OSError, ConnectionError):
            pass
        finally:
            children = [child for child in (task, watcher) if child is not None]
            for child in children:
                _cancel(child)
            if children:
                await asyncio.gather(*children, return_exceptions=True)
            if state is not None and task is not None:
                state.tasks.discard(task)
                state.handlers.discard(handler)
            if thread_tasks is not None and task is not None:
                thread_tasks.discard(task)
                if not thread_tasks and self._thread_tasks.get(token) is thread_tasks:
                    self._thread_tasks.pop(token, None)
            writer.close()
            with suppress(OSError):
                await writer.wait_closed()
            self._handlers.discard(handler)

    async def close(self) -> None:
        if self._close_task is None:
            self._closed = True
            self._close_task = asyncio.create_task(self._close())
        await asyncio.shield(self._close_task)

    async def _close(self) -> None:
        if self._server is not None:
            self._server.close()
        states = tuple(self._active.values())
        self._active.clear()
        for state in states:
            state.active = False
        handlers = tuple(self._handlers)
        for task in handlers:
            _cancel(task)
        await asyncio.gather(*handlers, return_exceptions=True)
        remaining = [task for state in states for task in state.tasks if not task.done()]
        for task in remaining:
            _cancel(task)
        await asyncio.gather(*remaining, return_exceptions=True)
        # On Python 3.12+, wait_closed also waits for existing connections.
        # Close their handlers first so slow HTTP operations are cancelled.
        if self._server is not None:
            await self._server.wait_closed()
        self._turn_tokens.clear()
        self._thread_tokens.clear()
        self._thread_bindings.clear()
        self._thread_tasks.clear()
