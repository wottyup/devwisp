"""Local ACP peer that drives the actual turn-scoped stdio web MCP."""
import json
import os
import subprocess
import sys
import time
import uuid
from pathlib import Path


root = Path(__file__).parent
if '--version' in sys.argv:
    print('Antigravity CLI 1.5.16')
    raise SystemExit


def send(value):
    print(json.dumps({'jsonrpc': '2.0', **value}), flush=True)


def update(session, payload):
    send({'method': 'session/update', 'params': {'sessionId': session, 'update': payload}})


def mcp_request(child, method, params, request_id):
    child.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': request_id, 'method': method, 'params': params}) + '\n')
    child.stdin.flush()
    return json.loads(child.stdout.readline())


child = None
session = None
for line in sys.stdin:
    message = json.loads(line)
    method, request_id = message.get('method'), message.get('id')
    params = message.get('params', {})
    with (root / 'web-acp-methods.jsonl').open('a') as log:
        log.write(json.dumps({'method': method, 'servers': [s.get('name') for s in params.get('mcpServers', [])]}) + '\n')
    if method == 'initialize':
        send({'id': request_id, 'result': {'protocolVersion': 1, 'agentCapabilities': {
            'loadSession': True, 'promptCapabilities': {'image': True}}, 'agentInfo': {
                'name': 'Antigravity ACP Server',
                'version': 'other' if (root / 'web-acp-wrong-version').exists() else '1.5.16'}}})
    elif method in {'session/new', 'session/load'}:
        session = params.get('sessionId') or str(uuid.uuid4())
        config = next((s for s in params.get('mcpServers', []) if s.get('name') == 'devwisp_web'), None)
        if config and not (root / 'web-acp-no-start').exists():
            env = {**os.environ, **{entry['name']: entry['value'] for entry in config['env']}}
            try:
                child = subprocess.Popen([config['command'], *config['args']], stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, env=env)
                mcp_request(child, 'initialize', {'protocolVersion': '2025-03-26'}, 1)
                listed = mcp_request(child, 'tools/list', {}, 2)
                (root / ('web-acp-tools-' + str(os.getpid()) + '.json')).write_text(
                    json.dumps([tool['name'] for tool in listed['result']['tools']]))
                if (root / 'web-acp-kill-after-list').exists():
                    child.kill()
                    child.wait(timeout=3)
                    child = None
            except (OSError, ValueError, KeyError, BrokenPipeError):
                child = None  # Real CLI can still return success when MCP startup fails.
        send({'id': request_id, 'result': {'sessionId': session, 'configOptions': []}})
    elif method == 'session/prompt':
        command = json.loads(params['prompt'][0]['text'])
        if command.get('unidentified'):
            update(session, {'sessionUpdate': 'tool_call', 'toolCallId': 'unknown',
                             'kind': 'other', 'status': 'completed', 'rawOutput': 'PRIVATE PAGE BODY'})
        for index, call in enumerate(command.get('calls', [])):
            name = call['name']
            tool_id = f'acp-{index}'
            update(session, {'sessionUpdate': 'tool_call', 'toolCallId': tool_id,
                             'name': 'mcp_devwisp_web_' + name, 'kind': 'other',
                             'title': 'Run mcp_devwisp_web_' + name, 'status': 'in_progress'})
            result = mcp_request(child, 'tools/call', {'name': name, 'arguments': call['arguments']}, 10 + index)
            update(session, {'sessionUpdate': 'tool_call_update', 'toolCallId': tool_id,
                             'status': 'failed' if result.get('result', {}).get('isError') else 'completed',
                             'rawOutput': json.dumps(result)})
        if command.get('ordinary'):
            update(session, {'sessionUpdate': 'tool_call', 'toolCallId': 'ordinary', 'name': 'terminal',
                             'kind': 'execute', 'title': 'Run command', 'status': 'completed',
                             'rawInput': {'command': 'echo ok'}, 'rawOutput': 'ok'})
        update(session, {'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': 'local reply'}})
        if command.get('wait'):
            time.sleep(60)
        if command.get('crash'):
            raise SystemExit(1)
        send({'id': request_id, 'result': {'stopReason': 'end_turn'}})
    elif method == 'session/cancel':
        continue
    else:
        send({'id': request_id, 'result': {}})
