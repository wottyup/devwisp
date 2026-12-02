import type { CodexThread } from './devwispClient'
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

export interface RequestSource { name: string; thread: CodexThread | null }

export function requestSource(threadId: string | null, threads: Map<string, CodexThread>, cwd?: unknown): RequestSource {
  if (!threadId) return { name: '', thread: null }
  const known = threads.get(threadId)
  const engine = known?.engine ?? (threadId.startsWith('antigravity:') ? 'antigravity' : threadId.startsWith('claude:') ? 'claude-code' : threadId.startsWith('deepseek:') ? 'deepseek-harness' : 'codex')
  const thread: CodexThread = { ...known, id: threadId, engine, cwd: known?.cwd || (typeof cwd === 'string' ? cwd : undefined) }
  const name = known?.name?.trim() || known?.preview?.trim() || threadId
  return { name: name.length > 72 ? `${name.slice(0, 69)}…` : name, thread }
}
