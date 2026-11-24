import type { CollaborationMember, CollaborationTask } from './devwispClient'

export interface GroupActivitySource {
  key: string
  threadId: string
  turnId: string | null
  member: CollaborationMember
  role: string
  cwd: string
  active: boolean
  current: boolean
  eventIds: number[]
}

const visibleReport = (text: string) => text.replace(/^\s*<devwisp:(?:task-complete|develop)\/>\s*$/gm, '')
  .replace(/^\s*<devwisp:operation-result>[^\n]*$/gm, '').trim()

/** Native IDs, rather than member names, keep simultaneous jobs and groups apart. */
export function groupActivitySources(task: CollaborationTask): GroupActivitySource[] {
  const sources = new Map<string, GroupActivitySource>()
  const members = { ...task.departedMembers, ...task.members }
  const roundId = task.run?.generation || task.run?.requestId || task.lastRoundId
  const add = (role: string, member: CollaborationMember, threadId: string, turnId: string | null, cwd: string, active = false, current = false, eventId?: number) => {
    const key = JSON.stringify([threadId, turnId])
    const old = sources.get(key)
    sources.set(key, { key, role, member, threadId, turnId, cwd, active: active || Boolean(old?.active), current: current || Boolean(old?.current),
      eventIds: [...(old?.eventIds ?? []), ...(eventId !== undefined && !old?.eventIds.includes(eventId) ? [eventId] : [])] })
  }
  // Match the visible history window; older records remain available on demand.
  for (const event of task.events?.slice(-40) ?? []) {
    const native = event.native, member = members[event.role]
    if (native && member) add(event.role, member, native.threadId, native.turnId, native.cwd || task.cwd, false, Boolean(native.roundId && native.roundId === roundId), event.id)
  }
  for (const [key, record] of Object.entries(task.run?.turns ?? {})) {
    const role = record.role, member = record.member
    if (!role || !member?.threadId) continue
    const active = task.activeMemberThreads?.[role] === member.threadId && record.status !== 'completed'
    const event = record.text && [...(task.events ?? [])].reverse().find((event) => !event.native && event.role === role && event.text.trim() === visibleReport(record.text!))
    if (active || event || (key.startsWith('job:') && record.id)) add(role, { ...members[role], ...member }, member.threadId, record.id || null,
      member.groupCwd || member.cwd || task.cwd, active, true, event ? event.id : undefined)
  }
  for (const [role, threadId] of Object.entries(task.activeMemberThreads ?? {})) {
    if ([...sources.values()].some((source) => source.threadId === threadId && source.active)) continue
    const member = Object.values(task.workerMembers ?? {}).find((member) => member.threadId === threadId) || members[role]
    if (member) add(role, member, threadId, null, member.cwd || task.cwd, true, true)
  }
  return [...sources.values()].sort((a, b) => Number(b.active) - Number(a.active))
}

export function groupMergedFiles(task: CollaborationTask): string[] {
  if (task.run) return [...new Set(Object.values(task.run.jobs ?? {}).filter((job) => job.status === 'merged').flatMap((job) => job.files ?? []))]
  if (task.lastRoundFiles) return task.lastRoundFiles
  const events = task.events ?? []
  let lastPlan = -1
  events.forEach((event, index) => { if (event.role === 'system' && event.text.startsWith('方案与分工')) lastPlan = index })
  return [...new Set(events.slice(Math.max(0, lastPlan)).flatMap((event) => event.role === 'system'
    ? /^.+（[^）]+）已合入：([^\n]+)$/.exec(event.text)?.[1].split(/,\s*/).filter(Boolean) ?? [] : []))]
}
