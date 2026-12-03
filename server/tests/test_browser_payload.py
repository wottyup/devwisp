from __future__ import annotations

import asyncio
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.middleware.gzip import GZipMiddleware
from starlette.websockets import WebSocketDisconnect

from devwisp.app import create_app, enrich_thread_images
from devwisp.browser_payload import browser_event, browser_item, browser_thread, browser_thread_summary


class BrowserPayloadTests(unittest.TestCase):
    def test_user_request_identity_is_validated_and_survives_live_projection(self):
        item = {'id': 'user-turn', 'type': 'userMessage', 'requestId': 'queued-12345',
                'content': [{'type': 'text', 'text': 'hello'}], 'private': 'discard'}
        event = {'type': 'notification', 'method': 'item/started', 'params': {
            'threadId': 'thread', 'turnId': 'turn', 'item': item}}
        projected = browser_event(event, thread_id='thread', filter_thread=True)['params']['item']
        self.assertEqual(projected['requestId'], 'queued-12345')
        self.assertNotIn('private', projected)
        for invalid in (None, 123, '', 'short', 'queued-😺', 'x' * 129, 'queued-bad\n'):
            with self.subTest(invalid=invalid):
                self.assertNotIn('requestId', browser_item({**item, 'requestId': invalid}))
        self.assertNotIn('requestId', browser_item({**item, 'type': 'agentMessage'}))

    def test_speed_subscription_only_forwards_new_deltas_from_selected_members(self):
        event = {'type': 'notification', 'method': 'item/agentMessage/delta', 'params': {
            'threadId': 'member', 'turnId': 'turn', 'itemId': 'reply', 'delta': 'live text', 'private': 'discard',
        }}
        projected = browser_event(event, thread_id='main', filter_thread=True, speed_thread_ids={'member'})
        self.assertEqual(projected, {'type': 'notification', 'method': 'usage/speed/delta', 'params': {
            'threadId': 'member', 'turnId': 'turn', 'itemId': 'reply', 'delta': 'live text', 'kind': 'body',
        }})
        self.assertIsNone(browser_event(event, thread_id='main', filter_thread=True, speed_thread_ids={'other'}))
        self.assertEqual(browser_event(event, thread_id='member', filter_thread=True, speed_thread_ids={'member'})['method'],
                         'item/agentMessage/delta', 'Selected chat must not receive a second copy')
        for method in ('item/completed', 'item/started'):
            snapshot = {**event, 'method': method}
            self.assertIsNone(browser_event(snapshot, thread_id='main', filter_thread=True, speed_thread_ids={'member'}))

    def test_usage_updates_reach_global_dashboard_without_exporting_extra_fields(self):
        event = {'type': 'notification', 'method': 'usage/local/updated', 'params': {
            'threadId': 'owned-thread', 'engine': 'claude-code', 'revision': 12,
            'totals': {'turns': 1, 'totalTokens': 50, 'private': 'never-export'}, 'private': 'never-export',
        }}
        projected = browser_event(event, thread_id='another-thread', filter_thread=True)
        self.assertEqual(projected['params'], {'threadId': 'owned-thread', 'engine': 'claude-code', 'revision': 12,
                                               'totals': {'turns': 1, 'totalTokens': 50}})

    def test_native_reasoning_deltas_survive_selected_and_group_speed_projection(self):
        for method, kind in [('reasoning/summaryTextDelta', 'summary'),
                             ('item/reasoning/summaryTextDelta', 'summary'), ('item/reasoning/textDelta', 'reasoning')]:
            event = {'type': 'notification', 'method': method, 'params': {
                'threadId': 'member', 'turnId': 'turn', 'itemId': 'thought', 'delta': 'live thought',
                'summaryIndex': 1, 'contentIndex': 0, 'private': 'discard',
            }}
            selected = browser_event(event, thread_id='member', filter_thread=True)
            self.assertEqual(selected['params']['delta'], 'live thought')
            self.assertEqual(selected['params']['summaryIndex'], 1)
            self.assertNotIn('private', selected['params'])
            group = browser_event(event, thread_id='group', filter_thread=True, speed_thread_ids={'member'})
            self.assertEqual(group['method'], 'usage/speed/delta')
            self.assertEqual(group['params'], {**selected['params'], 'kind': kind})
            self.assertIsNone(browser_event(event, thread_id='other', filter_thread=True))

    def test_background_phases_export_no_tool_or_historical_reasoning_text(self):
        for kind, phase in [('reasoning', 'thinking'), ('commandExecution', 'tools'), ('mcpToolCall', 'tools')]:
            event = {'type': 'notification', 'method': 'item/started', 'params': {
                'threadId': 'member', 'turnId': 'turn', 'item': {
                    'id': 'operation', 'type': kind, 'text': 'historical', 'summary': ['snapshot'], 'arguments': 'secret'},
            }}
            out = browser_event(event, thread_id='group', filter_thread=True, speed_thread_ids={'member'})
            self.assertEqual(out, {'type': 'notification', 'method': 'usage/speed/phase', 'params': {
                'threadId': 'member', 'turnId': 'turn', 'itemId': 'operation', 'phase': phase, 'status': 'started',
            }})

    def test_async_questions_survive_history_and_live_projection(self) -> None:
        questions = [
            {"title": "希望使用哪个主题？", "options": ["像素", "旧经典"]},
            {"title": "还有哪些需要补充？"},
        ]
        item = {"id": "call-question", "type": "agentMessage", "text": "希望使用哪个主题？\n- 像素\n- 旧经典",
                "phase": "final_answer", "delivery": "async", "questions": questions}
        thread = {"id": "thread", "turns": [{"id": "turn", "status": "inProgress", "items": [item]}]}
        self.assertEqual(browser_thread(thread)["turns"][0]["items"][0], item)
        event = {"type": "notification", "method": "item/completed", "params": {
            "threadId": "thread", "turnId": "turn", "item": item,
        }}
        self.assertEqual(browser_event(event, thread_id="thread", filter_thread=True), event)
        self.assertIsNone(browser_event(event, thread_id="other", filter_thread=True))

    def test_history_discards_duplicate_tool_output_but_keeps_visible_content(self) -> None:
        output = "tool output\n" * 100_000
        message = {"id": "user", "type": "userMessage", "content": [
            {"type": "text", "text": "正文和文档附件"},
            {"type": "localImage", "data": "image-data", "mediaType": "image/png"},
        ]}
        diff = [{"path": "/workspace/file.py", "diff": "-before\n+after", "additions": 1, "deletions": 1}]
        original = {"id": "thread", "turns": [{"id": "turn", "status": "completed", "items": [
            message,
            {"id": "reasoning", "type": "reasoning", "summary": ["large historical reasoning"]},
            {"id": "command", "type": "commandExecution", "command": "cat file.py", "status": "completed",
             "stdout": output, "aggregated_output": output, "formatted_output": output},
            {"id": "edit", "type": "fileChange", "status": "completed", "changes": diff},
            {"id": "reply", "type": "agentMessage", "text": "完整回复", "content": [{"text": "完整回复"}]},
        ]}], "devwispWorkspaceChanges": {"turn": diff}}
        result = browser_thread(original)
        items = result["turns"][0]["items"]
        self.assertEqual(items[0], message)
        self.assertNotIn("reasoning", [item["type"] for item in items])
        self.assertEqual(items[1]["command"], "cat file.py")
        self.assertEqual(items[2]["changes"], diff)
        self.assertEqual(items[3]["text"], "完整回复")
        self.assertEqual(result["devwispWorkspaceChanges"], {"turn": diff})
        self.assertLess(len(json.dumps(result)), 1_500)
        original_command = next(item for item in original["turns"][0]["items"] if item.get("type") == "commandExecution")
        self.assertEqual(original_command["stdout"], output)

    def test_tool_paths_survive_without_sending_large_arguments_or_results(self) -> None:
        item = {"type": "mcpToolCall", "id": "tool", "server": "files", "tool": "write_file", "status": "completed",
                "arguments": {"file_path": "/workspace/file.py", "content": "a" * 2_000_000},
                "result": {"content": "b" * 2_000_000}}
        result = browser_item(item)
        self.assertEqual(result["arguments"], {"paths": [{"path": "/workspace/file.py"}]})
        self.assertEqual(result["tool"], "write_file")
        self.assertLess(len(json.dumps(result)), 300)

    def test_completed_turn_does_not_resend_every_item(self) -> None:
        event = {"type": "notification", "method": "turn/completed", "params": {"threadId": "background", "turn": {
            "id": "turn", "status": "completed", "completedAt": 123,
            "items": [{"type": "commandExecution", "stdout": "x" * 2_000_000}],
        }}}
        result = browser_event(event, thread_id="current", filter_thread=True)
        self.assertEqual(result["params"]["turn"], {"id": "turn", "status": "completed", "completedAt": 123})
        self.assertLess(len(json.dumps(result)), 250)

    def test_unused_deltas_and_background_details_are_not_transmitted(self) -> None:
        unused = {"type": "notification", "method": "item/commandExecution/outputDelta", "params": {"delta": "x" * 1_000_000}}
        self.assertIsNone(browser_event(unused))
        reply = {"type": "notification", "method": "item/agentMessage/delta", "params": {
            "threadId": "current", "turnId": "turn", "itemId": "reply", "delta": "完整增量",
        }}
        self.assertEqual(browser_event(reply, thread_id="current", filter_thread=True), reply)
        self.assertIsNone(browser_event(reply, thread_id="elsewhere", filter_thread=True))
        self.assertIsNone(browser_event(reply, thread_id=None, filter_thread=True))
        self.assertEqual(browser_event(reply), reply, "older clients retain compatible routing")

    def test_approval_and_delivery_receipts_are_preserved(self) -> None:
        for event in [
            {"type": "server_request", "request_id": 7, "method": "item/fileChange/requestApproval", "params": {"changes": "review me"}},
            {"type": "turn.delivery", "request_id": "message", "params": {"threadId": "other", "turnId": "turn"}},
        ]:
            self.assertEqual(browser_event(event, filter_thread=True), event)

    def test_list_summary_is_bounded_and_never_carries_turns(self) -> None:
        result = browser_thread_summary({"id": "thread", "name": "长" * 10_000, "preview": "文" * 1_000_000,
                                         "updatedAt": 123, "historyPartial": True, "historyWindowed": True,
                                         "totalTurns": 321,
                                         "turns": [{"items": ["large"]}]})
        self.assertNotIn("turns", result)
        self.assertLessEqual(len(result["name"]), 240)
        self.assertLessEqual(len(result["preview"]), 400)
        self.assertEqual(result["updatedAt"], 123)
        self.assertTrue(result["historyPartial"])
        self.assertTrue(result["historyWindowed"])
        self.assertEqual(result["totalTurns"], 321)


class BrowserEndpointTests(unittest.IsolatedAsyncioTestCase):
    async def test_live_speed_subscriptions_follow_members_without_unfiltering_chat(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            with patch.dict(os.environ, {'DEVWISP_AUTH_FILE': str(Path(directory) / 'auth.json')}):
                app = create_app(Path(directory))
            server = app.state.codex
            server.connect = AsyncMock(return_value={'connected': True})
            incoming, outgoing = asyncio.Queue(), asyncio.Queue()

            class Socket:
                async def accept(self): pass
                async def close(self, **kwargs): pass
                async def send_json(self, event): await outgoing.put(event)
                async def receive_json(self):
                    event = await incoming.get()
                    if event is None: raise WebSocketDisconnect()
                    return event

            endpoint = next(route.endpoint for route in app.routes if getattr(route, 'path', '') == '/api/v1/codex/ws')
            await incoming.put({'type': 'codex.client.hello', 'protocol_version': 1, 'token': 'test', 'thread_id': 'selected'})
            with patch.object(app.state.auth, 'accepts', return_value=True):
                task = asyncio.create_task(endpoint(Socket()))
                try:
                    self.assertTrue((await asyncio.wait_for(outgoing.get(), 1))['outputSpeedSubscriptions'])
                    await incoming.put({'type': 'usage.speed.subscribe', 'thread_ids': ['member']})
                    await incoming.put({'type': 'ping', 'id': 'subscribed'})
                    self.assertEqual((await outgoing.get())['id'], 'subscribed')
                    delta = {'type': 'notification', 'method': 'item/agentMessage/delta', 'params': {
                        'threadId': 'member', 'turnId': 'turn', 'itemId': 'reply', 'delta': 'still streaming',
                    }}
                    await server._emit(delta)
                    self.assertEqual((await asyncio.wait_for(outgoing.get(), 1))['method'], 'usage/speed/delta')
                    # Invalid subscriptions cannot erase the valid subscription.
                    await incoming.put({'type': 'usage.speed.subscribe', 'thread_ids': ['bad'] * 257})
                    await incoming.put({'type': 'thread.subscribe', 'thread_id': 'another'})
                    await incoming.put({'type': 'ping', 'id': 'unchanged'})
                    await outgoing.get()
                    await server._emit(delta)
                    self.assertEqual((await asyncio.wait_for(outgoing.get(), 1))['method'], 'usage/speed/delta')
                    await incoming.put({'type': 'usage.speed.subscribe', 'thread_ids': []})
                    await incoming.put({'type': 'ping', 'id': 'cleared'})
                    await outgoing.get()
                    await server._emit(delta)
                    await server._emit({'type': 'notification', 'method': 'turn/completed', 'params': {
                        'threadId': 'member', 'turnId': 'turn', 'turn': {'id': 'turn', 'status': 'completed'},
                    }})
                    self.assertEqual((await asyncio.wait_for(outgoing.get(), 1))['method'], 'turn/completed')
                    self.assertTrue(outgoing.empty(), 'Unsubscribed text must not be exported')
                    await incoming.put(None)
                    await asyncio.wait_for(task, 1)
                    self.assertEqual(0, len(server._subscribers))
                finally:
                    task.cancel()
                    await asyncio.gather(task, return_exceptions=True)
                    app.state.shared_state.close()
                    app.state.local_usage.close()
                    await app.state.claude_code.close()
                    await app.state.deepseek.close()

    async def test_selected_thread_history_notification_is_lightweight_and_deduplicated(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            with patch.dict(os.environ, {"DEVWISP_AUTH_FILE": str(Path(directory) / 'auth.json')}):
                app = create_app(Path(directory))
            server = app.state.codex
            server.connect = AsyncMock(return_value={"connected": True})
            revisions = {'selected': '1:100', 'other': '2:200'}
            server.thread_history_revision = lambda thread_id: revisions.get(thread_id)
            incoming = asyncio.Queue()
            outgoing = asyncio.Queue()

            class Socket:
                async def accept(self): pass
                async def close(self, **kwargs): pass
                async def send_json(self, event): await outgoing.put(event)
                async def receive_json(self):
                    event = await incoming.get()
                    if event is None: raise WebSocketDisconnect()
                    return event

            endpoint = next(route.endpoint for route in app.routes if getattr(route, 'path', '') == '/api/v1/codex/ws')
            await incoming.put({'type': 'codex.client.hello', 'protocol_version': 1, 'token': 'test', 'thread_id': 'selected'})
            with patch.object(app.state.auth, 'accepts', return_value=True):
                task = asyncio.create_task(endpoint(Socket()))
                try:
                    self.assertEqual('connection', (await asyncio.wait_for(outgoing.get(), 1))['type'])
                    for _ in range(2):
                        await server.notify_threads_changed()
                    first = await asyncio.wait_for(outgoing.get(), 1)
                    self.assertEqual({'type': 'thread.history.changed', 'threadId': 'selected', 'revision': '1:100'}, first)
                    self.assertEqual('threads.changed', (await asyncio.wait_for(outgoing.get(), 1))['type'])
                    self.assertEqual('threads.changed', (await asyncio.wait_for(outgoing.get(), 1))['type'])
                    self.assertTrue(outgoing.empty())
                    revisions['selected'] = '3:300'
                    await server.notify_threads_changed()
                    changed = await asyncio.wait_for(outgoing.get(), 1)
                    self.assertEqual('3:300', changed['revision'])
                    self.assertEqual('selected', changed['threadId'])
                    await outgoing.get()
                    await incoming.put(None)
                    await asyncio.wait_for(task, 1)
                    self.assertEqual(0, len(server._subscribers))
                finally:
                    task.cancel()
                    await asyncio.gather(task, return_exceptions=True)
                    app.state.shared_state.close()
                    await app.state.claude_code.close()

    async def test_read_and_list_endpoints_project_payload_and_capture_revision_before_read(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory)
            with patch.dict(os.environ, {"DEVWISP_AUTH_FILE": str(workspace / "auth.json")}):
                app = create_app(workspace)
            try:
                server = app.state.codex
                revision = ["before"]
                server.thread_history_revision = lambda _thread_id: revision[0]
                image_path = app.state.message_image_directory / "message.png"
                image_path.write_bytes(b"history-image")
                original = {"id": "thread", "preview": "p" * 1_000, "turns": [
                    {"id": "turn", "items": [
                        {"id": "command", "type": "commandExecution", "command": "pwd", "stdout": "x" * 1_000_000},
                        {"id": "user", "type": "userMessage", "content": [
                            {"type": "localImage", "path": str(image_path), "mediaType": "image/png"},
                        ]},
                    ]},
                    {"id": "latest", "items": [{"id": "reply", "type": "agentMessage", "text": "最新回复"}]},
                ]}

                async def read(_thread_id, **_kwargs):
                    revision[0] = "after"
                    return original

                server.read_thread = read
                server.list_threads = AsyncMock(return_value=[original])
                # Several routes share a path; select the GET endpoint explicitly.
                read_endpoint = next(route.endpoint for route in app.routes if getattr(route, "path", "") == "/api/v1/codex/threads/{thread_id}" and "GET" in route.methods)
                list_endpoint = next(route.endpoint for route in app.routes if getattr(route, "path", "") == "/api/v1/codex/threads" and "GET" in route.methods)
                result = await read_endpoint("thread")
                self.assertEqual(result["historyRevision"], "before")
                self.assertNotIn("stdout", result["turns"][0]["items"][0])
                self.assertEqual(result["turns"][0]["items"][1]["content"][0]["data"], "aGlzdG9yeS1pbWFnZQ==")
                lightweight = await read_endpoint("thread", include_images=False)
                self.assertNotIn("data", lightweight["turns"][0]["items"][1]["content"][0])
                self.assertEqual(lightweight["turns"][0]["items"][1]["content"][0]["path"], str(image_path))
                tail = await read_endpoint("thread", include_images=False, tail_turns=1)
                self.assertTrue(tail["historyPartial"])
                self.assertEqual(2, tail["totalTurns"])
                self.assertEqual(["latest"], [turn["id"] for turn in tail["turns"]])
                self.assertNotIn("turns", (await list_endpoint())[0])
                self.assertTrue(any(middleware.cls is GZipMiddleware for middleware in app.user_middleware))
            finally:
                app.state.shared_state.close()
                await app.state.claude_code.close()

    async def test_chat_images_survive_recreating_the_server_app(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            state_root = Path(directory).resolve()
            auth_path = state_root / "trusted-devices.json"
            with patch.dict(os.environ, {"DEVWISP_AUTH_FILE": str(auth_path)}):
                first_app = create_app(state_root)

            image_path = first_app.state.message_image_directory / "persistent.png"
            image_path.write_bytes(b"\x89PNG\r\n\x1a\npersisted-image")
            first_image_directory = first_app.state.message_image_directory
            first_app.state.shared_state.close()
            await first_app.state.claude_code.close()

            with patch.dict(os.environ, {"DEVWISP_AUTH_FILE": str(auth_path)}):
                second_app = create_app(state_root)
            try:
                self.assertEqual(first_image_directory, second_app.state.message_image_directory)
                history = {"turns": [{"items": [{"type": "userMessage", "content": [
                    {"type": "localImage", "path": str(image_path), "mediaType": "image/png"},
                ]}]}]}
                enrich_thread_images(history, second_app.state.message_image_directory)
                response = await next(
                    route.endpoint for route in second_app.routes
                    if getattr(route, "path", None) == "/api/v1/codex/workspace/image"
                )(cwd=str(state_root), path=str(image_path))
                self.assertEqual("iVBORw0KGgpwZXJzaXN0ZWQtaW1hZ2U=", response["data"])
                self.assertEqual(response["data"], history["turns"][0]["items"][0]["content"][0]["data"])
            finally:
                second_app.state.shared_state.close()
                await second_app.state.claude_code.close()
