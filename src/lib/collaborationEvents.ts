import type { CollaborationEvent } from './devwispClient'

const approvalWaitNotices = new Set([
  '成员需要你的回答或审批，请打开成员会话处理。',
  '成员需要你的回答或审批，请在全局弹窗中处理。',
])

// Support older servers without treating actual member replies or attachments
// as disposable status. Waiting is shown once using the task's current status.
export function visibleCollaborationEvents(events: readonly CollaborationEvent[], currentReason?: string): CollaborationEvent[] {
  const visible = events.filter((entry) => entry.role !== 'system'
    || !approvalWaitNotices.has(entry.text.trim())
    || Boolean(entry.images?.length || entry.documents?.length))
  const last = visible.at(-1)
  // The current status presents this exact notice once. Retain historical
  // reasons and every attachment; no stored event is modified or removed.
  return currentReason?.trim() && last?.role === 'system' && last.text.trim() === currentReason.trim()
    && !last.images?.length && !last.documents?.length ? visible.slice(0, -1) : visible
}
