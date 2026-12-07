const paneLayoutStorageKey = 'devwisp.pane-layout'
const layoutStorageNames = ['sessionStorage', 'localStorage'] as const
export const maxConcurrentPaneCount = 10

export type WorkspacePane = { kind: 'chat'; index: number }
export const workspacePaneKey = (pane: WorkspacePane) => `chat:${pane.index}`
export type WorkspacePaneDropPosition = 'before' | 'after'

/** Move the slot itself; its controller, thread and draft retain their identity. */
export function moveWorkspacePane(panes: WorkspacePane[], sourceIndex: number, targetIndex: number, position: WorkspacePaneDropPosition): WorkspacePane[] {
  const from = panes.findIndex((pane) => pane.index === sourceIndex)
  if (from < 0 || sourceIndex === targetIndex) return panes
  const remaining = panes.filter((pane) => pane.index !== sourceIndex)
  const target = remaining.findIndex((pane) => pane.index === targetIndex)
  if (target < 0) return panes
  const insertion = target + (position === 'after' ? 1 : 0)
  if (insertion === from) return panes
  return [...remaining.slice(0, insertion), panes[from], ...remaining.slice(insertion)]
}

export interface PersistedPaneLayout {
  openPaneIndexes: number[]
  selectedPaneIndex: number
  threadIdsByPane: Record<string, string>
  enginesByPane: Record<string, 'codex' | 'claude-code' | 'deepseek-harness' | 'antigravity'>
  panes?: WorkspacePane[]
  selectedWorkspacePane?: string
}

export function resolveDisplayedWorkspacePanes(panes: WorkspacePane[], activePane: WorkspacePane, singlePaneMode: boolean): WorkspacePane[] {
  if (!singlePaneMode) return panes
  const matched = panes.find((pane) => pane.index === activePane.index)
  return [matched ?? activePane]
}

export function restoreWorkspacePanes(layout: PersistedPaneLayout | null): WorkspacePane[] {
  const panes = layout?.panes?.filter((pane) => pane.kind === 'chat')
  if (panes?.length) return panes
  return (layout?.openPaneIndexes.length ? layout.openPaneIndexes : [0]).map((index) => ({ kind: 'chat', index }))
}

const validIndex = (index: unknown): index is number => typeof index === 'number'
  && Number.isInteger(index) && index >= 0 && index < maxConcurrentPaneCount

function parsePaneLayout(value: string | null): PersistedPaneLayout | null {
  if (!value) return null
  const parsed = JSON.parse(value) as Record<string, unknown>
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (!Array.isArray(parsed.openPaneIndexes) && !Array.isArray(parsed.panes)) return null
  const savedPanes = Array.isArray(parsed.panes) ? parsed.panes : []
  const chatIndexes = savedPanes.flatMap((pane) => pane && pane.kind === 'chat' && validIndex(pane.index) ? [pane.index as number] : [])
  // Retired workspace panes are discarded; their original native chat slots survive.
  const openPaneIndexes = [...new Set([...(Array.isArray(parsed.openPaneIndexes) ? parsed.openPaneIndexes.filter(validIndex) : []), ...chatIndexes])]
  if (!openPaneIndexes.length) openPaneIndexes.push(0)
  const requestedSelection = parsed.selectedPaneIndex
  const selectedPaneIndex = validIndex(requestedSelection) && openPaneIndexes.includes(requestedSelection)
    ? requestedSelection : openPaneIndexes[0]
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
  const orderedIndexes = [...new Set([...chatIndexes, ...openPaneIndexes])]
  const panes: WorkspacePane[] = orderedIndexes.map((index) => ({ kind: 'chat', index }))
  return {
    openPaneIndexes, selectedPaneIndex, threadIdsByPane, enginesByPane, panes,
    selectedWorkspacePane: panes.some((pane) => workspacePaneKey(pane) === parsed.selectedWorkspacePane)
      ? parsed.selectedWorkspacePane as string : `chat:${selectedPaneIndex}`,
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
