from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch
from fastapi import HTTPException

from devwisp.app import PinRequest, PinsInitializeRequest, QueueMessageIdRequest, QueuedMessageRequest, create_app
from devwisp.codex_app_server import CodexAppServer, CodexExternalTurnError, CodexRuntimeError, CodexWebToolsUnavailable
from devwisp.claude_code import ClaudeCodeServer
from devwisp.deepseek_harness import DeepSeekHarnessServer
from devwisp.shared_state import QueueConflictError, SharedQueueService, SharedStateStore


def message(message_id: str, text: str) -> dict[str, object]:
    return {
        "id": message_id,
        "text": text,
        "requestText": text,
        "images": [],
        "documents": [],
        "createdAt": "2026-10-13T00:00:00Z",
    }


class SharedStateStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "shared.sqlite3"
        self.store = SharedStateStore(self.path)
        self.addCleanup(self.store.close)

    def test_ordered_queue_and_receipt_prevent_duplicate_after_delivery(self) -> None:
        first = message("queued-first", "first")
        second = message("queued-second", "second")
        self.assertTrue(self.store.enqueue("thread", first))
        self.assertTrue(self.store.enqueue("thread", second))
        self.assertFalse(self.store.enqueue("thread", first))
        self.assertEqual([item["id"] for item in self.store.queue("thread")], ["queued-first", "queued-second"])

        self.assertEqual(self.store.claim("thread", "queued-first"), first)
        self.store.delivered("thread", "queued-first", "turn-first", new_turn=True)
        self.assertFalse(self.store.enqueue("thread", first))
        self.assertEqual(self.store.barrier("thread"), "turn-first")
        self.assertEqual([item["id"] for item in self.store.queue("thread")], ["queued-second"])
        with self.assertRaises(QueueConflictError):
            self.store.enqueue("thread", message("queued-first", "different content"))

    def test_sqlite_permissions_follow_the_host_platform(self) -> None:
        self.store.close()
        with patch("devwisp.shared_state.os.chmod") as chmod:
            self.store = SharedStateStore(self.path)
        self.addCleanup(self.store.close)
        if os.name == "nt":
            chmod.assert_not_called()
        else:
            chmod.assert_called_once_with(self.path, 0o600)

    def test_crash_after_claim_keeps_message_unverified(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.store.claim("thread", "queued-first")
        self.store.close()
        self.store = SharedStateStore(self.path)
        self.addCleanup(self.store.close)
        self.assertIsNotNone(self.store.queue("thread")[0]["sendAttempt"])
        self.assertIsNone(self.store.claim("thread", "queued-first"))

    def test_restart_before_claim_restores_submission_as_safe_pending(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"), submitting=True)
        self.assertEqual(self.store.queue("thread")[0]["deliveryState"], "submitting")
        self.assertNotIn("sendAttempt", self.store.queue("thread")[0])
        self.store.close()
        self.store = SharedStateStore(self.path)
        self.addCleanup(self.store.close)
        self.assertEqual(self.store.queue("thread")[0]["deliveryState"], "pending")
        self.assertIsNotNone(self.store.claim("thread", "queued-first"))

    def test_edit_blocks_claim_and_pins_are_shared(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.store.edit("thread", "queued-first", True, "owner-one")
        self.store.edit("thread", "queued-first", True, "owner-one")
        with self.assertRaises(QueueConflictError):
            self.store.edit("thread", "queued-first", True, "owner-two")
        self.assertIsNone(self.store.claim("thread", "queued-first"))
        updated = message("queued-first", "edited")
        self.store.update("thread", "queued-first", updated)
        self.assertTrue(self.store.queue("thread")[0]["editing"])
        self.store.edit("thread", "queued-first", False, "owner-one")
        self.assertEqual(self.store.claim("thread", "queued-first")["text"], "edited")

        self.assertEqual(self.store.initialize_pins(["thread-one"]), ["thread-one"])
        self.store.set_pin("thread-one", False)
        self.assertEqual(self.store.initialize_pins(["thread-one", "thread-two"]), [])
        self.store.set_pin("thread-two", True)
        self.assertEqual(self.store.pins(), ["thread-two"])


class SharedQueueServiceTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.store = SharedStateStore(Path(self.directory.name) / "shared.sqlite3")
        self.addCleanup(self.store.close)
        self.codex = AsyncMock()
        self.codex.handed_off = False
        self.codex._active_turn_id.return_value = None
        self.codex.resume_thread.return_value = {"id": "thread"}
        self.codex.read_thread.return_value = {"turns": [{"id": "original", "status": "inProgress"}]}
        self.send = AsyncMock(side_effect=["turn-one", "turn-two"])
        self.service = SharedQueueService(self.store, self.codex, self.send)

    async def test_codex_web_preflight_leaves_an_unsent_message_retryable(self) -> None:
        payload = {**message('web-queued', 'search'), 'webTools': {'search': True, 'fetch': False}}
        self.codex.read_thread.return_value = {'status': {'type': 'idle'}, 'turns': []}
        self.send.side_effect = [CodexWebToolsUnavailable('missing tools'), 'turn-one']
        self.assertFalse(await self.service.submit('thread', payload))
        queued, = self.store.queue('thread')
        self.assertEqual(queued['deliveryState'], 'pending')
        self.assertNotIn('sendAttempt', queued)
        self.assertIn('自动重试', queued['blockedReason'])
        await self.service.advance('thread')
        self.assertEqual(self.send.await_count, 1)
        self.assertTrue(await self.service.send_now('thread', 'web-queued'))
        self.assertEqual(self.send.await_args.args[1], payload)
        self.assertTrue(self.store.was_delivered('thread', 'web-queued'))
        self.assertEqual(self.store.queue('thread'), [])

    async def test_codex_steer_with_different_web_tools_waits_for_a_new_turn(self) -> None:
        self.store.record_codex_web_policy('thread', 'active', {'search': True, 'fetch': False})
        self.codex._active_turn_id.return_value = 'active'
        self.codex.read_thread.return_value = {'status': {'type': 'active'}}
        self.store.enqueue('thread', {**message('web-queued', 'later'), 'webTools': {'search': False, 'fetch': False}})
        self.assertFalse(await self.service.send_now('thread', 'web-queued'))
        self.send.assert_not_awaited()
        self.assertEqual(self.store.queue('thread')[0]['deliveryState'], 'pending')
        self.codex._active_turn_id.return_value = None
        self.codex.read_thread.return_value = {'status': {'type': 'idle'}, 'turns': [{'id': 'active', 'status': 'completed'}]}
        await self.service.advance('thread')
        self.assertEqual(self.send.await_args.args[1]['webTools'], {'search': False, 'fetch': False})
        self.assertFalse(self.send.await_args.args[2])

    async def test_stalled_queue_does_not_delay_another_conversation(self) -> None:
        self.store.enqueue('a-stalled', message('stalled-first', 'wait'))
        self.store.enqueue('z-ready', message('ready-first', 'send'))
        events = asyncio.Queue()
        self.codex.subscribe = AsyncMock(return_value=events)
        self.codex.unsubscribe = Mock()
        delivered = asyncio.Event()

        async def read(thread_id, **_options):
            if thread_id == 'a-stalled':
                await asyncio.Event().wait()
            return {'status': {'type': 'idle'}, 'turns': [{'id': 'previous', 'status': 'completed'}]}

        async def send(thread_id, _payload, _steer):
            self.assertEqual(thread_id, 'z-ready')
            delivered.set()
            return 'ready-turn'

        self.codex.read_thread.side_effect = read
        self.service.send = AsyncMock(side_effect=send)
        self.service.start()
        try:
            await asyncio.wait_for(delivered.wait(), timeout=1)
            self.assertEqual(self.store.queue('z-ready'), [])
            self.assertEqual(len(self.store.queue('a-stalled')), 1)
        finally:
            await self.service.close()

    async def test_repeated_wakes_keep_one_pending_advance_per_conversation(self) -> None:
        self.store.enqueue('stalled', message('stalled-first', 'wait'))
        self.codex.subscribe = AsyncMock(return_value=asyncio.Queue())
        self.codex.unsubscribe = Mock()
        started, cancelled = asyncio.Event(), asyncio.Event()

        async def read(_thread_id, **_options):
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                cancelled.set()

        self.codex.read_thread.side_effect = read
        self.service.start()
        try:
            await asyncio.wait_for(started.wait(), timeout=1)
            for _ in range(3):
                self.service._wake.set()
                await asyncio.sleep(0.01)
            self.assertEqual(self.codex.read_thread.await_count, 1)
            self.service.send.assert_not_awaited()
        finally:
            await self.service.close()
        self.assertTrue(cancelled.is_set())

    async def test_phone_can_sleep_while_service_advances_fifo_after_completion(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.store.enqueue("thread", message("queued-second", "second"))
        await self.service.advance("thread")
        self.send.assert_not_awaited()

        self.codex.read_thread.return_value = {"turns": [{"id": "original", "status": "completed"}]}
        await self.service.advance("thread")
        self.assertEqual(self.send.await_args_list[0].args[:2], ("thread", message("queued-first", "first")))
        self.assertEqual(self.store.barrier("thread"), "turn-one")
        await self.service.advance("thread")
        self.assertEqual(self.send.await_count, 1)

        self.codex.read_thread.return_value = {"turns": [
            {"id": "original", "status": "completed"},
            {"id": "turn-one", "status": "completed"},
        ]}
        await self.service.advance("thread")
        self.assertEqual(self.send.await_count, 2)
        self.assertEqual(self.store.queue("thread"), [])

    async def test_live_completed_turn_advances_when_rollout_history_stays_in_progress(self) -> None:
        codex = CodexAppServer("codex", Path(self.directory.name))
        codex._initialized = True
        codex._process = Mock(returncode=None)
        codex._history.read_thread = Mock(return_value={
            "id": "thread",
            "status": {"type": "inProgress"},
            "turns": [{"id": "original", "status": "inProgress"}],
        })

        async def runtime_read(_method: str, params: dict[str, object]) -> dict[str, object]:
            thread: dict[str, object] = {"id": "thread", "status": {"type": "idle"}}
            if params["includeTurns"]:
                thread["turns"] = [{"id": "original", "status": "completed"}]
            return {"thread": thread}

        codex.request = AsyncMock(side_effect=runtime_read)
        self.store.enqueue("thread", message("queued-next", "send after completion"))
        self.store.set_barrier("thread", "original")
        service = SharedQueueService(self.store, codex, self.send)

        await service.advance("thread")

        self.send.assert_awaited_once_with("thread", message("queued-next", "send after completion"), False)
        self.assertEqual(self.store.queue("thread"), [])
        codex._history.read_thread.assert_called_once()

        await service.advance("thread")
        self.send.assert_awaited_once()

    async def test_live_idle_without_confirmed_completed_turn_keeps_queue_pending(self) -> None:
        codex = CodexAppServer("codex", Path(self.directory.name))
        codex._initialized = True
        codex._process = Mock(returncode=None)
        codex._history.read_thread = Mock(return_value={
            "id": "thread",
            "status": {"type": "inProgress"},
            "turns": [{"id": "original", "status": "inProgress"}],
        })
        codex.request = AsyncMock(return_value={"thread": {
            "id": "thread", "status": {"type": "idle"},
            "turns": [{"id": "original", "status": "inProgress"}],
        }})
        self.store.enqueue("thread", message("queued-next", "wait for completion"))
        self.store.set_barrier("thread", "original")
        service = SharedQueueService(self.store, codex, self.send)

        await service.advance("thread")

        self.send.assert_not_awaited()
        self.assertEqual([item["id"] for item in self.store.queue("thread")], ["queued-next"])

    async def test_observed_completion_advances_once_even_when_native_turn_snapshot_lags(self) -> None:
        codex = CodexAppServer("codex", Path(self.directory.name))
        codex._initialized = True
        codex._process = Mock(returncode=None)
        stale = {"id": "thread", "status": {"type": "idle"}, "turns": [
            {"id": "original", "status": "inProgress", "items": []},
        ]}
        codex._history.read_thread = Mock(return_value=stale)
        codex.request = AsyncMock(return_value={"thread": stale})
        self.store.enqueue("thread", message("queued-next", "send after confirmed completion"))
        self.store.set_barrier("thread", "original")
        service = SharedQueueService(self.store, codex, self.send)
        await codex._handle_message({"method": "turn/completed", "params": {
            "threadId": "thread", "turn": {"id": "original", "status": "completed"},
        }})

        await service.advance("thread")
        await service.advance("thread")

        self.send.assert_awaited_once_with("thread", message("queued-next", "send after confirmed completion"), False)
        self.assertEqual(self.store.queue("thread"), [])

    async def test_completion_notification_wakes_queue_without_a_browser_or_manual_retry(self) -> None:
        codex = CodexAppServer("codex", Path(self.directory.name))
        codex._initialized = True
        codex._process = Mock(returncode=None)
        stale = {"id": "thread", "status": {"type": "idle"}, "turns": [
            {"id": "original", "status": "inProgress", "items": []},
        ]}
        codex._history.read_thread = Mock(return_value=stale)
        codex.request = AsyncMock(return_value={"thread": stale})
        self.store.enqueue("thread", message("queued-next", "automatic follow-up"))
        self.store.enqueue("thread", message("queued-later", "wait for the follow-up"))
        self.store.set_barrier("thread", "original")
        delivered = asyncio.Event()

        async def send(thread_id, payload, steer):
            self.assertEqual((thread_id, payload["id"], steer), ("thread", "queued-next", False))
            codex._active_turn_ids[thread_id] = "next"
            delivered.set()
            return "next"

        async def runtime_read(_method, _params):
            if codex._active_turn_ids.get("thread") == "next":
                return {"thread": {"id": "thread", "status": {"type": "active"}}}
            return {"thread": stale}

        codex.request.side_effect = runtime_read

        sender = AsyncMock(side_effect=send)
        service = SharedQueueService(self.store, codex, sender)
        service.start()
        try:
            async def settled():
                while not codex._subscribers or not codex.request.await_count or service._advance_tasks:
                    await asyncio.sleep(0.005)
            await asyncio.wait_for(settled(), timeout=1)
            sender.assert_not_awaited()
            event = {"method": "turn/completed", "params": {
                "threadId": "thread", "turn": {"id": "original", "status": "completed"},
            }}
            await codex._handle_message(event)
            await asyncio.wait_for(delivered.wait(), timeout=1)
            await codex._handle_message(event)
            await service.advance("thread")
            sender.assert_awaited_once()
            self.assertEqual([item["id"] for item in self.store.queue("thread")], ["queued-later"])
            self.assertEqual(self.store.barrier("thread"), "next")
            self.assertEqual(await codex._active_turn_id("thread"), "next")
        finally:
            await service.close()

    async def test_runtime_turn_read_failure_does_not_fall_back_to_disk_completion(self) -> None:
        codex = CodexAppServer("codex", Path(self.directory.name))
        codex._initialized = True
        codex._process = Mock(returncode=None)
        codex._history.read_thread = Mock(return_value={
            "id": "thread", "status": {"type": "idle"},
            "turns": [{"id": "original", "status": "completed"}],
        })

        async def runtime_read(_method: str, params: dict[str, object]) -> dict[str, object]:
            if params["includeTurns"]:
                raise CodexRuntimeError("runtime disconnected")
            return {"thread": {"id": "thread", "status": {"type": "idle"}}}

        codex.request = AsyncMock(side_effect=runtime_read)
        self.store.enqueue("thread", message("queued-next", "wait for runtime"))
        self.store.set_barrier("thread", "original")
        service = SharedQueueService(self.store, codex, self.send)

        with self.assertRaises(CodexRuntimeError):
            await service.advance("thread")

        self.send.assert_not_awaited()
        self.assertEqual([item["id"] for item in self.store.queue("thread")], ["queued-next"])

    async def test_not_loaded_runtime_must_resume_before_automatic_delivery(self) -> None:
        codex = CodexAppServer("codex", Path(self.directory.name))
        codex._initialized = True
        codex._process = Mock(returncode=None)
        codex._history.read_thread = Mock(return_value={
            "id": "thread", "status": {"type": "completed"},
            "turns": [{"id": "original", "status": "completed"}],
        })
        codex.request = AsyncMock(return_value={"thread": {"id": "thread", "status": {"type": "notLoaded"}}})
        codex.resume_thread = AsyncMock(side_effect=CodexRuntimeError("runtime unavailable"))
        self.store.enqueue("thread", message("queued-next", "wait for runtime"))
        service = SharedQueueService(self.store, codex, self.send)

        with self.assertRaises(CodexRuntimeError):
            await service.advance("thread")

        codex.resume_thread.assert_awaited_once_with("thread")
        self.send.assert_not_awaited()
        self.assertEqual([item["id"] for item in self.store.queue("thread")], ["queued-next"])

    async def test_interrupted_turn_and_active_edit_pause_queue(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.codex.read_thread.return_value = {"turns": [{"id": "original", "status": "interrupted"}]}
        await self.service.advance("thread")
        self.send.assert_not_awaited()
        self.assertIn("未正常完成", self.store.queue("thread")[0]["blockedReason"])
        self.store.edit("thread", "queued-first", True)
        self.codex.read_thread.return_value = {"turns": [{"id": "original", "status": "completed"}]}
        await self.service.advance("thread")
        self.send.assert_not_awaited()
        self.store.edit("thread", "queued-first", False)
        await self.service.advance("thread")
        self.send.assert_awaited_once()

    async def test_paused_codex_continues_without_user_message_before_queue(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.codex.start_turn.return_value = {"turn": {"id": "continued-turn"}}
        self.codex.read_thread.return_value = {"turns": [{"id": "original", "status": "interrupted"}]}

        self.assertTrue(await self.service.pause_thread("thread", "original"))
        self.assertTrue(self.store.is_paused("thread"))
        await self.service.advance("thread")
        self.send.assert_not_awaited()

        self.assertEqual(await self.service.continue_paused("thread"), "continued-turn")
        self.codex.start_turn.assert_awaited_once_with("thread", "", allow_empty=True)
        self.send.assert_not_awaited()
        self.assertFalse(self.store.is_paused("thread"))
        self.assertEqual(self.store.barrier("thread"), "continued-turn")
        self.assertEqual([item["id"] for item in self.store.queue("thread")], ["queued-first"])

        self.codex.read_thread.return_value = {"turns": [{"id": "continued-turn", "status": "completed"}]}
        await self.service.advance("thread")
        self.send.assert_awaited_once()

    async def test_second_stop_clears_pause_without_sending_queue(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.store.set_paused("thread", True)
        self.codex.read_thread.return_value = {"turns": [{"id": "original", "status": "interrupted"}]}

        await self.service.stop_thread("thread")
        self.assertFalse(self.store.is_paused("thread"))
        await self.service.advance("thread")
        self.send.assert_not_awaited()
        self.assertIn("未正常完成", self.store.queue("thread")[0]["blockedReason"])

    async def test_stop_racing_with_continuation_interrupts_new_turn(self) -> None:
        self.store.set_paused("thread", True)
        self.codex.start_turn.return_value = {"turn": {"id": "continued-turn"}}
        await self.service.continue_paused("thread")
        self.codex._active_turn_id.return_value = "continued-turn"

        await self.service.stop_thread("thread")
        self.codex.interrupt.assert_awaited_once_with("thread", "continued-turn")
        self.assertFalse(self.store.is_paused("thread"))

    async def test_failed_continuation_can_retry_but_success_cannot_duplicate(self) -> None:
        self.store.set_paused("thread", True)
        self.codex.start_turn.side_effect = [RuntimeError("engine unavailable"), {"turn": {"id": "continued-turn"}}]

        with self.assertRaisesRegex(RuntimeError, "engine unavailable"):
            await self.service.continue_paused("thread")
        self.assertTrue(self.store.is_paused("thread"))
        self.assertEqual(await self.service.continue_paused("thread"), "continued-turn")
        with self.assertRaises(QueueConflictError):
            await self.service.continue_paused("thread")
        self.assertEqual(self.codex.start_turn.await_count, 2)

    async def test_unknown_delivery_is_not_retried(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.codex.read_thread.return_value = {"turns": []}
        self.send.side_effect = RuntimeError("connection lost after send")
        with self.assertLogs("devwisp.shared_state", level="ERROR"):
            await self.service.advance("thread")
        await self.service.advance("thread")
        self.assertEqual(self.send.await_count, 1)
        self.assertIsNotNone(self.store.queue("thread")[0]["sendAttempt"])

    async def test_restart_interruption_continues_without_a_manual_pause(self) -> None:
        self.store.enqueue("thread", message("queued-first", "wait"))
        policy = {'search': True, 'fetch': False}
        self.store.record_codex_web_policy('thread', 'original', policy)
        self.codex.read_thread.return_value = {"turns": [{"id": "original", "status": "interrupted"}]}
        self.codex.start_turn.return_value = {"turn": {"id": "continued-turn"}}
        self.assertEqual(self.service.continuation_turn_id("thread", self.codex.read_thread.return_value), "original")
        with self.assertRaises(QueueConflictError):
            await self.service.continue_paused('thread', {'webTools': {'search': True, 'fetch': True}},
                                               interrupted_turn_id='original')
        self.assertEqual(await self.service.continue_paused("thread", interrupted_turn_id="original"), "continued-turn")
        self.codex.start_turn.assert_awaited_once_with("thread", "", allow_empty=True, web_tools=policy)
        self.assertIsNone(self.service.continuation_turn_id("thread", self.codex.read_thread.return_value))
        await self.service.advance("thread")
        self.send.assert_not_awaited()
        self.assertEqual(self.store.barrier("thread"), "continued-turn")
        self.assertEqual(self.store.queue("thread")[0]["id"], "queued-first")

    async def test_recovery_requires_the_latest_explicitly_interrupted_turn(self) -> None:
        for status in ("completed", "failed", "inProgress", "running", "started", "unknown"):
            with self.subTest(status=status):
                self.codex.read_thread.return_value = {"turns": [{"id": "original", "status": status}]}
                with self.assertRaises(QueueConflictError):
                    await self.service.continue_paused("thread", interrupted_turn_id="original")
        for turns in ([], [{"id": "newer", "status": "interrupted"}],
                      [{"id": "original", "status": "interrupted"}, {"id": "newer", "status": "completed"}]):
            with self.subTest(turns=turns):
                self.codex.read_thread.return_value = {"turns": turns}
                with self.assertRaises(QueueConflictError):
                    await self.service.continue_paused("thread", interrupted_turn_id="original")
        self.codex.start_turn.assert_not_awaited()

    async def test_live_turn_after_restart_prevents_recovery_from_old_history(self) -> None:
        stopped = {"turns": [{"id": "original", "status": "interrupted"}]}
        self.codex.read_thread.side_effect = [stopped, {"status": {"type": "active"}}]
        with self.assertRaises(QueueConflictError):
            await self.service.continue_paused("thread", interrupted_turn_id="original")
        self.codex.start_turn.assert_not_awaited()
        self.codex.read_thread.side_effect = None
        self.codex._active_turn_id.return_value = "live-turn"
        with self.assertRaises(QueueConflictError):
            await self.service.continue_paused("thread", interrupted_turn_id="original")
        self.codex.start_turn.assert_not_awaited()

    async def test_reloaded_manual_pause_can_continue_with_a_stale_running_disk_tail(self) -> None:
        self.store.set_paused("thread", True)
        history = {"status": {"type": "inProgress"}, "turns": [{"id": "original", "status": "inProgress"}]}
        self.codex.read_thread.side_effect = [history, {"status": {"type": "idle"}}]
        self.codex.start_turn.return_value = {"turn": {"id": "new-turn"}}
        self.assertEqual(await self.service.continue_paused("thread", interrupted_turn_id="original"), "new-turn")
        self.codex.start_turn.assert_awaited_once()

    async def test_recovery_failure_can_retry_and_concurrent_success_is_not_duplicated(self) -> None:
        self.codex.read_thread.return_value = {"turns": [{"id": "original", "status": "interrupted"}]}
        self.codex.start_turn.side_effect = [CodexRuntimeError("engine unavailable"), {"turn": {"id": "continued-turn"}}]
        with self.assertRaises(CodexRuntimeError):
            await self.service.continue_paused("thread", interrupted_turn_id="original")
        self.assertEqual(self.service.continuation_turn_id("thread", self.codex.read_thread.return_value), "original")
        results = await asyncio.gather(
            self.service.continue_paused("thread", interrupted_turn_id="original"),
            self.service.continue_paused("thread", interrupted_turn_id="original"), return_exceptions=True,
        )
        self.assertEqual(results[0], "continued-turn")
        self.assertIsInstance(results[1], QueueConflictError)
        self.assertEqual(self.codex.start_turn.await_count, 2)
        # A new service instance must remember the successful continuation.
        restarted = SharedQueueService(self.store, self.codex, self.send)
        with self.assertRaises(QueueConflictError):
            await restarted.continue_paused("thread", interrupted_turn_id="original")

    async def test_cancel_recovery_stays_cancelled_but_a_new_interruption_can_continue(self) -> None:
        stopped = {"turns": [{"id": "original", "status": "stopped"}]}
        self.codex.read_thread.return_value = stopped
        await self.service.stop_thread("thread")
        restarted = SharedQueueService(self.store, self.codex, self.send)
        self.assertIsNone(restarted.continuation_turn_id("thread", stopped))
        with self.assertRaises(QueueConflictError):
            await restarted.continue_paused("thread", interrupted_turn_id="original")
        self.assertEqual(restarted.continuation_turn_id("thread", {"turns": [{"id": "new", "status": "stopped"}]}), "new")

    async def test_local_engine_restart_recovery_uses_the_existing_continuation_payload(self) -> None:
        for prefix, option in (("claude", "claude"), ("deepseek", "deepseek")):
            with self.subTest(engine=prefix):
                thread_id = f"{prefix}:12345678-1234-4234-8234-123456789abc"
                engine = AsyncMock()
                engine.active_turn_id.return_value = None
                engine.read_thread.return_value = {"turns": [{"id": "stopped-turn", "status": "stopped"}]}
                send = AsyncMock(return_value="new-turn")
                service = SharedQueueService(self.store, self.codex, send, **{option: engine})
                payload = message(f"resume-{prefix}", "请继续刚才中断的任务。")
                self.assertEqual(await service.continue_paused(thread_id, payload, interrupted_turn_id="stopped-turn"), "new-turn")
                send.assert_awaited_once_with(thread_id, payload, False)
        self.codex.start_turn.assert_not_awaited()

    async def test_real_local_databases_recover_a_killed_turn_as_continuable(self) -> None:
        root = Path(self.directory.name)
        for kind in ("claude", "deepseek"):
            with self.subTest(engine=kind):
                path = root / f"{kind}.sqlite3"
                def make_server():
                    return (ClaudeCodeServer(sys.executable, root, path, AsyncMock()) if kind == "claude"
                            else DeepSeekHarnessServer(root, path, AsyncMock()))
                engine = make_server()
                thread = await engine.create_thread()
                engine._connection.execute(
                    "UPDATE claude_threads SET running_turn_id = ?, messages_json = ? WHERE thread_id = ?",
                    ("killed-turn", json.dumps([{"id": "user", "role": "user", "text": "unfinished work", "turnId": "killed-turn"}]), thread["id"]),
                )
                engine._connection.commit()
                await engine.close()
                restarted = make_server()
                try:
                    history = await restarted.read_thread(thread["id"])
                    self.assertEqual(history["turns"][-1]["status"], "stopped")
                    self.assertEqual(self.service.continuation_turn_id(thread["id"], history), "killed-turn")
                finally:
                    await restarted.close()

    async def test_idle_submit_never_steers_a_running_turn(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.codex._active_turn_id.return_value = "running-turn"
        self.assertFalse(await self.service.send_now("thread", "queued-first", allow_steer=False, require_head=True))
        self.send.assert_not_awaited()
        self.assertEqual(len(self.store.queue("thread")), 1)

        self.codex._active_turn_id.return_value = None
        self.codex.read_thread.return_value = {"turns": [{"id": "stopped-turn", "status": "interrupted"}]}
        self.assertTrue(await self.service.send_now("thread", "queued-first", allow_steer=False, require_head=True))
        self.send.assert_awaited_once()
        self.assertFalse(self.send.await_args.args[2])

    async def test_submission_queues_an_active_turn_on_every_platform(self) -> None:
        self.codex.read_thread.return_value = {"status": {"type": "inProgress"}}
        self.codex._active_turn_id.return_value = "running-turn"

        self.assertFalse(await self.service.submit("thread", message("queued-next", "send this next")))

        self.assertEqual([item["id"] for item in self.store.queue("thread")], ["queued-next"])
        self.send.assert_not_awaited()

    async def test_idle_submission_is_never_published_as_waiting(self) -> None:
        deciding = asyncio.Event()
        release_decision = asyncio.Event()
        sending = asyncio.Event()
        release_send = asyncio.Event()
        snapshots: list[list[str]] = []

        async def read_thread(*_args: object, **_kwargs: object) -> dict[str, object]:
            deciding.set()
            await release_decision.wait()
            return {"id": "thread", "status": {"type": "idle"}}

        async def send(*_args: object) -> str:
            sending.set()
            await release_send.wait()
            return "new-turn"

        async def record_event(_event: object) -> None:
            snapshots.append([item["deliveryState"] for item in self.store.queue("thread")])

        self.codex.read_thread.side_effect = read_thread
        self.codex._emit.side_effect = record_event
        self.service.send.side_effect = send
        submit = asyncio.create_task(self.service.submit("thread", message("direct", "send directly")))
        await asyncio.wait_for(deciding.wait(), 1)
        self.assertEqual(self.store.queue("thread")[0]["deliveryState"], "submitting")
        worker = asyncio.create_task(self.service.advance("thread"))
        release_decision.set()
        await asyncio.wait_for(sending.wait(), 1)
        self.assertEqual(self.store.queue("thread")[0]["deliveryState"], "sending")
        release_send.set()
        self.assertTrue(await submit)
        await worker

        self.assertTrue(snapshots)
        self.assertTrue(all("pending" not in snapshot for snapshot in snapshots))
        self.assertEqual(self.store.queue("thread"), [])
        self.codex.read_thread.assert_awaited_once_with("thread", include_turns=False, tail_turns=None)
        self.codex.resume_thread.assert_not_awaited()
        self.service.send.assert_awaited_once()

    async def test_confirmed_idle_clears_stale_active_id_and_starts_directly(self) -> None:
        codex = CodexAppServer("codex", Path(self.directory.name))
        codex._active_turn_ids["thread"] = "already-completed"
        codex.request = AsyncMock(return_value={"thread": {"id": "thread", "status": {"type": "idle"}}})
        service = SharedQueueService(self.store, codex, self.send)

        self.assertTrue(await service.submit("thread", message("direct", "new message")))
        self.assertIsNone(await codex._active_turn_id("thread"))
        codex.request.assert_awaited_once_with("thread/read", {"threadId": "thread", "includeTurns": False})
        self.send.assert_awaited_once()

    async def test_busy_summary_stays_pending_without_loading_history(self) -> None:
        self.codex.read_thread.return_value = {"status": {"type": "active"}}
        self.assertFalse(await self.service.submit("thread", message("wait", "wait for reply")))
        self.assertEqual(self.store.queue("thread")[0]["deliveryState"], "pending")
        self.codex.read_thread.assert_awaited_once_with("thread", include_turns=False, tail_turns=None)
        self.send.assert_not_awaited()

    async def test_unknown_runtime_state_is_not_treated_as_idle(self) -> None:
        self.codex.read_thread.return_value = {"status": {"type": "systemError"}}
        self.assertFalse(await self.service.submit("thread", message("wait", "confirm state first")))
        self.assertEqual(self.store.queue("thread")[0]["deliveryState"], "pending")
        self.assertIn("等待确认", self.store.queue("thread")[0]["blockedReason"])
        self.send.assert_not_awaited()

    async def test_not_loaded_thread_is_resumed_before_claiming(self) -> None:
        self.codex.read_thread.side_effect = [
            {"status": {"type": "notLoaded"}},
            {"status": {"type": "idle"}},
        ]

        async def resume(_thread_id: str) -> dict[str, object]:
            self.assertEqual(self.store.queue("thread")[0]["deliveryState"], "submitting")
            return {"id": "thread"}

        self.codex.resume_thread.side_effect = resume
        self.assertTrue(await self.service.submit("thread", message("direct", "new message")))
        self.codex.resume_thread.assert_awaited_once_with("thread")
        self.codex.read_thread.assert_has_awaits([
            unittest.mock.call("thread", include_turns=False, tail_turns=None),
            unittest.mock.call("thread", include_turns=False, tail_turns=None),
        ])

    async def test_not_loaded_thread_that_resumes_as_busy_stays_queued(self) -> None:
        self.codex.read_thread.side_effect = [
            {"status": {"type": "notLoaded"}},
            {"status": {"type": "inProgress"}},
        ]
        self.codex._active_turn_id.side_effect = [None, "live-turn"]

        self.assertFalse(await self.service.submit("thread", message("wait", "wait for current reply")))

        self.assertEqual(self.store.queue("thread")[0]["deliveryState"], "pending")
        self.service.send.assert_not_awaited()

    async def test_concurrent_submit_retry_and_worker_do_not_duplicate(self) -> None:
        self.codex.read_thread.return_value = {"status": {"type": "idle"}}
        payload = message("direct", "same submission")
        first, second, _ = await asyncio.gather(
            self.service.submit("thread", payload),
            self.service.submit("thread", payload),
            self.service.advance("thread"),
        )
        self.assertTrue(first and second)
        self.send.assert_awaited_once()

    async def test_unknown_delivery_is_visible_and_blocks_later_submission(self) -> None:
        self.codex.read_thread.return_value = {"status": {"type": "idle"}}
        self.send.side_effect = RuntimeError("lost acknowledgement")
        with self.assertLogs("devwisp.shared_state", level="ERROR"):
            self.assertFalse(await self.service.submit("thread", message("first", "may have arrived")))
        self.assertFalse(await self.service.submit("thread", message("second", "must not overtake")))
        queue = self.store.queue("thread")
        self.assertEqual([item["deliveryState"] for item in queue], ["unverified", "pending"])
        self.assertIn("sendAttempt", queue[0])
        self.send.assert_awaited_once()

    async def test_concurrent_advances_claim_only_once(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.codex.read_thread.return_value = {"turns": []}
        entered = asyncio.Event()
        release = asyncio.Event()

        async def send(_thread: str, _payload: dict[str, object], _steer: bool) -> str:
            entered.set()
            await release.wait()
            return "turn-one"

        self.service.send = AsyncMock(side_effect=send)
        first = asyncio.create_task(self.service.advance("thread"))
        await asyncio.wait_for(entered.wait(), 1)
        second = asyncio.create_task(self.service.advance("thread"))
        release.set()
        await asyncio.gather(first, second)
        self.service.send.assert_awaited_once()

    async def test_background_worker_sends_without_any_browser_connection(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.codex.read_thread.return_value = {"turns": [{"id": "original", "status": "completed"}]}
        self.codex.subscribe = AsyncMock(return_value=asyncio.Queue())
        self.codex.unsubscribe = Mock()
        self.service.start()
        try:
            for _ in range(100):
                if self.send.await_count:
                    break
                await asyncio.sleep(0.01)
            self.send.assert_awaited_once()
            self.assertEqual(self.store.queue("thread"), [])
        finally:
            await self.service.close()

    async def test_background_worker_survives_idle_timeout_then_sends_on_completion(self) -> None:
        self.store.enqueue("thread", message("queued-first", "first"))
        self.store.set_barrier("thread", "original")
        events = asyncio.Queue()
        self.codex.subscribe = AsyncMock(return_value=events)
        self.codex.unsubscribe = Mock()
        real_wait_for = asyncio.wait_for
        idle_timeout = asyncio.Event()
        delivered = asyncio.Event()

        async def wait_with_one_idle_timeout(awaitable, timeout):
            if not idle_timeout.is_set():
                try:
                    return await real_wait_for(awaitable, timeout=0.01)
                except asyncio.TimeoutError:
                    idle_timeout.set()
                    raise
            return await real_wait_for(awaitable, timeout=timeout)

        async def send(_thread, _payload, _steer):
            delivered.set()
            return "turn-one"

        self.service.send = AsyncMock(side_effect=send)
        with patch("devwisp.shared_state.asyncio.wait_for", side_effect=wait_with_one_idle_timeout):
            self.service.start()
            try:
                await real_wait_for(idle_timeout.wait(), timeout=1)
                await asyncio.sleep(0)
                self.assertFalse(self.service._runner.done(), "The queue worker died on its periodic idle timeout")
                self.service.send.assert_not_awaited()
                self.codex.read_thread.return_value = {
                    "status": {"type": "idle"},
                    "turns": [{"id": "original", "status": "completed"}],
                }
                await events.put({
                    "type": "notification", "method": "turn/completed",
                    "params": {"threadId": "thread", "turn": {"id": "original", "status": "completed"}},
                })
                await real_wait_for(delivered.wait(), timeout=1)
                self.service.send.assert_awaited_once_with("thread", message("queued-first", "first"), False)
                self.assertEqual(self.store.queue("thread"), [])
            finally:
                await self.service.close()
        self.assertTrue(self.service._runner.done())
        self.assertTrue(self.service._listener.done())


class SharedQueueEndpointTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = Path(self.directory.name)
        with patch.dict(os.environ, {
            "DEVWISP_AUTH_FILE": str(root / "auth.json"),
            "DEVWISP_STATE_FILE": str(root / "state.sqlite3"),
        }):
            self.app = create_app(root)
        self.addCleanup(self.app.state.shared_state.close)
        self.addAsyncCleanup(self.app.state.claude_code.close)
        self.addAsyncCleanup(self.app.state.deepseek.close)
        self.app.state.codex.read_thread = AsyncMock(return_value={"status": {"type": "idle"}})

    def endpoint(self, path: str):
        return next(route.endpoint for route in self.app.routes if getattr(route, "path", None) == path)

    async def test_delivery_status_is_small_and_scoped_to_the_original_request(self) -> None:
        read = self.endpoint("/api/v1/codex/queue/{thread_id}/delivery/{message_id}")
        store = self.app.state.shared_state
        payload = {
            **message("queued-recovery", "large attachment"),
            "images": [{"name": "large.png", "mediaType": "image/png", "data": "A" * 2_000_000}],
            "webTools": {"search": False, "fetch": False},
        }
        store.enqueue("thread", payload)

        pending = await read("thread", payload["id"])
        self.assertEqual(pending, {"state": "queued", "message": {
            "id": payload["id"], "deliveryState": "pending", "editing": False,
            "webTools": payload["webTools"],
        }})
        self.assertLess(len(json.dumps(pending)), 300)
        self.assertEqual(await read("other-thread", payload["id"]), {"state": "missing"})

        store.claim("thread", payload["id"])
        sending = await read("thread", payload["id"])
        self.assertEqual(sending["message"]["deliveryState"], "sending")
        self.assertIn("at", sending["message"]["sendAttempt"])
        store.unverified(payload["id"])
        self.assertEqual((await read("thread", payload["id"]))["message"]["deliveryState"], "unverified")
        store.delivered("thread", payload["id"], "confirmed-turn", new_turn=True)
        self.assertEqual(await read("thread", payload["id"]), {"state": "sent"})
        self.assertEqual(await read("other-thread", payload["id"]), {"state": "missing"})

    async def test_explicit_steer_with_saved_preferences_keeps_turn_and_remaining_queue(self) -> None:
        send_now = self.endpoint("/api/v1/codex/queue/{thread_id}/send-now")
        codex = self.app.state.codex
        codex.read_thread = AsyncMock(return_value={"status": {"type": "active"}})
        codex._active_turn_id = AsyncMock(return_value="running-turn")
        codex.steer_turn = AsyncMock(return_value={"turnId": "running-turn"})
        codex.start_turn = AsyncMock()
        codex.interrupt = AsyncMock()
        store = self.app.state.shared_state
        store.enqueue("thread", message("queued-first", "first"))
        store.enqueue("thread", {
            **message("queued-urgent", "urgent update"),
            "model": "saved-model", "effort": "high", "approvalPolicy": "never",
        })
        store.enqueue("thread", message("queued-last", "last"))
        body = QueueMessageIdRequest(message_id="queued-urgent")

        first = await asyncio.wait_for(send_now("thread", body), timeout=2)
        retry = await asyncio.wait_for(send_now("thread", body), timeout=2)

        self.assertTrue(first["sent"])
        self.assertEqual(retry, first)
        self.assertEqual([item["id"] for item in first["queue"]], ["queued-first", "queued-last"])
        codex.steer_turn.assert_awaited_once_with("thread", "urgent update", [])
        codex.start_turn.assert_not_awaited()
        codex.interrupt.assert_not_awaited()
        self.assertFalse(store.is_paused("thread"))

    async def test_explicit_idle_send_uses_saved_preferences_and_only_removes_selected_item(self) -> None:
        send_idle = self.endpoint("/api/v1/codex/queue/{thread_id}/start-if-idle")
        codex = self.app.state.codex
        codex._active_turn_id = AsyncMock(return_value=None)
        codex.start_turn = AsyncMock(return_value={"turn": {"id": "new-turn"}})
        codex.steer_turn = AsyncMock()
        store = self.app.state.shared_state
        store.enqueue("thread", message("queued-first", "first"))
        store.enqueue("thread", {
            **message("queued-selected", "selected next"),
            "model": "saved-model", "effort": "high", "approvalPolicy": "never",
        })
        store.enqueue("thread", message("queued-last", "last"))

        result = await asyncio.wait_for(
            send_idle("thread", QueueMessageIdRequest(message_id="queued-selected")), timeout=2,
        )

        self.assertTrue(result["sent"])
        self.assertEqual([item["id"] for item in result["queue"]], ["queued-first", "queued-last"])
        codex.start_turn.assert_awaited_once_with(
            "thread", "selected next", [], "saved-model", "high", "never", Path(self.directory.name),
        )
        codex.steer_turn.assert_not_awaited()

    async def test_idle_send_does_not_steer_when_another_turn_has_started(self) -> None:
        send_idle = self.endpoint("/api/v1/codex/queue/{thread_id}/start-if-idle")
        codex = self.app.state.codex
        codex.read_thread = AsyncMock(return_value={"status": {"type": "active"}})
        codex._active_turn_id = AsyncMock(return_value="newly-started-turn")
        codex.start_turn = AsyncMock()
        codex.steer_turn = AsyncMock()
        self.app.state.shared_state.enqueue("thread", {
            **message("queued-selected", "use my saved settings"),
            "model": "saved-model", "effort": "high",
        })

        result = await send_idle("thread", QueueMessageIdRequest(message_id="queued-selected"))

        self.assertFalse(result["sent"])
        self.assertEqual(result["queue"][0]["model"], "saved-model")
        self.assertNotIn("sendAttempt", result["queue"][0])
        codex.start_turn.assert_not_awaited()
        codex.steer_turn.assert_not_awaited()

    async def test_busy_claude_keeps_explicit_send_queued_without_interrupting(self) -> None:
        send_now = self.endpoint("/api/v1/codex/queue/{thread_id}/send-now")
        thread_id = "claude:12345678-1234-4234-8234-123456789abc"
        claude = self.app.state.claude_code
        claude.active_turn_id = AsyncMock(return_value="running-turn")
        claude.read_thread = AsyncMock(return_value={"status": {"type": "active"}})
        claude.start_turn = AsyncMock()
        claude.interrupt = AsyncMock()
        self.app.state.shared_state.enqueue(thread_id, message("queued-claude", "next prompt"))

        result = await send_now(thread_id, QueueMessageIdRequest(message_id="queued-claude"))

        self.assertFalse(result["sent"])
        self.assertEqual([item["id"] for item in result["queue"]], ["queued-claude"])
        self.assertNotIn("sendAttempt", result["queue"][0])
        claude.start_turn.assert_not_awaited()
        claude.interrupt.assert_not_awaited()

    async def test_continue_endpoint_accepts_empty_codex_request(self) -> None:
        continue_turn = self.endpoint("/api/v1/codex/threads/{thread_id}/continue")
        codex = self.app.state.codex
        codex._active_turn_id = AsyncMock(return_value=None)
        codex.resume_thread = AsyncMock(return_value={"id": "thread"})
        codex.start_turn = AsyncMock(return_value={"turn": {"id": "continued-turn"}})
        self.app.state.shared_state.set_paused("thread", True)

        result = await continue_turn("thread", None)

        self.assertEqual(result, {"continued": True, "turn_id": "continued-turn", "queue": []})
        codex.start_turn.assert_awaited_once_with("thread", "", allow_empty=True)

    async def test_stop_endpoint_clears_paused_state(self) -> None:
        stop = self.endpoint("/api/v1/codex/threads/{thread_id}/stop")
        self.app.state.codex._active_turn_id = AsyncMock(return_value=None)
        self.app.state.shared_state.set_paused("thread", True)

        self.assertEqual(await stop("thread"), {"stopped": True})
        self.assertFalse(self.app.state.shared_state.is_paused("thread"))

    async def test_continue_endpoint_recovers_and_exposes_history_recovery_state(self) -> None:
        read = self.endpoint("/api/v1/codex/threads/{thread_id}")
        resume = self.endpoint("/api/v1/codex/threads/{thread_id}/continue")
        codex = self.app.state.codex
        codex.read_thread.return_value = {"id": "thread", "turns": [{"id": "original", "status": "interrupted", "items": []}]}
        codex._active_turn_id = AsyncMock(return_value=None)
        codex.resume_thread = AsyncMock(return_value={"id": "thread"})
        codex.start_turn = AsyncMock(return_value={"turn": {"id": "new-turn"}})
        self.assertEqual((await read("thread"))["continuationTurnId"], "original")
        result = await resume("thread", {"interrupted_turn_id": "original"})
        self.assertEqual(result["turn_id"], "new-turn")
        self.assertIsNone((await read("thread"))["continuationTurnId"])
        with self.assertRaises(HTTPException) as conflict:
            await resume("thread", {"interrupted_turn_id": "original"})
        self.assertEqual(conflict.exception.status_code, 409)
        for invalid in (42, "", [], "x" * 513):
            with self.assertRaises(HTTPException) as validation:
                await resume("thread", {"interrupted_turn_id": invalid})
            self.assertEqual(validation.exception.status_code, 422)

    async def test_interrupt_external_turn_keeps_queue_unpaused(self) -> None:
        interrupt = self.endpoint("/api/v1/codex/threads/{thread_id}/interrupt")
        self.app.state.codex.interrupt = AsyncMock(
            side_effect=CodexExternalTurnError("此回复由 Codex Desktop 的另一个进程运行；请在 Codex 窗口中停止。")
        )

        with self.assertRaises(HTTPException) as caught:
            await interrupt("thread", None)

        self.assertEqual(caught.exception.status_code, 409)
        self.assertFalse(self.app.state.shared_state.is_paused("thread"))

    async def test_idle_submit_starts_immediately_and_retry_does_not_send_twice(self) -> None:
        submit = self.endpoint("/api/v1/codex/queue/{thread_id}/submit")
        codex = self.app.state.codex
        codex._active_turn_id = AsyncMock(return_value=None)
        codex.read_thread = AsyncMock(return_value={"turns": [{"id": "previous", "status": "completed"}]})
        codex.resume_thread = AsyncMock(return_value={"id": "thread"})
        self.app.state.shared_queue.send = AsyncMock(return_value="new-turn")
        body = QueuedMessageRequest(**message("queued-idle", "send directly"))

        first = await submit("thread", body)
        retry = await submit("thread", body)

        self.assertEqual(first, {"sent": True, "queue": []})
        self.assertEqual(retry, first)
        self.app.state.shared_queue.send.assert_awaited_once()
        self.assertFalse(self.app.state.shared_queue.send.await_args.args[2])

    async def test_idle_submit_uses_codex_adapter_without_reacquiring_delivery_lock(self) -> None:
        submit = self.endpoint("/api/v1/codex/queue/{thread_id}/submit")
        codex = self.app.state.codex
        codex._active_turn_id = AsyncMock(return_value=None)

        async def start(*args, **kwargs):
            self.assertTrue(self.app.state.shared_queue.delivery_lock("thread").locked())
            return {"turn": {"id": "new-turn"}}

        codex.start_turn = AsyncMock(side_effect=start)
        body = QueuedMessageRequest(**message("queued-adapter", "send through the real adapter"))
        first = await asyncio.wait_for(submit("thread", body), timeout=2)
        retry = await asyncio.wait_for(submit("thread", body), timeout=2)

        self.assertEqual(first, {"sent": True, "queue": []})
        self.assertEqual(retry, first)
        codex.start_turn.assert_awaited_once()
        self.assertTrue(self.app.state.shared_state.was_delivered("thread", body.id))
        self.assertFalse(self.app.state.shared_queue.delivery_lock("thread").locked())

    async def test_background_advance_uses_codex_adapter_without_reacquiring_delivery_lock(self) -> None:
        codex = self.app.state.codex
        codex._active_turn_id = AsyncMock(return_value=None)
        codex.read_thread.return_value = {
            "status": {"type": "idle"}, "turns": [{"id": "previous", "status": "completed"}],
        }
        codex.start_turn = AsyncMock(return_value={"turn": {"id": "new-turn"}})
        store = self.app.state.shared_state
        policy = {'search': True, 'fetch': False}
        store.enqueue("thread", {**message("queued-background", "send after the previous reply"), 'webTools': policy})

        await asyncio.wait_for(self.app.state.shared_queue.advance("thread"), timeout=2)

        self.assertEqual(store.queue("thread"), [])
        self.assertTrue(store.was_delivered("thread", "queued-background"))
        codex.start_turn.assert_awaited_once()
        self.assertEqual(codex.start_turn.await_args.kwargs, {'web_tools': policy, 'request_id': 'queued-background'})
        self.assertFalse(self.app.state.shared_queue.delivery_lock("thread").locked())

    async def test_paused_idle_claude_new_submit_clears_pause_and_sends(self) -> None:
        submit = self.endpoint("/api/v1/codex/queue/{thread_id}/submit")
        claude = self.app.state.claude_code
        claude._active_turn_id = AsyncMock(return_value=None)
        claude.active_turn_id = AsyncMock(return_value=None)
        claude.read_thread = AsyncMock(return_value={
            "status": {"type": "idle"},
            "turns": [{"id": "stopped-turn", "status": "stopped"}],
        })
        self.app.state.shared_state.set_paused("claude:12345678-1234-4234-8234-123456789abc", True)
        self.app.state.shared_state.set_barrier("claude:12345678-1234-4234-8234-123456789abc", "stopped-turn")
        self.app.state.shared_queue.send = AsyncMock(return_value="fresh-turn")

        result = await submit(
            "claude:12345678-1234-4234-8234-123456789abc",
            QueuedMessageRequest(**message("claude-after-stop", "send now")),
        )

        self.assertTrue(result["sent"])
        self.assertEqual(result["queue"], [])
        self.assertFalse(self.app.state.shared_state.is_paused("claude:12345678-1234-4234-8234-123456789abc"))
        self.app.state.shared_queue.send.assert_awaited_once()

    async def test_busy_submit_and_later_messages_preserve_fifo(self) -> None:
        submit = self.endpoint("/api/v1/codex/queue/{thread_id}/submit")
        codex = self.app.state.codex
        codex._active_turn_id = AsyncMock(return_value="running-turn")
        self.app.state.shared_queue.send = AsyncMock(return_value="new-turn")

        first = await submit("thread", QueuedMessageRequest(**message("queued-first", "first")))
        codex._active_turn_id.return_value = None
        second = await submit("thread", QueuedMessageRequest(**message("queued-second", "second")))

        self.assertFalse(first["sent"])
        self.assertFalse(second["sent"])
        self.assertEqual([item["id"] for item in second["queue"]], ["queued-first", "queued-second"])
        self.app.state.shared_queue.send.assert_not_awaited()

    async def test_submit_does_not_skip_an_edited_queue_head(self) -> None:
        submit = self.endpoint("/api/v1/codex/queue/{thread_id}/submit")
        store = self.app.state.shared_state
        store.enqueue("thread", message("queued-first", "being edited"))
        store.edit("thread", "queued-first", True, "owner-one")
        self.app.state.shared_queue.send = AsyncMock(return_value="new-turn")

        result = await submit("thread", QueuedMessageRequest(**message("queued-second", "later")))

        self.assertFalse(result["sent"])
        self.assertEqual([item["id"] for item in result["queue"]], ["queued-first", "queued-second"])
        self.app.state.shared_queue.send.assert_not_awaited()

    async def test_unavailable_codex_keeps_submitted_message_durable(self) -> None:
        submit = self.endpoint("/api/v1/codex/queue/{thread_id}/submit")
        self.app.state.codex._active_turn_id = AsyncMock(side_effect=CodexRuntimeError("temporarily offline"))
        body = QueuedMessageRequest(**message("queued-offline", "wait safely"))

        result = await submit("thread", body)

        self.assertFalse(result["sent"])
        self.assertEqual([item["id"] for item in result["queue"]], ["queued-offline"])

    async def test_queue_edit_and_pin_endpoints_share_persisted_state(self) -> None:
        enqueue = self.endpoint("/api/v1/codex/queue/{thread_id}/enqueue")
        read = self.endpoint("/api/v1/codex/queue/{thread_id}")
        begin = self.endpoint("/api/v1/codex/queue/{thread_id}/edit/begin")
        update = self.endpoint("/api/v1/codex/queue/{thread_id}/edit/update")
        end = self.endpoint("/api/v1/codex/queue/{thread_id}/edit/end")
        remove = self.endpoint("/api/v1/codex/queue/{thread_id}/remove")
        body = QueuedMessageRequest(**message("queued-first", "first"))
        await enqueue("thread", body)
        self.assertEqual((await read("thread"))["queue"][0]["text"], "first")
        await begin("thread", QueueMessageIdRequest(message_id="queued-first"))
        await update("thread", QueuedMessageRequest(**message("queued-first", "edited")))
        await end("thread", QueueMessageIdRequest(message_id="queued-first"))
        self.assertEqual((await read("thread"))["queue"][0]["text"], "edited")
        await remove("thread", QueueMessageIdRequest(message_id="queued-first"))
        self.assertEqual((await read("thread"))["queue"], [])

        initialize = self.endpoint("/api/v1/codex/pins/initialize")
        set_pin = self.endpoint("/api/v1/codex/threads/{thread_id}/pin")
        read_pins = self.endpoint("/api/v1/codex/pins")
        await initialize(PinsInitializeRequest(thread_ids=["thread"]))
        self.assertEqual((await read_pins())["thread_ids"], ["thread"])
        await set_pin("thread", PinRequest(pinned=False))
        await initialize(PinsInitializeRequest(thread_ids=["thread"]))
        self.assertEqual((await read_pins())["thread_ids"], [])


if __name__ == "__main__":
    unittest.main()
