export type MessageFileReference =
  | { type: 'text'; value: string }
  | { type: 'file'; value: string; path: string }

const standaloneExtensions = /\.(?:apk|aab|exe|msi|msix|appx|dmg|pkg|deb|rpm|appimage|zip|7z|rar|tar|gz|bz2|xz|zst|tgz|jar|war|whl|bin|iso|pdf|txt|md|csv|tsv|json|jsonl|yaml|yml|toml|xml|log|docx?|xlsx?|pptx?|odt|ods|png|jpe?g|gif|webp|svg|mp[34]|wav|ogg|flac|webm|mov)$/i
const markdownPattern = /!?\[([^\]\n]+)\]\((<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)/g
const directDownloadExtensions = /\.(?:apk|apks|xapk|aab|exe|msi|msix|msixbundle|appx|appxbundle|dmg|pkg|deb|rpm|appimage|zip|7z|rar|tar|gz|bz2|xz|zst|tgz|tbz2?|txz|tzst|jar|war|whl|cab)$/i

/** Only installers and archives get direct download controls in chat replies. */
export function isMessageFileDownload(path: string): boolean {
  return directDownloadExtensions.test(path)
}

function decodePath(value: string) {
  try { return decodeURIComponent(value) } catch { return value }
}

function localPath(value: string, explicit = false): string | null {
  let path = value.trim()
  if (!path || /[\x00-\x1f\x7f]/.test(path) || path.startsWith('#')) return null
  if (/^file:\/\//i.test(path)) {
    try {
      const url = new URL(path)
      if (url.hostname && url.hostname !== 'localhost') return null
      path = decodePath(url.pathname).replace(/^\/([a-z]:\/)/i, '$1')
    } catch { return null }
  } else if (/^sandbox:/i.test(path)) {
    path = decodePath(path.slice('sandbox:'.length))
  } else {
    if (/^[a-z][a-z\d+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) return null
    if (explicit) path = decodePath(path)
  }
  path = path.replace(/#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?$/i, '').replace(/:\d+(?::\d+)?$/, '')
  if (!path || /[\x00-\x1f\x7f<>]/.test(path) || /[\\/]$/.test(path)) return null
  if (/^[a-z][a-z\d+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) return null
  if (explicit) return path === '.' || path === '..' ? null : path
  const hasDirectory = /[\\/]/.test(path)
  const fileName = path.replace(/\\/g, '/').split('/').at(-1) ?? ''
  return (hasDirectory && /\.[a-z\d]{1,16}$/i.test(fileName) || standaloneExtensions.test(fileName)) ? path : null
}

/** Web links are split out first by messageInlineLinks; never treat their paths as local files. */
export function splitMessageFileReferences(value: string, literal = false): MessageFileReference[] {
  if (literal && !value.includes('\n') && /^(?:[a-z]:[\\/]|[\\/]|\.{1,2}[\\/]|[^\s]+[\\/])/i.test(value)) {
    const path = localPath(value)
    if (path) return [{ type: 'file', value, path }]
  }
  const parts: MessageFileReference[] = []
  const appendText = (text: string) => {
    if (!text) return
    const previous = parts.at(-1)
    if (previous?.type === 'text') previous.value += text
    else parts.push({ type: 'text', value: text })
  }
  const plain = (text: string) => {
    let cursor = 0
    for (const match of text.matchAll(/[^\s<>"'`，。！？；：、“”‘’（）【】]+/gu)) {
      const token = match[0].replace(/^[([{]+/, '').replace(/[)\]},.!?;:]+$/, '')
      const path = localPath(token)
      if (!path) continue
      const start = match.index! + match[0].indexOf(token)
      appendText(text.slice(cursor, start))
      parts.push({ type: 'file', value: token, path })
      cursor = start + token.length
    }
    appendText(text.slice(cursor))
  }
  let cursor = 0
  for (const match of value.matchAll(new RegExp(markdownPattern.source, markdownPattern.flags))) {
    plain(value.slice(cursor, match.index))
    const target = match[2].replace(/\s+["'][^\n]*["']$/, '').replace(/^<(.+)>$/, '$1').replace(/\\([() ])/g, '$1')
    const path = match[0].startsWith('!') ? null : localPath(target, true)
    if (path) parts.push({ type: 'file', value: match[1], path })
    else appendText(match[0])
    cursor = match.index! + match[0].length
  }
  plain(value.slice(cursor))
  return parts.length ? parts : [{ type: 'text', value }]
}

function normalizePath(value: string) {
  const path = value.replace(/\\/g, '/')
  const drive = /^[a-z]:\//i.exec(path)?.[0]
  const root = drive ?? (path.startsWith('//') ? '//' : path.startsWith('/') ? '/' : '')
  const parts: string[] = []
  for (const part of path.slice(root.length).split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (parts.length && parts.at(-1) !== '..') parts.pop()
      else if (!root) parts.push(part)
    } else parts.push(part)
  }
  return root + parts.join('/')
}

export function messageFileDownloadTarget(path: string, cwd?: string): { cwd?: string; path: string; name: string } | null {
  if (!path || /[\x00-\x1f\x7f]/.test(path)) return null
  const base = cwd ? normalizePath(cwd) : undefined
  const absolute = /^(?:[a-z]:[\\/]|[\\/])/i.test(path)
  const resolved = normalizePath(absolute || !base ? path : `${base}/${path}`)
  const name = resolved.split('/').at(-1)
  if (!name || name === '..' || name === '.' || /^[a-z]:$/i.test(name)) return null
  if (base) {
    const prefix = base.endsWith('/') ? base : `${base}/`
    const windows = /^[a-z]:\//i.test(base) || base.startsWith('//')
    if ((windows ? resolved.toLowerCase().startsWith(prefix.toLowerCase()) : resolved.startsWith(prefix))) {
      return { cwd: base, path: resolved.slice(prefix.length), name }
    }
  }
  if (/^(?:[a-z]:\/|\/)/i.test(resolved)) {
    const parent = resolved.slice(0, resolved.lastIndexOf('/') + 1)
    return { cwd: parent, path: name, name }
  }
  if (resolved.startsWith('../')) return null
  return { ...(base ? { cwd: base } : {}), path: resolved, name }
}
