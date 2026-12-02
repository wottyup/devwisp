"""Deterministic ACP peer for subprocess integration tests, not a model emulator."""
import json
import os
import subprocess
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
mcp_servers = []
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
        mcp_servers = params.get('mcpServers', [])
        if (state / 'auth-error').exists():
            send({'id': request_id, 'error': {'code': -32000, 'message': 'private-credential'}})
            continue
        session_id = params.get('sessionId') or str(uuid.uuid4())
        # History replay during load must not be streamed as a new reply.
        if method == 'session/load':
            send({'method': 'session/update', 'params': {'sessionId': session_id, 'update': {
                'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': 'old history'}}}})
            send({'method': 'session/update', 'params': {'sessionId': session_id, 'update': {
                'sessionUpdate': 'usage_update', 'used': 500000, 'size': 1048576}}})
        send({'id': request_id, 'result': {'sessionId': session_id, 'configOptions': options,
            **({'modes': {'currentModeId': (state / ('mode-' + session_id)).read_text() if (state / ('mode-' + session_id)).exists() else 'default', 'availableModes': [
                {'id': 'default', 'name': 'Default'}, {'id': 'plan', 'name': 'Plan'}]}}
                if (state / 'plan-mode').exists() else {})}})
    elif method == 'session/set_mode':
        (state / ('mode-' + session_id)).write_text(params['modeId'])
        send({'id': request_id, 'result': {}})
    elif method == 'session/set_config_option':
        send({'id': request_id, 'result': {'configOptions': options}})
    elif method == 'session/prompt':
        prompt = {'teamWorkflow': True} if (state / 'team-workflow').exists() else json.loads(params['prompt'][0]['text'])
        if (state / 'team-wait').exists():
            prompt['wait'] = True
        def update(data):
            send({'method': 'session/update', 'params': {'sessionId': session_id, 'update': data}})
        if prompt.get('teamCalls') or prompt.get('teamWorkflow'):
            config = next(s for s in mcp_servers if s['name'] == 'devwisp_team')
            child = subprocess.Popen([config['command'], *config['args']], stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                env={**os.environ, **{entry['name']: entry['value'] for entry in config['env']}})
            try:
                def team_rpc(method, params):
                    child.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params})+'\n')
                    child.stdin.flush()
                    return json.loads(child.stdout.readline())['result']
                def team_call(name, arguments=None):
                    result = team_rpc('tools/call', {'name': name, 'arguments': arguments or {}})
                    assert not result.get('isError'), result
                    return json.loads(result['content'][0]['text'])
                team_rpc('initialize', {'protocolVersion': '2025-03-26'})
                assert len(team_rpc('tools/list', {})['tools']) == 5
                if prompt.get('teamWorkflow'):
                    team = team_call('get_team')
                    incoming = team_call('read_messages')['messages']
                    if team['self'] == team['manager']:
                        reports = [m for m in incoming if m['kind'] == 'review_request']
                        if reports:
                            team_call('publish_review', {'request_id': 'passed', 'status': 'passed',
                                'text': 'Antigravity reviewed the group result', 'validation': 'Deterministic native MCP integration checked'})
                        else:
                            team_call('send_message', {'request_id': 'assign', 'text': 'Implement and request review',
                                'to': [m['id'] for m in team['members'] if m['id'] != team['self']], 'kind': 'handoff'})
                    else:
                        team_call('send_message', {'request_id': 'result', 'text': 'Antigravity checked the work',
                            'to': [team['manager']], 'kind': 'review_request'})
                else:
                    results = [team_call(call['name'], call.get('arguments')) for call in prompt['teamCalls']]
                    (state / 'team-results.json').write_text(json.dumps(results))
            finally:
                child.stdin.close()
                child.wait(timeout=3)
        for used in prompt.get('contextUsed', []):
            update({'sessionUpdate': 'usage_update', 'used': used, 'size': 1048576})
        # An update for another native session must be ignored.
        send({'method': 'session/update', 'params': {'sessionId': 'other', 'update': {
            'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': 'wrong session'}}}})
        if prompt.get('permission'):
            send({'id': 'approval-1', 'method': 'session/request_permission', 'params': {
                'sessionId': session_id, 'toolCall': {'toolCallId': 'call-1', 'title': 'Write test.txt', 'kind': 'edit',
                    'rawInput': {'path': 'test.txt', 'command': 'echo test'}},
                'options': [{'optionId': 'once', 'kind': 'allow_once', 'name': 'Allow once'},
                            {'optionId': 'forever', 'kind': 'allow_always', 'name': 'Allow always'},
                            {'optionId': 'no', 'kind': 'reject_once', 'name': 'Deny'}]}})
            decision = json.loads(sys.stdin.readline())
            with (state / 'decisions.jsonl').open('a') as log:
                log.write(json.dumps(decision) + '\n')
            if decision.get('result', {}).get('outcome', {}).get('optionId') != 'once':
                send({'id': request_id, 'result': {'stopReason': 'end_turn'}})
                continue
        if prompt.get('questions'):
            config = next(s for s in mcp_servers if s['name'] == 'devwisp_interactions')
            child = subprocess.Popen([config['command'], *config['args']], stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                env={**os.environ, **{entry['name']: entry['value'] for entry in config['env']}})
            try:
                def rpc(method, params, identifier):
                    child.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': identifier, 'method': method, 'params': params})+'\n')
                    child.stdin.flush()
                    return json.loads(child.stdout.readline())
                rpc('initialize', {'protocolVersion': '2025-03-26'}, 1)
                assert rpc('tools/list', {}, 2)['result']['tools'][0]['name'] == 'ask_user_question'
                response = rpc('tools/call', {'name': 'ask_user_question', 'arguments': {'questions': prompt['questions']}}, 3)
                (state/'question-result.json').write_text(json.dumps(response))
            finally:
                child.stdin.close()
                child.wait(timeout=3)
        if prompt.get('thought'):
            update({'sessionUpdate': 'agent_thought_chunk', 'content': {'type': 'text', 'text': 'Inspecting the workspace'}})
            update({'sessionUpdate': 'plan', 'entries': [{'content': 'Update a file', 'status': 'in_progress'}]})
        for index, edit in enumerate(prompt.get('edits', [])):
            status = edit.get('status', 'completed')
            if status == 'completed':
                Path(edit['path']).write_text(edit['newText'])
            update({'sessionUpdate': 'tool_call', 'toolCallId': f'edit-{index}', 'kind': 'edit', 'title': 'Editing source',
                'status': 'in_progress', **({'locations': [{'path': edit['path']}], 'rawInput': {'TargetFile': edit['path']}}
                    if edit.get('pathOnly') else {'content': [{'type': 'diff', **edit}]})})
            update({'sessionUpdate': 'tool_call_update', 'toolCallId': f'edit-{index}', 'status': status})
        if prompt.get('lateEditOutput'):
            update({'sessionUpdate': 'tool_call_update', 'toolCallId': 'edit-0', 'rawOutput': 'Saved'})
        for path, text in prompt.get('writes', {}).items():
            Path(path).write_text(text)
        for index, tool in enumerate(prompt.get('webTools', [])):
            tool_id = f'web-{index}'
            update({'sessionUpdate': 'tool_call', 'toolCallId': tool_id,
                    'kind': tool['kind'], 'title': tool.get('title', 'Fixture tool'),
                    'status': 'in_progress', 'rawInput': tool.get('rawInput', {})})
            update({'sessionUpdate': 'tool_call_update', 'toolCallId': tool_id,
                    'status': tool.get('status', 'completed'), 'rawOutput': tool.get('rawOutput', '')})
            if 'lateOutput' in tool:
                update({'sessionUpdate': 'tool_call_update', 'toolCallId': tool_id, 'rawOutput': tool['lateOutput']})
        update({'sessionUpdate': 'tool_call', 'toolCallId': 'call-1', 'title': 'Run command', 'kind': 'execute', 'status': 'in_progress', 'rawInput': {'command': 'echo OK'}})
        update({'sessionUpdate': 'tool_call_update', 'toolCallId': 'call-1', 'status': 'completed', 'rawOutput': 'OK'})
        if prompt.get('lateOutput'):
            update({'sessionUpdate': 'tool_call_update', 'toolCallId': 'call-1', 'rawOutput': 'Final output'})
        reply_text = prompt.get('reply', 'Hello world')
        update({'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': reply_text[:6]}})
        if prompt.get('wait'):
            time.sleep(60)
        if prompt.get('crash'):
            sys.stderr.write('private-credential')
            sys.exit(1)
        update({'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': reply_text[6:]}})
        send({'id': request_id, 'result': {'stopReason': prompt.get('stopReason', 'end_turn'),
            **({'usage': prompt['usage']} if 'usage' in prompt else {})}})
    else:
        send({'id': request_id, 'error': {'code': -32601, 'message': 'Unsupported'}})
