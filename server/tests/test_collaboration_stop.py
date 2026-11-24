from __future__ import annotations

import asyncio
import copy
import sqlite3
import unittest
from unittest.mock import AsyncMock, Mock, patch

from devwisp.collaboration import CollaborationService, CollaborationStore
from devwisp.collaboration_stop import PENDING_REASON, reconcile


class CollaborationStopTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:', isolation_level=None)
        self.addCleanup(self.db.close)
        self.store = CollaborationStore(self.db)
        self.native = {'id': 'accepted', 'status': 'running', 'items': [{'type': 'agentMessage', 'text': 'Saved result'}]}
        self.read = AsyncMock(side_effect=lambda member: {'turns': [copy.deepcopy(self.native)]})
        self.interrupt = AsyncMock()
        self.service = CollaborationService(self.store, AsyncMock(), AsyncMock(), self.read, self.interrupt)
        self.addAsyncCleanup(self.service.close)
        group = self.service.create_group({'requestId': 'group', 'cwd': '/work', 'member': None})
        self.service.add_group_member(group['id'], 'member', {'engine': 'codex', 'threadId': 'native'})
        self.member = self.store.get('group')['members']['member']
        self.entry = {'id': 'accepted', 'role': 'member', 'member': self.member, 'status': 'running'}
        group = self.store.get('group')
        group.update(status='running', activeTurns={'member': self.entry}, activeTurn=None,
                     run={'version': 2, 'stage': 'discussion', 'memberIds': ['member'],
                          'turns': {'member': self.entry}, 'jobs': {'t1': {'status': 'merged'},
                                                                  't4': {'status': 'conflicted'}}})
        self.store.save(group)
        for name, value in [('STOP_WORKER_TIMEOUT', .02), ('STOP_NATIVE_TIMEOUT', .03), ('STOP_RETRY_INTERVAL', .01)]:
            patcher = patch('devwisp.collaboration_stop.' + name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    async def wait_settled(self):
        async def wait():
            while self.store.get('group')['activeTurns']:
                await asyncio.sleep(.005)
        await asyncio.wait_for(wait(), 1)

    async def test_confirmed_stop_clears_activity_but_preserves_results_and_jobs(self):
        original = self.store.get('group')['run']
        self.native['status'] = 'completed'
        stopped = await self.service.pause('group')
        self.assertEqual(stopped['status'], 'paused')
        self.assertEqual(stopped['activeTurns'], {})
        self.assertEqual(stopped['activeMemberThreads'], {})
        self.assertEqual(stopped['run'], original)
        self.assertFalse(self.service._stop_checks)

    async def test_terminal_statuses_are_confirmed_without_fabricating_completion(self):
        for status in ('failed', 'interrupted', 'cancelled', 'error'):
            with self.subTest(status=status):
                group = self.store.get('group')
                group.update(status='running', activeTurns={'member': self.entry})
                self.store.save(group)
                self.native['status'] = status
                stopped = await self.service.pause('group')
                self.assertFalse(stopped['activeTurns'])
                self.assertEqual(stopped['run']['turns']['member']['status'], 'running')

    async def test_resume_retries_confirmed_interruption_after_activity_was_retired(self):
        self.native['status'] = 'interrupted'
        await self.service.pause('group')
        self.service._launch = Mock()
        resumed = await self.service.resume('group')
        self.assertEqual(resumed['run']['turns'], {})
        self.assertEqual(resumed['run']['jobs']['t1']['status'], 'merged')
        self.service._launch.assert_called_once_with('group')

    async def test_explicit_member_restart_still_finds_retired_completed_turn(self):
        self.native['status'] = 'completed'
        await self.service.pause('group')
        self.service._launch = Mock()
        resumed = await self.service.resume('group', restart_completed_roles={'member'})
        self.assertEqual(resumed['run']['turns'], {})

    async def test_unconfirmed_stop_is_retryable_and_does_not_hold_the_group_lock(self):
        stopped = await asyncio.wait_for(self.service.pause('group'), .3)
        self.assertTrue(stopped['activeTurns'])
        self.assertEqual(stopped['reason'], PENDING_REASON)
        async with asyncio.timeout(.3):
            await self.service.rename('group', 'Still usable')
            await self.service.pause('group')
        self.assertEqual(len(self.service._stop_checks), 1)
        self.native['status'] = 'interrupted'
        await self.wait_settled()
        self.assertEqual(self.store.get('group')['title'], 'Still usable')
        self.assertEqual(len(self.store.events('group')), 1)

    async def test_hung_interrupt_and_history_read_release_request_and_keep_unconfirmed_activity(self):
        async def hung(*args):
            await asyncio.Event().wait()
        self.interrupt.side_effect = hung
        self.read.side_effect = hung
        stopped = await asyncio.wait_for(self.service.pause('group'), .3)
        self.assertTrue(stopped['activeTurns'])
        self.assertFalse(self.service._lock('group').locked())
        self.assertEqual(len(self.service._stop_interrupts), 1)

    async def test_slow_native_stop_continues_past_request_deadline_and_is_not_duplicated(self):
        release = asyncio.Event()

        async def stopping(*args):
            await release.wait()
            self.native['status'] = 'interrupted'

        self.interrupt.side_effect = stopping
        stopped = await asyncio.wait_for(self.service.pause('group'), .3)
        self.assertTrue(stopped['activeTurns'])
        await asyncio.sleep(.02)
        self.interrupt.assert_awaited_once()
        release.set()
        await self.wait_settled()
        self.interrupt.assert_awaited_once()

    async def test_missing_exact_turn_does_not_accept_an_unrelated_completed_turn(self):
        self.native.update(id='other-turn', status='completed')
        stopped = await self.service.pause('group')
        self.assertEqual(stopped['activeTurns']['member']['id'], 'accepted')

    async def test_inflight_send_is_recorded_then_stopped_without_cancelling_or_redispatching(self):
        group = self.store.get('group')
        group['activeTurns']['member']['id'] = None
        group['run']['turns']['member']['id'] = None
        self.store.save(group)
        release = asyncio.Event()

        async def dispatch():
            await release.wait()
            group = self.store.get('group')
            group['activeTurns']['member']['id'] = 'accepted'
            group['run']['turns']['member']['id'] = 'accepted'
            self.store.save(group)

        worker = asyncio.create_task(dispatch())
        self.service._workers['group'] = worker
        stopped = await asyncio.wait_for(self.service.pause('group'), .3)
        self.assertIsNone(stopped['activeTurns']['member']['id'])
        self.assertFalse(worker.cancelled())
        self.interrupt.side_effect = lambda *args: self.native.update(status='interrupted')
        release.set()
        await self.wait_settled()
        self.assertEqual(self.store.get('group')['run']['turns']['member']['id'], 'accepted')
        self.assertTrue(worker.done())
        self.interrupt.assert_awaited_with(self.member, 'accepted')

    async def test_stale_confirmation_cannot_retire_a_replacement_turn_or_resumed_run(self):
        for status in ('paused', 'running'):
            with self.subTest(status=status):
                entered, release = asyncio.Event(), asyncio.Event()

                async def delayed(member):
                    entered.set()
                    await release.wait()
                    return {'turns': [{'id': 'accepted', 'status': 'completed'}]}

                self.read.side_effect = delayed
                group = self.store.get('group')
                group.update(status='paused', activeTurns={'member': self.entry})
                self.store.save(group)
                settling = asyncio.create_task(reconcile(self.service, 'group'))
                await entered.wait()
                group = self.store.get('group')
                group.update(status=status, reason='Keep this reason')
                group['activeTurns']['member']['id'] = 'replacement'
                self.store.save(group)
                release.set()
                await settling
                current = self.store.get('group')
                self.assertEqual(current['activeTurns']['member']['id'], 'replacement')
                if status == 'running':
                    self.assertEqual(current['reason'], 'Keep this reason')

    async def test_start_recovers_persisted_paused_activity_without_a_new_stop_click(self):
        group = self.store.get('group')
        group['status'] = 'paused'
        self.store.save(group)
        self.native['status'] = 'failed'
        self.service.start()
        await self.wait_settled()
        self.assertEqual(self.store.get('group')['run']['jobs']['t4']['status'], 'conflicted')

    async def test_automatic_failure_pause_settles_members_and_preserves_the_actual_error(self):
        self.native['status'] = 'failed'
        group = self.store.get('group')
        group['run'].update(text='Check status', snapshot='', jobs={})
        self.store.save(group)
        self.service._launch('group')
        await self.service._workers['group']
        await self.wait_settled()
        current = self.store.get('group')
        self.assertEqual(current['status'], 'paused')
        self.assertIn('成员回复被中断或失败', current['reason'])

    async def test_removing_member_after_stop_still_publishes_an_unconsumed_success_once(self):
        self.native['status'] = 'completed'
        await self.service.pause('group')
        group = self.store.get('group')
        group['run']['jobs'] = {}
        self.store.save(group)
        removed = await self.service.remove_group_member('group', 'member')
        self.assertEqual(removed['status'], 'idle')
        self.assertIsNone(removed['run'])
        self.assertEqual([e['text'] for e in removed['events']].count('Saved result'), 1)
        self.assertEqual(self.store.get('group')['lastRoundRecords'], [{'role': 'member', 'text': 'Saved result'}])

    async def test_other_groups_and_their_native_turns_are_not_interrupted(self):
        self.service.create_group({'requestId': 'other', 'cwd': '/elsewhere', 'member': None})
        other = self.store.get('other')
        self.native['status'] = 'completed'
        await self.service.pause('group')
        self.assertEqual(self.store.get('other'), other)
        self.interrupt.assert_awaited_once_with(self.member, 'accepted')
