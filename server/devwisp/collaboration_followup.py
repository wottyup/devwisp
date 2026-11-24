"""Route paused-round input through discussion and validated development plans."""
from __future__ import annotations

import json

from .collaboration_groups import CollaborationError
from .collaboration_plan import parse_plan
from .collaboration_workflow import is_active, parallel, planning_prompt, plan_text, turn


def view_for(group):
    run, followup = group['run'], group['run']['followup']
    recipients = list(group['members']) if followup.get('resumeRequested') else followup['recipients']
    records = {role: run['turns'][f'followup:{followup["id"]}:{role}'] for role in recipients
               if f'followup:{followup["id"]}:{role}' in run['turns']}
    return {**group, 'run': {**run, 'stage': followup.get('phase', 'discussion'),
            'memberIds': recipients, 'text': followup['text'], 'turns': records,
            'snapshot': followup['snapshot']}}


def retry_blocked_jobs(run):
    for key, job in run['jobs'].items():
        if job['status'] in {'merging', 'conflicted'}:
            # Reuse an accepted integration first; if it still conflicts, this
            # explicit continuation authorizes one adaptation on fresh source.
            job['recoveryRequested'] = True
        if job['status'] == 'blocked':
            # Keep the accepted report as recovery material until a new
            # snapshot is durable. Retrying the same stale directory loops.
            job.update(status='pending', refreshRequested=True)


async def drive_followup(service, group_id):
    group = service.group(group_id)
    followup = group['run']['followup']
    if 'snapshot' not in followup:
        followup['snapshot'] = service._group_history(group)
        service.store.save(group)
    from .collaboration_execution import begin, direct_request
    if (followup.get('phase', 'discussion') == 'discussion'
            and direct_request(group, followup)):
        # Even older paused rounds may already contain verbal promises. Those
        # read-only replies do not constitute execution and must not block it.
        begin(service, group_id, followup=followup)
        return True
    if followup.get('phase', 'discussion') == 'discussion':
        view = view_for(group)
        await parallel(service, group_id, [
            {'key': f'followup:{followup["id"]}:{role}', 'role': role,
             'prompt': service._group_prompt(view, role)
                + '\n这是暂停后的新消息。仅根据实际记录回答，不要猜测其他成员是否收到。'
                  '若用户正在确认前文已讨论的实施方案或明确要求开工，按上面的协议申请进入开发分工。'
                  '询问进度、是否收到、测试回复本身不授权开发；讨论阶段仍不得修改文件。'}
            for role in view['run']['memberIds']])
        if not is_active(service, group_id):
            return False
        group = service.group(group_id)
        followup = group['run']['followup']
        # Natural-language replies often omit the optional protocol marker.
        # Let the read-only planner check intent instead of skipping it.
        followup['phase'] = 'planning'
        service.store.save(group)

    group = service.group(group_id)
    run, followup = group['run'], group['run']['followup']
    view = view_for(group)
    recipients = view['run']['memberIds']
    original = run.get('plan')
    allow_resume = (run['stage'] == 'developing' and bool(original)
                    and all(task['member'] in recipients for task in original['tasks']))
    prompt = (planning_prompt(service, view, recipients[0])
              + '\n\n原任务输入及补充要求：\n' + run['text'][-24000:]
              + '\n\n原暂停分工（仅为背景，不代表最新需求已经覆盖）：\n'
              + json.dumps(original, ensure_ascii=False)
              + '\n原任务状态：' + str({key: job['status'] for key, job in run['jobs'].items()})
              + '\n按当前用户要求及最近讨论确认开工意图；对前文实施方案的明确确认属于本次授权。'
                '若需要增加需求或调整成员分工，action=develop，重新给出本次需要实施的完整分工。'
                '后台会保留旧任务及未合入成果，但不会自动把旧成果算作本次已完成工作。'
                '若只是聊天或尚未授权实施，action=discuss。')
    if allow_resume:
        prompt += ('\n若当前要求就是继续原分工且无需改变任务及成员，可以返回 '
                   '{"action":"resume","summary":"继续原分工的原因"}，后台会复用原开发成员和目录。')
    if followup.get('resumeRequested'):
        prompt += ('\n用户已点击继续，要求根据最新讨论开始或恢复开发；先核对原分工是否覆盖最新要求。'
                   '这是本次明确的开工授权，不要再次要求用户确认开工或等待后台派发。'
                   '若仍不能开发，action=discuss 必须说明具体缺失的需求或实际阻塞，不能只因没有协议标记而拒绝。')
    key = f'followup:{followup["id"]}:plan'
    text = await turn(service, group_id, key, recipients[0], prompt, publish=False)
    if text is None:
        return False
    try:
        plan = parse_plan(text, recipients, allow_resume=allow_resume)
    except CollaborationError:
        # Retry only the invalid plan after continuing, never the replies.
        group = service.group(group_id)
        group['run']['turns'].pop(key, None)
        service.store.save(group)
        raise
    group = service.group(group_id)
    run, followup = group['run'], group['run']['followup']
    followup.update(status='completed', decision=plan['action'])
    if plan['action'] == 'execute':
        begin(service, group_id, plan['member'], followup)
        return True
    if plan['action'] == 'discuss':
        service._stop(group, 'paused', plan['summary'])
        return False
    if plan['action'] == 'resume':
        retry_blocked_jobs(run)
        service.store.save(group)
        service.store.event(group_id, 'system', '已确认继续原分工，正在恢复开发。')
        return True

    # Replacement plans get fresh caches and worker IDs. Preserve the whole
    # former run and all worker ownership instead of deleting unfinished work.
    if original or run['jobs']:
        group.setdefault('retainedRuns', []).append({k: v for k, v in run.items() if k != 'followup'})
    preserved = [job['workspace']['cwd'] for job in run['jobs'].values() if job['status'] != 'merged']
    records = view_for(group)['run']['turns']
    group['run'] = {'version': 2, 'requestId': run['requestId'], 'generation': followup['id'],
                    'stage': 'developing', 'text': followup['text'], 'snapshot': followup['snapshot'],
                    'memberIds': recipients, 'input': run.get('input', {}), 'plan': plan, 'jobs': {},
                    'turns': {**records, '_plan': run['turns'][key]}, 'followup': followup}
    group['phase'] = 'developing'
    service.store.save(group)
    service.store.event(group_id, 'system', plan_text(group, plan)
                        + ('\n\n旧分工未合入成果已保留：' + ', '.join(preserved) if preserved else ''))
    return True
