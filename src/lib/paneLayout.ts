const paneLayoutStorageKey = 'devwisp.pane-layout'
const layoutStorageNames = ['sessionStorage', 'localStorage'] as const
export const maxConcurrentPaneCount = 5

export type WorkspacePane = { kind: 'chat'; index: number } | { kind: 'collaboration'; id: string | null }
export const workspacePaneKey = (pane: WorkspacePane) => pane.kind === 'chat' ? `chat:${pane.index}` : `group:${pane.id ?? ''}`

export interface PersistedPaneLayout {
  openPaneIndexes: number[]
  selectedPaneIndex: number
  threadIdsByPane: Record<string, string>
  enginesByPane: Record<string, 'codex' | 'claude-code' | 'deepseek-harness' | 'antigravity'>
  collaborationIds?: string[]
  selectedCollaborationId?: string
  panes?: WorkspacePane[]
  selectedWorkspacePane?: string
}

export function restoreWorkspacePanes(layout: PersistedPaneLayout | null): WorkspacePane[] {
  if (layout?.panes?.length) return layout.panes
  // Earlier builds stored two separate workspaces. Restore the selected group
  // workspace, or the original chat slots, without inventing extra windows.
  if (layout?.selectedCollaborationId && layout.collaborationIds?.length) {
    return layout.collaborationIds.map((id) => ({ kind: 'collaboration', id }))
  }
  return (layout?.openPaneIndexes.length ? layout.openPaneIndexes : [0]).map((index) => ({ kind: 'chat', index }))
}

function parsePaneLayout(value: string | null): PersistedPaneLayout | null {
  if (!value) return null
  const parsed = JSON.parse(value) as Record<string, unknown>
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null

  // Pane IDs are stable slots. A narrower viewport must not discard panes
  // opened on desktop, including layouts whose first pane is no longer 0.
  const openPaneIndexes = Array.isArray(parsed.openPaneIndexes)
    ? [...new Set(parsed.openPaneIndexes.filter((index): index is number => typeof index === 'number'
      && Number.isInteger(index) && index >= 0 && index < maxConcurrentPaneCount))]
    : []
  const requestedSelection = parsed.selectedPaneIndex
  const selectedPaneIndex = typeof requestedSelection === 'number' && openPaneIndexes.includes(requestedSelection)
    ? requestedSelection : openPaneIndexes[0] ?? 0
  const savedThreads = parsed.threadIdsByPane && typeof parsed.threadIdsByPane === 'object' && !Array.isArray(parsed.threadIdsByPane)
    ? parsed.threadIdsByPane as Record<string, unknown> : {}
  const threadIdsByPane = Object.fromEntries(openPaneIndexes.flatMap((index) => {
    const threadId = savedThreads[String(index)]
    return typeof threadId === 'string' && threadId.trim().length > 0 && threadId.length <= 512
      ? [[String(index), threadId.trim()]] : []
  }))
  const savedEngines = parsed.enginesByPane && typeof parsed.enginesByPane === 'object' && !Array.isArray(parsed.enginesByPane)
    ? parsed.enginesByPane as Record<string, unknown> : {}
  const enginesByPane: PersistedPaneLayout['enginesByPane'] = {}
  for (const index of openPaneIndexes) {
    const engine = savedEngines[String(index)]
    if (engine === 'codex' || engine === 'claude-code' || engine === 'deepseek-harness' || engine === 'antigravity') enginesByPane[String(index)] = engine
  }
  const collaborationIds = Array.isArray(parsed.collaborationIds)
    ? [...new Set(parsed.collaborationIds.filter((id): id is string => typeof id === 'string'
      && id.trim().length > 0 && id.length <= 512).map((id) => id.trim()))].slice(0, maxConcurrentPaneCount)
    : []
  const selectedCollaborationId = typeof parsed.selectedCollaborationId === 'string'
    && collaborationIds.includes(parsed.selectedCollaborationId) ? parsed.selectedCollaborationId : undefined
  const panes: WorkspacePane[] = []
  if (Array.isArray(parsed.panes)) {
    const seen = new Set<string>()
    for (const entry of parsed.panes) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const pane = entry as WorkspacePane
      if (pane.kind === 'chat' ? !openPaneIndexes.includes(pane.index)
        : pane.kind !== 'collaboration' || (pane.id !== null && !collaborationIds.includes(pane.id))) continue
      const key = workspacePaneKey(pane)
      if (seen.has(key)) continue
      seen.add(key)
      panes.push(pane.kind === 'chat' ? { kind: 'chat', index: pane.index } : { kind: 'collaboration', id: pane.id })
      if (panes.length >= maxConcurrentPaneCount) break
    }
  }
  if (!openPaneIndexes.length && !collaborationIds.length && !panes.length) return null
  const layout: PersistedPaneLayout = { openPaneIndexes, selectedPaneIndex, threadIdsByPane, enginesByPane, collaborationIds, selectedCollaborationId }
  if (panes.length) {
    layout.panes = panes
    layout.selectedWorkspacePane = panes.some((pane) => workspacePaneKey(pane) === parsed.selectedWorkspacePane)
      ? parsed.selectedWorkspacePane as string : workspacePaneKey(panes[0])
  }
  return layout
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
  const value = JSON.stringify(layout)
  for (const storageName of layoutStorageNames) {
    try {
      // The tab snapshot survives reload without another tab overwriting it.
      // Keep the shared copy for reopening the site and for older builds.
      window[storageName].setItem(paneLayoutStorageKey, value)
    } catch {
      // A full localStorage must not prevent the session snapshot being saved.
    }
  }
}
