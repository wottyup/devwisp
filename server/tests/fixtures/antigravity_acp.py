"""Deterministic ACP peer for subprocess integration tests, not a model emulator."""
import json
import sys
import time
import uuid
from pathlib import Path


def send(value):
    print(json.dumps({'jsonrpc': '2.0', **value}), flush=True)


state = Path(__file__).parent

if '--version' in sys.argv:
    if (state / 'cpu-error').exists():
        sys.stderr.write('pclmul: private-diagnostic')
        sys.exit(1)
    print('Antigravity CLI 1.5.16')
    sys.exit()

options = [
    {'id': 'model', 'name': 'Model', 'category': 'model', 'type': 'select', 'currentValue': 'gemini-test',
     'options': [{'value': 'gemini-test', 'name': 'Test Gemini'}]},
    {'id': 'thinking', 'name': 'Thinking', 'category': 'thought_level', 'type': 'select', 'currentValue': 'low',
     'options': [{'value': 'low', 'name': 'Low'}, {'value': 'high', 'name': 'High'}]},
]
session_id = None
for line in sys.stdin:
    value = json.loads(line)
    method, request_id = value.get('method'), value.get('id')
    params = value.get('params', {})
    with (state / 'rpc.jsonl').open('a') as log:
        log.write(json.dumps(value) + '\n')
    if method == 'initialize':
        send({'id': request_id, 'result': {'protocolVersion': 1, 'agentCapabilities': {
            'loadSession': True, 'promptCapabilities': {'image': True}}}})
    elif method in {'session/new', 'session/load'}:
        if (state / 'auth-error').exists():
            send({'id': request_id, 'error': {'code': -32000, 'message': 'private-credential'}})
            continue
        session_id = params.get('sessionId') or str(uuid.uuid4())
        # History replay during load must not be streamed as a new reply.
        if method == 'session/load':
            send({'method': 'session/update', 'params': {'sessionId': session_id, 'update': {
                'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': 'old history'}}}})
        send({'id': request_id, 'result': {'sessionId': session_id, 'configOptions': options}})
    elif method == 'session/set_config_option':
        send({'id': request_id, 'result': {'configOptions': options}})
    elif method == 'session/prompt':
        prompt = json.loads(params['prompt'][0]['text'])
        def update(data):
            send({'method': 'session/update', 'params': {'sessionId': session_id, 'update': data}})
        # An update for another native session must be ignored.
        send({'method': 'session/update', 'params': {'sessionId': 'other', 'update': {
            'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': 'wrong session'}}}})
        if prompt.get('permission'):
            send({'id': 'approval-1', 'method': 'session/request_permission', 'params': {
                'sessionId': session_id, 'toolCall': {'toolCallId': 'call-1', 'title': 'Write test.txt', 'kind': 'edit'},
                'options': [{'optionId': 'once', 'kind': 'allow_once', 'name': 'Allow once'},
                            {'optionId': 'forever', 'kind': 'allow_always', 'name': 'Allow always'},
                            {'optionId': 'no', 'kind': 'reject_once', 'name': 'Deny'}]}})
            decision = json.loads(sys.stdin.readline())
            with (state / 'decisions.jsonl').open('a') as log:
                log.write(json.dumps(decision) + '\n')
            if decision.get('result', {}).get('outcome', {}).get('optionId') != 'once':
                send({'id': request_id, 'result': {'stopReason': 'end_turn'}})
                continue
        for path, text in prompt.get('writes', {}).items():
            Path(path).write_text(text)
        update({'sessionUpdate': 'tool_call', 'toolCallId': 'call-1', 'title': 'Run command', 'kind': 'execute', 'status': 'in_progress', 'rawInput': {'command': 'echo OK'}})
        update({'sessionUpdate': 'tool_call_update', 'toolCallId': 'call-1', 'status': 'completed', 'rawOutput': 'OK'})
        update({'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': 'Hello '}})
        if prompt.get('wait'):
            time.sleep(60)
        if prompt.get('crash'):
            sys.stderr.write('private-credential')
            sys.exit(1)
        update({'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': 'world'}})
        send({'id': request_id, 'result': {'stopReason': prompt.get('stopReason', 'end_turn')}})
    else:
        send({'id': request_id, 'error': {'code': -32601, 'message': 'Unsupported'}})
