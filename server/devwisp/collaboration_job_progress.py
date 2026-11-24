"""Keep independent work moving and bound recovery of genuinely blocked jobs."""
from __future__ import annotations

from .collaboration_plan import protocol_result

MAX_PROGRESS_RECOVERIES = 1


def merged_jobs(run):
    return {key for key, job in run['jobs'].items() if job['status'] == 'merged'}


def block_job(group, task, text):
    job = group['run']['jobs'][task['id']]
    visible, _ = protocol_result(text)
    job.update(status='blocked', blockedReason=visible[-1600:] or '成员未提供完成和验证结果。',
               blockedAtJobs=sorted(merged_jobs(group['run'])))


def recover_after_progress(group):
    """One fresh attempt only after another job actually reached integration."""
    run = group['run']
    merged = merged_jobs(run)
    for task in run['plan']['tasks']:
        job = run['jobs'].get(task['id'], {})
        if (job.get('status') == 'blocked' and set(task['dependsOn']) <= merged
                and merged - set(job.get('blockedAtJobs', merged))
                and job.get('progressRecoveries', 0) < MAX_PROGRESS_RECOVERIES):
            job.update(status='pending', refreshRequested=True,
                       progressRecoveries=job.get('progressRecoveries', 0) + 1)
            return True
    return False


def blocked_reason(group):
    run = group['run']
    reasons = []
    for task in run['plan']['tasks']:
        job = run['jobs'].get(task['id'], {})
        if job.get('status') not in {'blocked', 'conflicted'}:
            continue
        name = group['members'][task['member']]['name']
        reasons.append(f'{name}（{task["id"]}）尚未确认完成：\n'
                       + (job.get('blockedReason') or '成员未提供完成和验证结果。'))
    return ('\n\n'.join(reasons) + '\n\n可独立推进的分工已处理；其余分工等待上述阻塞解除。'
            if reasons else '当前分工无法继续，请检查文件范围和前置任务。')
