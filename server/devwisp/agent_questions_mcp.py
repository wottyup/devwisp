"""Private turn-scoped question bridge, exposed through standard stdio MCP."""
from __future__ import annotations

import asyncio
import hmac
import json
import os
import secrets
import socket
import sys
import threading
from contextlib import suppress
from pathlib import Path

TOOL = 'ask_user_question'
SCHEMA = {'type': 'object', 'properties': {'questions': {'type': 'array', 'minItems': 1, 'maxItems': 8,
    'items': {'type': 'object', 'properties': {
        'id': {'type': 'string'}, 'header': {'type': 'string'}, 'question': {'type': 'string'},
        'multiSelect': {'type': 'boolean'}, 'options': {'type': 'array', 'maxItems': 12, 'items': {
            'type': 'object', 'properties': {'label': {'type': 'string'}, 'description': {'type': 'string'}},
            'required': ['label']}}}, 'required': ['question']}}}, 'required': ['questions']}


def normalize_questions(value):
    if not isinstance(value, list) or not 1 <= len(value) <= 8:
        raise ValueError('Provide between one and eight questions.')
    result = []
    for index, question in enumerate(value):
        if not isinstance(question, dict):
            raise ValueError('Invalid question.')
        text = question.get('question')
        if not isinstance(text, str) or not text.strip() or len(text) > 8000:
            raise ValueError('Provide a non-empty question, up to 8000 characters.')
        options = question.get('options', [])
        if not isinstance(options, list) or len(options) > 12:
            raise ValueError('Invalid question options.')
        parsed = []
        for option in options:
            label = option.get('label') if isinstance(option, dict) else None
            description = option.get('description', '') if isinstance(option, dict) else ''
            if (not isinstance(label, str) or not label.strip() or len(label) > 300
                    or not isinstance(description, str) or len(description) > 1000):
                raise ValueError('Invalid question option.')
            parsed.append({'label': label.strip(), 'description': description})
        if len({o['label'] for o in parsed}) != len(parsed):
            raise ValueError('Question options must have unique labels.')
        # Generate IDs ourselves; callers cannot impersonate pending questions.
        result.append({'id': str(index), 'header': str(question.get('header') or '')[:200],
            'question': text.strip(), 'multiSelect': question.get('multiSelect') is True, 'options': parsed})
    return result


class QuestionBridge:
    def __init__(self, ask):
        self.ask = ask
        self.secret = secrets.token_urlsafe(32)
        self.server = None
        self.handlers = set()

    async def start(self):
        self.server = await asyncio.start_server(self._handle, '127.0.0.1', 0, limit=65536)
        port = self.server.sockets[0].getsockname()[1]
        return {'name': 'devwisp_interactions', 'command': sys.executable,
            'args': [str(Path(__file__).resolve())], 'env': [
                {'name': 'DEVWISP_QUESTION_PORT', 'value': str(port)},
                {'name': 'DEVWISP_QUESTION_TOKEN', 'value': self.secret}]}

    async def _handle(self, reader, writer):
        task = asyncio.current_task()
        self.handlers.add(task)
        children = []
        try:
            data = json.loads(await asyncio.wait_for(reader.readline(), 8))
            token = data.get('token') if isinstance(data, dict) else None
            if not isinstance(token, str) or not hmac.compare_digest(token, self.secret):
                return
            questions = normalize_questions(data.get('questions'))
            answer = asyncio.create_task(self.ask(questions))
            disconnected = asyncio.create_task(reader.read(1))
            children = [answer, disconnected]
            done, _ = await asyncio.wait(children, timeout=600, return_when=asyncio.FIRST_COMPLETED)
            result = answer.result() if answer in done else {'cancelled': True}
            writer.write((json.dumps(result, ensure_ascii=False) + '\n').encode())
            await writer.drain()
        except (OSError, ValueError, TimeoutError):
            with suppress(OSError):
                writer.write(b'{"error":"Question request unavailable or invalid."}\n')
                await writer.drain()
        finally:
            for child in children:
                child.cancel()
            await asyncio.gather(*children, return_exceptions=True)
            writer.close()
            with suppress(OSError):
                await writer.wait_closed()
            self.handlers.discard(task)

    async def close(self):
        if self.server:
            self.server.close()
            await self.server.wait_closed()
        handlers = tuple(self.handlers)
        for task in handlers:
            task.cancel()
        await asyncio.gather(*handlers, return_exceptions=True)


def serve():
    lock = threading.Lock()
    def send(value):
        with lock:
            print(json.dumps({'jsonrpc': '2.0', **value}), flush=True)
    def answer(message_id, arguments):
        try:
            questions = normalize_questions(arguments.get('questions'))
            with socket.create_connection(('127.0.0.1', int(os.environ['DEVWISP_QUESTION_PORT'])), timeout=8) as stream:
                stream.settimeout(610)
                stream.sendall((json.dumps({'token': os.environ['DEVWISP_QUESTION_TOKEN'], 'questions': questions}) + '\n').encode())
                with stream.makefile('rb') as file:
                    raw = file.readline(1024 * 1024 + 1)
                if len(raw) > 1024 * 1024:
                    raise ValueError()
                result = json.loads(raw)
            send({'id': message_id, 'result': {'content': [{'type': 'text', 'text': json.dumps(result, ensure_ascii=False)}],
                'isError': 'error' in result}})
        except (OSError, ValueError, KeyError, AttributeError):
            send({'id': message_id, 'result': {'isError': True, 'content': [
                {'type': 'text', 'text': 'Question unavailable or invalid. Do not assume an answer or approval.'}]}})
    while raw := sys.stdin.buffer.readline(65537):
        if len(raw) > 65536:
            return
        try:
            message = json.loads(raw)
            if not isinstance(message, dict):
                continue
            method, message_id = message.get('method'), message.get('id')
            params = message.get('params') or {}
            if message_id is None:
                continue
            if method == 'initialize':
                send({'id': message_id, 'result': {'protocolVersion': params.get('protocolVersion', '2025-03-26'),
                    'capabilities': {'tools': {}}, 'serverInfo': {'name': 'devwisp_interactions', 'version': '1.0.0'}}})
            elif method == 'tools/list':
                send({'id': message_id, 'result': {'tools': [{'name': TOOL, 'inputSchema': SCHEMA,
                    'description': 'Ask the user for choices or clarification in the Dev Wisp chat UI. Wait for their actual answer before continuing. Supports single/multiple selections and free text. This does not grant tool permissions.'}]}})
            elif method == 'tools/call' and params.get('name') == TOOL:
                threading.Thread(target=answer, args=(message_id, params.get('arguments')), daemon=True).start()
            elif method == 'ping':
                send({'id': message_id, 'result': {}})
            else:
                send({'id': message_id, 'error': {'code': -32601, 'message': 'Unsupported method or tool'}})
        except (ValueError, TypeError, AttributeError):
            continue


if __name__ == '__main__':
    serve()
