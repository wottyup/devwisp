import { Drawer } from '../../components/common/Drawer'
import { Fragment, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Command, FileText, LoaderCircle, MessageSquare, Search } from '../../components/common/Icons'
import type { CodexThread } from '../../lib/devwispClient'
import { useUiLanguage } from '../../lib/uiLanguage'
import { commandItems, highlightRanges, NavigationRegistry, NavigationSearch, scopeKey, threadItems, type NavigationCategory, type NavigationCommand, type NavigationContext, type NavigationItem, type NavigationOutcome, type NavigationTarget, type SearchSnapshot } from './navigation'
import { navigationText as text } from './navigationCopy'
import './navigation.css'

export interface NavigationHost {
  context: NavigationContext
  threads?: readonly CodexThread[]
  registry?: NavigationRegistry
  /** Must validate connection, file revision and target existence before opening. */
  navigate: (target: NavigationTarget, signal: AbortSignal) => Promise<NavigationOutcome>
}

function Highlight({ value, query }: { value: string; query: string }) {
  const ranges = highlightRanges(value, query)
  let offset = 0
  return <>{ranges.map((range) => {
    const prefix = value.slice(offset, range.start)
    offset = range.end
    return <Fragment key={range.start}>{prefix}<mark>{value.slice(range.start, range.end)}</mark></Fragment>
  })}{value.slice(offset)}</>
}

export function CommandPalette({ open, onClose, context, threads, commands, registry: contributedRegistry, navigate }: {
  open: boolean; onClose: () => void; context: NavigationContext; threads: readonly CodexThread[]
  commands: readonly NavigationCommand[]; registry?: NavigationRegistry; navigate: NavigationHost['navigate']
}) {
  const language = useUiLanguage()
  const id = useId(), dialog = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null)
  const [ownRegistry] = useState(() => new NavigationRegistry())
  const registry = contributedRegistry ?? ownRegistry
  const contributions = useSyncExternalStore(registry.subscribe, registry.getSnapshot, registry.getSnapshot)
  const [search] = useState(() => new NavigationSearch())
  const [query, setQuery] = useState(''), [category, setCategory] = useState<NavigationCategory | 'all'>('all')
  const [project, setProject] = useState<'current' | 'all'>(context.messageProject ?? 'current')
  const [snapshot, setSnapshot] = useState<SearchSnapshot | null>(null)
  const [remotePending, setRemotePending] = useState(false)
  const [selectedId, setSelectedId] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const executing = useRef(false), execution = useRef<AbortController | null>(null)
  const composing = useRef(false), compositionEnded = useRef(0)
  const effectiveContext = { ...context, messageProject: project }
  const scope = scopeKey(effectiveContext)
  const stableContext = useMemo(() => ({ ...effectiveContext }), [scope, context.machineLabel])
  const allCommands = useMemo(() => {
    const ids = new Set(commands.map((command) => command.id))
    return [...commands, ...contributions.commands.filter((command) => !ids.has(command.id))]
  }, [commands, contributions])
  const local = useMemo(() => [...threadItems(threads, stableContext), ...commandItems(allCommands, stableContext)], [threads, stableContext, allCommands, language])
  const latest = useRef({ context: stableContext, allCommands, navigate, threads, scope, query, open })
  latest.current = { context: stableContext, allCommands, navigate, threads, scope, query, open }
  const hasMessages = contributions.providers.some((provider) => provider.categories?.includes('message'))
  const hasFiles = contributions.providers.some((provider) => provider.categories?.includes('file') || provider.id === 'workspace')
  useEffect(() => { setProject(context.messageProject ?? 'current') }, [context.machineId, context.connectionId, context.cwd, context.messageProject])

  useEffect(() => {
    if (open) {
      setQuery(''); setCategory('all'); setError(''); setSelectedId('')
      input.current?.focus()
    } else {
      search.cancel(); execution.current?.abort()
    }
  }, [open, search])
  useEffect(() => () => { search.cancel(); execution.current?.abort() }, [search])
  useEffect(() => { execution.current?.abort() }, [scope])
  useEffect(() => {
    if (!open) return
    let active = true
    setSelectedId(''); setError('')
    setRemotePending(Boolean(query.trim() && contributions.providers.length))
    // Publish local data immediately; only remote providers are debounced.
    void search.search(query, stableContext, local, [], setSnapshot)
    const timer = setTimeout(() => {
      void search.search(query, stableContext, local, contributions.providers, setSnapshot).finally(() => { if (active) setRemotePending(false) })
    }, 160)
    return () => { active = false; clearTimeout(timer); search.cancel() }
  }, [open, query, stableContext, local, contributions, search])

  const current = snapshot?.query === query && snapshot.scope === scope ? snapshot : null
  const items = (current?.items ?? []).filter((item) => category === 'all' || item.category === category)
  const selectable = items.filter((item) => !item.unavailableReason)
  const selected = selectable.find((item) => item.id === selectedId) ?? selectable[0]
  const selectedIndex = selected ? items.findIndex((item) => item.id === selected.id) : -1
  useEffect(() => {
    if (selectedIndex >= 0) document.getElementById(`${id}-option-${selectedIndex}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [id, selectedIndex, selected?.id])

  const back = () => {
    if (executing.current) return
    if (category !== 'all') { setCategory('all'); input.current?.focus() }
    else if (query) { setQuery(''); input.current?.focus() }
    else onClose()
  }
  useEffect(() => {
    if (!open) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || composing.current || Date.now() - compositionEnded.current < 100) return
      if (!dialog.current?.contains(document.activeElement)) return
      event.preventDefault(); event.stopImmediatePropagation(); back()
    }
    // Window capture prevents the host's Escape shortcuts from closing other panels or stopping a turn.
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [open, category, query, onClose])

  const execute = async (item: NavigationItem) => {
    if (executing.current || composing.current || item.unavailableReason) return
    const active = latest.current
    if (!active.open || !current || current.query !== active.query || current.scope !== active.scope || item.target.connectionId !== active.context.connectionId) {
      setError(text('stale')); return
    }
    executing.current = true; setBusy(true); setError('')
    const controller = new AbortController()
    execution.current = controller
    try {
      let outcome: void | NavigationOutcome
      if (item.target.kind === 'action') {
        const commandId = item.target.commandId
        const command = active.allCommands.find((command) => command.id === commandId)
        if (!command) { setError(text('stale')); return }
        const available = command.available?.(active.context) ?? true
        if (available !== true) { setError(available); return }
        outcome = await command.run(active.context, controller.signal)
      } else {
        if (item.target.kind === 'file' && item.target.cwd !== active.context.cwd) { setError(text('stale')); return }
        if (item.target.kind === 'message' && (item.target.machineId !== active.context.machineId || active.context.messageProject !== 'all' && item.target.cwd !== active.context.cwd)) { setError(text('stale')); return }
        outcome = await active.navigate(item.target, controller.signal)
      }
      if (controller.signal.aborted || latest.current.scope !== active.scope || !latest.current.open) return
      if (!outcome || outcome.status === 'opened') onClose()
      else setError(outcome.message)
    } catch (reason) {
      if (!controller.signal.aborted && latest.current.scope === active.scope) setError(reason instanceof Error ? reason.message : text('openFailed'))
    } finally { executing.current = false; setBusy(false) }
  }

  return <Drawer open={open} placement="top" title={text('title')} closeLabel={text('close')} onClose={() => { if (!executing.current) onClose() }}
    onEscape={() => { if (!composing.current && Date.now() - compositionEnded.current >= 100) back() }}
    initialFocusRef={input} className="app-drawer--panel" defaultWidth={680} widthStorageKey="devwisp.drawer-width.search.v1" maximizable>
    <div ref={dialog} className="s2-command-palette">
    <div className="s2-command-palette__input"><Search size={20} aria-hidden="true" />
      <input ref={input} id={`${id}-input`} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-results`} aria-activedescendant={selectedIndex >= 0 ? `${id}-option-${selectedIndex}` : undefined}
        aria-describedby={`${id}-scope`} placeholder={text('input')} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={500} value={query} disabled={busy}
        onChange={(event) => setQuery(event.currentTarget.value)} onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false; compositionEnded.current = Date.now() }}
        onKeyDown={(event) => {
          if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || Date.now() - compositionEnded.current < 100) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault(); event.stopPropagation()
            if (!selectable.length) return
            const index = selected ? selectable.indexOf(selected) : -1
            setSelectedId(selectable[(index + (event.key === 'ArrowDown' ? 1 : -1) + selectable.length) % selectable.length].id)
          } else if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (!event.repeat && selected) void execute(selected) }
        }} />
      {busy || remotePending || current?.loading ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : <kbd>⌘ / Ctrl K</kbd>}
    </div>
    <nav className="s2-command-palette__categories" aria-label={text('title')}>
      {(['all', 'conversation', 'message', 'file', 'action'] as const).map((value) => <button type="button" key={value} aria-pressed={category === value} disabled={busy} onClick={() => { setCategory(value); setSelectedId(''); input.current?.focus() }}>{text(value)}</button>)}
    </nav>
    <p id={`${id}-scope`} className="s2-command-palette__scope">{hasMessages ? text('indexedScope') : text('scope')}{context.cwd ? <span>{context.cwd}</span> : null}</p>
    {hasMessages ? <div className="s2-command-palette__message-scope"><span>{text('machine')} · {context.machineLabel || context.machineId || text('machineUnknown')}</span>
      <label>{text('projects')}<select value={project} disabled={busy || !context.machineId} onChange={(event) => setProject(event.target.value as 'current' | 'all')}>
        <option value="current">{text('current')}</option><option value="all">{text('allProjects')}</option>
      </select></label></div> : null}
    <div id={`${id}-results`} className="s2-command-palette__results" role="listbox" aria-label={text('title')} aria-busy={Boolean(remotePending || current?.loading)}>
      {(['conversation', 'message', 'file', 'action'] as const).map((group) => {
        const groupItems = items.filter((item) => item.category === group)
        if (!groupItems.length) return null
        const Icon = group === 'conversation' || group === 'message' ? MessageSquare : group === 'file' ? FileText : Command
        return <div role="group" aria-label={text(group)} key={group}><h3>{text(group)} <span>{groupItems.length}</span></h3>
          {groupItems.map((item) => <button type="button" role="option" tabIndex={-1} id={`${id}-option-${items.indexOf(item)}`} key={item.id} aria-selected={item.id === selected?.id} disabled={busy || Boolean(item.unavailableReason)}
            onPointerMove={() => { if (!item.unavailableReason) setSelectedId(item.id) }} onClick={() => void execute(item)}>
            <Icon size={17} aria-hidden="true" /><span><strong><Highlight value={item.label} query={query} /></strong>{item.target.kind === 'message' ? <small>{text(item.target.variant)}{item.target.sourceKind === 'archive' ? ` · ${text('archive')}` : ''}</small> : null}{item.description ? <small><Highlight value={item.description} query={query} /></small> : null}{item.unavailableReason ? <small>{item.unavailableReason}</small> : null}</span>
          </button>)}
        </div>
      })}
    </div>
    <div className="s2-command-palette__feedback" role="status" aria-live="polite">
      {busy ? <p>{text('opening')}</p> : remotePending || current?.loading ? <p>{text('loading')}</p> : !items.length ? <p>{text('empty')}</p> : null}
      {!hasFiles && (category === 'all' || category === 'file') ? <p>{text('filesUnavailable')}</p> : null}
      {!hasMessages && category === 'message' ? <p>{text('messagesUnavailable')}</p> : null}
      {hasMessages && !context.machineId ? <p>{text('machineUnknown')}</p> : null}
      {current?.coverage.map((coverage, index) => <p key={index}>{text(coverage.state === 'partial' ? 'coveragePartial' : coverage.state)} · {coverage.readySources}/{coverage.totalSources}</p>)}
      {current?.incomplete ? <p>{text('partial')}</p> : null}
      {current?.messages.map((message, index) => <p key={index}>{message}</p>)}
      {current?.pages.filter((page) => category === 'all' || page.categories.includes(category)).map((page) => <button className="s2-command-palette__load-more" key={page.providerId} type="button" disabled={busy || page.loading} onClick={() => void search.loadMore(page.providerId)}>{page.loading ? text('loading') : text('loadMore')}</button>)}
    </div>
    {error ? <p className="s2-command-palette__error" role="alert">{error}</p> : null}
    <footer>{text('keys')}</footer>
    </div>
  </Drawer>
}
