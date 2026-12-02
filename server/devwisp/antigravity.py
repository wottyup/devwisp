"""Official Antigravity CLI agent over ACP, with Dev Wisp's durable chat journal."""
from __future__ import annotations

import asyncio
import base64
import json
import mimetypes
import os
import re
import shutil
import threading
import uuid
from contextlib import suppress
from pathlib import Path

from .antigravity_acp import ACPClient, ACPError, model_catalog, select_options
from .antigravity_quota import AntigravityQuota
from .antigravity_events import NativeEdits, tool_command, tool_item, tool_path
from .agent_questions_mcp import QuestionBridge
from .claude_code import ClaudeCodeError, ClaudeCodeServer, _now
from .harness_interactions import HarnessQuestionBroker
from .local_usage import normalize_usage, track
from .web_tools_mcp import WebTurnGrant
from .web_tools_policy import enabled

LOGIN_COMMAND = 'agy acp --login'
WEB_TOOLS_CLI_VERSION = '1.5.16'
CPU_ERROR = ('Antigravity 官方 CLI 无法启动：当前虚拟 CPU 缺少 pclmul 指令。'
             '请在虚拟机管理中启用主机 CPU 透传（host），重启虚拟机后再检查。')

# ACP has no separate system-instruction field. Keep these default presentation
# preferences in their own text block, outside the user's stored/displayed text.
REPLY_STYLE_GUIDANCE = '''[Dev Wisp default reply preferences]
Use the user's language. Lead with the answer or what changed and its effect.
For ordinary short replies, prefer one to three brief natural paragraphs. Do not
default to Markdown headings (#, ##, ###), numbered section titles or hyphen
bullet lists. Use a compact list only when requested or when it makes a comparison
or a multi-step procedure easier to follow. Avoid nested outlines and a separate
heading for every point; reserve headings for longer answers that need them.
Explain behavior in plain language; avoid interrupting the explanation with
unnecessary filenames, full paths, class/function names, CSS selectors, property
names or raw code. For a
simple UI fix, describe what the user will see and how it helps. Include technical
details only when they help the user act or assess the result; collect those
details after the explanation, keep file references brief, and put code or
commands in fenced blocks rather than mixing them into prose. Preserve useful
download links, necessary commands, actual errors, validation results and limits.
These are presentation defaults: explicit user requests for code, exact names or
technical detail, required response formats and team/MCP workflow instructions
take precedence. Do not change tool inputs or machine-readable output to satisfy
these preferences.'''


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
        self._native_edits: dict[str, NativeEdits] = {}
        self._admission_lock = asyncio.Lock()
        self._closing = False
        self._shutdown_task: asyncio.Task | None = None
        self.quota = AntigravityQuota(self._executable, self.check, native_home=self._native_home)
        self.questions = HarnessQuestionBroker(emit, self._record_question_answer, event_prefix='agent')

    def _save_terminal_tool_item(self, thread_id, turn_id, item):
        # ACP may complete a tool before a later update supplies its output.
        row = self._row(thread_id)
        messages = json.loads(row['messages_json'])
        for message in messages:
            if message.get('role') == 'tool' and message.get('turnId') == turn_id and message.get('id') == item['id']:
                message['item'] = item
                with self._connection:
                    self._connection.execute('UPDATE claude_threads SET messages_json = ? WHERE thread_id = ?',
                        (json.dumps(messages, ensure_ascii=False), thread_id))
                return
        super()._save_terminal_tool_item(thread_id, turn_id, item)

    def _reconcile_workspace_changes(self, thread_id, turn_id, capture):
        native = self._native_edits.pop(thread_id, None)
        captured = super()._reconcile_workspace_changes(thread_id, turn_id, capture)
        if native is None or not native.files:
            return captured
        changes = {entry['path']: entry for entry in native.changes()}
        if capture is not None and capture.after is not None:
            before, after = capture.baseline, capture.after
            def observed(snapshot, path):
                return (path in snapshot.metadata or path in snapshot.text_files
                        if path in snapshot.paths else snapshot.complete)
            for path in list(changes):
                # Scanned paths are authoritative, including edits reverted by
                # a later command. Unscanned/external paths retain native proof.
                if ((path in before.paths or path in after.paths)
                        and observed(before, path) and observed(after, path)):
                    changes.pop(path)
        for entry in captured or []:
            changes[entry['path']] = entry
        return [changes[path] for path in sorted(changes)]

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

    async def _initialize(self, client: ACPClient, *, require_web_identity: bool = False) -> dict:
        result = await client.call('initialize', {'protocolVersion': 1,
            'clientInfo': {'name': 'devwisp', 'title': 'Dev Wisp', 'version': '0.156.0'},
            'clientCapabilities': {'fs': {'readTextFile': False, 'writeTextFile': False}, 'terminal': False}})
        if result.get('protocolVersion') != 1:
            raise ACPError()
        if require_web_identity:
            agent = result.get('agentInfo')
            if not isinstance(agent, dict) or agent.get('name') != 'Antigravity ACP Server' or agent.get('version') != WEB_TOOLS_CLI_VERSION:
                raise ClaudeCodeError('当前 Antigravity CLI 的共享网页工具身份尚未验证；请关闭共享工具后重试。')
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
        async with self._admission_lock:
            if self._closing:
                raise ClaudeCodeError('Antigravity 正在关闭，无法开始新回复。')
            admission = asyncio.create_task(self._start_turn(thread_id, prompt, **options))
            try:
                return await asyncio.shield(admission)
            except asyncio.CancelledError:
                # Once persistence or start notifications begin, let admission
                # reach the worker's cleanup guard before releasing shutdown.
                while True:
                    try:
                        await asyncio.shield(admission)
                        break
                    except asyncio.CancelledError:
                        if admission.cancelled():
                            break
                    except Exception:
                        break
                raise

    async def _start_turn(self, thread_id: str, prompt: str, **options) -> str:
        state = await self.check()
        if self._closing:
            raise ClaudeCodeError('Antigravity 正在关闭，无法开始新回复。')
        if not state['available'] or state.get('authenticated') is not True:
            raise ClaudeCodeError(state.get('error') or '请先完成 Antigravity 登录。')
        if enabled(options.get('web_tools')) and state.get('version') != WEB_TOOLS_CLI_VERSION:
            raise ClaudeCodeError('当前 Antigravity CLI 版本的共享网页工具身份尚未验证；请关闭共享工具后重试。')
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
        turn_id = await super().start_turn(thread_id, prompt, **options)
        turn_input = self._turn_inputs.get(thread_id)
        task = self._tasks.get(thread_id)
        if turn_input is not None and turn_input.turn_id == turn_id and task is not None:
            # A stop immediately after the HTTP response must not cancel the
            # task before its cleanup handler has even started.
            task.add_done_callback(lambda _: turn_input.ready.set())
            await turn_input.ready.wait()
        return turn_id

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
        shared_tool_ids: set[str] = set()
        tool_names: dict[str, str] = {}
        identity_failure = False
        turn_input = self._turn_inputs.get(thread_id)
        workspace = self._row(thread_id)['cwd']
        edits = NativeEdits(workspace)
        self._native_edits[thread_id] = edits
        cancelled = threading.Event()
        async def ask(questions):
            if not active:
                return {'cancelled': True}
            return await self.questions.ask(thread_id, turn_id, questions, cancelled)
        bridge = QuestionBridge(ask)

        async def notify(method: str, params: dict) -> None:
            nonlocal text, identity_failure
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
                if turn_input and enabled(turn_input.web_tools):
                    name = update.get('name')
                    previous = tool_names.get(tool_id)
                    if name is None:
                        name = previous
                    if (not isinstance(name, str) or not name or (previous is not None and name != previous)
                            or (name.startswith('mcp_devwisp_web_') and name not in {
                                'mcp_devwisp_web_web_search', 'mcp_devwisp_web_web_fetch'})):
                        identity_failure = True
                        raise ClaudeCodeError('Antigravity 未提供可信工具身份，已停止本轮共享网页工具。')
                    tool_names[tool_id] = name
                    if name in {'mcp_devwisp_web_web_search', 'mcp_devwisp_web_web_fetch'}:
                        shared_tool_ids.add(tool_id)
                    if tool_id in shared_tool_ids:
                        # The broker already publishes bounded activity under its
                        # own call ID; ACP may echo the complete page body here.
                        return
                tool = tools.setdefault(tool_id, {})
                tool.update(update)
                item = tool_item(tool, tool_id, workspace)
                if item['status'] == 'inProgress':
                    self._live_terminal_items[thread_id][tool_id] = item
                else:
                    self._live_terminal_items[thread_id].pop(tool_id, None)
                    self._save_terminal_tool_item(thread_id, turn_id, item)
                await self.emit({'type': 'notification', 'method': 'item/completed' if item['status'] != 'inProgress' else 'item/started',
                    'params': {'threadId': thread_id, 'turnId': turn_id, 'item': item}})
                if item['status'] == 'completed' and edits.update(tool):
                    changes = edits.changes()
                    self._save_terminal_tool_item(thread_id, turn_id, {
                        'id': 'workspace-change-' + turn_id, 'type': 'fileChange',
                        'status': 'inProgress', 'changes': changes})
                    await self.emit({'type': 'notification', 'method': 'item/fileChange/patchUpdated', 'params': {
                        'threadId': thread_id, 'turnId': turn_id, 'itemId': 'workspace-change-' + turn_id,
                        'changes': changes}})
            elif kind == 'plan':
                entries = update.get('entries')
                if isinstance(entries, list):
                    await self.emit({'type': 'notification', 'method': 'turn/plan/updated', 'params': {
                        'threadId': thread_id, 'turnId': turn_id, 'plan': [
                            {'step': entry['content'], 'status': {'pending': 'pending', 'in_progress': 'inProgress',
                             'completed': 'completed'}.get(entry.get('status'), 'pending')}
                            for entry in entries if isinstance(entry, dict) and isinstance(entry.get('content'), str)]}})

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
                    reason=tool.get('title') or 'Antigravity 请求执行工具操作', cwd=workspace,
                    command=tool_command(tool), file_path=tool_path(tool))
            chosen = allow_option if allowed else deny_option
            return {'outcome': {'outcome': 'selected', 'optionId': chosen['optionId']}} if chosen else cancelled

        try:
            if turn_input:
                turn_input.ready.set()
            if thread_id in self._interrupts or self._closing:
                raise asyncio.CancelledError
            mcp_servers = [await bridge.start()]
            if turn_input and enabled(turn_input.web_tools):
                broker = self._web_tools_broker
                if broker is None or thread_id in self._interrupts:
                    raise ClaudeCodeError('共享网页工具未授权或轮次已停止。')
                turn_input.web_capability = await broker.bind_turn(WebTurnGrant(
                    thread_id=thread_id, request_id=turn_input.web_request_id, turn_id=turn_id,
                    search=turn_input.web_tools['search'], fetch=turn_input.web_tools['fetch'],
                ))
                config = broker.stdio_config(turn_input.web_capability)
                config['args'] = ['-I', '-S', str(Path(__file__).with_name('web_tools_mcp_launcher.py').resolve())]
                config['env']['DEVWISP_WEB_REQUIRE_READY'] = '1'
                config['env'] = [{'name': key, 'value': value} for key, value in config['env'].items()]
                mcp_servers.append(config)
            process = await self._spawn(workspace)
            self._processes[thread_id] = process
            client = ACPClient(process, notify, request)
            self._clients[thread_id] = client
            caps = await self._initialize(client, require_web_identity=bool(turn_input and enabled(turn_input.web_tools)))
            saved = self._connection.execute('SELECT session_id FROM antigravity_sessions WHERE thread_id = ?', (thread_id,)).fetchone()
            if saved:
                if not caps.get('loadSession'):
                    raise ClaudeCodeError('Antigravity CLI 不支持恢复已有会话，请升级官方 CLI；不会自动丢弃上下文。')
                session_id = saved['session_id']
                session = await client.call('session/load', {'sessionId': session_id, 'cwd': workspace, 'mcpServers': mcp_servers})
            else:
                session = await client.call('session/new', {'cwd': workspace, 'mcpServers': mcp_servers})
                session_id = session.get('sessionId')
                if not isinstance(session_id, str) or not session_id:
                    raise ACPError()
                with self._connection:
                    self._connection.execute('INSERT INTO antigravity_sessions VALUES (?, ?)', (thread_id, session_id))
            self._sessions[thread_id] = session_id
            if turn_input and turn_input.web_capability:
                if not await self._web_tools_broker.wait_for_tools_list(turn_input.web_capability):
                    raise ClaudeCodeError('共享网页工具启动失败，未发送本轮消息；请检查本机 CLI 和工具配置。')
            modes = (session.get('modes') or {}).get('availableModes', [])
            if permission_mode == 'plan':
                if not any(mode.get('id') == 'plan' for mode in modes):
                    raise ClaudeCodeError('Antigravity 当前 CLI 未提供只读计划模式，已停止发送。')
                await client.call('session/set_mode', {'sessionId': session_id, 'modeId': 'plan'})
            elif (session.get('modes') or {}).get('currentModeId') == 'plan':
                mode = next((mode['id'] for mode in modes if mode.get('id') in {'default', 'agent'}), None)
                if mode is None:
                    raise ClaudeCodeError('Antigravity 当前 CLI 未提供执行模式，请检查原生会话设置后继续。')
                await client.call('session/set_mode', {'sessionId': session_id, 'modeId': mode})
            config = session.get('configOptions') or []
            await self._configure(client, session_id, config, model, effort)
            usage_model = model or next((option.get('currentValue') for option in config
                if option.get('category') == 'model' or option.get('id') == 'model'), None)
            if not isinstance(usage_model, str):
                usage_model = None
            content = [{'type': 'text', 'text': prompt}]
            content.append({'type': 'text', 'text':
                'When you need a user choice or clarification, use the devwisp_interactions ask_user_question MCP tool. '
                'Wait for the actual tool response before continuing. A question answer does not grant tool permissions.'})
            content.append({'type': 'text', 'text': REPLY_STYLE_GUIDANCE})
            if image_paths and not caps.get('promptCapabilities', {}).get('image'):
                raise ClaudeCodeError('当前 Antigravity CLI 不支持图片输入，请升级 CLI 或移除图片后重试。')
            for path in image_paths:
                content.append({'type': 'image', 'mimeType': mimetypes.guess_type(path.name)[0] or 'image/png',
                                'data': base64.b64encode(path.read_bytes()).decode()})
            for path in attachment_paths:
                content.append({'type': 'resource_link', 'uri': path.resolve().as_uri(), 'name': path.name})
            active = True
            result = await client.call('session/prompt', {'sessionId': session_id, 'prompt': content}, timeout=None)
            # PromptResponse.usage covers this prompt, including its tool/model
            # iterations. ACP usage_update.used is context occupancy, not spend.
            # Native inputTokens excludes cache reads/writes; thoughtTokens is
            # already part of outputTokens. Keep the ledger's inclusive totals.
            usage = normalize_usage(result.get('usage'), fresh_input=True)
            if any(value is not None for value in usage.values()):
                await track(self._usage_store, 'record', self.engine, thread_id, turn_id,
                    'acp-result', usage_model, usage, scope='summary')
            reason = result.get('stopReason')
            status = 'interrupted' if reason == 'cancelled' else 'completed'
            if reason not in {'end_turn', 'cancelled'}:
                status, error = 'failed', 'Antigravity 提前结束了本轮，请检查额度、上下文或工具执行结果后重试。'
        except asyncio.CancelledError:
            status = 'interrupted'
        except (ACPError, ClaudeCodeError) as failure:
            error = ('Antigravity 未提供可信工具身份，已停止本轮共享网页工具。'
                     if identity_failure else str(failure))
            if isinstance(failure, ACPError) and failure.code == -32000 and self._readiness:
                self._readiness.update(authenticated=False, error=error)
        except Exception:
            error = 'Antigravity 执行失败，请在设置中检查 CLI、登录状态与网络。'
        finally:
            active = False
            cancelled.set()
            async def finalize():
                await self._revoke_web_tools(turn_input)
                await bridge.close()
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
        async with self._lock:
            if self._closing:
                return False
            active_turn = self._row(thread_id)['running_turn_id']
            if not active_turn or (turn_id and turn_id != active_turn):
                return False
            self._interrupts.add(thread_id)
            turn_input = self._turn_inputs.get(thread_id)
            await self._revoke_web_tools(turn_input)
            task = self._tasks.get(thread_id)
            if task and not task.done() and turn_input and not turn_input.ready.is_set():
                ready = asyncio.create_task(turn_input.ready.wait())
                try:
                    await asyncio.wait((task, ready), return_when=asyncio.FIRST_COMPLETED)
                finally:
                    ready.cancel()
                    await asyncio.gather(ready, return_exceptions=True)
            client = self._clients.get(thread_id)
            session_id = self._sessions.get(thread_id)
            if client and session_id:
                with suppress(ACPError):
                    await client.send({'jsonrpc': '2.0', 'method': 'session/cancel', 'params': {'sessionId': session_id}})
            process = self._processes.get(thread_id)
            if process and process.returncode is None:
                await self._terminate_process(process)
            if task and not task.done():
                task.cancel()
            return True

    async def close(self) -> None:
        if self._shutdown_task is None:
            self._closing = True
            self._shutdown_task = asyncio.create_task(self._close_after_admission())
        await asyncio.shield(self._shutdown_task)

    async def _close_after_admission(self) -> None:
        async with self._admission_lock:
            # Drain an in-flight interrupt before closing its database. New
            # interrupts see _closing and no longer touch the connection.
            async with self._lock:
                pass
            await super().close()

    async def delete_thread(self, thread_id: str) -> None:
        await super().delete_thread(thread_id)
        with self._connection:
            self._connection.execute('DELETE FROM antigravity_sessions WHERE thread_id = ?', (thread_id,))
