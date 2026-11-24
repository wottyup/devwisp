export interface InterruptedContinuation {
  paneIndex: number
  threadId: string
  turnId: string | null
  interruptedTurnId?: string
  phase: 'stopping' | 'ready' | 'continuing'
}

export function recoverInterruptedContinuation(
  thread: { id: string; continuationTurnId?: string | null } | null,
  state: {
    paneIndex: number
    connection: string
    loadingHistory: boolean
    isRunning: boolean
    isInterrupting: boolean
    managed: boolean
    handedOff: boolean
    dismissedTurnId?: string
  },
): InterruptedContinuation | null {
  const turnId = thread?.continuationTurnId
  if (!thread || !turnId || state.connection !== 'connected' || state.loadingHistory
    || state.isRunning || state.isInterrupting || state.managed || state.handedOff
    || state.dismissedTurnId === turnId) return null
  return { paneIndex: state.paneIndex, threadId: thread.id, turnId, interruptedTurnId: turnId, phase: 'ready' }
}
