import type { CodexThread } from '../../lib/devwispClient'

export interface NavigationContext {
  /** null means the current host only; never invent a remote machine identity. */
  connectionId: string | null
  cwd: string | null
  machineId?: string | null
  machineLabel?: string
  messageProject?: 'current' | 'all'
}
export type NavigationTarget =
  | { kind: 'thread'; connectionId: string | null; threadId: string; cwd: string | null }
  | { kind: 'file'; connectionId: string | null; cwd: string; path: string; line: number; column: number; revision: string }
  | { kind: 'action'; connectionId: string | null; commandId: string }
  | { kind: 'message'; connectionId: string | null; machineId: string; sourceId: string; sourceKind: 'native' | 'archive'; threadId: string; branchId: string | null; messageId: string; turnId: string | null; revision: string; variant: 'original' | 'translation'; cwd: string | null; projectScope: 'current' | 'all' }
export type MessageNavigationTarget = Extract<NavigationTarget, { kind: 'message' }>
export type NavigationCategory = 'conversation' | 'message' | 'file' | 'action'
export interface NavigationItem {
  id: string
  category: NavigationCategory
  label: string
  description?: string
  keywords?: readonly string[]
  target: NavigationTarget
  updatedAt?: number
  unavailableReason?: string
}
export type NavigationOutcome = { status: 'opened' } | { status: 'cancelled' | 'unsupported' | 'stale' | 'network-error' | 'failed'; message: string }
export interface NavigationCommand {
  id: string
  label: string
  description?: string
  keywords?: readonly string[]
  available?: (context: NavigationContext) => true | string
  run: (context: NavigationContext, signal: AbortSignal) => void | NavigationOutcome | Promise<void | NavigationOutcome>
}
export interface IndexCoverage { machineId: string; state: 'unconfigured' | 'partial' | 'indexing' | 'complete'; catalogComplete: boolean; totalSources: number; readySources: number }
export interface SearchPage { items: readonly NavigationItem[]; incomplete?: boolean; message?: string; nextCursor?: string | null; coverage?: IndexCoverage }
export interface NavigationProvider {
  id: string
  categories?: readonly NavigationCategory[]
  search: (query: string, context: NavigationContext, signal: AbortSignal, cursor?: string) => Promise<SearchPage>
}

export function scopeKey(context: NavigationContext): string {
  return JSON.stringify([context.connectionId, context.cwd, context.machineId ?? null, context.messageProject ?? 'current'])
}

export class NavigationRegistry {
  private commands = new Map<string, NavigationCommand>()
  private providers = new Map<string, NavigationProvider>()
  private listeners = new Set<() => void>()
  private snapshot = { commands: [] as readonly NavigationCommand[], providers: [] as readonly NavigationProvider[] }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  getSnapshot = () => this.snapshot
  private publish() {
    this.snapshot = { commands: [...this.commands.values()], providers: [...this.providers.values()] }
    this.listeners.forEach((listener) => listener())
  }
  registerCommand(command: NavigationCommand): () => void {
    if (!command.id.trim() || this.commands.has(command.id)) throw new Error(`Duplicate or empty command ID: ${command.id}`)
    this.commands.set(command.id, command); this.publish()
    let disposed = false
    return () => { if (disposed) return; disposed = true; if (this.commands.get(command.id) === command) { this.commands.delete(command.id); this.publish() } }
  }
  registerProvider(provider: NavigationProvider): () => void {
    if (!provider.id.trim() || this.providers.has(provider.id)) throw new Error(`Duplicate or empty provider ID: ${provider.id}`)
    this.providers.set(provider.id, provider); this.publish()
    let disposed = false
    return () => { if (disposed) return; disposed = true; if (this.providers.get(provider.id) === provider) { this.providers.delete(provider.id); this.publish() } }
  }
}

export function threadItems(threads: readonly CodexThread[], context: NavigationContext): NavigationItem[] {
  return threads.map((thread) => {
    const date = thread.updatedAt ?? thread.createdAt
    const updatedAt = typeof date === 'number' ? date < 1e12 ? date * 1000 : date : date ? Date.parse(date) : 0
    return {
      id: `thread:${thread.id}`, category: 'conversation', label: thread.name?.trim() || thread.preview?.trim() || thread.id,
      description: [thread.engine, thread.cwd, thread.preview].filter(Boolean).join(' · '),
      target: { kind: 'thread', connectionId: context.connectionId, threadId: thread.id, cwd: thread.cwd ?? null },
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
    }
  })
}

export function commandItems(commands: readonly NavigationCommand[], context: NavigationContext): NavigationItem[] {
  return commands.map((command) => {
    const available = command.available?.(context) ?? true
    return {
      id: `action:${command.id}`, category: 'action', label: command.label, description: command.description, keywords: command.keywords,
      target: { kind: 'action', connectionId: context.connectionId, commandId: command.id },
      unavailableReason: available === true ? undefined : available,
    }
  })
}

export function normalizeQuery(value: string): string { return value.normalize('NFKC').toLocaleLowerCase().trim() }
function termsOf(query: string): string[] { return [...new Set(normalizeQuery(query).split(/\s+/u).filter(Boolean))] }

function score(item: NavigationItem, query: string): number {
  const terms = termsOf(query)
  if (!terms.length) return 0
  const title = normalizeQuery(item.label)
  const detail = normalizeQuery([item.description, ...(item.keywords ?? [])].join(' '))
  if (!terms.every((term) => title.includes(term) || detail.includes(term))) return -1
  return terms.reduce((total, term) => total + (title === term ? 1000 : title.startsWith(term) ? 800 : title.includes(term) ? 600 : 100), 0)
}

export function rankItems(items: readonly NavigationItem[], query: string, limit = 60): NavigationItem[] {
  const seen = new Set<string>()
  return items.flatMap((item) => {
    if (seen.has(item.id)) return []
    seen.add(item.id)
    const weight = score(item, query)
    return weight < 0 ? [] : [{ item, weight }]
  }).sort((a, b) => b.weight - a.weight || (b.item.updatedAt ?? 0) - (a.item.updatedAt ?? 0)
    || a.item.label.localeCompare(b.item.label, 'zh-CN') || a.item.id.localeCompare(b.item.id))
    .slice(0, Math.max(0, limit)).map(({ item }) => item)
}

export interface HighlightRange { start: number; end: number }
export function highlightRanges(text: string, query: string): HighlightRange[] {
  // Map normalized matches back to original UTF-16 offsets (including fullwidth and emoji).
  let folded = '', offset = 0
  const positions: HighlightRange[] = []
  for (const character of text) {
    const normalized = character.normalize('NFKC').toLocaleLowerCase()
    folded += normalized
    for (let index = 0; index < normalized.length; index++) positions.push({ start: offset, end: offset + character.length })
    offset += character.length
  }
  const ranges: HighlightRange[] = []
  for (const term of termsOf(query)) {
    let index = folded.indexOf(term)
    while (index !== -1) {
      ranges.push({ start: positions[index].start, end: positions[index + term.length - 1].end })
      index = folded.indexOf(term, index + term.length)
    }
  }
  return ranges.sort((a, b) => a.start - b.start).reduce<HighlightRange[]>((result, range) => {
    const last = result.at(-1)
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end)
    else result.push({ ...range })
    return result
  }, [])
}

export interface SearchSnapshot {
  query: string; scope: string; revision: number; items: NavigationItem[]; loading: boolean; incomplete: boolean; messages: string[]
  pages: { providerId: string; categories: readonly NavigationCategory[]; loading: boolean }[]
  coverage: IndexCoverage[]
}

interface ProviderState { provider: NavigationProvider; items: NavigationItem[]; cursor?: string | null; loading: boolean; incomplete: boolean; message?: string; coverage?: IndexCoverage }
interface SearchSession { query: string; context: NavigationContext; local: readonly NavigationItem[]; states: ProviderState[]; revision: number; controller: AbortController; publish: (snapshot: SearchSnapshot) => void }

/** Cancels superseded queries and rejects late results even from providers ignoring AbortSignal. */
export class NavigationSearch {
  private revision = 0
  private session: SearchSession | null = null
  cancel() { this.session?.controller.abort(); this.session = null; this.revision++ }
  async search(query: string, context: NavigationContext, local: readonly NavigationItem[], providers: readonly NavigationProvider[], publish: (snapshot: SearchSnapshot) => void): Promise<void> {
    this.cancel()
    const activeProviders = normalizeQuery(query) ? providers : []
    const session: SearchSession = { query, context: { ...context }, local, revision: this.revision, controller: new AbortController(), publish,
      states: activeProviders.map((provider) => ({ provider, items: [], loading: true, incomplete: false })) }
    this.session = session
    this.update(session)
    await Promise.all(session.states.map((state) => this.fetch(session, state)))
  }

  async loadMore(providerId: string): Promise<void> {
    const session = this.session
    const state = session?.states.find((state) => state.provider.id === providerId)
    if (!session || !state?.cursor || state.loading || state.items.length >= 200) return
    await this.fetch(session, state, state.cursor)
  }

  private update(session: SearchSession) {
    if (this.session !== session || session.controller.signal.aborted) return
    const items = [...session.local, ...session.states.flatMap((state) => state.items)]
    const groups = (['conversation', 'file', 'action'] as const).map((category) => rankItems(items.filter((item) => item.category === category), session.query, 21))
    const messages = items.filter((item) => item.category === 'message')
    session.publish({ query: session.query, scope: scopeKey(session.context), revision: session.revision,
      items: [...groups[0].slice(0, 20), ...messages.slice(0, 200), ...groups[1].slice(0, 20), ...groups[2].slice(0, 20)],
      loading: session.states.some((state) => state.loading), incomplete: session.states.some((state) => state.incomplete) || groups.some((group) => group.length > 20) || messages.length > 200,
      messages: session.states.flatMap((state) => state.message ? [`${state.provider.id}: ${state.message}`] : []),
      pages: session.states.filter((state) => state.cursor && state.items.length < 200).map((state) => ({ providerId: state.provider.id, categories: state.provider.categories ?? [], loading: state.loading })),
      coverage: session.states.flatMap((state) => state.coverage ? [state.coverage] : []),
    })
  }

  private async fetch(session: SearchSession, state: ProviderState, cursor?: string) {
    state.loading = true; state.message = undefined; this.update(session)
    try {
      const page = await state.provider.search(session.query, session.context, session.controller.signal, cursor)
      if (session.controller.signal.aborted || this.session !== session) return
      const ids = new Set(state.items.map((item) => item.id))
      for (const item of page.items) {
        if (item.target.connectionId !== session.context.connectionId || item.target.kind === 'file' && item.target.cwd !== session.context.cwd
          || item.target.kind === 'message' && (item.target.machineId !== session.context.machineId || session.context.messageProject !== 'all' && item.target.cwd !== session.context.cwd)) {
          state.incomplete = true; continue
        }
        const id = `${state.provider.id}:${item.id}`
        if (!ids.has(id) && state.items.length < 200) { state.items.push({ ...item, id }); ids.add(id) }
      }
      state.incomplete ||= Boolean(page.incomplete) || state.items.length >= 200 && Boolean(page.nextCursor)
      state.cursor = page.nextCursor
      state.coverage = page.coverage
      state.message = page.message
    } catch (reason) {
      if (session.controller.signal.aborted || this.session !== session) return
      state.incomplete = true
      state.message = reason instanceof Error ? reason.message : String(reason)
      if (reason && typeof reason === 'object' && 'status' in reason && reason.status === 409) {
        state.cursor = null
        state.items = state.items.map((item) => ({ ...item, unavailableReason: state.message }))
      }
    } finally { state.loading = false; this.update(session) }
  }
}
