"""Bind an existing group to a directory without moving accepted development work."""
from __future__ import annotations

from pathlib import Path
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, Field, field_validator

from .claude_code import ClaudeCodeError
from .collaboration_groups import CollaborationDispatchNotStarted, CollaborationError
from .collaboration_stop import outstanding


class GroupWorkspaceInput(BaseModel):
    model_config = {'extra': 'forbid'}
    cwd: str = Field(min_length=1, max_length=4096)

    @field_validator('cwd')
    @classmethod
    def directory(cls, value: str) -> str:
        if not value.strip() or any(ord(char) < 32 for char in value):
            raise ValueError('请选择有效的工作目录')
        return value.strip()


async def bind_group_workspace(service, group_id: str, cwd: str) -> dict:
    async with service._lock(group_id):
        group = service.group(group_id)
        if cwd == group['cwd']:
            return service.store.detail(group_id)
        worker = service._workers.get(group_id)
        if (group['status'] in {'running', 'waiting'} or outstanding(group)
                or worker and not worker.done()):
            raise CollaborationError('群聊仍在运行或等待成员停止，请暂停并确认成员停止后再切换目录。')
        run = group.get('run')
        if run and (run.get('version') != 2 or run.get('stage') not in {'discussion', 'planning', 'developing'}
                    or run.get('jobs') or any(key.startswith('job:') for key in run.get('turns', {}))
                    or run.get('reworkAttempts') or run.get('reworkInstructions')
                    or run.get('operation') or (run.get('followup') or {}).get('status') == 'pending'):
            raise CollaborationError('本轮已有开发成果、待确认操作或补充流程，不能迁移目录；请先完成当前轮次。')
        previous = group['cwd']
        notice = f'群聊工作目录已更新：{previous} → {cwd}。'
        if run:
            # No development was dispatched. Keep discussion and user inputs,
            # but never reuse a plan or acceptance tied to a different root.
            if run['stage'] != 'discussion':
                run['stage'] = 'planning'
                run['plan'] = None
                run.get('turns', {}).pop('_plan', None)
                run['acceptance'] = {'status': 'not_applicable', 'managerMemberId': run.get('managerMemberId'),
                    'independentReview': False, 'criteria': [], 'reworkRounds': 0, 'maxReworkRounds': 2,
                    'findings': [], 'history': []}
            run['snapshot'] = run.get('snapshot', service._group_history(group)) + '\n\n[用户更新工作目录]\n' + notice
            group['phase'] = run['stage']
            notice += ' 尚未启动开发；继续时将在新目录只读重新核对分工。'
            group['reason'] = notice
        group.update(cwd=cwd, workspaceBound=True)
        # Keep spec unchanged: it is the fingerprint of the creation request.
        connection = service.store.connection
        connection.execute('SAVEPOINT group_workspace_binding')
        try:
            service.store.save(group)
            service.store.event(group_id, 'system', notice)
        except BaseException:
            connection.execute('ROLLBACK TO group_workspace_binding')
            raise
        finally:
            connection.execute('RELEASE group_workspace_binding')
        return service.store.detail(group_id)


async def prepare_group_member_workspace(service, member, native, shared_store) -> None:
    """Local engines read cwd from native metadata when starting each turn."""
    owner = service.store.owner(member['threadId'])
    group = service.store.get(owner) if owner else None
    if not group or not group.get('workspaceBound'):
        return
    cwd = member.get('groupCwd') or group['cwd']
    if member['engine'] == 'codex':
        # Resume/start_turn already applies cwd to Codex. Keep a pre-existing
        # single-chat binding from overriding that directory on later reads.
        shared_store.set_thread_workspace(member['threadId'], cwd)
        return
    try:
        result = await native.set_workspace(member['threadId'], Path(cwd))
    except ClaudeCodeError as error:
        raise CollaborationDispatchNotStarted('成员工作目录更新失败，消息尚未发送；请检查目录后重试。') from error
    shared_store.set_thread_workspace(member['threadId'], result['cwd'])


def install_group_workspace_binding(router, service, codex, resolve_workspace, shared_queue):
    @router.put('/groups/{group_id}/workspace')
    async def update_workspace(group_id: UUID, body: GroupWorkspaceInput):
        try:
            cwd = resolve_workspace(codex.workspace, body.cwd)
            if not Path(cwd).is_dir():
                raise HTTPException(422, '工作目录不存在或不是文件夹')
            key = str(group_id)
            async with shared_queue.delivery_lock('collaboration:' + key):
                result = await bind_group_workspace(service, key, str(cwd))
            await shared_queue.changed('collaboration:' + key)
            await codex.notify_threads_changed()
            return result
        except KeyError:
            raise HTTPException(404, '协同群聊不存在') from None
        except CollaborationError as error:
            raise HTTPException(409, str(error)) from error
