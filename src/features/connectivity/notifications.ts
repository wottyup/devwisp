export type NotificationKind = 'reply.completed' | 'permission.required' | 'question.required' | 'job.completed' | 'job.failed' | 'reminder.due' | 'legacy'

export interface NotificationSource {
  /** An authoritative connection ID, or the current endpoint origin for legacy callers. */
  connectionId: string
  machineId?: string
  threadId: string
  turnId?: string
  requestId?: string
  runId?: string
}

export interface NotificationEvent {
  id: string
  dedupeKey: string
  kind: NotificationKind
  source: NotificationSource
  occurredAt: number
  title: string
  /** An explicitly prepared short summary; never the full conversation by default. */
  summary?: string
  handled?: boolean
}

export interface NotificationCapability {
  channel: 'browser' | 'android' | 'push' | 'webhook'
  support: 'supported' | 'unsupported' | 'unknown'
  permission: 'granted' | 'prompt' | 'denied' | 'unknown'
  scope: 'page-online' | 'native-bridge-online' | 'unconfigured'
  reason?: string
}

export type NotificationAttempt =
  | { status: 'accepted'; channel: 'browser' | 'android' }
  | { status: 'suppressed'; reason: 'foreground' | 'disabled' | 'permission' | 'unsupported' | 'duplicate' | 'handled' }
  | { status: 'failed' | 'unknown'; reason: string }

export type NotificationReceipt = NotificationAttempt & { eventId: string; at: number }

interface LedgerEntry { key: string; at: number; status: 'accepted' | 'handled' | 'unknown' }
export interface NotificationStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
export type NotificationLock = <T>(work: () => T | Promise<T>) => Promise<T>

const storageKey = 'devwisp.notification-receipts.v1'
const ttl = 7 * 24 * 60 * 60 * 1000
export function notificationIdentity(event: Pick<NotificationEvent, 'source' | 'dedupeKey'>): string {
  return JSON.stringify([event.source.connectionId, event.source.threadId, event.dedupeKey])
}

/** Local receipts only. Cross-device handled state must come from the source service. */
export class NotificationDelivery {
  private memory = new Map<string, LedgerEntry>()
  constructor(private readonly options: {
    storage?: NotificationStorage
    lock?: NotificationLock
    now?: () => number
    send: (event: NotificationEvent, content: 'title-only' | 'summary') => NotificationAttempt
    close?: (identity: string) => void
  }) {}

  private now() { return this.options.now?.() ?? Date.now() }
  private read() {
    const now = this.now()
    try {
      const saved: unknown = JSON.parse(this.options.storage?.getItem(storageKey) ?? '[]')
      if (Array.isArray(saved)) for (const entry of saved.slice(-512)) {
        if (entry && typeof entry.key === 'string' && entry.key.length <= 4096 && typeof entry.at === 'number' && entry.at > now - ttl
          && entry.at <= now && ['accepted', 'handled', 'unknown'].includes(entry.status)) {
          const current = this.memory.get(entry.key)
          if (!current || current.status !== 'handled' && entry.at >= current.at) this.memory.set(entry.key, entry)
        }
      }
    } catch { /* Private mode and unavailable storage retain in-page deduplication. */ }
    for (const [key, entry] of this.memory) if (entry.at <= now - ttl) this.memory.delete(key)
  }
  private record(key: string, status: LedgerEntry['status']) {
    this.memory.delete(key)
    this.memory.set(key, { key, status, at: this.now() })
    while (this.memory.size > 512) this.memory.delete(this.memory.keys().next().value!)
    try { this.options.storage?.setItem(storageKey, JSON.stringify([...this.memory.values()])) } catch { /* Keep memory receipts. */ }
  }

  deliver(event: NotificationEvent, options: { enabled: boolean; content?: 'title-only' | 'summary'; retryUnknown?: boolean }): NotificationReceipt {
    const receipt = (attempt: NotificationAttempt): NotificationReceipt => ({ ...attempt, eventId: event.id, at: this.now() })
    if (!event.id || !event.dedupeKey || !event.source.connectionId || !event.source.threadId || !Number.isFinite(event.occurredAt)) return receipt({ status: 'failed', reason: 'invalid-event' })
    this.read()
    const key = notificationIdentity(event)
    if (event.handled) { this.record(key, 'handled'); this.options.close?.(key); return receipt({ status: 'suppressed', reason: 'handled' }) }
    if (!options.enabled) return receipt({ status: 'suppressed', reason: 'disabled' })
    const previous = this.memory.get(key)
    if (previous?.status === 'handled') return receipt({ status: 'suppressed', reason: 'handled' })
    if (previous?.status === 'accepted') return receipt({ status: 'suppressed', reason: 'duplicate' })
    if (previous?.status === 'unknown' && !options.retryUnknown) return receipt({ status: 'unknown', reason: 'previous-attempt-unconfirmed' })
    let result: NotificationAttempt
    try { result = this.options.send(event, options.content ?? 'title-only') }
    catch { result = { status: 'unknown', reason: 'transport-result-unconfirmed' } }
    if (result.status === 'accepted' || result.status === 'unknown') this.record(key, result.status)
    return receipt(result)
  }

  /** Web Locks serialize same-origin tabs when supported; no cross-device claims. */
  notify(event: NotificationEvent, options: Parameters<NotificationDelivery['deliver']>[1]): Promise<NotificationReceipt> {
    return this.options.lock ? this.options.lock(() => this.deliver(event, options)) : Promise.resolve(this.deliver(event, options))
  }

  async markHandled(event: Pick<NotificationEvent, 'source' | 'dedupeKey'>): Promise<void> {
    const work = () => { this.read(); const key = notificationIdentity(event); this.record(key, 'handled'); this.options.close?.(key) }
    if (this.options.lock) await this.options.lock(work)
    else work()
  }
}
