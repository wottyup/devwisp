"""Match Codex MCP transport requests to native app-server items and turn grants."""
from __future__ import annotations

import asyncio
import logging
import secrets
import sqlite3
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from .web_tools_mcp import WebToolsBroker, WebTurnGrant
from .web_tools_mcp_stdio import NAME, codex_version
from .web_tools_policy import enabled

if TYPE_CHECKING:
    from .shared_state import SharedStateStore

logger = logging.getLogger(__name__)


@dataclass
class _Call:
    name: str
    arguments: dict[str, Any]
    result: asyncio.Task | None = None


@dataclass
class _Turn:
    policy: dict[str, bool]
    turn_id: str | None = None
    grant: str | None = None
    calls: dict[str, _Call | None] = field(default_factory=dict)
    changed: asyncio.Event = field(default_factory=asyncio.Event)


class CodexWebTools:
    def __init__(self, broker: WebToolsBroker, store: SharedStateStore) -> None:
        self.broker = broker
        self.store = store
        self.clients: dict[str, str] = {}
        self.turns: dict[str, _Turn] = {}
        broker.codex_call = self.receive

    def config(self, client: str) -> dict[str, Any]:
        config = self.broker.stdio_config(client, codex=True)
        config.pop('name')
        return config

    def ready(self, thread_id: str, inventory: dict, policy: dict[str, bool]) -> bool:
        client = self.clients.get(thread_id)
        servers = inventory.get('data') if isinstance(inventory, dict) else None
        if not client or not isinstance(servers, list):
            return False
        for server in servers:
            if not isinstance(server, dict) or server.get('name') != NAME:
                continue
            info, tools = server.get('serverInfo'), server.get('tools')
            return (server.get('runtimeStatus') == 'connected'
                    and isinstance(info, dict) and info.get('version') == codex_version(client)
                    and isinstance(tools, dict)
                    and all(f'web_{kind}' in tools for kind, allowed in policy.items() if allowed))
        return False

    async def begin(self, thread_id: str, policy: dict[str, bool]) -> None:
        await self.finish(thread_id)
        self.turns[thread_id] = _Turn(policy)

    async def accept(self, thread_id: str, turn_id: str, request_id: str | None, policy: dict[str, bool],
                     completed: bool) -> None:
        # Only the response to our own turn/start can authorize network access.
        # Tool notifications and the stdio request can both arrive before it.
        try:
            self.store.record_codex_web_policy(thread_id, turn_id, policy)
        except sqlite3.Error:
            logger.exception('Could not save the accepted Codex web policy')
        state = self.turns.get(thread_id)
        if not state:
            return
        if completed or state.turn_id not in (None, turn_id):
            await self.finish(thread_id)
            return
        state.turn_id = turn_id
        if enabled(policy):
            grant = WebTurnGrant(thread_id, request_id or secrets.token_hex(16), turn_id, **policy)
            state.grant = await self.broker.bind_turn(grant)
            if self.turns.get(thread_id) is not state:
                await self.broker.revoke_turn(state.grant)
        state.changed.set()

    def observe(self, method: str, thread_id: str, turn_id: str, params: dict) -> None:
        state = self.turns.get(thread_id)
        if not state or state.turn_id not in (None, turn_id):
            return
        if method == 'turn/started':
            state.turn_id = turn_id
        if turn_id != state.turn_id:
            return
        if method in ('turn/started', 'turn/completed') and isinstance(params.get('turn'), dict):
            params['turn']['webTools'] = dict(state.policy)
        item = params.get('item')
        if not isinstance(item, dict) or item.get('type') != 'mcpToolCall' or item.get('server') != NAME:
            return
        call_id, name = item.get('id'), item.get('tool')
        if not isinstance(call_id, str) or name not in ('web_search', 'web_fetch'):
            return
        if method == 'item/started' and isinstance(item.get('arguments'), dict):
            state.calls.setdefault(call_id, _Call(name, item['arguments']))
        elif method == 'item/completed':
            call = state.calls.get(call_id)
            if call and call.result and not call.result.done():
                call.result.cancel()
            state.calls[call_id] = None
        state.changed.set()

    async def receive(self, client: str, ids: Any, name: Any, arguments: Any) -> dict:
        denied = {'ok': False, 'code': 'unauthorized', 'message': 'No matching authorized Codex web tool call.'}
        if not isinstance(ids, dict) or not all(isinstance(ids.get(k), str) and ids[k] for k in ('threadId', 'turnId', 'callId')):
            return denied
        thread_id, turn_id, call_id = ids['threadId'], ids['turnId'], ids['callId']
        state = self.turns.get(thread_id)
        if not state or self.clients.get(thread_id) != client or name not in ('web_search', 'web_fetch'):
            return denied
        if not state.policy['search' if name == 'web_search' else 'fetch']:
            return denied

        async def wait_for_item() -> None:
            while self.turns.get(thread_id) is state and state.turn_id in (None, turn_id):
                if state.grant and call_id in state.calls:
                    return
                state.changed.clear()
                await state.changed.wait()

        try:
            await asyncio.wait_for(wait_for_item(), timeout=5)
        except asyncio.TimeoutError:
            return denied
        if self.turns.get(thread_id) is not state or state.turn_id != turn_id or not state.grant:
            return denied
        call = state.calls.get(call_id)
        if not call or call.name != name or call.arguments != arguments:
            return denied
        # A direct MCP RPC can copy metadata. It cannot create a native item,
        # change its arguments, consume its reply, or schedule a second search.
        if call.result is None:
            call.result = self.broker.native_call(state.grant, call.name, call.arguments)
        if call.result is None:
            return denied
        try:
            result = await asyncio.shield(call.result)
        except asyncio.CancelledError:
            if not call.result.cancelled():
                raise
            return denied
        return result if self.turns.get(thread_id) is state and state.calls.get(call_id) is call else denied

    async def finish(self, thread_id: str, turn_id: str | None = None) -> None:
        state = self.turns.get(thread_id)
        if not state or (turn_id and state.turn_id != turn_id):
            return
        self.turns.pop(thread_id)
        state.changed.set()
        if state.grant:
            await self.broker.revoke_turn(state.grant)

    async def reset(self) -> None:
        self.clients.clear()
        for thread_id in tuple(self.turns):
            await self.finish(thread_id)
