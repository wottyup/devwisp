#!/usr/bin/env python3
"""Local fake Claude CLI for the shared-web integration tests."""
import asyncio
import json
import os
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path


def write(record):
    print(json.dumps(record, ensure_ascii=False), flush=True)


def now():
    return datetime.now(timezone.utc).isoformat()


def argument(args, name):
    return args[args.index(name) + 1] if name in args else None


def native_record(session, record):
    home = Path(os.environ['CLAUDE_CONFIG_DIR']) / 'projects' / 'fixture'
    home.mkdir(parents=True, exist_ok=True)
    entry = {'timestamp': now(), 'cwd': os.getcwd(), 'uuid': str(uuid.uuid4()), **record}
    with (home / (session + '.jsonl')).open('a', encoding='utf-8') as out:
        out.write(json.dumps(entry, ensure_ascii=False) + '\n')


async def main():
    args = sys.argv[1:]
    session = argument(args, '--session-id') or argument(args, '--resume')
    config = json.loads(argument(args, '--mcp-config') or '{}').get('mcpServers', {})
    web = config.get('devwisp_web')
    input_reader = asyncio.StreamReader()
    loop = asyncio.get_running_loop()
    transport, _ = await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(input_reader), sys.stdin.buffer)
    line = await input_reader.readline()
    incoming = json.loads(line)
    prompt = incoming['message']['content'][0]['text']
    native_record(session, {'type': 'user', 'message': incoming['message']})
    if 'startup-failure' in prompt:
        write({'type': 'system', 'subtype': 'init', 'mcp_servers': [{'name': 'devwisp_web', 'status': 'failed'}]})
        transport.close()
        return
    write({'type': 'system', 'subtype': 'init', 'mcp_servers': [{'name': 'devwisp_web', 'status': 'connected'}] if web else []})
    if 'hold' in prompt:
        write({'type': 'assistant', 'message': {'id': 'hold', 'content': [{'type': 'text', 'text': 'holding'}]}})
        extra = await input_reader.readline()
        if not extra:
            transport.close()
            return
        message = json.loads(extra)['message']
        native_record(session, {'type': 'user', 'message': message})
    child = None
    try:
        if web:
            # Mirror native CLI behavior: merge the MCP-specific env into the
            # parent, making the launcher's environment scrub observable.
            env = {**os.environ, **web.get('env', {})}
            if env.get('DEVWISP_TEST_SITECUSTOMIZE_DIR'):
                env['PYTHONPATH'] = env['DEVWISP_TEST_SITECUSTOMIZE_DIR']
            child = await asyncio.create_subprocess_exec(web['command'], *web.get('args', []), env=env,
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
            async def mcp(identifier, method, params):
                child.stdin.write((json.dumps({'jsonrpc': '2.0', 'id': identifier, 'method': method, 'params': params}) + '\n').encode())
                await child.stdin.drain()
                return json.loads(await child.stdout.readline())
            await mcp(1, 'initialize', {'protocolVersion': '2025-03-26', 'capabilities': {}, 'clientInfo': {'name': 'fake', 'version': '1'}})
            clean = 'unknown'
            proc_env = Path(f'/proc/{child.pid}/environ')
            if proc_env.is_file():
                keys = {entry.split(b'=', 1)[0] for entry in proc_env.read_bytes().split(b'\0') if b'=' in entry}
                clean = 'clean' if not keys.intersection({b'DEVWISP_TEST_PAIR_SECRET', b'TAVILY_API_KEY', b'ANTHROPIC_API_KEY'}) else 'leaked'
            tool_name = 'web_fetch' if 'fetch' in prompt or 'slow' in prompt else 'web_search'
            inputs = {'url': os.environ['DEVWISP_TEST_PAGE_URL'] + ('/slow' if 'slow' in prompt else '/page')} if tool_name == 'web_fetch' else {'queries': ['good', 'bad'] if 'partial' in prompt else ['good']}
            tool_id = 'toolu-' + uuid.uuid4().hex
            block = {'type': 'tool_use', 'id': tool_id, 'name': 'mcp__devwisp_web__' + tool_name, 'input': inputs}
            assistant = {'type': 'assistant', 'message': {'id': 'tool-message', 'content': [block]}}
            write(assistant)
            native_record(session, assistant)
            result = await mcp(2, 'tools/call', {'name': tool_name, 'arguments': inputs})
            result_content = result.get('result', {}).get('content', [])
            tool_result = {'type': 'tool_result', 'tool_use_id': tool_id, 'content': result_content,
                           'is_error': result.get('result', {}).get('isError', False)}
            user = {'type': 'user', 'message': {'role': 'user', 'content': [tool_result]}}
            write(user)
            native_record(session, user)
            text = ('finished env=' + clean + ' tool=' + tool_name
                    + ' error=' + str(tool_result['is_error']).lower()
                    + ' allowed=' + str(argument(args, '--allowedTools')))
        else:
            text = 'finished no-web'
        assistant = {'type': 'assistant', 'message': {'id': 'final', 'content': [{'type': 'text', 'text': text}]}}
        write(assistant)
        native_record(session, assistant)
        if 'hold' in prompt:
            write({'type': 'result', 'subtype': 'success', 'is_error': False, 'result': text})
        write({'type': 'result', 'subtype': 'success', 'is_error': False, 'result': text})
    finally:
        if child is not None:
            if child.stdin and not child.stdin.is_closing():
                child.stdin.close()
            await child.wait()
        transport.close()


if __name__ == '__main__':
    asyncio.run(main())
