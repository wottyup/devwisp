export type GroupProgressAction = 'read' | 'edit' | 'command' | 'test' | 'search' | 'plan' | 'tool'
export type GroupProgressStatus = 'running' | 'completed' | 'failed' | 'stopped' | 'unknown'

export interface GroupProgressOperation {
  id: string
  action: GroupProgressAction
  status: GroupProgressStatus
  paths: string[]
}

export interface GroupMemberProgressState {
  completed: number
  failed: number
  editedFiles: number
  editedPaths: string[]
  latest: GroupProgressOperation | null
  running: GroupProgressOperation | null
  fingerprint: string
  receivedAt: number | null
}

function pathsFrom(value: unknown, depth = 0): string[] {
  if (!value || typeof value !== 'object' || depth > 4) return []
  return [...new Set(Object.entries(value).flatMap(([key, entry]) =>
    /^(?:path|file_?path|filename|target_path|source_path)$/i.test(key) && typeof entry === 'string' && entry.trim()
      ? [entry.trim().replace(/[\u0000-\u001f\u007f]/g, '')]
      : pathsFrom(entry, depth + 1)))].slice(0, 8)
}

function operationFrom(value: unknown): GroupProgressOperation | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (typeof item.id !== 'string' || !item.id) return null
  const type = String(item.type ?? '').replace(/[-_]/g, '').toLowerCase()
  let action: GroupProgressAction
  let args = item.arguments ?? item.args ?? item.input
  if (typeof args === 'string' && args.length < 20_000) {
    try { args = JSON.parse(args) } catch { args = null }
  }
  if (type === 'filechange') action = 'edit'
  else if (type === 'commandexecution') {
    const actions = Array.isArray(item.commandActions) ? item.commandActions : []
    action = actions.some((value) => value?.type === 'read') ? 'read'
      : actions.some((value) => value?.type === 'search') ? 'search'
        : /(?:^|[\s/])(?:pytest|unittest|vitest|jest)(?:\s|$)|\b(?:test|check|typecheck)\b/.test(String(item.command ?? '')) ? 'test' : 'command'
  } else if (['dynamictoolcall', 'mcptoolcall', 'collabagenttoolcall'].includes(type)) {
    const tool = [item.tool, item.name].filter((value) => typeof value === 'string').join(' ').toLowerCase()
    action = /todo|plan/.test(tool) ? 'plan'
      : /(?:^|[\s_./:-])(?:edit|write|patch|replace)(?:$|[\s_./:-])/.test(tool) ? 'edit'
        : /(?:^|[\s_./:-])(?:bash|shell|exec|execute|command|terminal)(?:$|[\s_./:-])/.test(tool) ? 'command'
          : /search|find|grep/.test(tool) ? 'search'
            : /read|list|directory|folder/.test(tool) ? 'read' : 'tool'
  } else if (type === 'websearch') action = 'search'
  else return null // Prose, reasoning and telemetry are not tool progress.
  const status = String(item.status ?? '').replace(/[-_]/g, '').toLowerCase()
  return { id: item.id, action,
    status: ['inprogress', 'running', 'started', 'pending'].includes(status) ? 'running'
      : ['completed', 'complete', 'success', 'succeeded'].includes(status) ? 'completed'
        : ['failed', 'error'].includes(status) ? 'failed'
          : ['stopped', 'interrupted', 'cancelled', 'canceled'].includes(status) ? 'stopped' : 'unknown',
    paths: pathsFrom(type === 'filechange' ? item.changes : type === 'commandexecution' ? item.commandActions : args) }
}

/** Only changed operation records advance this clock; polling is not activity. */
export function groupMemberProgress(items: unknown[], previous?: GroupMemberProgressState, now = Date.now()): GroupMemberProgressState {
  const operations = [...new Map(items.flatMap((item) => {
    const operation = operationFrom(item)
    return operation ? [[operation.id, operation] as const] : []
  })).values()]
  const fingerprint = JSON.stringify(operations)
  const completed = operations.filter((operation) => operation.status === 'completed')
  const editedPaths = [...new Set(completed.filter((operation) => operation.action === 'edit').flatMap((operation) => operation.paths))]
  return {
    completed: completed.length,
    failed: operations.filter((operation) => operation.status === 'failed').length,
    editedFiles: editedPaths.length,
    editedPaths,
    latest: operations.at(-1) ?? null,
    running: [...operations].reverse().find((operation) => operation.status === 'running') ?? null,
    fingerprint,
    receivedAt: previous?.fingerprint === fingerprint ? previous.receivedAt : operations.length ? now : null,
  }
}
