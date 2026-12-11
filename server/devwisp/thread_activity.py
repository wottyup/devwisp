"""Reconcile observed turn lifecycle and activity without retaining chat bodies."""
from __future__ import annotations

from collections import OrderedDict
import time

from fastapi import HTTPException
from .browser_payload import browser_changes, browser_item, browser_thread_summary, browser_turn


class LiveThreadActivity:
    """Bounded, body-free snapshots of notifications already received by this server."""
    def __init__(self):
        self.threads = OrderedDict()
        self.finished = OrderedDict()

    def observe(self, event: dict, active_turn_id: str | None) -> None:
        if event.get('type') != 'notification':
            return
        method, params = event.get('method'), event.get('params') or {}
        if not isinstance(params, dict):
            return
        thread_id = params.get('threadId')
        turn = params.get('turn') if isinstance(params.get('turn'), dict) else {}
        turn_id = turn.get('id') or params.get('turnId')
        if not thread_id or not turn_id:
            return
        if method == 'turn/completed':
            # The active-turn map is already cleared when completion is emitted.
            # Keep its lifecycle fact even if we never observed this turn's start.
            key = (thread_id, turn_id)
            self.finished[key] = {'status': turn.get('status') or 'completed',
                                  'completedAt': turn.get('completedAt') or time.time()}
            if turn.get('durationMs') is not None:
                self.finished[key]['durationMs'] = turn['durationMs']
            self.finished.move_to_end(key)
            while len(self.finished) > 2048:
                self.finished.popitem(last=False)
        record = self.threads.get(thread_id)
        if record is None or record['id'] != turn_id:
            if method != 'turn/started' and active_turn_id != turn_id:
                return
            record = {'id': turn_id, 'status': 'inProgress', 'startedAt': turn.get('startedAt') or time.time(),
                      'items': OrderedDict(), 'activity': {'type': 'reasoning'}}
            self.threads[thread_id] = record
        self.threads.move_to_end(thread_id)
        while len(self.threads) > 128:
            self.threads.popitem(last=False)
        item = params.get('item')
        if method in {'item/started', 'item/completed'} and isinstance(item, dict) and item.get('id'):
            item = browser_item(item)
            if item.get('type') in {'userMessage', 'agentMessage'}:
                item = {key: value for key, value in item.items() if key in {'id', 'type', 'status', 'createdAt'}}
            item.setdefault('status', 'inProgress' if method == 'item/started' else 'completed')
            record['items'][item['id']] = {**record['items'].get(item['id'], {}), **item}
            record['activity'] = item if method == 'item/started' else {'type': 'reasoning'}
        elif method == 'item/fileChange/patchUpdated' and params.get('itemId'):
            item = {'id': params['itemId'], 'type': 'fileChange', 'status': 'inProgress',
                    'changes': browser_changes(params.get('changes', []))}
            record['items'][item['id']] = item
            record['activity'] = item
        elif method in {'reasoning/summaryTextDelta', 'item/reasoning/summaryTextDelta', 'item/reasoning/textDelta'}:
            record['activity'] = {'type': 'reasoning'}
        elif method == 'item/agentMessage/delta':
            record['activity'] = {'type': 'agentMessage'}
        elif method == 'turn/plan/updated':
            record['activity'] = {'type': 'plan'}
        elif method == 'turn/completed':
            record['status'] = turn.get('status') or 'completed'
        while len(record['items']) > 80:
            record['items'].popitem(last=False)

    def reconcile(self, thread: dict, active_turn_id: str | None = None) -> dict:
        """Apply observed completion to lagging history without retaining bodies."""
        turns = thread.get('turns')
        if not isinstance(turns, list):
            return thread
        changed = False
        reconciled = []
        for turn in turns:
            if not isinstance(turn, dict):
                reconciled.append(turn)
                continue
            finished = self.finished.get((thread.get('id'), turn.get('id')))
            if finished and turn.get('status') not in {'completed', 'failed', 'interrupted', 'cancelled', 'canceled'}:
                turn = {**turn, **finished}
                changed = True
            reconciled.append(turn)
        if not changed:
            return thread
        result = {**thread, 'turns': reconciled}
        latest = reconciled[-1] if reconciled and isinstance(reconciled[-1], dict) else {}
        if not active_turn_id or active_turn_id == latest.get('id'):
            running = latest.get('status') in {'active', 'inProgress', 'running', 'started'}
            result['status'] = {'type': 'active' if running else 'idle'}
        return result

    def forget(self, thread_id: str) -> None:
        self.threads.pop(thread_id, None)
        for key in [key for key in self.finished if key[0] == thread_id]:
            self.finished.pop(key)

    def overlay(self, thread: dict, active_turn_id: str | None = None) -> dict:
        thread = self.reconcile(thread, active_turn_id)
        record = self.threads.get(thread.get('id'))
        if not record:
            return thread
        turns = list(thread.get('turns') or [])
        index = next((i for i, turn in enumerate(turns) if isinstance(turn, dict) and turn.get('id') == record['id']), None)
        if index is None:
            if record['status'] != 'inProgress':
                return thread
            turns.append({'id': record['id'], 'startedAt': record['startedAt']})
            index = len(turns) - 1
        items = {item['id']: item for item in turns[index].get('items', []) if isinstance(item, dict) and item.get('id')}
        for key, item in record['items'].items():
            items[key] = {**items.get(key, {}), **item}
        # This marker lets the UI distinguish thinking after a completed tool
        # from a tool that is still executing, without sending reasoning text.
        activity = record['activity']
        if activity.get('type') in {'reasoning', 'plan', 'agentMessage'}:
            items['devwisp:live-activity'] = {**activity, 'id': 'devwisp:live-activity'}
        elif activity.get('id') in items:
            current = items.pop(activity['id'])
            items[activity['id']] = current
        native_status = turns[index].get('status')
        status = native_status if native_status in {'completed', 'failed', 'interrupted', 'cancelled', 'canceled'} else record['status']
        turns[index] = {**turns[index], 'status': status, 'items': list(items.values())}
        result = {**thread, 'turns': turns}
        if index == len(turns) - 1 and (not active_turn_id or active_turn_id == record['id']):
            result['status'] = {'type': 'active' if status == 'inProgress' else 'idle'}
        return result


def thread_activity(thread: dict, turn_id: str | None = None) -> dict:
    turns = [turn for turn in thread.get('turns', []) if isinstance(turn, dict)
             and (turn_id is None or turn.get('id') == turn_id)]
    turns = turns[-1:]
    if not turns:
        raise HTTPException(404, '成员回合记录暂不可用，请稍后重试。')
    turn_id = turns[0]['id']
    # Status observers do not need chat bodies, attachments or reasoning text.
    items = []
    for item in turns[0].get('items', []):
        if not isinstance(item, dict):
            continue
        kind = str(item.get('type', '')).replace('_', '').replace('-', '').lower()
        projected = browser_item(item)
        if kind in {'usermessage', 'agentmessage'}:
            projected = {key: value for key, value in projected.items()
                         if key in {'id', 'type', 'status', 'createdAt', 'created_at', 'timestamp'}}
        items.append(projected)
    turns = [{**browser_turn(turns[0], include_items=False), 'items': items}]
    workspace = thread.get('devwispWorkspaceChanges') or thread.get('codexRemoteWorkspaceChanges') or {}
    return {**browser_thread_summary(thread),
            'turns': turns, 'historyPartial': True,
            'devwispWorkspaceChanges': {turn_id: browser_changes(workspace[turn_id])} if turn_id in workspace else {}}
