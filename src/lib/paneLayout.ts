const paneLayoutStorageKey = 'devwisp.pane-layout'
const layoutStorageNames = ['sessionStorage', 'localStorage'] as const
export const maxConcurrentPaneCount = 10

export type WorkspacePane = { kind: 'chat'; index: number } | { kind: 'group'; groupId: string }
export const workspacePaneKey = (pane: WorkspacePane) => pane.kind === 'chat' ? `chat:${pane.index}` : `group:${pane.groupId}`
export type WorkspacePaneDropPosition = 'before' | 'after'

/** Ensure an activated pane is present, replacing the active pane when it was closed. */
export function ensureWorkspacePaneInLayout(panes: WorkspacePane[], pane: WorkspacePane, activePaneKey?: string | null): WorkspacePane[] {
  const key = workspacePaneKey(pane)
  if (panes.some((entry) => workspacePaneKey(entry) === key)) return panes
  const activePosition = activePaneKey ? panes.findIndex((entry) => workspacePaneKey(entry) === activePaneKey) : -1
  if (activePosition < 0) return [...panes, pane]
  return panes.map((entry, index) => index === activePosition ? pane : entry)
}

/** Move the slot itself; its controller, thread and draft retain their identity. */
export function moveWorkspacePane(panes: WorkspacePane[], source: number | string, target: number | string, position: WorkspacePaneDropPosition): WorkspacePane[] {
  const paneMatches = (pane: WorkspacePane, value: number | string) => typeof value === 'number'
    ? pane.kind === 'chat' && pane.index === value
    : workspacePaneKey(pane) === value
  const from = panes.findIndex((pane) => paneMatches(pane, source))
  if (from < 0 || (typeof source === 'string' && source === target) || source === target) return panes
  const remaining = panes.filter((pane) => !paneMatches(pane, source))
  const targetIndex = remaining.findIndex((pane) => paneMatches(pane, target))
  if (targetIndex < 0) return panes
  const insertion = targetIndex + (position === 'after' ? 1 : 0)
  if (insertion === from) return panes
  return [...remaining.slice(0, insertion), panes[from], ...remaining.slice(insertion)]
}

/** Closing the last native chat must leave an existing group pane alone. */
export function removeWorkspacePaneFromLayout(panes: WorkspacePane[], pane: WorkspacePane, fallbackChatIndex = 0): WorkspacePane[] {
  const key = workspacePaneKey(pane)
  const remaining = panes.filter((entry) => workspacePaneKey(entry) !== key)
  return remaining.length ? remaining : [{ kind: 'chat', index: fallbackChatIndex }]
}

export interface PersistedPaneLayout {
  openPaneIndexes: number[]
  selectedPaneIndex: number
  threadIdsByPane: Record<string, string>
  enginesByPane: Record<string, 'codex' | 'claude-code' | 'deepseek-harness' | 'antigravity'>
  panes?: WorkspacePane[]
  selectedWorkspacePane?: string
  concurrentEnabled?: boolean
}

export function resolveDisplayedWorkspacePanes(panes: WorkspacePane[], activePane: WorkspacePane, singlePaneMode: boolean): WorkspacePane[] {
  if (!singlePaneMode) return panes
  const activeKey = workspacePaneKey(activePane)
  const matched = panes.find((pane) => workspacePaneKey(pane) === activeKey)
  return [matched ?? activePane]
}

export function restoreWorkspacePanes(layout: PersistedPaneLayout | null, fallbackGroupId?: string | null): WorkspacePane[] {
  const hasSavedLayout = Boolean(layout && (layout.panes?.length || layout.openPaneIndexes.length))
  const panes = layout?.panes?.length
    ? [...layout.panes]
    : (layout?.openPaneIndexes.length ? layout.openPaneIndexes : [0]).map((index) => ({ kind: 'chat' as const, index }))
  if (fallbackGroupId && !hasSavedLayout && !panes.some((pane) => pane.kind === 'group' && pane.groupId === fallbackGroupId)) {
    panes.push({ kind: 'group', groupId: fallbackGroupId })
  }
  return panes
}

const validIndex = (index: unknown): index is number => typeof index === 'number'
  && Number.isInteger(index) && index >= 0 && index < maxConcurrentPaneCount

function parsePaneLayout(value: string | null): PersistedPaneLayout | null {
  if (!value) return null
  const parsed = JSON.parse(value) as Record<string, unknown>
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (!Array.isArray(parsed.openPaneIndexes) && !Array.isArray(parsed.panes)) return null
  const savedPanes = Array.isArray(parsed.panes) ? parsed.panes : []
  const parsedPanes = savedPanes.flatMap<WorkspacePane>((pane) => {
    if (!pane || typeof pane !== 'object' || Array.isArray(pane)) return []
    const saved = pane as Record<string, unknown>
    if (saved.kind === 'chat' && validIndex(saved.index)) return [{ kind: 'chat', index: saved.index }]
    if (saved.kind === 'group' && typeof saved.groupId === 'string'
      && saved.groupId.trim().length > 0 && saved.groupId.length <= 512) {
      return [{ kind: 'group', groupId: saved.groupId.trim() }]
    }
    return []
  })
  const seenPaneKeys = new Set<string>()
  const savedWorkspacePanes = parsedPanes.filter((pane) => {
    const key = workspacePaneKey(pane)
    if (seenPaneKeys.has(key)) return false
    seenPaneKeys.add(key)
    return true
  })
  const chatIndexes = savedWorkspacePanes.flatMap((pane) => pane.kind === 'chat' ? [pane.index] : [])
  // Retired workspace panes are discarded; their original native chat slots survive.
  const openPaneIndexes = [...new Set([...(Array.isArray(parsed.openPaneIndexes) ? parsed.openPaneIndexes.filter(validIndex) : []), ...chatIndexes])]
  const requestedSelection = parsed.selectedPaneIndex
  // A workspace may intentionally contain only group panes. Older records
  // without any valid pane still receive the original native chat fallback.
  if (!openPaneIndexes.length && savedWorkspacePanes.length === 0) openPaneIndexes.push(0)
  const selectedPaneIndex = validIndex(requestedSelection) && openPaneIndexes.includes(requestedSelection)
    ? requestedSelection : openPaneIndexes[0] ?? (validIndex(requestedSelection) ? requestedSelection : 0)
  const savedThreads = parsed.threadIdsByPane && typeof parsed.threadIdsByPane === 'object' && !Array.isArray(parsed.threadIdsByPane)
    ? parsed.threadIdsByPane as Record<string, unknown> : {}
  const threadIdsByPane = Object.fromEntries(openPaneIndexes.flatMap((index) => {
    const threadId = savedThreads[String(index)]
    return typeof threadId === 'string' && threadId.trim().length > 0 && threadId.length <= 512 && !threadId.trim().startsWith('collaboration:')
      ? [[String(index), threadId.trim()]] : []
  }))
  const savedEngines = parsed.enginesByPane && typeof parsed.enginesByPane === 'object' && !Array.isArray(parsed.enginesByPane)
    ? parsed.enginesByPane as Record<string, unknown> : {}
  const enginesByPane: PersistedPaneLayout['enginesByPane'] = {}
  for (const index of openPaneIndexes) {
    const engine = savedEngines[String(index)]
    if (engine === 'codex' || engine === 'claude-code' || engine === 'deepseek-harness' || engine === 'antigravity') enginesByPane[String(index)] = engine
  }
  const paneKeys = new Set(savedWorkspacePanes.map(workspacePaneKey))
  const panes = [...savedWorkspacePanes, ...openPaneIndexes
    .filter((index) => !paneKeys.has(`chat:${index}`))
    .map((index) => ({ kind: 'chat' as const, index }))]
  const selectedWorkspacePane = typeof parsed.selectedWorkspacePane === 'string'
    && panes.some((pane) => workspacePaneKey(pane) === parsed.selectedWorkspacePane)
    ? parsed.selectedWorkspacePane
    : panes.length ? workspacePaneKey(panes[0]) : `chat:${selectedPaneIndex}`
  return {
    openPaneIndexes, selectedPaneIndex, threadIdsByPane, enginesByPane, panes,
    selectedWorkspacePane,
    concurrentEnabled: typeof parsed.concurrentEnabled === 'boolean' ? parsed.concurrentEnabled : true,
  }
}

export function readPersistedPaneLayout(): PersistedPaneLayout | null {
  if (typeof window === 'undefined') return null
  for (const storageName of layoutStorageNames) {
    try {
      const layout = parsePaneLayout(window[storageName].getItem(paneLayoutStorageKey))
      if (layout) return layout
    } catch {
      // An unavailable store or invalid record must not hide the fallback.
    }
  }
  return null
}

export function savePersistedPaneLayout(layout: PersistedPaneLayout) {
  if (typeof window === 'undefined') return
  const normalized = parsePaneLayout(JSON.stringify(layout))
  if (!normalized) return
  const value = JSON.stringify(normalized)
  for (const storageName of layoutStorageNames) {
    try {
      window[storageName].setItem(paneLayoutStorageKey, value)
    } catch {
      // A full localStorage must not prevent the session snapshot being saved.
    }
  }
}
