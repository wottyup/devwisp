export function workspaceAbsolutePath(cwd: string | undefined, path: string) {
  if (!cwd) return path
  const trimmed = cwd.replace(/[\\/]+$/, '')
  const separator = cwd.includes('\\') && !cwd.includes('/') ? '\\' : '/'
  const base = trimmed || (cwd.startsWith('\\') ? '\\' : '/')
  const rootedDrive = /^[a-z]:$/i.test(base) ? `${base}${separator}` : base
  if (!path) return cwd
  return `${rootedDrive}${rootedDrive.endsWith('/') || rootedDrive.endsWith('\\') ? '' : separator}${path}`
}

export function workspaceParentPath(path: string) {
  const drivePath = /^([a-z]:)[\\/]*(.*)$/i.exec(path)
  const separator = path.includes('\\') && !path.includes('/') ? '\\' : '/'
  if (drivePath) {
    const segments = drivePath[2].split(/[\\/]+/).filter(Boolean)
    if (segments.length === 0) return `${drivePath[1]}${separator}`
    segments.pop()
    return `${drivePath[1]}${separator}${segments.join(separator) || ''}`
  }
  const normalized = path.replace(/[\\/]+$/, '')
  if (!normalized) return path.startsWith('\\') ? '\\' : '/'
  const lastSeparator = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  if (lastSeparator < 0) return path
  if (lastSeparator === 0) return normalized[0]
  return normalized.slice(0, lastSeparator)
}

export function draftContainsWorkspacePath(draft: string, path: string) {
  if (!draft || !path) return false
  let index = draft.indexOf(path)
  while (index >= 0) {
    const previous = draft[index - 1]
    const next = draft[index + path.length]
    const startsAtBoundary = previous === undefined || /[\s"'`([{<]/.test(previous)
    const endsAtBoundary = next === undefined || /[\s"'`)\]}>]/.test(next)
    if (startsAtBoundary && endsAtBoundary) return true
    index = draft.indexOf(path, index + path.length)
  }
  return false
}

export function workspacePathsMissingFromDraft(draft: string, paths: string[]) {
  const seen = new Set<string>()
  return paths.filter((path) => {
    if (!path || seen.has(path) || draftContainsWorkspacePath(draft, path)) return false
    seen.add(path)
    return true
  })
}
