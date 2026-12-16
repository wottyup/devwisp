"""Standard newline-framed stdio MCP client of the private web-tools broker.

This subprocess does not read settings or provider credentials. Its explicit
environment contains an ephemeral broker capability and local connection info.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import sys
import weakref
from contextlib import suppress
from typing import Any

NAME = 'devwisp_web'
MAX_REQUEST_BYTES = 32_768
MAX_RESPONSE_BYTES = 1_000_000
MAX_PENDING = 32
PROTOCOLS = {'2024-11-05', '2025-03-26', '2025-06-18'}
TOOLS = [
    {'name': 'web_search', 'description': 'Search the web. Results are source metadata and snippets, not full page text.',
     'annotations': {'readOnlyHint': True, 'openWorldHint': True},
     'inputSchema': {'type': 'object', 'additionalProperties': False, 'required': ['queries'], 'properties': {
         'queries': {'type': 'array', 'minItems': 1, 'maxItems': 4, 'items': {'type': 'string', 'minLength': 1, 'maxLength': 300}}}}},
    {'name': 'web_fetch', 'description': 'Read the actual text of an HTTP(S) page; the result reports truncation.',
     'annotations': {'readOnlyHint': True, 'openWorldHint': True},
     'inputSchema': {'type': 'object', 'additionalProperties': False, 'required': ['url'], 'properties': {
         'url': {'type': 'string', 'minLength': 1, 'maxLength': 2048}}}},
]


def codex_version(capability: str) -> str:
    # Identify the configured peer on loaded threads without exposing its token.
    return '1.0.0+' + hashlib.sha256(capability.encode()).hexdigest()[:24]


def _encoded(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False) + '\n').encode('utf-8')


def _error_result(code: str, message: str, call_id: str | None = None, activity: Any = None) -> dict[str, Any]:
    data: dict[str, Any] = {'error': {'code': code, 'message': message}}
    if isinstance(call_id, str) and len(call_id) <= 128:
        data['callId'] = call_id
    if isinstance(activity, dict):
        data['webActivity'] = activity
    return {'isError': True, 'content': [{'type': 'text', 'text': json.dumps(
        data, ensure_ascii=False, separators=(',', ':'))}]}


def _id_valid(value: Any) -> bool:
    if type(value) is int:
        return abs(value) <= 2**53 - 1
    if not isinstance(value, str) or not 0 < len(value) <= 128:
        return False
    try:
        value.encode('utf-8')
        return True
    except UnicodeEncodeError:
        return False


async def serve(port: int, capability: str) -> None:
    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader(limit=MAX_REQUEST_BYTES)
    input_transport, _ = await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin.buffer)
    output_transport, output_protocol = await loop.connect_write_pipe(asyncio.streams.FlowControlMixin, sys.stdout.buffer)
    output = asyncio.StreamWriter(output_transport, output_protocol, None, loop)
    lock = asyncio.Lock()
    pending: dict[Any, asyncio.Task] = {}
    cancelled: weakref.WeakSet[asyncio.Task] = weakref.WeakSet()
    initialized = False
    registration: asyncio.Task | None = None

    def cancel_once(task: asyncio.Task) -> None:
        if not task.done() and task not in cancelled:
            cancelled.add(task)
            task.cancel()

    async def send(message: dict[str, Any]) -> None:
        try:
            raw = _encoded({'jsonrpc': '2.0', **message})
        except (TypeError, ValueError, UnicodeError):
            raw = _encoded({'jsonrpc': '2.0', 'id': message.get('id'), 'error': {'code': -32603, 'message': 'Invalid response.'}})
        if len(raw) > MAX_RESPONSE_BYTES:
            raw = _encoded({'jsonrpc': '2.0', 'id': message.get('id'), 'result': _error_result(
                'response_too_large', 'The tool response exceeds the allowed size.')})
        async with lock:
            output.write(raw)
            await output.drain()

    async def report_tools_listed() -> None:
        # A host may acknowledge session creation even if its MCP child failed.
        # Tell the broker only after this initialized peer answered tools/list.
        stream = None
        try:
            incoming, stream = await asyncio.wait_for(asyncio.open_connection('127.0.0.1', port), 1)
            stream.write(_encoded({'token': capability, 'name': '__tools_listed__', 'arguments': {}}))
            await asyncio.wait_for(stream.drain(), 1)
            response = json.loads(await asyncio.wait_for(incoming.readline(), 1))
            if isinstance(response, dict) and response.get('ok') is True:
                await incoming.read()
        except (OSError, ValueError, asyncio.TimeoutError):
            pass
        finally:
            if stream is not None:
                stream.close()
                with suppress(OSError):
                    await stream.wait_closed()

    async def call(message_id: Any, name: str, arguments: dict[str, Any], meta: Any) -> None:
        stream = None
        incoming = None
        try:
            incoming, stream = await asyncio.open_connection('127.0.0.1', port, limit=MAX_RESPONSE_BYTES)
            request = {'token': capability, 'name': name, 'arguments': arguments}
            if os.environ.get('DEVWISP_WEB_CODEX') == '1':
                meta = meta if isinstance(meta, dict) else {}
                turn = meta.get('x-codex-turn-metadata')
                turn = turn if isinstance(turn, dict) else {}
                request['codex'] = {'threadId': meta.get('threadId'), 'turnId': turn.get('turn_id'),
                                    'callId': meta.get('callId')}
            raw = _encoded(request)
            if len(raw) > MAX_REQUEST_BYTES:
                await send({'id': message_id, 'result': _error_result('request_too_large', 'The tool request exceeds the allowed size.')})
                return
            stream.write(raw)
            await stream.drain()
            response = await incoming.readline()
            if not response or len(response) > MAX_RESPONSE_BYTES:
                raise ValueError('Invalid broker response.')
            data = json.loads(response)
            if not isinstance(data, dict) or type(data.get('ok')) is not bool:
                raise ValueError('Invalid broker response.')
            if data['ok']:
                content = json.dumps(data['data'], ensure_ascii=False, separators=(',', ':'), allow_nan=False)
                result = {'content': [{'type': 'text', 'text': content}], 'isError': False}
            else:
                result = _error_result(str(data.get('code', 'unavailable'))[:80], str(data.get('message', 'Web tool unavailable.'))[:500],
                                       data.get('callId'), data.get('webActivity'))
            await send({'id': message_id, 'result': result})
        except asyncio.CancelledError:
            # Ask the broker to cancel and wait for its cleanup acknowledgement.
            # EOF remains the fallback if the broker disappears or does not reply.
            if stream is not None:
                if incoming is not None:
                    try:
                        stream.write(b'\n')
                        await stream.drain()
                        await incoming.readline()
                    except (OSError, ValueError):
                        pass
                stream.close()
                with suppress(OSError):
                    await stream.wait_closed()
                stream = None
            with suppress(OSError, RuntimeError):
                await send({'id': message_id, 'error': {'code': -32800, 'message': 'Request cancelled.'}})
            raise
        except (OSError, ValueError, KeyError, TypeError, UnicodeError):
            with suppress(OSError, RuntimeError):
                await send({'id': message_id, 'result': _error_result('unavailable', 'Web tool broker is unavailable.')})
        finally:
            if stream is not None:
                stream.close()
                with suppress(OSError):
                    await stream.wait_closed()
            pending.pop(message_id, None)

    try:
        while True:
            try:
                raw = await reader.readline()
            except ValueError:
                await send({'id': None, 'error': {'code': -32600, 'message': 'Request exceeds the allowed size.'}})
                break
            if not raw:
                break
            if len(raw) > MAX_REQUEST_BYTES or not raw.endswith(b'\n'):
                await send({'id': None, 'error': {'code': -32600, 'message': 'Request exceeds the allowed size or is incomplete.'}})
                break
            try:
                message = json.loads(raw)
            except (ValueError, UnicodeError, RecursionError):
                await send({'id': None, 'error': {'code': -32700, 'message': 'Invalid JSON.'}})
                continue
            if not isinstance(message, dict) or message.get('jsonrpc') != '2.0' or not isinstance(message.get('method'), str):
                await send({'id': None, 'error': {'code': -32600, 'message': 'Invalid request.'}})
                continue
            method = message['method']
            params = message.get('params', {})
            message_id = message.get('id')
            if 'id' not in message:
                if method == 'notifications/cancelled' and isinstance(params, dict):
                    request_id = params.get('requestId')
                    if _id_valid(request_id) and request_id in pending:
                        cancel_once(pending[request_id])
                continue
            if not _id_valid(message_id):
                await send({'id': None, 'error': {'code': -32600, 'message': 'Invalid request ID.'}})
                continue
            if message_id in pending:
                await send({'id': message_id, 'error': {'code': -32600, 'message': 'Request ID is already active.'}})
                continue
            if not isinstance(params, dict):
                await send({'id': message_id, 'error': {'code': -32602, 'message': 'Invalid parameters.'}})
            elif method == 'initialize':
                version = params.get('protocolVersion')
                initialized = True
                peer_version = codex_version(capability) if os.environ.get('DEVWISP_WEB_CODEX') == '1' else '1.0.0'
                await send({'id': message_id, 'result': {'protocolVersion': version if isinstance(version, str) and version in PROTOCOLS else '2025-03-26',
                    'capabilities': {'tools': {}}, 'serverInfo': {'name': NAME, 'version': peer_version}}})
            elif not initialized:
                await send({'id': message_id, 'error': {'code': -32002, 'message': 'Initialize the server first.'}})
            elif method == 'ping':
                await send({'id': message_id, 'result': {}})
            elif method == 'tools/list':
                await send({'id': message_id, 'result': {'tools': TOOLS}})
                if os.environ.get('DEVWISP_WEB_REQUIRE_READY') == '1' and (registration is None or registration.done()):
                    registration = asyncio.create_task(report_tools_listed())
            elif method == 'tools/call':
                name, arguments = params.get('name'), params.get('arguments')
                if not isinstance(name, str) or name not in {'web_search', 'web_fetch'} or not isinstance(arguments, dict):
                    await send({'id': message_id, 'error': {'code': -32602, 'message': 'Unknown tool or invalid arguments.'}})
                elif len(pending) >= MAX_PENDING:
                    await send({'id': message_id, 'result': _error_result('busy', 'Too many pending web tool requests.')})
                else:
                    pending[message_id] = asyncio.create_task(call(message_id, name, arguments, params.get('_meta')))
            else:
                await send({'id': message_id, 'error': {'code': -32601, 'message': 'Method not found.'}})
    finally:
        tasks = tuple(pending.values())
        for task in tasks:
            cancel_once(task)
        await asyncio.gather(*tasks, return_exceptions=True)
        if registration is not None:
            cancel_once(registration)
            await asyncio.gather(registration, return_exceptions=True)
        input_transport.close()
        output.close()


if __name__ == '__main__':
    try:
        broker_port = int(os.environ['DEVWISP_WEB_BROKER_PORT'])
        broker_capability = os.environ['DEVWISP_WEB_CAPABILITY']
        if not 1 <= broker_port <= 65535 or not 32 <= len(broker_capability) <= 128:
            raise ValueError('Invalid capability.')
        asyncio.run(serve(broker_port, broker_capability))
    except (KeyError, OSError, ValueError):
        raise SystemExit(1)
