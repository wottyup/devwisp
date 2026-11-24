"""Settle native turns before ending a round for a roster change."""
from __future__ import annotations

import asyncio

from .collaboration_groups import CollaborationError
from .collaboration_plan import discussion_result

MEMBER_CHANGE_TIMEOUT = 15
TURN_STOP_TIMEOUT = 5
TERMINAL = {'completed', 'failed', 'interrupted', 'cancelled', 'error'}


async def settle_round(service, group_id):
    group = service.group(group_id)
    group.update(status='paused', reason='正在结束当前轮，确认成员回复停止后移出群聊。')
    service.store.save(group)
    service._wakes.setdefault(group_id, asyncio.Event()).set()
    worker = service._workers.get(group_id)
    if worker:
        # Never cancel an in-flight create/send or integration: keep its result
        # recorded and retain ownership until the native turn can be checked.
        done, _ = await asyncio.wait({worker}, timeout=MEMBER_CHANGE_TIMEOUT)
        if not done:
            raise CollaborationError('本轮已暂停，正在等待在途成员操作结束，请稍后重试移出。')
        await asyncio.gather(worker, return_exceptions=True)
    group = service.group(group_id)
    from .collaboration_stop import pending_turns
    active = pending_turns(group)

    async def settle(key, entry):
        member = entry.get('member') or group['members'][entry['role']]
        if not entry.get('id'):
            raise CollaborationError('成员派发结果尚未确认，暂不能移出。请打开成员会话核实后重试。')

        async def read_turn():
            thread = await service.read(member)
            turn = next((turn for turn in thread.get('turns', []) if turn.get('id') == entry['id']), None)
            if turn is None:
                raise CollaborationError('无法确认成员回合状态，暂不能移出。请打开成员会话恢复历史后重试。')
            return turn

        async def stopped():
            turn = await read_turn()
            if turn.get('status') not in TERMINAL:
                await service.interrupt(member, entry['id'])
                while True:
                    turn = await read_turn()
                    if turn.get('status') in TERMINAL:
                        break
                    await asyncio.sleep(.1)
            return key, entry, turn

        try:
            return await asyncio.wait_for(stopped(), timeout=TURN_STOP_TIMEOUT)
        except CollaborationError:
            raise
        except Exception as error:
            raise CollaborationError('成员回复停止尚未确认，本轮保持暂停，请稍后重试移出。') from error

    outcomes = await asyncio.gather(*(settle(key, entry) for key, entry in active.items()), return_exceptions=True)
    for outcome in outcomes:
        if isinstance(outcome, BaseException):
            raise outcome
    return service.group(group_id), outcomes


def end_round(service, group, finished):
    """Called within the roster transaction after all native turns are settled."""
    run = group['run']
    group['lastRoundOutcome'] = 'stopped'
    modern = run.get('version') == 2
    # A reply can finish while the worker is stopping. Publish it once before
    # retiring the round instead of losing it from the group transcript.
    for key, active, native in finished:
        previous = run.get('turns', {}).get(key, {})
        if native.get('status') != 'completed' or previous.get('status') == 'completed':
            continue
        text = '\n\n'.join(item.get('text', '') for item in native.get('items', [])
                           if item.get('type') == 'agentMessage' and isinstance(item.get('text'), str)).strip()[-64000:]
        if not text:
            continue
        if modern:
            run['turns'][key] = {**active, 'status': 'completed', 'text': text}
        if key != '_plan':
            visible, _ = discussion_result(text)
            service.store.event(group['id'], active['role'], visible or '本轮分析已完成。')
    retained = [job['workspace']['cwd'] for job in run.get('jobs', {}).values() if job['status'] != 'merged']
    if modern:
        group['lastRoundRecords'] = [{'role': entry['role'], 'text': discussion_result(entry['text'])[0]}
                                    for key, entry in run['turns'].items()
                                    if key != '_plan' and entry.get('status') == 'completed']
    group.update(status='idle', run=None, phase='', activeTurn=None, activeTurns={}, reason='')
    return retained
