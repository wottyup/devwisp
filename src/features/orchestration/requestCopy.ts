import { getUiLanguage } from '../../lib/uiLanguage'

export const requestCopy = {
  pending: ['待处理', 'Pending'], submitting: ['提交中', 'Submitting'], unknown: ['结果待确认', 'Awaiting confirmation'], failed: ['提交失败', 'Submission failed'],
  observed: ['首次看到', 'First seen'], source: ['来源', 'Source'], project: ['项目', 'Project'],
  retry: ['核对后允许重试', 'Allow retry after checking'],
  uncertain: ['尚未确认处理结果。请先核对来源会话；表单已保留，不会自动重发。', 'The result is unconfirmed. Check the source conversation first. Your form is retained and will not be sent again automatically.'],
  stale: ['原请求已失效或已处理，请等待列表更新。', 'This request is no longer pending. Wait for the list to update.'],
  failedSend: ['请求未送达，请检查连接后重试。', 'The request was not delivered. Check the connection and retry.'],
  all: ['全部状态', 'All states'], filter: ['按处理状态筛选', 'Filter by submission state'], empty: ['此状态下没有请求', 'No requests in this state'],
} as const

export function requestText(key: keyof typeof requestCopy): string {
  return requestCopy[key][getUiLanguage() === 'en' ? 1 : 0]
}
