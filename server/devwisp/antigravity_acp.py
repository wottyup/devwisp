"""Small ACP v1 stdio transport; never expose raw native diagnostics."""
from __future__ import annotations

import asyncio
import json
from contextlib import suppress
from typing import Any, Awaitable, Callable


class ACPError(RuntimeError):
    def __init__(self, code: int | None = None) -> None:
        self.code = code
        super().__init__(
            'Antigravity 尚未登录，请在设置中打开登录终端，完成 Google 授权。'
            if code == -32000 else
            'Antigravity 通信失败，请检查本机 CLI、登录状态与网络；已有记录已保留。'
        )


class ACPClient:
    def __init__(self, process: asyncio.subprocess.Process,
                 notify: Callable[[str, dict], Awaitable[None]],
                 request: Callable[[str, dict], Awaitable[dict]]) -> None:
        self.process = process
        self.notify = notify
        self.request = request
        self.pending: dict[int, asyncio.Future] = {}
        self.handlers: set[asyncio.Task] = set()
        self.serial = 0
        self.write_lock = asyncio.Lock()
        self.reader = asyncio.create_task(self._read())
        self.stderr = asyncio.create_task(self._discard_stderr())

    async def send(self, message: dict) -> None:
        async with self.write_lock:
            if self.process.stdin is None or self.process.returncode is not None:
                raise ACPError()
            try:
                self.process.stdin.write((json.dumps(message, ensure_ascii=False) + '\n').encode())
                await self.process.stdin.drain()
            except (OSError, RuntimeError) as error:
                raise ACPError() from error

    async def call(self, method: str, params: dict, *, timeout: float | None = 30) -> dict:
        self.serial += 1
        request_id = self.serial
        future = asyncio.get_running_loop().create_future()
        self.pending[request_id] = future
        try:
            await self.send({'jsonrpc': '2.0', 'id': request_id, 'method': method, 'params': params})
            return await asyncio.wait_for(future, timeout)
        except TimeoutError as error:
            raise ACPError() from error
        finally:
            self.pending.pop(request_id, None)
            if not future.done():
                future.cancel()

    async def _handle(self, message: dict) -> None:
        try:
            result = await self.request(message['method'], message.get('params', {}))
            reply = {'result': result}
        except asyncio.CancelledError:
            # ACP requires pending permissions to resolve as cancelled.
            reply = {'result': {'outcome': {'outcome': 'cancelled'}}}
        except Exception:
            reply = {'error': {'code': -32601, 'message': 'Unsupported client request'}}
        with suppress(ACPError):
            await self.send({'jsonrpc': '2.0', 'id': message['id'], **reply})

    async def _read(self) -> None:
        try:
            assert self.process.stdout is not None
            while raw := await self.process.stdout.readline():
                message = json.loads(raw)
                if not isinstance(message, dict) or message.get('jsonrpc') != '2.0':
                    raise ACPError()
                if isinstance(message.get('method'), str):
                    if 'id' in message:
                        task = asyncio.create_task(self._handle(message))
                        self.handlers.add(task)
                        task.add_done_callback(self.handlers.discard)
                    else:
                        await self.notify(message['method'], message.get('params', {}))
                elif 'id' in message:
                    future = self.pending.get(message['id'])
                    if future is not None and not future.done():
                        if 'error' in message:
                            error = message['error']
                            future.set_exception(ACPError(error.get('code') if isinstance(error, dict) else None))
                        elif isinstance(message.get('result'), dict):
                            future.set_result(message['result'])
                        else:
                            future.set_exception(ACPError())
        except (ValueError, OSError, RuntimeError, TypeError):
            pass
        finally:
            for future in self.pending.values():
                if not future.done():
                    future.set_exception(ACPError())

    async def _discard_stderr(self) -> None:
        # OAuth codes, environment values and provider errors can be private.
        if self.process.stderr is not None:
            with suppress(OSError):
                while await self.process.stderr.read(65536):
                    pass

    async def close(self) -> None:
        for task in tuple(self.handlers):
            task.cancel()
        await asyncio.gather(*tuple(self.handlers), return_exceptions=True)
        self.reader.cancel()
        self.stderr.cancel()
        await asyncio.gather(self.reader, self.stderr, return_exceptions=True)


def select_options(option: dict) -> list[dict]:
    """ACP allows flat selectors and selectors with named groups."""
    result = []
    for entry in option.get('options', []):
        if not isinstance(entry, dict):
            continue
        if isinstance(entry.get('options'), list):
            result.extend(select_options(entry))
        elif isinstance(entry.get('value'), str):
            result.append(entry)
    return result


def model_catalog(config: list[dict], *, images: bool) -> list[dict]:
    model = next((o for o in config if o.get('category') == 'model' or o.get('id') == 'model'), {})
    effort = next((o for o in config if o.get('category') == 'thought_level' or o.get('id') in {'thinking_level', 'effort'}), {})
    levels = [{'reasoningEffort': o['value'], 'description': o.get('name', o['value'])}
              for o in select_options(effort)]
    return [{'id': o['value'], 'model': o['value'], 'displayName': o.get('name', o['value']),
             'isDefault': o['value'] == model.get('currentValue'),
             'supportedReasoningEfforts': levels, 'defaultReasoningEffort': effort.get('currentValue'),
             'inputModalities': ['text', 'image'] if images else ['text']}
            for o in select_options(model)]
