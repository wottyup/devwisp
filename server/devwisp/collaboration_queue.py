"""Expose a collaboration round to the existing per-conversation queue."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from .collaboration_groups import CollaborationError, mention_recipients, payload_recipients

PREFIX = 'collaboration:'


class GroupEngineSettings(BaseModel):
    model: str | None = Field(default=None, max_length=200)
    effort: str | None = Field(default=None, max_length=50)
    approvalPolicy: Literal['on-request', 'untrusted', 'never'] | None = None
    claudePermissionMode: Literal['default', 'manual', 'acceptEdits', 'auto', 'bypassPermissions', 'dontAsk', 'plan'] | None = None
    deepseekPermissionMode: Literal['read-only', 'workspace-write', 'full-access-ask', 'danger-full-access', 'plan'] | None = None
    deepseekAgentPreset: Literal['standard', 'ptc', 'minimal', 'cordis', 'legacy'] | None = None


class CollaborationQueueEngine:
    def __init__(self, service, queue, send_member):
        self.service, self.queue, self.send_member = service, queue, send_member

    async def active_turn_id(self, thread_id):
        group = self.service.group(thread_id.removeprefix(PREFIX))
        if not group['members']:
            return 'awaiting-members'
        return group['run']['requestId'] if group.get('run') else None

    async def read_thread(self, thread_id, *, include_turns=True, tail_turns=None):
        group = self.service.group(thread_id.removeprefix(PREFIX))
        active = group.get('run')
        turns = [{'id': key, 'status': ('inProgress' if group['status'] in {'running', 'waiting'} else 'interrupted')
                  if active and key == active['requestId'] else 'completed', 'items': []}
                 for key in group['messageRequests']]
        return {'id': thread_id, 'cwd': group['cwd'], 'status': {'type': 'active' if active else 'idle'},
                'turns': (turns[-tail_turns:] if tail_turns else turns) if include_turns else []}

    async def queue_turn_snapshot(self, thread_id):
        return await self.read_thread(thread_id, tail_turns=1)

    async def interrupt(self, thread_id, turn_id=None):
        await self.service.pause(thread_id.removeprefix(PREFIX))

    def prepare_payload(self, thread_id, payload):
        group = self.service.group(thread_id.removeprefix(PREFIX))
        payload.pop('collaborationRecipientIds', None)
        recipients = mention_recipients(group, payload.get('originalText') or payload['text'])
        if recipients is not None:
            payload['collaborationRecipientIds'] = recipients
        return payload

    def delivery_block_reason(self, thread_id, payload, steer=False):
        try:
            group = self.service.group(thread_id.removeprefix(PREFIX))
            payload_recipients(group, payload)
            if steer:
                targets = self.steering_targets(group, payload)
                if (not targets or any(not active.get('id') for active in targets)) and not self.needs_paused_reply(group, payload):
                    return '被指定的成员当前没有可追加的回复，消息保留在队列中；成员开始回复后可重试插队。'
                original = (group.get('run') or {}).get('input', {})
                if any(len(original.get(key, [])) + len(payload.get(key, [])) > 8 for key in ('images', 'documents')):
                    return '本轮附件已达到上限，请等本轮结束后再发送。'
        except CollaborationError as error:
            return str(error)
        return None

    @staticmethod
    def steering_targets(group, payload):
        recipients = payload_recipients(group, payload)
        run = group.get('run') or {}
        active = (list(group.get('activeTurns', {}).values()) if run.get('version') == 2
                  else [group['activeTurn']] if group.get('activeTurn') else [])
        # A worker that completed without the completion protocol is retained
        # in the blocked job, not activeTurns. Explicit input must be able to
        # resume that same isolated worker instead of requiring a live reply.
        if group['status'] in {'paused', 'failed'} and run.get('stage') == 'developing':
            for key, job in run.get('jobs', {}).items():
                previous = run.get('turns', {}).get('job:' + key)
                if (job['status'] == 'blocked' and previous and previous.get('status') == 'completed'
                        and not any(entry['id'] == previous['id'] and entry['role'] == previous['role'] for entry in active)):
                    active.append(previous)
        return [entry for entry in active if entry['role'] in recipients]

    @classmethod
    def needs_paused_reply(cls, group, payload):
        run = group.get('run') or {}
        # Every settled pause needs to consider this message's intent and
        # recipients, even when the former jobs happened to cover the roster.
        return (run.get('version') == 2 and group['status'] in {'paused', 'failed'}
                and not group.get('activeTurns'))

    async def steer_members(self, targets, payload, cwd):
        for active in targets:
            member = active['member']
            turn_id = await self.send_member(member, payload['requestText'], payload, True, member.get('cwd') or cwd)
            if turn_id != active['id']:
                raise CollaborationError('群成员回合已变化，请先核对追加消息是否送达。')

    async def deliver(self, thread_id, payload, steer):
        group_id = thread_id.removeprefix(PREFIX)
        reason = self.delivery_block_reason(thread_id, payload, steer)
        if reason:
            raise CollaborationError(reason)
        if steer:
            async with self.service._lock(group_id):
                group = self.service.group(group_id)
                reason = self.delivery_block_reason(thread_id, payload, True)
                if reason:
                    raise CollaborationError(reason)
                if not group.get('run') or group['status'] not in {'running', 'waiting', 'paused', 'failed'}:
                    raise CollaborationError('当前群回复尚未就绪，消息已保留，请稍后核对。')
                targets = [{**active, 'member': active.get('member') or group['members'][active['role']]} for active in self.steering_targets(group, payload)]
                request_id = group['run']['requestId']
                paused = group['status'] in {'paused', 'failed'}
                reply = self.needs_paused_reply(group, payload)
                # Persist the addition before resuming: a restarted worker must
                # receive it in its initial prompt, with the same attachments.
                # Keep the running round's model and permission settings.
                group['run']['text'] += '\n\n用户追加：\n' + payload['requestText']
                # Later members receive the new request and the same attachments.
                original = group['run'].setdefault('input', {})
                original['images'] = [*original.get('images', []), *payload.get('images', [])]
                original['documents'] = [*original.get('documents', []), *payload.get('documents', [])]
                if reply:
                    group['run']['followup'] = {'id': payload['id'], 'text': payload['requestText'],
                        'intentText': payload.get('originalText') or payload['text'], 'input': payload.copy(),
                        'recipients': payload_recipients(group, payload), 'status': 'pending'}
                self.service.store.event(group_id, 'human', payload.get('originalText') or payload['text'], payload)
                self.service.store.save(group)
                if not paused:
                    await self.steer_members(targets, payload, group['cwd'])
                    return request_id
            # resume owns the group lock. The queue delivery lock serializes
            # explicit pause/resume with this send across HTTP requests.
            await self.service.resume(group_id, restart_completed_roles=None if reply else {target['role'] for target in targets})
            async with self.service._lock(group_id):
                group = self.service.group(group_id)
                current = self.steering_targets(group, payload)
                retained = [target for target in targets if any(entry['id'] == target['id'] and entry['role'] == target['role'] for entry in current)]
                await self.steer_members(retained, payload, group['cwd'])
            return request_id
        await self.service.group_message(group_id, payload['id'], payload['requestText'], payload)
        return payload['id']
