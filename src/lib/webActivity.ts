// Shared web-source model consumed by the four chat modes. The backend
// normalizes engine search/fetch activity into an optional `webActivity`
// field on tool items ({plan sections 10–11). The frontend only trusts that
// restricted field; it never re-parses raw tool output or Markdown links.

export interface WebSource {
  sourceId: string
  url: string
  origin: 'search' | 'fetch'
  title?: string
  siteName?: string
  snippet?: string
  publishedAt?: string
  fetchedUrl?: string
  fetchStatus?: number
  truncated?: boolean
}

export interface WebActivity {
  kind: 'search' | 'fetch'
  queries?: string[]
  requestedUrl?: string
  sources: WebSource[]
  error?: string
  truncated?: boolean
}

const MAX_SOURCES = 16

function cleanString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

// Read and validate the backend's restricted webActivity sources. Returns
// undefined when absent/empty so callers can omit the field entirely.
export function parseWebSources(raw: unknown): WebSource[] | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const activity = raw as Record<string, unknown>
  const list = activity.sources
  if (!Array.isArray(list)) return undefined
  const seen = new Set<string>()
  const out: WebSource[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const source = entry as Record<string, unknown>
    const sourceId = cleanString(source.sourceId)
    const url = cleanString(source.url)
    if (!sourceId || !url) continue
    if (!/^https?:\/\//i.test(url)) continue
    if (seen.has(sourceId)) continue
    seen.add(sourceId)
    const parsed: WebSource = { sourceId, url, origin: source.origin === 'fetch' ? 'fetch' : 'search' }
    const title = cleanString(source.title)
    if (title) parsed.title = title
    const siteName = cleanString(source.siteName)
    if (siteName) parsed.siteName = siteName
    const snippet = cleanString(source.snippet)
    if (snippet) parsed.snippet = snippet
    const publishedAt = cleanString(source.publishedAt)
    if (publishedAt) parsed.publishedAt = publishedAt
    const fetchedUrl = cleanString(source.fetchedUrl)
    if (fetchedUrl) parsed.fetchedUrl = fetchedUrl
    // fetchStatus carries the integer HTTP status (100–599). A three-digit
    // numeric string from tolerant backends is normalized to a number.
    const rawStatus = source.fetchStatus
    const fetchStatus = typeof rawStatus === 'number' ? rawStatus
      : typeof rawStatus === 'string' && /^\d{3}$/.test(rawStatus) ? Number(rawStatus) : NaN
    if (Number.isInteger(fetchStatus) && fetchStatus >= 100 && fetchStatus <= 599) parsed.fetchStatus = fetchStatus
    if (source.truncated === true) parsed.truncated = true
    out.push(parsed)
    if (out.length >= MAX_SOURCES) break
  }
  return out.length > 0 ? out : undefined
}

// Collapse the turn's operations into one stable, de-duplicated source list.
// The same native turn shows its sources once, regardless of how many search /
// fetch tools contributed them.
export function sourcesFromOperations(operations: ReadonlyArray<{ sources?: WebSource[] }>): WebSource[] {
  const seen = new Set<string>()
  const out: WebSource[] = []
  for (const operation of operations) {
    for (const source of operation.sources ?? []) {
      if (seen.has(source.sourceId)) continue
      seen.add(source.sourceId)
      out.push(source)
    }
  }
  return out
}
