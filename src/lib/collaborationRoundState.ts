import type { CollaborationTask } from './devwispClient'

export function groupRoundOutcome(task: CollaborationTask): CollaborationTask['lastRoundOutcome'] {
  if (task.run || task.status === 'running' || task.status === 'waiting'
    || Object.keys(task.activeMemberThreads ?? {}).length
    || task.run !== null && task.status !== 'idle' && task.status !== 'completed') return undefined
  if (task.lastRoundOutcome) return task.lastRoundOutcome
  // Older servers saved the final result, but no explicit completion type.
  // Only match the latest reply; an earlier successful round proves nothing.
  if (task.lastResult?.trim()) {
    const events = task.events ?? []
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index]
      if (event.role === 'system') continue
      if (event.role !== 'human' && event.text.trim() === task.lastResult.trim()) return 'completed'
      break
    }
  }
  return task.reason ? 'failed' : undefined
}

export function collaborationRoundState(task: CollaborationTask) {
  const run = task.run
  const stage = task.workflowPhase || run?.stage || ''
  const active = task.status === 'running' || task.status === 'waiting'
  const paused = task.status === 'paused' || task.status === 'failed'
  const nativeReplies = Object.keys(task.activeMemberThreads ?? {}).length
  const plan = Array.isArray(run?.plan?.tasks) ? run.plan.tasks : []
  const items = plan.map((item) => {
    const status = run?.jobs?.[item.id]?.status
    const turn = run?.turns?.['job:' + item.id]
    const executing = active && stage === 'developing' && Boolean(task.activeMemberThreads?.[item.member])
    const label = status === 'merged' ? '已合入' : status === 'blocked' ? '未完成，待处理'
      : status === 'conflicted' ? '合入冲突，待处理' : status === 'merging' ? '正在合入'
        : executing ? '正在执行' : turn ? '执行已暂停，待恢复' : !status || status === 'pending' ? '未开始' : '状态待确认'
    return { ...item, name: task.members[item.member]?.name || task.departedMembers?.[item.member]?.name || '群成员', status, label }
  })
  const total = items.length
  const merged = items.filter((item) => item.status === 'merged').length
  const blocked = items.filter((item) => item.status === 'blocked' || item.status === 'conflicted')
  const unstarted = items.filter((item) => item.label === '未开始')
  // Older responses omitted run; retain their explicit pause/resume behavior.
  // An explicit null, however, means the server has no round to resume.
  const canResume = paused && !nativeReplies && run !== null
  const outcome = groupRoundOutcome(task)
  const operation = run?.operation
  let kind = 'paused', title = '本轮已暂停', description = '当前没有成员正在回复，仍有未完成的流程。'
  let resumeLabel = '继续当前任务', resumeHint = '恢复当前群流程；也可发送补充要求。'
  if (!nativeReplies && (task.status === 'completed' && !run || !active && (task.status === 'idle' && !run || run === null))) {
    kind = task.status === 'idle' && !(task.events?.length) ? 'new' : 'ended'
    title = kind === 'new' ? '等待新消息' : '本轮流程已结束'
    description = '当前没有待继续的群任务；具体验收结论请查看最后的结果说明。'
    if (kind === 'ended' && outcome === 'completed') {
      title = '任务已完成'; description = '本轮开发与核实已完成，结果和修改文件已保留。'
    } else if (kind === 'ended' && outcome === 'executed') {
      title = '本次操作已执行'; description = task.lastOperation?.verification === 'reported' ? '执行与复核记录已保留。' : '执行记录已保留；复核情况见回复。'
    } else if (kind === 'ended' && outcome === 'discussed') {
      title = '本轮讨论已结束'; description = '本轮没有开发任务，当前没有成员在执行。可直接发送新的要求。'
    } else if (kind === 'ended' && outcome === 'failed') {
      title = '本轮未完成'; description = '本轮因错误结束，具体原因见下方说明。'
    } else if (kind === 'ended' && outcome === 'stopped') {
      title = '本轮已结束'; description = '本轮已结束，已有记录保留。'
    }
  } else if ((task.status === 'idle' || task.status === 'completed') && run) {
    kind = 'unknown'; title = '当前状态待确认'; description = '记录中仍有未结束流程，请重新读取状态后核对。'
  } else if (task.status === 'waiting') {
    kind = 'waiting'; title = '等待你的审批或回答'; description = '本轮尚未结束，处理请求后会继续。'
  } else if (active) {
    kind = 'active'
    title = stage === 'executing' ? '正在执行操作' : stage === 'verifying' ? '正在只读复核'
      : stage === 'summarizing' ? '正在核实并汇总' : stage === 'developing' ? '任务执行中'
      : stage === 'planning' ? '正在整理方案与分工' : '成员正在讨论'
    description = stage === 'summarizing' ? '成员执行阶段已结束，等待最终汇总。' : '本轮仍在进行，无需点击继续。'
  } else if (paused && nativeReplies) {
    kind = 'stopping'; title = '正在停止成员回复'; description = '群流程已暂停，仍在等待成员停止确认。'
  } else if (blocked.length) {
    kind = 'blocked'; title = '任务尚未完成'
    description = '成员回复已结束，但仍有受阻分工；已有成果保留。'
    resumeLabel = '重试未完成任务'; resumeHint = '重试会再次派发未完成的分工；也可先补充要求。'
  } else if (paused && stage === 'developing' && total > merged) {
    const notStarted = unstarted.length === total
    kind = 'paused'; title = notStarted ? '开发尚未启动' : '开发尚未完成'
    description = notStarted ? '分工已确定，但成员尚未开始开发；请查看下方暂停原因。'
      : '仍有分工尚未完成；已合入的成果保留，尚未进入最终验收。'
    resumeLabel = notStarted ? '重试启动开发' : '继续未完成开发'
    resumeHint = '从开发阶段恢复，保留已合入分工；不会跳到汇总或重新索取开工确认。'
  } else if (stage === 'summarizing' || total > 0 && merged === total) {
    title = '汇总尚未完成'; description = '执行阶段已结束，最终核实与汇总仍未完成。'
    resumeLabel = '继续汇总'; resumeHint = '继续核实并汇总已有结果，不重新执行已合入分工。'
  } else if (task.status === 'failed') {
    kind = 'failed'; title = '本轮执行失败'; description = '本轮尚未结束，请查看原因后重试。'
    resumeLabel = '重试当前流程'
  }
  if (canResume && run?.followup?.status === 'completed' && run.followup.decision === 'discuss') {
    description = '补充讨论已结束，原任务仍暂停；请核对未完成分工。'
    resumeHint = '根据最新补充要求重新检查原分工并继续。'
    resumeLabel = '根据补充要求继续'
  } else if (canResume && stage === 'discussion') resumeLabel = '继续本轮讨论'
  else if (canResume && stage === 'planning') resumeLabel = '继续整理分工'
  if (operation && (stage === 'executing' || stage === 'verifying')) {
    if (operation.status === 'scheduled') {
      kind = 'restarting'; title = '正在等待服务重启结果'
      description = '独立重启任务已安排，核对结果后自动更新，不会重复执行。'
    } else if (canResume && !nativeReplies) {
      title = stage === 'verifying' ? '复核尚未完成' : '操作尚未完成'
      description = operation.summary || '已有执行记录已保留；继续时先核对状态，再补做未完成部分。'
      resumeLabel = stage === 'verifying' ? '继续复核' : '核对并继续操作'
      resumeHint = '先核对已有结果，再恢复未完成步骤；不会重跑已完成的操作。'
    }
  }
  return { kind, title, description, outcome: kind === 'ended' ? outcome : undefined,
    canResume: canResume && kind !== 'ended' && kind !== 'new' && kind !== 'restarting', resumeLabel, resumeHint,
    total, merged, blocked, unstarted, items }
}
