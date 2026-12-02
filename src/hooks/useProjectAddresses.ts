import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { createId } from '../lib/createId'
import { devwispClient, RemoteApiError } from '../lib/devwispClient'
import { applyAddressChanges, rebaseAddressChanges, type ProjectAddressBook, type ProjectAddressChange } from '../lib/projectAddresses'

interface Pending { id: string; change: ProjectAddressChange }
interface Failure { kind: 'load' | 'save' | 'conflict'; message: string; server?: ProjectAddressBook }
interface State {
  base: ProjectAddressBook | null
  pending: Pending[]
  loaded: boolean
  loading: boolean
  inFlight: string | null
  error: Failure | null
}
type Action =
  | { type: 'loading' }
  | { type: 'loaded'; book: ProjectAddressBook; discard?: boolean }
  | { type: 'enqueue'; entry: Pending }
  | { type: 'start'; id: string }
  | { type: 'saved'; id: string; book: ProjectAddressBook }
  | { type: 'failed'; error: Failure }
  | { type: 'retry' }
  | { type: 'rebase'; book: ProjectAddressBook; pending: Pending[] }

function sameEditableTarget(left: ProjectAddressChange, right: ProjectAddressChange) {
  return left.type === 'cell.update' && right.type === 'cell.update' && left.rowId === right.rowId && left.columnId === right.columnId
    || left.type === 'column.rename' && right.type === 'column.rename' && left.columnId === right.columnId
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'loading': return { ...state, loading: true }
    case 'loaded': return { ...state,
      base: !action.discard && state.base && state.base.revision > action.book.revision ? state.base : action.book,
      pending: action.discard ? [] : state.pending, loaded: true, loading: false, error: null,
    }
    case 'enqueue': {
      const last = state.pending.at(-1), change = action.entry.change
      if (last && last.id !== state.inFlight && sameEditableTarget(last.change, change)) {
        const merged = change.type === 'cell.update' && last.change.type === 'cell.update'
          ? { ...change, expectedValue: last.change.expectedValue }
          : change.type === 'column.rename' && last.change.type === 'column.rename'
            ? { ...change, expectedName: last.change.expectedName } : change
        return { ...state, pending: [...state.pending.slice(0, -1), { ...last, change: merged }] }
      }
      return { ...state, pending: [...state.pending, action.entry] }
    }
    case 'start': return { ...state, inFlight: action.id }
    case 'saved': return { ...state, base: state.base && state.base.revision > action.book.revision ? state.base : action.book,
      pending: state.pending.filter(entry => entry.id !== action.id), inFlight: null, error: null }
    case 'failed': return { ...state, loading: false, inFlight: null, error: action.error }
    case 'retry': return { ...state, error: null }
    case 'rebase': return { ...state, base: action.book, pending: action.pending, error: null, inFlight: null }
  }
}

function draftKey(token: string) {
  const hash = Array.from(token).reduce((value, char) => Math.imul(value ^ char.charCodeAt(0), 16777619), 2166136261) >>> 0
  return `devwisp.project-addresses.pending.v1.${hash.toString(16)}`
}

function initialState(key: string): State {
  const fallback: State = { base: null, pending: [], loaded: false, loading: false, inFlight: null, error: null }
  try {
    const cached = JSON.parse(localStorage.getItem(key) ?? 'null')
    const book = cached?.base as ProjectAddressBook | undefined
    const entries = cached?.pending as Pending[] | undefined
    const validBook = book && Number.isSafeInteger(book.revision) && Array.isArray(book.columns) && book.columns.length > 0
      && book.columns.every(column => typeof column.id === 'string' && typeof column.name === 'string')
      && Array.isArray(book.rows) && book.rows.every(row => typeof row.id === 'string' && row.cells && typeof row.cells === 'object' && Object.values(row.cells).every(value => typeof value === 'string'))
    const kinds = ['cell.update', 'column.rename', 'row.add', 'column.add', 'row.remove', 'column.remove']
    if (validBook && Array.isArray(entries) && entries.every(entry => typeof entry.id === 'string' && entry.change && kinds.includes(entry.change.type))) {
      return { ...fallback, base: book, pending: entries }
    }
  } catch { /* An invalid local backup never replaces the host's records. */ }
  return fallback
}

export function useProjectAddresses(token: string, visible: boolean, composing: boolean) {
  const key = draftKey(token)
  const [state, dispatch] = useReducer(reducer, key, initialState)
  const current = useRef(state); current.current = state
  const [cacheError, setCacheError] = useState(false)
  const loadSequence = useRef(0)
  const book = useMemo(() => state.base ? applyAddressChanges(state.base, state.pending.map(entry => entry.change)) : null, [state.base, state.pending])

  useLayoutEffect(() => {
    try {
      if (state.pending.length && state.base) localStorage.setItem(key, JSON.stringify({ base: state.base, pending: state.pending }))
      else localStorage.removeItem(key)
      setCacheError(false)
    } catch { setCacheError(true) }
  }, [key, state.base, state.pending])

  const load = useCallback(async (discard = false, signal?: AbortSignal) => {
    const sequence = ++loadSequence.current
    dispatch({ type: 'loading' })
    try {
      const result = await devwispClient.projectAddresses(token, signal)
      if (sequence === loadSequence.current && !signal?.aborted) dispatch({ type: 'loaded', book: result, discard })
    } catch (reason) {
      if (sequence === loadSequence.current && !signal?.aborted) dispatch({ type: 'failed', error: { kind: 'load', message: reason instanceof Error ? reason.message : '读取项目地址失败。' } })
    }
  }, [token])

  useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    if (!current.current.pending.length || !current.current.loaded) void load(false, controller.signal)
    const refresh = () => {
      if (document.visibilityState === 'visible' && !current.current.pending.length && !current.current.inFlight) void load(false, controller.signal)
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => { controller.abort(); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh) }
  }, [visible, load])

  useEffect(() => {
    const retry = () => { if (current.current.error?.kind === 'save') dispatch({ type: 'retry' }) }
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [])

  const first = state.pending[0]
  useEffect(() => {
    if (!state.loaded || !first || state.error || state.inFlight || composing) return
    const timer = window.setTimeout(() => {
      dispatch({ type: 'start', id: first.id })
      void (async () => {
        try {
          const result = await devwispClient.changeProjectAddresses(token, first.change)
          dispatch({ type: 'saved', id: first.id, book: result })
        } catch (reason) {
          const conflict = reason instanceof RemoteApiError && reason.status === 409
          let server: ProjectAddressBook | undefined
          if (conflict) server = await devwispClient.projectAddresses(token).catch(() => undefined)
          dispatch({ type: 'failed', error: { kind: conflict ? 'conflict' : 'save', server,
            message: reason instanceof Error ? reason.message : '保存项目地址失败。' } })
        }
      })()
    }, first.change.type === 'cell.update' || first.change.type === 'column.rename' ? 450 : 0)
    return () => window.clearTimeout(timer)
  }, [token, state.loaded, state.error, state.inFlight, first, composing])

  const change = useCallback((operation: ProjectAddressChange) => dispatch({ type: 'enqueue', entry: { id: createId(), change: operation } }), [])
  const retry = useCallback(() => {
    if (!current.current.error || !current.current.loaded || current.current.error.kind === 'load') void load()
    else dispatch({ type: 'retry' })
  }, [load])
  const keepChanges = useCallback(() => {
    const server = state.error?.server
    if (!server || !book) { retry(); return }
    const changes = rebaseAddressChanges(server, state.pending.map(entry => entry.change), book)
    dispatch({ type: 'rebase', book: server, pending: changes.map(operation => ({ id: createId(), change: operation })) })
  }, [state.error, state.pending, book, retry])

  return { book, change, error: state.error, loading: state.loading, ready: state.loaded,
    saving: Boolean(state.inFlight || state.pending.length), pendingCount: state.pending.length, cacheError,
    retry, keepChanges, useSaved: () => load(true) }
}
