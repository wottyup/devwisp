"""Reconcile terminal reads and repair integration within the approved scope."""
from __future__ import annotations

import asyncio

from . import collaboration_workspace as workspace

FAILED = {'failed', 'interrupted', 'cancelled', 'error'}
MAX_INTEGRATION_RECOVERIES = 1


async def confirm_terminal(service, group_id, member, turn):
    """A terminal runtime snapshot can precede its durable completion record."""
    for _ in range(2):
        await asyncio.sleep(.1)
        if service._closed or service.group(group_id)['status'] not in {'running', 'waiting'}:
            return None
        thread = await service.read(member)
        current = next((value for value in thread.get('turns', []) if value.get('id') == turn['id']), None)
        if current is None:
            continue
        if current.get('status') == 'completed':
            return current
        if current.get('status') not in FAILED:
            return None
        turn = current
    return turn


async def recover_integration(service, group_id, task, error):
    from .collaboration_workflow import is_active, recover_job

    if not is_active(service, group_id):
        return False
    group = service.group(group_id)
    job = group['run']['jobs'][task['id']]
    scope_error = isinstance(error, workspace.IntegrationScopeError)
    requested = job.pop('recoveryRequested', False)
    job.update(status='blocked' if scope_error else 'conflicted', conflictFiles=error.files)
    if job.get('integrationRecoveries', 0) >= MAX_INTEGRATION_RECOVERIES and not requested:
        service.store.save(group)
        return False
    job['integrationRecoveries'] = job.get('integrationRecoveries', 0) + 1
    service.store.save(group)
    reason = str(error) + '\n仅可修改原分工允许的文件：' + ', '.join(task['files'])
    return await recover_job(service, group_id, task, reason, blocked=scope_error)
