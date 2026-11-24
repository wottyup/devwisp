"""Confirm native stops without cancelling accepted sends or discarding results."""
from __future__ import annotations

import asyncio
import logging

logger = logging.getLogger(__name__)
TERMINAL = {'completed', 'failed', 'interrupted', 'cancelled', 'error'}
STOP_WORKER_TIMEOUT = .5
STOP_NATIVE_TIMEOUT = 1
INTERRUPT_TIMEOUT = 15
STOP_RETRY_INTERVAL = 2
PAUSED_REASON = '任务已暂停；继续时会检查已有结果并恢复当前阶段。'
PENDING_REASON = '群流程已暂停，仍在等待成员停止确认；可再次停止重试。'


def pending_turns(task):
    """Accepted results still need consumption after their activity is retired."""
    if (task.get('run') or {}).get('version') != 2:
        return {'legacy': task['activeTurn']} if task.get('activeTurn') else {}
    pending = {key: entry for key, entry in task['run']['turns'].items()
               if entry.get('status') != 'completed' and not entry.get('retired')}
    return {**pending, **task.get('activeTurns', {})}


def outstanding(task):
    if (task.get('run') or {}).get('version') == 2:
        return task.get('activeTurns', {})
    return {'legacy': task['activeTurn']} if task.get('activeTurn') else {}


async def interrupt_outstanding(service, task_id):
    task = service.store.get(task_id)

    async def stop(member, turn_id):
        try:
            await asyncio.wait_for(service.interrupt(member, turn_id), INTERRUPT_TIMEOUT)
        except Exception:
            logger.warning('Could not confirm collaboration interrupt for %s', task_id, exc_info=True)

    pending = set()
    for entry in outstanding(task).values():
        if not entry.get('id'):
            continue
        member = entry.get('member') or task['members'][entry['role']]
        key = (task_id, member['threadId'], entry['id'])
        operation = service._stop_interrupts.get(key)
        if operation is None:
            operation = asyncio.create_task(stop(member, entry['id']))
            service._stop_interrupts[key] = operation
            operation.add_done_callback(lambda done, key=key: service._stop_interrupts.pop(key, None))
        pending.add(operation)
    if pending:
        # Do not cancel the native stop at the HTTP deadline: its bounded
        # TERM/KILL escalation and reader cleanup must be allowed to finish.
        await asyncio.wait(pending, timeout=STOP_NATIVE_TIMEOUT)


async def reconcile(service, task_id):
    """Retire only the exact terminal reference; keep the accepted run record."""
    task = service.store.get(task_id)
    if task['status'] != 'paused':
        return True

    async def settled(key, entry):
        if not entry.get('id'):
            return False
        member = entry.get('member') or task['members'][entry['role']]
        try:
            thread = await asyncio.wait_for(service.read(member), STOP_NATIVE_TIMEOUT)
        except Exception:
            return False
        native = next((turn for turn in thread.get('turns', []) if turn.get('id') == entry['id']), None)
        if not native or native.get('status') not in TERMINAL:
            return False
        current = service.store.get(task_id)
        # A read may finish after another operation replaced or resumed a run.
        if current['status'] == 'paused' and outstanding(current).get(key) == entry:
            if (current.get('run') or {}).get('version') == 2:
                current['activeTurns'].pop(key)
                service.store.save(current)
        return True

    confirmations = await asyncio.gather(*(settled(key, entry) for key, entry in outstanding(task).items()))
    current = service.store.get(task_id)
    worker = service._workers.get(task_id)
    confirmed = (not outstanding(current) if (current.get('run') or {}).get('version') == 2
                 else all(confirmations)) and (not worker or worker.done())
    if current['status'] == 'paused' and current.get('reason') in {PAUSED_REASON, PENDING_REASON}:
        reason = PAUSED_REASON if confirmed else PENDING_REASON
        if current.get('reason') != reason:
            current['reason'] = reason
            service.store.save(current)
    return confirmed


def schedule_check(service, task_id):
    previous = service._stop_checks.get(task_id)
    if service._closed or previous and not previous.done():
        return

    async def check():
        try:
            while not service._closed:
                await asyncio.sleep(STOP_RETRY_INTERVAL)
                async with service._lock(task_id):
                    if service.store.get(task_id)['status'] != 'paused':
                        return
                    if await reconcile(service, task_id):
                        return
                    # Includes dispatches that obtained their IDs after pause.
                    await interrupt_outstanding(service, task_id)
        except KeyError:
            pass  # The group was dissolved while a confirmation was pending.
        except Exception:
            logger.exception('Could not reconcile paused collaboration %s', task_id)
        finally:
            service._stop_checks.pop(task_id, None)

    service._stop_checks[task_id] = asyncio.create_task(check())


async def pause(service, task_id):
    task = service.store.get(task_id)
    worker = service._workers.get(task_id)
    if task['status'] not in {'running', 'waiting'} and not outstanding(task) and (not worker or worker.done()):
        return service.store.detail(task_id)
    if task['status'] != 'paused':
        task.update(status='paused', reason=PAUSED_REASON)
        service.store.save(task)
        service.store.event(task_id, 'system', PAUSED_REASON)
    service._wakes.setdefault(task_id, asyncio.Event()).set()
    await interrupt_outstanding(service, task_id)
    if worker:
        # A send/copy/integration may be in flight. Let it record its outcome;
        # never cancel it or hold the HTTP delivery lock indefinitely.
        done, _ = await asyncio.wait({worker}, timeout=STOP_WORKER_TIMEOUT)
        if done:
            await asyncio.gather(worker, return_exceptions=True)
    # A send may have returned a native ID while the worker was winding down.
    if outstanding(service.store.get(task_id)) != outstanding(task):
        await interrupt_outstanding(service, task_id)
    if not await reconcile(service, task_id):
        schedule_check(service, task_id)
    return service.store.detail(task_id)
