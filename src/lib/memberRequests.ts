import type { CollaborationTask, CodexThread } from './devwispClient'
import type { ApprovalRequest } from '../hooks/useDevWisp'

export function approvalThreadId(request: ApprovalRequest): string | null {
  for (const key of ['threadId', 'thread_id', 'conversationId', 'conversation_id']) {
    if (typeof request.params[key] === 'string') return request.params[key] as string
  }
  return null
}

export function upsertApproval(requests: ApprovalRequest[], request: ApprovalRequest): ApprovalRequest[] {
  const index = requests.findIndex((item) => item.requestId === request.requestId)
  return index < 0 ? [...requests, request] : requests.map((item, position) => position === index ? request : item)
}

export function resolveApproval(requests: ApprovalRequest[], requestId: string | number): ApprovalRequest[] {
  return requests.filter((request) => request.requestId !== requestId)
}

export function groupRequestOwners(tasks: CollaborationTask[]) {
  const owners = new Map<string, { groupId: string; groupName: string; name: string; threadId: string; engine: 'codex' | 'claude-code' | 'deepseek-harness'; cwd: string }>()
  for (const task of tasks) {
    for (const [role, member] of [...Object.entries(task.members), ...Object.entries(task.workerMembers ?? {})]) {
      if (!member.threadId) continue
      const original = task.members[member.role || role]
      owners.set(member.threadId, { groupId: task.id, groupName: task.title, name: member.name || original?.name || '群成员',
        threadId: member.threadId, engine: member.engine, cwd: member.cwd || task.cwd })
    }
  }
  return owners
}

export interface RequestSource { groupName: string | null; name: string; thread: CodexThread | null }

export function requestSource(threadId: string | null, owners: ReturnType<typeof groupRequestOwners>, threads: Map<string, CodexThread>, cwd?: unknown): RequestSource {
  if (!threadId) return { groupName: null, name: '', thread: null }
  const member = owners.get(threadId)
  if (member) return { groupName: member.groupName, name: member.name,
    thread: { id: member.threadId, name: member.name, engine: member.engine, cwd: member.cwd } }
  const known = threads.get(threadId)
  const engine = known?.engine ?? (threadId.startsWith('claude:') ? 'claude-code' : threadId.startsWith('deepseek:') ? 'deepseek-harness' : 'codex')
  const thread: CodexThread = { ...known, id: threadId, engine, cwd: known?.cwd || (typeof cwd === 'string' ? cwd : undefined) }
  const name = known?.name?.trim() || known?.preview?.trim() || threadId
  return { groupName: null, name: name.length > 72 ? `${name.slice(0, 69)}…` : name, thread }
}
