"""Bounded discussion -> assignment -> isolated development -> summary rounds."""
from __future__ import annotations

import asyncio
import logging
import threading
from pathlib import Path
from uuid import uuid4

from .collaboration_groups import CollaborationDispatchNotStarted, CollaborationError
from .collaboration_plan import TASK_COMPLETE, discussion_result, next_batch, parse_plan, protocol_result
from . import collaboration_workspace as workspace

logger = logging.getLogger(__name__)
ACTIVE = {'running', 'waiting'}


def is_active(service, group_id):
    return not service._closed and service.group(group_id)['status'] in ACTIVE


def set_stage(service, group_id, stage):
    group = service.group(group_id)
    group['run']['stage'] = stage
    group['phase'] = stage
    service.store.save(group)


def finish(service, group_id, reason=''):
    group = service.group(group_id)
    run = group['run']
    tasks = (run.get('plan') or {}).get('tasks', [])
    merged = sum(run['jobs'].get(task['id'], {}).get('status') == 'merged' for task in tasks)
    completed = (not reason and run['stage'] == 'summarizing' and bool(tasks) and merged == len(tasks)
                 and run['turns'].get('_summary', {}).get('status') == 'completed')
    group['lastRoundOutcome'] = 'completed' if completed else 'failed' if reason else 'discussed'
    group['lastRoundTaskCount'] = len(tasks)
    group['lastRoundCompletedTasks'] = merged
    group['lastRoundFiles'] = sorted({name for job in group['run']['jobs'].values()
                                      if job['status'] == 'merged' for name in job.get('files', [])})
    group['lastRoundId'] = group['run'].get('generation') or group['run']['requestId']
    group['lastRoundRecords'] = [{'role': entry['role'], 'text': discussion_result(entry['text'])[0]}
                                  for key, entry in group['run']['turns'].items()
                                  if key != '_plan' and entry.get('status') == 'completed']
    group.update(status='idle', run=None, phase='', activeTurn=None, activeTurns={}, reason=reason)
    service.store.save(group)
    if reason:
        service.store.event(group_id, 'system', reason)


def results(group):
    records = group['run']['turns']
    return '\n\n'.join(f'[{group["members"][entry["role"]]["name"]}]\n{discussion_result(entry["text"])[0]}'
                        for entry in records.values() if entry.get('status') == 'completed')[-64000:]


async def turn(service, group_id, key, role, prompt, readonly=True, member=None, publish=True):
    group = service.group(group_id)
    previous = group['run']['turns'].get(key)
    if previous and previous['status'] == 'completed':
        return previous['text']
    if not is_active(service, group_id):
        return None
    if previous is None:
        native = member or group['members'][role]
        if not native.get('threadId'):
            thread_id = await service.create_member(native, group['cwd'], native['name'])
            group = service.group(group_id)
            group['members'][role]['threadId'] = thread_id
            service.store.save(group)
            native = group['members'][role]
        if not is_active(service, group_id):
            return None
        group = service.group(group_id)
        native = {**native, 'groupInput': native.get('operationInput', group['run'].get('input', {})), 'groupWorkflow': True,
                  'groupCwd': native.get('cwd') or group['cwd']}
        previous = {'role': role, 'id': None,
                    'member': {key: value for key, value in native.items() if key != 'groupInput'},
                    'status': 'dispatching'}
        group['run']['turns'][key] = previous
        group.setdefault('activeTurns', {})[key] = previous.copy()
        service.store.save(group)
        try:
            turn_id = await service.send(native, prompt, readonly)
        except CollaborationDispatchNotStarted:
            group = service.group(group_id)
            group['run']['turns'].pop(key, None)
            group['activeTurns'].pop(key, None)
            service.store.save(group)
            raise
        if not turn_id:
            raise CollaborationError('成员派发未返回回合编号，不能安全重发，请打开成员会话核实。')
        group = service.group(group_id)
        previous = {**previous, 'id': turn_id, 'status': 'running'}
        group['run']['turns'][key] = previous
        group['activeTurns'][key] = previous.copy()
        service.store.save(group)
    if previous['id'] is None:
        raise CollaborationError('上次成员派发未确认，请打开成员会话核实，不能自动重发。')
    if not is_active(service, group_id):
        return None
    completed = await service._wait_turn(group_id, previous)
    if completed is None:
        return None
    if completed.get('status') != 'completed':
        raise CollaborationError('成员回复被中断或失败，检查成员会话后可继续本轮。')
    text = '\n\n'.join(item.get('text', '') for item in completed.get('items', [])
                       if item.get('type') == 'agentMessage' and isinstance(item.get('text'), str)).strip()[-64000:]
    if not text:
        raise CollaborationError('成员没有返回内容，请检查成员会话后继续。')
    group = service.group(group_id)
    if group['status'] not in ACTIVE:
        return None
    service.store.connection.execute('SAVEPOINT team_turn')
    try:
        from .collaboration_execution import tool_evidence
        group['run']['turns'][key] = {**previous, 'status': 'completed', 'text': text,
                                     'toolEvidence': tool_evidence(completed.get('items', []))}
        group['activeTurns'].pop(key, None)
        if publish:
            visible, _ = discussion_result(text)
            service.store.event(group_id, role, visible or '本轮分析已完成。', {
                'native': {'threadId': previous['member']['threadId'], 'turnId': previous['id'],
                           'cwd': previous['member'].get('groupCwd') or group['cwd'],
                           'roundId': group['run'].get('generation') or group['run']['requestId']}})
        service.store.save(group)
    except BaseException:
        service.store.connection.execute('ROLLBACK TO team_turn')
        raise
    finally:
        service.store.connection.execute('RELEASE team_turn')
    return text


async def parallel(service, group_id, calls, *, tolerate_failures=False):
    outcomes = await asyncio.gather(*(turn(service, group_id, **call) for call in calls), return_exceptions=True)
    if not is_active(service, group_id):
        return
    succeeded = any(not isinstance(outcome, BaseException) and outcome is not None for outcome in outcomes)
    for call, outcome in zip(calls, outcomes):
        if isinstance(outcome, BaseException):
            if tolerate_failures and succeeded and isinstance(outcome, CollaborationError):
                group = service.group(group_id)
                record = group['run']['turns'].get(call['key'])
                if record and record.get('id'):
                    native = await service.read(record['member'])
                    terminal = next((item for item in native.get('turns', []) if item.get('id') == record['id']), None)
                    if terminal and terminal.get('status') in {'failed', 'interrupted', 'cancelled', 'error', 'completed'}:
                        record['retired'] = True
                        group['activeTurns'].pop(call['key'], None)
                        service.store.save(group)
                        service.store.event(group_id, 'system', group['members'][call['role']]['name'] + ' 回复失败；其他成员的回答已保留。')
                        continue
            raise outcome


def planning_prompt(service, group, role):
    roster = '\n'.join(f'{key}: {group["members"][key]["name"]}' for key in group['run']['memberIds'])
    explicit = ('\n用户已点击开始开发，明确要求实施当前讨论中的需求，无需再次索取开工确认。'
                if group['run'].get('developmentRequested') else '')
    return (service._group_prompt(group, role) + explicit + '\n\n本轮所有成员的讨论已收齐：\n' + results(group)
            + '\n\n你现在仅负责只读整理方案，不执行开发。收齐讨论后由你判断阶段，成员有没有内部开工标记不影响判断。'
            '用户提出修复、实现或继续既定工作的要求，本身就是实施请求，无需用户额外点开始开发或重复开工确认。'
            '已有实施授权且方案可执行时直接 action=develop，不要以等待用户点击开始开发、继续或选择模式为由返回 discuss。'
            '只有当前用户要求实施、且讨论足以形成可靠分工时，才能 action=develop。'
            '问候、测试、比较方案、咨询、仅讨论或仍有关键分歧时 action=discuss。历史里的实施要求不能代替当前用户授权。'
            '将实际所需变更拆成最多 12 个任务，可同一成员承担多项任务；只能分配给本轮被选中的成员。'
            'files 必须列出项目内具体相对文件名，包含新增文件；不能填目录、通配符、绝对路径或依赖目录。'
            f'所有文件路径必须相对于群聊工作目录 {group["cwd"]}；目标若在子项目内，必须保留子项目路径前缀。'
            'dependsOn 列出必须先完成并合入的任务编号。重叠文件的任务会自动串行。'
            '开发分工仅限本地代码和验证，不得把提交、推送、部署、发布或删除项目塞进文件分工。'
            '若用户本轮明确要求构建、运行命令、提交、推送或部署等单人操作，返回 action=execute，'
            'member 指定一名当前被选中的成员；不要要求文件分工或再次确认开工。仅按当前明确授权执行，不扩大范围。'
            '\n可分配成员编号：\n' + roster
            + '\n只返回一个 JSON 对象，不添加解释或协议标记。格式：'
            '{"action":"discuss","summary":"方案、分歧或需要补充的信息"} 或 '
            '{"action":"execute","summary":"本次明确授权的操作","member":"成员编号"} 或 '
            '{"action":"develop","summary":"讨论后的方案",'
            '"tasks":[{"id":"t1","member":"成员编号","goal":"具体实现及验证要求",'
            '"files":["src/file.ts"],"dependsOn":[]}]}')


def plan_text(group, plan):
    lines = ['方案与分工', plan['summary']]
    for task in plan['tasks']:
        name = group['members'][task['member']]['name']
        dependency = '；等待 ' + ', '.join(task['dependsOn']) if task['dependsOn'] else ''
        lines.append(f'- {name}（{task["id"]}）：{task["goal"]}\n  文件：{", ".join(task["files"])}{dependency}')
    return '\n\n'.join(lines)


def register_job(group, task, context, recovery=None):
    worker_key = group['run'].get('generation', group['run']['requestId']) + ':' + task['id']
    if recovery:
        worker_key += ':recovery:' + str(uuid4())
    from .collaboration_job_progress import merged_jobs
    job = {'workspace': context, 'status': 'pending', 'workerKey': worker_key,
           'baseJobs': sorted(merged_jobs(group['run']))}
    if recovery:
        job['recovery'] = recovery
    group['run']['jobs'][task['id']] = job
    original = group['members'][task['member']]
    settings = (group['run'].get('input', {}).get('collaborationSettings') or {}).get(original['engine'], {})
    group.setdefault('workerMembers', {})[worker_key] = {
        **original, 'model': settings.get('model') or original.get('model', ''), 'threadId': None,
        'role': task['member'], 'cwd': context['cwd']}
    return job


async def prepare_job(service, group_id, task):
    group = service.group(group_id)
    job = group['run']['jobs'].get(task['id'])
    if job and not Path(job['workspace']['cwd']).exists():
        record = group['run']['turns'].get('job:' + task['id'])
        if record and record.get('status') != 'completed':
            raise CollaborationError('原开发目录已失效，成员回合尚未确认结束；未重复派发，请核实成员状态。')
        if not await recover_job(service, group_id, task,
                                 '原临时开发目录已失效；请根据当前源码重新实现并验证，旧回复不能证明文件已合入。', blocked=True):
            return None
        group = service.group(group_id)
        job = group['run']['jobs'][task['id']]
    if job and job['status'] == 'pending':
        from .collaboration_job_progress import merged_jobs
        stale = ('job:' + task['id'] not in group['run']['turns']
                 and set(job.get('baseJobs', [])) != merged_jobs(group['run']))
        if job.get('refreshRequested') or stale:
            if not await recover_job(service, group_id, task,
                                     '上次分工受阻或开发快照落后于已合入成果。', blocked=True):
                return None
            group = service.group(group_id)
            job = group['run']['jobs'][task['id']]
    if job is None:
        for name in task['files']:
            workspace.checked_path(Path(group['cwd']).resolve(), name)
        lock = service._integration_locks.setdefault(str(Path(group['cwd']).resolve()), asyncio.Lock())
        async with lock:
            if not is_active(service, group_id):
                return None
            context = await prepare_workspace(service, group_id, task)
        if context is None:
            return None
        group = service.group(group_id)
        job = register_job(group, task, context)
        service.store.save(group)
    if not is_active(service, group_id):
        return None
    group = service.group(group_id)
    worker = group['workerMembers'][job['workerKey']]
    if not worker['threadId']:
        thread_id = await service.create_member(worker, job['workspace']['cwd'], worker['name'])
        group = service.group(group_id)
        group['workerMembers'][job['workerKey']]['threadId'] = thread_id
        service.store.save(group)
        worker = group['workerMembers'][job['workerKey']]
    return worker


async def prepare_workspace(service, group_id, task):
    group = service.group(group_id)
    request_id = group['run']['requestId']
    planned_files = [name for job in group['run']['plan']['tasks'] for name in job['files']]
    cancelled = threading.Event()
    loop = asyncio.get_running_loop()

    def publish(value):
        if cancelled.is_set():
            return
        current = service.group(group_id)
        if ((current.get('run') or {}).get('requestId') == request_id
                and current['status'] in ACTIVE and not cancelled.is_set()):
            current['preparation'] = {'taskId': task['id'], **value}
            service.store.save(current)

    publish({'files': 0, 'totalFiles': 0})
    pending = asyncio.create_task(asyncio.to_thread(
        workspace.prepare, group['cwd'], planned_files, cancelled=cancelled.is_set,
        progress=lambda value: loop.call_soon_threadsafe(publish, value)))
    try:
        while not pending.done():
            await asyncio.wait({pending}, timeout=0.1)
            if not is_active(service, group_id):
                cancelled.set()
        try:
            context = await pending
        except workspace.PreparationCancelled:
            return None
        if not is_active(service, group_id):
            await asyncio.to_thread(workspace.cleanup, context)
            return None
        return context
    except asyncio.CancelledError:
        cancelled.set()
        # to_thread cancellation does not stop its thread. Wait for cleanup,
        # including the case where preparation returned just before shutdown.
        try:
            context = await asyncio.shield(pending)
        except workspace.PreparationCancelled:
            pass
        except Exception:
            logger.warning('Development preparation stopped during shutdown', exc_info=True)
        else:
            await asyncio.to_thread(workspace.cleanup, context)
        raise
    finally:
        cancelled.set()
        current = service.group(group_id)
        if (current.get('run') or {}).get('requestId') == request_id:
            current.pop('preparation', None)
            service.store.save(current)


async def recover_job(service, group_id, task, reason, *, blocked=False):
    group = service.group(group_id)
    previous = group['run']['jobs'][task['id']]
    lock = service._integration_locks.setdefault(str(Path(group['cwd']).resolve()), asyncio.Lock())
    async with lock:
        context = await prepare_workspace(service, group_id, task)
    if context is None:
        return False
    previous_available = Path(previous['workspace']['cwd']).exists()
    if not previous_available:
        reason += '\n旧临时目录不存在，未能恢复原文件；旧报告仅供参考，必须重新实现和验证。'

    def copy_material():
        if previous_available:
            return workspace.recovery_material(context, previous['workspace'], task['files'])
        (Path(context['root']) / 'recovery').mkdir(exist_ok=True)
        (Path(context['root']) / 'recovery.json').write_text('[]', encoding='utf-8')

    copying = asyncio.create_task(asyncio.to_thread(copy_material))
    try:
        await asyncio.shield(copying)
    except BaseException:
        try:
            await copying
        finally:
            await asyncio.to_thread(workspace.cleanup, context)
        raise
    if not is_active(service, group_id):
        await asyncio.to_thread(workspace.cleanup, context)
        return False
    group = service.group(group_id)
    retained = {'taskId': task['id'], 'workspace': previous['workspace'],
                'workerKey': previous['workerKey'], 'reason': reason, 'available': previous_available}
    group.setdefault('retainedWorkspaces', []).append(retained)
    record = group['run']['turns'].pop('job:' + task['id'], {})
    job = register_job(group, task, context, {'reason': reason, 'result': record.get('text', '')[-12000:],
                                             'kind': 'blocked' if blocked else 'conflict',
                                             'previousWorkspaceAvailable': previous_available})
    job['progressRecoveries'] = previous.get('progressRecoveries', 0)
    job['integrationRecoveries'] = previous.get('integrationRecoveries', 0)
    service.store.save(group)
    service.store.event(group_id, 'system', f'{task["id"]} '
                        + ('原临时目录已失效，已建立新快照；旧回复仅作参考，正在重新实现并验证。' if not previous_available else
                           '已更新开发快照并保留旧成果，正在根据最新源码和前置产物继续。' if blocked else
                           '合入遇到源码变化；已保留旧成果，正在由原分工成员基于最新源码恢复并验证。'))
    return True


async def develop(service, group_id):
    from .collaboration_job_progress import block_job, blocked_reason, recover_after_progress
    group = service.group(group_id)
    run = group['run']
    if not run['jobs'] and not any(key.startswith('job:') for key in run['turns']):
        request_id = run['requestId']
        plan = await asyncio.to_thread(workspace.normalize_plan_paths, group['cwd'], run['plan'])
        if not is_active(service, group_id):
            return
        group = service.group(group_id)
        run = group['run']
        if run['requestId'] != request_id or run['stage'] != 'developing':
            return
        if plan != run['plan']:
            run['plan'] = plan
            service.store.save(group)
            service.store.event(group_id, 'system', '已根据已有文件确认目标项目并补齐分工路径，继续准备开发目录。\n' + plan_text(group, plan))
    tasks = group['run']['plan']['tasks']
    done = {key for key, job in group['run']['jobs'].items() if job['status'] == 'merged'}
    while len(done) < len(tasks) and is_active(service, group_id):
        group = service.group(group_id)
        unavailable = {key for key, job in group['run']['jobs'].items()
                       if job['status'] == 'blocked'
                       or job['status'] == 'conflicted' and not job.get('recoveryRequested')}
        batch = next_batch(tasks, done, unavailable)
        if not batch:
            if recover_after_progress(group):
                service.store.save(group)
                continue
            raise CollaborationError(blocked_reason(group))
        calls = []
        for task in batch:
            if not is_active(service, group_id):
                return
            worker = await prepare_job(service, group_id, task)
            if worker is None:
                return
            group = service.group(group_id)
            prompt = (service._group_prompt(group, task['member'], worker['cwd'])
                      + '\n\n已确定的方案与分工：\n' + plan_text(group, group['run']['plan'])
                      + '\n\n前面阶段的结果（需要核实）：\n' + results(group)
                      + f'\n\n你的任务：{task["goal"]}\n允许修改的文件：{", ".join(task["files"])}'
                      '\n当前目录是独立开发快照，包含创建时的普通源码文件和已合入的前置任务。源码符号链接未复制，不要恢复链接或访问其目标。'
                      '只能在这个目录内修改指定文件，不要操作原项目、其他成员目录、Git 元数据或依赖目录。'
                      '不要自行提交、推送、部署或安装新依赖。运行相关验证，直接报告变更、验证及阻塞。'
                      '后台会检查实际修改范围及源码是否变化，再合入结果；无法完成时明确说明。'
                      '只有任务实际完成且相关验证通过时，另起一行添加 <devwisp:task-complete/>。'
                      '内部协议会隐藏。存在阻塞、失败验证或未完成工作时不要添加，后台会保留成果；'
                      '依赖本任务的分工会等待，其他独立分工仍可继续。')
            job = group['run']['jobs'][task['id']]
            if job.get('recovery'):
                prompt += ('\n\n本任务此前尚未通过验收，或合入时源码发生变化。当前目录已重新从最新源码建立。'
                           f'恢复材料位于 {job["workspace"]["root"]}/recovery，清单位于 '
                           f'{job["workspace"]["root"]}/recovery.json；允许只读这些由后台复制的材料。'
                           '不要访问原项目或旧成员目录，不得修改恢复材料。'
                           '先核对当前源码是否已包含旧成果，再仅适配本任务仍缺少的修改，保留当前源码的新功能。'
                           '完成相关验证后才能确认完成；不要原样覆盖整个文件，也不要把文件冲突交回给用户反复点继续。'
                           '\n本次必须修正的问题：\n' + job['recovery'].get('reason', '')
                           + '\n此前任务报告（需要重新核验）：\n' + job['recovery']['result'])
            calls.append({'key': 'job:' + task['id'], 'role': task['member'], 'prompt': prompt,
                          'readonly': False, 'member': worker})
        await parallel(service, group_id, calls)
        if not is_active(service, group_id):
            return
        for task in batch:
            if not is_active(service, group_id):
                return
            group = service.group(group_id)
            job = group['run']['jobs'][task['id']]
            if TASK_COMPLETE not in protocol_result(group['run']['turns']['job:' + task['id']]['text'])[1]:
                block_job(group, task, group['run']['turns']['job:' + task['id']]['text'])
                service.store.save(group)
                continue
            job['status'] = 'merging'
            service.store.save(group)
            lock = service._integration_locks.setdefault(str(Path(group['cwd']).resolve()), asyncio.Lock())
            try:
                async with lock:
                    changed = await asyncio.to_thread(workspace.integrate, job['workspace'], task['files'])
            except (workspace.IntegrationConflict, workspace.IntegrationScopeError) as error:
                from .collaboration_recovery import recover_integration
                if await recover_integration(service, group_id, task, error):
                    continue
                if not is_active(service, group_id):
                    return
                if isinstance(error, workspace.IntegrationScopeError):
                    group = service.group(group_id)
                    block_job(group, task, str(error))
                    service.store.save(group)
                    continue
                raise
            group = service.group(group_id)
            group['run']['jobs'][task['id']].update(status='merged', files=changed)
            service.store.save(group)
            service.store.event(group_id, 'system', f'{group["members"][task["member"]]["name"]}（{task["id"]}）'
                                + ('已合入：' + ', '.join(changed) if changed else '未产生文件变更。'))
            done.add(task['id'])
            try:
                await asyncio.to_thread(workspace.cleanup, job['workspace'])
            except Exception:
                logger.warning('Could not clean completed collaboration workspace', exc_info=True)


async def drive(service, group_id):
    try:
        while is_active(service, group_id):
            group = service.group(group_id)
            run, role = group['run'], group['run']['memberIds'][0]
            stage = run['stage']
            followup = run.get('followup')
            if followup and followup['status'] == 'pending':
                from .collaboration_followup import drive_followup
                if not await drive_followup(service, group_id):
                    return
                continue
            if stage in {'executing', 'verifying'}:
                from .collaboration_execution import drive_operation
                await drive_operation(service, group_id)
                return
            if stage == 'discussion':
                from .collaboration_execution import begin, chat_request, direct_request
                if not run['turns'] and direct_request(group):
                    begin(service, group_id)
                    continue
                chat_only = chat_request(group)
                await parallel(service, group_id, [
                    {'key': member_id, 'role': member_id, 'prompt': service._group_prompt(group, member_id)}
                    for member_id in run['memberIds']], tolerate_failures=chat_only)
                if not is_active(service, group_id):
                    return
                group = service.group(group_id)
                if chat_only:
                    finish(service, group_id)
                    return
                # Natural-language replies may omit the optional protocol.
                # Always let the read-only planner judge intent and readiness,
                # just as paused-round follow-ups do, before granting writes.
                set_stage(service, group_id, 'planning')
            elif stage == 'planning':
                text = await turn(service, group_id, '_plan', role, planning_prompt(service, group, role), publish=False)
                if text is None:
                    return
                try:
                    plan = parse_plan(text, run['memberIds'])
                except CollaborationError as error:
                    finish(service, group_id, str(error))
                    return
                service.store.event(group_id, 'system', plan_text(group, plan))
                if plan['action'] == 'discuss':
                    finish(service, group_id)
                    return
                if plan['action'] == 'execute':
                    from .collaboration_execution import begin
                    begin(service, group_id, plan['member'])
                    continue
                group = service.group(group_id)
                group['run']['plan'] = plan
                service.store.save(group)
                set_stage(service, group_id, 'developing')
            elif stage == 'developing':
                await develop(service, group_id)
                if not is_active(service, group_id):
                    return
                set_stage(service, group_id, 'summarizing')
            elif stage == 'summarizing':
                prompt = (service._group_prompt(group, role) + '\n\n方案与分工：\n' + plan_text(group, run['plan'])
                          + '\n\n本轮各阶段的结果：\n' + results(group)
                          + '\n\n后台合入记录：\n' + str({key: job['files'] for key, job in run['jobs'].items()})
                          + '\n\n旧分工未合入成果（仍保留，不能当作本次完成）：\n'
                          + str([job['workspace']['cwd'] for previous in group.get('retainedRuns', [])
                                 for job in previous['jobs'].values() if job['status'] != 'merged'])
                          + '\n\n现在只读检查已合入的源码，汇总完成内容、验证情况及未解决问题。'
                          '成员的自述是待核实材料；不要把未通过的测试或未完成的任务说成成功。'
                          '不要改文件或追加任务，不要输出内部协议，直接回复用户。本轮到此结束。')
                text = await turn(service, group_id, '_summary', role, prompt)
                if text is not None:
                    group = service.group(group_id)
                    group['lastResult'] = text
                    service.store.save(group)
                    finish(service, group_id)
                return
            else:
                raise CollaborationError('无法识别当前协同阶段，请检查群记录。')
    except CollaborationError as error:
        if is_active(service, group_id):
            group = service.group(group_id)
            retained = [job['workspace']['cwd'] for job in group['run']['jobs'].values() if job['status'] != 'merged']
            service._stop(group, 'paused', str(error) + ('\n保留的开发目录：' + ', '.join(retained) if retained else ''))


async def resume(service, group, *, restart_completed_roles=None, request_development=False):
    from .collaboration_execution import resume_operation
    await resume_operation(service, group)
    # Inspect every outstanding native turn before changing any durable state.
    retry = []
    from .collaboration_stop import pending_turns
    for key, active in pending_turns(group).items():
        if active['id'] is None:
            raise CollaborationError('上次成员派发未确认，不能安全重发。请打开成员会话核实结果。')
        thread = await service.read(active['member'])
        native = next((entry for entry in thread.get('turns', []) if entry.get('id') == active['id']), None)
        if native is None:
            raise CollaborationError('无法确认上次成员回合状态，请先打开成员会话恢复历史后重试。')
        if (native.get('status') in {'failed', 'interrupted', 'cancelled', 'error'}
                or native.get('status') == 'completed' and active['role'] in (restart_completed_roles or ())):
            retry.append(key)
    for key in retry:
        group['activeTurns'].pop(key, None)
        group['run']['turns'].pop(key, None)
    followup = group['run'].get('followup')
    if request_development:
        group['run']['developmentRequested'] = True
        if followup:
            followup['resumeRequested'] = True
    if (followup and followup['status'] == 'completed'
            and followup.get('decision') in {None, 'discuss'}):
        # Also recover completed read-only additions persisted by old builds.
        # An explicit continue must consider the latest scope, not a stale job.
        followup.update(status='pending', phase='planning', resumeRequested=True)
        group['run']['turns'].pop(f'followup:{followup["id"]}:plan', None)
    if not followup or followup['status'] != 'pending':
        from .collaboration_followup import retry_blocked_jobs
        retry_blocked_jobs(group['run'])
