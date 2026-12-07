import type { IndexCoverage, MessageNavigationTarget, NavigationContext, NavigationProvider, NavigationTarget } from './navigation'

export interface MessageHit {
  source: { machineId: string; sourceId: string; threadId: string; branchId: string | null; kind: 'native' | 'archive' }
  messageId: string; turnId: string | null; revision: string; sourceRevision: string; variant: 'original' | 'translation'
  role: 'user' | 'assistant'; cwd: string | null; title: string; snippet: string; stale: boolean
}
export interface MessageSearchPage { hits: MessageHit[]; nextCursor: string | null; coverage: IndexCoverage; indexRevision: number }

export class MessageSearchError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

function record(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === 'object' && !Array.isArray(value)) }
function string(value: unknown, max = 512): value is string { return typeof value === 'string' && value.length > 0 && value.length <= max }
function nullableString(value: unknown, max = 512): value is string | null { return value === null || string(value, max) }
function hit(value: unknown): value is MessageHit {
  if (!record(value) || !record(value.source)) return false
  const source = value.source
  return string(source.machineId) && string(source.sourceId) && string(source.threadId) && nullableString(source.branchId)
    && (source.kind === 'native' || source.kind === 'archive') && string(value.messageId) && nullableString(value.turnId)
    && string(value.revision, 128) && string(value.sourceRevision) && (value.variant === 'original' || value.variant === 'translation')
    && (value.role === 'user' || value.role === 'assistant') && nullableString(value.cwd, 4096)
    && typeof value.title === 'string' && value.title.length <= 4096 && typeof value.stale === 'boolean'
    && (value.snippet === undefined || typeof value.snippet === 'string' && value.snippet.length <= 2400)
}

/** Headers and endpoint come from the existing authenticated host; no separate login or token store. */
export class MessageSearchClient {
  private options: { headers: () => HeadersInit; endpoint?: string; fetch?: typeof fetch }
  constructor(options: { headers: () => HeadersInit; endpoint?: string; fetch?: typeof fetch }) { this.options = options }
  private async request(path: string, params: URLSearchParams, signal: AbortSignal): Promise<unknown> {
    const response = await (this.options.fetch ?? fetch)(`${this.options.endpoint ?? '/api/v1/navigation/messages'}/${path}?${params}`, {
      headers: this.options.headers(), signal, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    })
    if (!response.ok) {
      const data = await response.json().catch(() => null)
      throw new MessageSearchError(response.status, record(data) && typeof data.detail === 'string' ? data.detail : `Message search failed (${response.status})`)
    }
    return response.json()
  }
  async search(query: string, context: NavigationContext, signal: AbortSignal, cursor?: string): Promise<MessageSearchPage> {
    const params = new URLSearchParams({ q: query, project: context.messageProject ?? 'current', limit: '20' })
    if (context.cwd) params.set('cwd', context.cwd)
    if (cursor) params.set('cursor', cursor)
    const data = await this.request('search', params, signal)
    if (!record(data) || !Array.isArray(data.hits) || data.hits.length > 50 || !data.hits.every((value) => hit(value) && typeof value.snippet === 'string')
      || !nullableString(data.nextCursor, 4096) || !Number.isInteger(data.indexRevision) || !record(data.coverage)) throw new MessageSearchError(502, 'Invalid message search response')
    const coverage = data.coverage
    if (coverage.machineId !== context.machineId || !['unconfigured', 'partial', 'indexing', 'complete'].includes(String(coverage.state))
      || typeof coverage.catalogComplete !== 'boolean' || !Number.isInteger(coverage.totalSources) || !Number.isInteger(coverage.readySources)
      || Number(coverage.readySources) < 0 || Number(coverage.totalSources) < Number(coverage.readySources)
      || data.hits.some((hit) => hit.source.machineId !== context.machineId)) throw new MessageSearchError(409, 'The search belongs to a different machine or index')
    return data as unknown as MessageSearchPage
  }
  async locate(target: MessageNavigationTarget, signal: AbortSignal): Promise<MessageHit> {
    const params = new URLSearchParams({ source_id: target.sourceId, thread_id: target.threadId, message_id: target.messageId, revision: target.revision, variant: target.variant })
    if (target.branchId) params.set('branch_id', target.branchId)
    const data = await this.request('locate', params, signal)
    if (!hit(data) || data.source.machineId !== target.machineId || data.source.sourceId !== target.sourceId || data.source.threadId !== target.threadId
      || data.source.branchId !== target.branchId || data.messageId !== target.messageId || data.revision !== target.revision || data.variant !== target.variant
      || data.source.kind !== target.sourceKind || data.cwd !== target.cwd || data.stale) throw new MessageSearchError(409, 'Message identity or content changed')
    return data
  }
}

export function messageSearchProvider(client: MessageSearchClient): NavigationProvider {
  return {
    id: 'messages', categories: ['message'],
    async search(query, context, signal, cursor) {
      if (!context.machineId || context.messageProject !== 'all' && !context.cwd) return { items: [], incomplete: true }
      const page = await client.search(query, context, signal, cursor)
      return {
        items: page.hits.map((hit) => ({
          id: JSON.stringify([hit.source.machineId, hit.source.sourceId, hit.source.threadId, hit.source.branchId, hit.messageId, hit.variant]),
          category: 'message' as const, label: hit.title || hit.source.threadId, description: `${hit.cwd ?? ''} · ${hit.snippet}`, keywords: [query],
          unavailableReason: hit.stale ? 'Source changed; refresh the index before opening this message.' : undefined,
          target: { kind: 'message' as const, connectionId: context.connectionId, machineId: hit.source.machineId, sourceId: hit.source.sourceId, sourceKind: hit.source.kind,
            threadId: hit.source.threadId, branchId: hit.source.branchId, messageId: hit.messageId, turnId: hit.turnId, revision: hit.revision, variant: hit.variant, cwd: hit.cwd, projectScope: context.messageProject ?? 'current' },
        })),
        nextCursor: page.nextCursor, coverage: page.coverage, incomplete: page.coverage.state !== 'complete',
      }
    },
  }
}

export interface MessageWindow {
  machineId: string; sourceId: string; threadId: string; branchId: string | null
  messages: readonly { id: string; revision: string }[]
}

/** S0 supplies a bounded history loader and source-aware opener; never fetch all history to find one hit. */
export function messageNavigator(client: MessageSearchClient, adapter: {
  current: () => NavigationContext
  loadAround: (target: MessageNavigationTarget, signal: AbortSignal) => Promise<MessageWindow>
  reveal: (target: MessageNavigationTarget, window: MessageWindow, signal: AbortSignal) => Promise<void>
}): (target: NavigationTarget, signal: AbortSignal) => Promise<{ status: 'opened' } | { status: 'cancelled' | 'stale' | 'failed' | 'unsupported' | 'network-error'; message: string }> {
  return async (target, signal) => {
    if (target.kind !== 'message') return { status: 'unsupported', message: 'This locator handles message sources only' }
    const scope = JSON.stringify(adapter.current())
    const current = () => {
      const context = adapter.current()
      return !signal.aborted && JSON.stringify(context) === scope && context.machineId === target.machineId && context.connectionId === target.connectionId
        && (target.projectScope === 'all' || context.cwd === target.cwd)
    }
    try {
      if (!current()) return { status: 'cancelled', message: 'Navigation target changed' }
      await client.locate(target, signal)
      if (!current()) return { status: 'cancelled', message: 'Navigation target changed' }
      const window = await adapter.loadAround(target, signal)
      if (!current()) return { status: 'cancelled', message: 'Navigation target changed' }
      if (window.machineId !== target.machineId || window.sourceId !== target.sourceId || window.threadId !== target.threadId || window.branchId !== target.branchId
        || window.messages.length > 100 || !window.messages.some((message) => message.id === target.messageId && message.revision === target.revision)) return { status: 'stale', message: 'The original message is unavailable or changed' }
      // Revalidate after the asynchronous history load as well as before it.
      await client.locate(target, signal)
      if (!current()) return { status: 'cancelled', message: 'Navigation target changed' }
      await adapter.reveal(target, window, signal)
      return current() ? { status: 'opened' } : { status: 'cancelled', message: 'Navigation target changed' }
    } catch (reason) {
      if (!current()) return { status: 'cancelled', message: 'Navigation cancelled' }
      return { status: reason instanceof MessageSearchError && [404, 409].includes(reason.status) ? 'stale' : 'network-error', message: reason instanceof Error ? reason.message : 'Could not locate the message' }
    }
  }
}
