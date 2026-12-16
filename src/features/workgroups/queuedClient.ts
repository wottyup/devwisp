import type { ComposerPreferences } from '../../components/chatTypes'
import { request, type CodexDocumentAttachment, type CodexImageAttachment } from '../../lib/devwispClient'
import type { Round } from './client'

export interface QueuedMessage extends Round {
  targetId: string | null
  settings: Record<string, ComposerPreferences>
  images: CodexImageAttachment[]
  documents: CodexDocumentAttachment[]
}

const base = '/api/v1/workgroups'

export function queuedMessage(token: string, round: Round, signal?: AbortSignal) {
  return request<QueuedMessage>(token, `${base}/${round.groupId}/rounds/${round.id}/queued-message`,
    { signal }, { networkRetries: 1 })
}

export function editQueuedMessage(token: string, round: Round, message: Pick<QueuedMessage,
  'revision' | 'targetId' | 'text' | 'settings' | 'images' | 'documents'> & { requestId: string }) {
  return request<QueuedMessage>(token, `${base}/${round.groupId}/rounds/${round.id}/queued-message`, {
    method: 'PATCH', body: JSON.stringify(message),
  }, { networkRetries: 1 })
}
