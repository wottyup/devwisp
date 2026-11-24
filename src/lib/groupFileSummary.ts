import type { FileChangeSummary } from '../components/CollaborationStatusBar'

export function groupRelativeFile(path: string, cwd: string): string | null {
  let relative = path.replace(/\\/g, '/')
  const base = cwd.replace(/\\/g, '/').replace(/\/$/, '')
  if (relative.startsWith('/') || /^[a-z]:\//i.test(relative)) {
    const insensitive = /^[a-z]:\//i.test(base)
    if (!(insensitive ? relative.toLowerCase().startsWith(base.toLowerCase() + '/') : relative.startsWith(base + '/'))) return null
    relative = relative.slice(base.length + 1)
  }
  const parts = relative.split('/').filter((part) => part && part !== '.')
  return parts.length && !parts.includes('..') ? parts.join('/') : null
}

/** Tool paths supplement file counts; only native diffs establish line totals. */
export function groupFileSummary(known: FileChangeSummary, pendingPaths: string[], mergedPaths: string[], workspaces?: {
  projectCwd: string; pendingCwds: ReadonlyMap<string, string>
}): FileChangeSummary | null {
  const files = new Map(known.files.map((file) => [file.path, file]))
  for (const path of [...pendingPaths, ...mergedPaths]) {
    if (!files.has(path)) files.set(path, { path, additions: 0, deletions: 0 })
  }
  const merged = new Set(mergedPaths)
  return files.size ? { ...known, files: [...files.values()].map((file) => workspaces ? {
    ...file, cwd: merged.has(file.path) ? workspaces.projectCwd : workspaces.pendingCwds.get(file.path) ?? file.cwd ?? workspaces.projectCwd,
  } : file), pendingLineStats: new Set(pendingPaths).size } : null
}
