import type { ExecutionTarget } from './types'
import { createId } from '../../lib/createId'

/** Persist BEFORE submission. Refresh/reconnect must be able to retry the same write. */
export function executionRequestIdentity(target: ExecutionTarget, actionId: string, parallel: boolean, storage: Storage = localStorage) {
  const key = `devwisp.execution.request.v1:${JSON.stringify([target, actionId, parallel])}`
  const existing = storage.getItem(key)
  const requestId = existing ?? createId()
  if (!existing) storage.setItem(key, requestId)
  return { requestId, acknowledge: () => { if (storage.getItem(key) === requestId) storage.removeItem(key) } }
}
