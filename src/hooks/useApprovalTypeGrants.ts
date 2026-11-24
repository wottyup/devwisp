import { useMemo, useSyncExternalStore } from 'react'
import { approvalTypeSnapshot, parseApprovalTypeGrants, subscribeApprovalTypes } from '../lib/approvalTypeMemory'

export function useApprovalTypeGrants() {
  const snapshot = useSyncExternalStore(subscribeApprovalTypes, approvalTypeSnapshot, () => null)
  return useMemo(() => parseApprovalTypeGrants(snapshot), [snapshot])
}
