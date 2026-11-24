"""Official Antigravity CLI agent over ACP, with Dev Wisp's durable chat journal."""
from __future__ import annotations

import asyncio
import base64
import json
import mimetypes
import os
import re
import shutil
import uuid
from contextlib import suppress
from pathlib import Path

from .antigravity_acp import ACPClient, ACPError, model_catalog, select_options
from .antigravity_quota import AntigravityQuota
from .claude_code import ClaudeCodeError, ClaudeCodeServer, _now

LOGIN_COMMAND = 'agy acp --login'
CPU_ERROR = ('Antigravity 官方 CLI 无法启动：当前虚拟 CPU 缺少 pclmul 指令。'
             '请在虚拟机管理中启用主机 CPU 透传（host），重启虚拟机后再检查。')


def is_antigravity_thread_id(thread_id: str) -> bool:
    try:
        return thread_id.startswith('antigravity:') and bool(uuid.UUID(thread_id.removeprefix('antigravity:')))
    except (ValueError, AttributeError):
        return False


class AntigravityServer(ClaudeCodeServer):
    engine = 'antigravity'
    engine_label = 'Antigravity'
    thread_prefix = 'antigravity:'

    def __init__(self, workspace: Path, database_path: Path, emit, command: str | None = None) -> None:
        super().__init__(command or os.environ.get('DEVWISP_ANTIGRAVITY_COMMAND', 'agy'), workspace, database_path, emit)
        self._connection.execute('CREATE TABLE IF NOT EXISTS antigravity_sessions (thread_id TEXT PRIMARY KEY, session_id TEXT NOT NULL)')
        self._connection.commit()
        self._native_home = Path.home() / '.gemini/antigravity-cli'
        self._readiness: dict | None = None
        self._check_lock = asyncio.Lock()
        self._clients: dict[str, ACPClient] = {}
        self._sessions: dict[str, str] = {}
        self.quota = AntigravityQuota(self._executable, self.check, native_home=self._native_home)

    def _executable(self) -> str | None:
        found = super()._executable()
        if found or self.command != 'agy':
            return found
        # Service managers often omit the installer's default PATH entry.
        candidate = Path.home() / '.local/bin/agy'
        return str(candidate) if candidate.is_file() else None

    def status(self) -> dict:
        return self._readiness or {'installed': self._executable() is not None,
            'available': self._executable() is not None, 'authenticated': None, 'version': None,
            'models': [], 'loginCommand': LOGIN_COMMAND,
            'error': None if self._executable() else '找不到 Antigravity CLI，请先安装官方 agy。'}

    def schedule_native_refresh(self) -> None:
        pass  # Never import Claude's native history into this engine's journal.

    async def refresh_native_threads(self) -> None:
        pass

    async def _spawn(self, cwd: str) -> asyncio.subprocess.Process:
        executable = self._executable()
        if executable is None:
            raise ClaudeCodeError('找不到 Antigravity CLI，请先安装官方 agy。')
        return await asyncio.create_subprocess_exec(executable, 'acp',
            cwd=cwd, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE, limit=16 * 1024 * 1024,
            start_new_session=os.name != 'nt')

    async def _initialize(self, client: ACPClient) -> dict:
        result = await client.call('initialize', {'protocolVersion': 1,
            'clientInfo': {'name': 'devwisp', 'title': 'Dev Wisp', 'version': '0.156.0'},
            'clientCapabilities': {'fs': {'readTextFile': False, 'writeTextFile': False}, 'terminal': False}})
        if result.get('protocolVersion') != 1:
            raise ACPError()
        return result.get('agentCapabilities', {})

    async def check(self, *, force: bool = False) -> dict:
        async with self._check_lock:
            if self._readiness is not None and not force:
                return self.status()
            executable = self._executable()
            result = {'installed': bool(executable), 'available': False, 'authenticated': None,
                      'version': None, 'models': [], 'loginCommand': LOGIN_COMMAND, 'error': None}
            self._readiness = result
            if not executable:
                result['error'] = '找不到 Antigravity CLI，请先安装官方 agy。'
                return result
            process = None
            client = None
            try:
                process = await asyncio.create_subprocess_exec(executable, '--version', cwd=self.workspace,
                    stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, start_new_session=os.name != 'nt')
                stdout, stderr = await asyncio.wait_for(process.communicate(), 10)
                if process.returncode:
                    result['error'] = CPU_ERROR if b'pclmul' in stderr else 'Antigravity CLI 启动失败，请检查本机安装和系统兼容性。'
                    return result
                version = re.search(r'\b\d+\.\d+\.\d+\b', stdout.decode(errors='replace'))
                result.update(available=True, version=version.group() if version else None)
                process = await self._spawn(str(self.workspace))
                async def ignore(*_): pass
                async def deny(*_): return {'outcome': {'outcome': 'cancelled'}}
                client = ACPClient(process, ignore, deny)
                caps = await self._initialize(client)
                session = await client.call('session/new', {'cwd': str(self.workspace), 'mcpServers': []})
                result.update(authenticated=True, models=model_catalog(session.get('configOptions') or [],
                    images=bool(caps.get('promptCapabilities', {}).get('image'))))
            except ACPError as error:
                result.update(authenticated=False if error.code == -32000 else None, error=str(error))
            except (OSError, TimeoutError):
                result['error'] = 'Antigravity 检查失败，请检查本机 CLI 和网络。'
            finally:
                if client is not None:
                    await client.close()
                if process is not None:
                    await self._terminate_process(process)
            return result

    async def create_thread(self, cwd: Path | None = None) -> dict:
        await self.check()
        return await super().create_thread(cwd)

    async def set_workspace(self, thread_id: str, cwd: Path) -> dict[str, str]:
        # ACP session/load requires the original cwd. Changing it would either
        # fail on resume or silently replace the user's native conversation.
        async with self._lock:
            row = self._row(thread_id)
            if str(cwd.resolve()) != row['cwd']:
                saved = self._connection.execute(
                    'SELECT 1 FROM antigravity_sessions WHERE thread_id = ?', (thread_id,)
                ).fetchone()
                if row['running_turn_id'] or saved:
                    raise ClaudeCodeError('Antigravity 已启动的会话不能更换工作目录，请在目标目录新建对话；原有上下文已保留。')
            return await super().set_workspace(thread_id, cwd)

    async def start_turn(self, thread_id: str, prompt: str, **options) -> str:
        state = await self.check()
        if not state['available'] or state.get('authenticated') is not True:
            raise ClaudeCodeError(state.get('error') or '请先完成 Antigravity 登录。')
        # Native ACP supplies its own allowed effort values, rather than Claude's.
        effort = options.get('effort')
        if effort == 'default':
            options['effort'] = None
        if options.get('model') == 'default':
            options['model'] = None
        levels = {e['reasoningEffort'] for m in state['models'] for e in m['supportedReasoningEfforts']}
        if effort and effort != 'default' and effort not in levels:
            raise ClaudeCodeError('Antigravity 不支持所选思考等级，请重新选择模型。')
        self.effort_levels = levels
        return await super().start_turn(thread_id, prompt, **options)

    async def steer_turn(self, thread_id: str, prompt: str, **options) -> str:
        raise ClaudeCodeError('Antigravity 正在回复，请将新消息加入发送队列，完成后会继续发送。')

    async def _configure(self, client: ACPClient, session_id: str, config: list[dict], model, effort) -> None:
        for category, value in (('model', model), ('thought_level', effort)):
            if not value or value == 'default':
                continue
            option = next((o for o in config if o.get('category') == category or
                o.get('id') in ({'model'} if category == 'model' else {'thinking_level', 'effort'})), None)
            if option is None or value not in {o['value'] for o in select_options(option)}:
                raise ClaudeCodeError('Antigravity 当前账户不提供所选模型或思考等级，请检查设置后重新选择。')
            updated = await client.call('session/set_config_option', {'sessionId': session_id, 'configId': option['id'], 'value': value})
            config = updated.get('configOptions', config)

    async def _run_turn(self, thread_id, turn_id, prompt, image_paths, attachment_paths,
                        temporary_directory, model, effort, permission_mode) -> None:
        client = None
        session_id = None
        active = False
        reply = self._live_replies[thread_id]
        text = ''
        status = 'failed'
        error = None
        tools: dict[str, dict] = {}
        workspace = self._row(thread_id)['cwd']

        async def notify(method: str, params: dict) -> None:
            nonlocal text
            if method != 'session/update' or not active or params.get('sessionId') != session_id:
                return
            update = params.get('update', {})
            kind = update.get('sessionUpdate')
            if kind == 'agent_message_chunk':
                content = update.get('content', {})
                if content.get('type') == 'text' and isinstance(content.get('text'), str):
                    delta = content['text']
                    text += delta
                    await self._emit_delta(thread_id, turn_id, reply['id'], delta)
            elif kind == 'agent_thought_chunk':
                delta = update.get('content', {}).get('text')
                if isinstance(delta, str):
                    await self.emit({'type': 'notification', 'method': 'item/reasoning/textDelta',
                        'params': {'threadId': thread_id, 'turnId': turn_id, 'itemId': 'thinking-' + turn_id, 'delta': delta}})
            elif kind in {'tool_call', 'tool_call_update'}:
                tool_id = update.get('toolCallId')
                if not isinstance(tool_id, str):
                    return
                tool = tools.setdefault(tool_id, {})
                tool.update(update)
                inputs = tool.get('rawInput')
                item = {'id': tool_id, 'type': 'mcpToolCall', 'server': 'antigravity',
                    'tool': tool.get('title', tool.get('name', 'Antigravity tool')),
                    'arguments': inputs if isinstance(inputs, dict) else {},
                    'status': {'completed': 'completed', 'failed': 'failed'}.get(tool.get('status'), 'inProgress')}
                output = tool.get('rawOutput')
                if output is None:
                    output = '\n'.join(c.get('content', {}).get('text', '') for c in tool.get('content', []) if c.get('type') == 'content')
                if output:
                    item['result'] = {'content': [{'type': 'text', 'text': output if isinstance(output, str) else json.dumps(output, ensure_ascii=False)}]}
                if item['status'] == 'inProgress':
                    self._live_terminal_items[thread_id][tool_id] = item
                elif not tool.get('_persisted'):
                    tool['_persisted'] = True
                    self._live_terminal_items[thread_id].pop(tool_id, None)
                    self._save_terminal_tool_item(thread_id, turn_id, item)
                await self.emit({'type': 'notification', 'method': 'item/completed' if item['status'] != 'inProgress' else 'item/started',
                    'params': {'threadId': thread_id, 'turnId': turn_id, 'item': item}})

        async def request(method: str, params: dict) -> dict:
            cancelled = {'outcome': {'outcome': 'cancelled'}}
            if method != 'session/request_permission' or not active or params.get('sessionId') != session_id:
                return cancelled
            options = params.get('options', [])
            allow_option = next((o for o in options if o.get('kind') == 'allow_once'), None)
            deny_option = next((o for o in options if o.get('kind') == 'reject_once'), None)
            # Never turn one web approval into an indefinite native allow rule.
            allowed = permission_mode == 'bypassPermissions'
            if not allowed and permission_mode != 'dontAsk' and self._permission_broker and allow_option:
                tool = params.get('toolCall', {})
                allowed = await self._permission_broker.request(thread_id,
                    tool_name=tool.get('name') or tool.get('kind') or 'Antigravity',
                    reason=tool.get('title') or 'Antigravity 请求执行工具操作', cwd=workspace)
            chosen = allow_option if allowed else deny_option
            return {'outcome': {'outcome': 'selected', 'optionId': chosen['optionId']}} if chosen else cancelled

        try:
            process = await self._spawn(workspace)
            self._processes[thread_id] = process
            client = ACPClient(process, notify, request)
            self._clients[thread_id] = client
            caps = await self._initialize(client)
            saved = self._connection.execute('SELECT session_id FROM antigravity_sessions WHERE thread_id = ?', (thread_id,)).fetchone()
            if saved:
                if not caps.get('loadSession'):
                    raise ClaudeCodeError('Antigravity CLI 不支持恢复已有会话，请升级官方 CLI；不会自动丢弃上下文。')
                session_id = saved['session_id']
                session = await client.call('session/load', {'sessionId': session_id, 'cwd': workspace, 'mcpServers': []})
            else:
                session = await client.call('session/new', {'cwd': workspace, 'mcpServers': []})
                session_id = session.get('sessionId')
                if not isinstance(session_id, str) or not session_id:
                    raise ACPError()
                with self._connection:
                    self._connection.execute('INSERT INTO antigravity_sessions VALUES (?, ?)', (thread_id, session_id))
            self._sessions[thread_id] = session_id
            if permission_mode == 'plan':
                modes = (session.get('modes') or {}).get('availableModes', [])
                if not any(mode.get('id') == 'plan' for mode in modes):
                    raise ClaudeCodeError('Antigravity 当前 CLI 未提供只读计划模式，已停止发送。')
                await client.call('session/set_mode', {'sessionId': session_id, 'modeId': 'plan'})
            config = session.get('configOptions') or []
            await self._configure(client, session_id, config, model, effort)
            content = [{'type': 'text', 'text': prompt}]
            if image_paths and not caps.get('promptCapabilities', {}).get('image'):
                raise ClaudeCodeError('当前 Antigravity CLI 不支持图片输入，请升级 CLI 或移除图片后重试。')
            for path in image_paths:
                content.append({'type': 'image', 'mimeType': mimetypes.guess_type(path.name)[0] or 'image/png',
                                'data': base64.b64encode(path.read_bytes()).decode()})
            for path in attachment_paths:
                content.append({'type': 'resource_link', 'uri': path.resolve().as_uri(), 'name': path.name})
            active = True
            result = await client.call('session/prompt', {'sessionId': session_id, 'prompt': content}, timeout=None)
            reason = result.get('stopReason')
            status = 'interrupted' if reason == 'cancelled' else 'completed'
            if reason not in {'end_turn', 'cancelled'}:
                status, error = 'failed', 'Antigravity 提前结束了本轮，请检查额度、上下文或工具执行结果后重试。'
        except asyncio.CancelledError:
            status = 'interrupted'
        except (ACPError, ClaudeCodeError) as failure:
            error = str(failure)
            if isinstance(failure, ACPError) and failure.code == -32000 and self._readiness:
                self._readiness.update(authenticated=False, error=error)
        except Exception:
            error = 'Antigravity 执行失败，请在设置中检查 CLI、登录状态与网络。'
        finally:
            active = False
            async def finalize():
                if client is not None:
                    await client.close()
                process = self._processes.pop(thread_id, None)
                if process is not None:
                    await self._terminate_process(process)
                self._clients.pop(thread_id, None)
                self._sessions.pop(thread_id, None)
                final_status = 'interrupted' if thread_id in self._interrupts else status
                # Ending stdout and a simultaneous Stop can race. Completion and
                # pending-approval cleanup must survive that second cancellation.
                await self._finish_turn(thread_id, turn_id, reply['id'], text or error or '', _now(), final_status, model, effort, error)
                self._live_replies.pop(thread_id, None)
                self._live_terminal_items.pop(thread_id, None)
                self._turn_inputs.pop(thread_id, None)
                self._tasks.pop(thread_id, None)
                self._interrupts.discard(thread_id)
                if temporary_directory:
                    shutil.rmtree(temporary_directory, ignore_errors=True)
            finalizer = asyncio.create_task(finalize())
            while True:
                try:
                    await asyncio.shield(finalizer)
                    break
                except asyncio.CancelledError:
                    if finalizer.cancelled():
                        raise

    async def interrupt(self, thread_id: str, turn_id: str | None = None) -> bool:
        client = self._clients.get(thread_id)
        session_id = self._sessions.get(thread_id)
        if client and session_id and (not turn_id or await self.active_turn_id(thread_id) == turn_id):
            with suppress(ACPError):
                await client.send({'jsonrpc': '2.0', 'method': 'session/cancel', 'params': {'sessionId': session_id}})
        return await super().interrupt(thread_id, turn_id)

    async def delete_thread(self, thread_id: str) -> None:
        await super().delete_thread(thread_id)
        with self._connection:
            self._connection.execute('DELETE FROM antigravity_sessions WHERE thread_id = ?', (thread_id,))
