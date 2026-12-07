export type RequestPhase = 'pending' | 'submitting' | 'unknown' | 'failed'

/** Per live request, never an execution result or a persisted approval record. */
export class RequestAttempt {
  phase: RequestPhase = 'pending'
  private sequence = 0

  begin(): number | null {
    if (this.phase === 'submitting' || this.phase === 'unknown') return null
    this.phase = 'submitting'
    return ++this.sequence
  }

  fail(attempt: number): boolean {
    if (attempt !== this.sequence || this.phase !== 'submitting') return false
    this.phase = 'failed'
    return true
  }

  uncertain(attempt: number): boolean {
    if (attempt !== this.sequence || this.phase !== 'submitting') return false
    this.phase = 'unknown'
    return true
  }

  /** Only an explicit user retry unlocks an uncertain delivery; never auto-replay. */
  retry(): void {
    if (this.phase === 'unknown') this.phase = 'pending'
  }
}
