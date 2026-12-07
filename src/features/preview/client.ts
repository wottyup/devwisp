export interface PreviewTarget { connectionId: string; revision: string; label?: string }
export interface PreviewSession {
  id: string
  connectionId: string
  targetRevision: string
  address: string
  resourcePath: string
  bridgeToken: string
  expiresAt: number
  capabilities: { http: boolean; websocket: boolean; elements: boolean; screenshot: boolean }
}
export interface PreviewClient {
  create(address: string, target: PreviewTarget, requestId: string): Promise<PreviewSession>
  status(identity: string): Promise<PreviewSession>
  revoke(identity: string): Promise<void>
  resourceUrl(session: PreviewSession): string
}
export class PreviewRequestError extends Error {
  constructor(readonly code: string, readonly status?: number) { super(code) }
}

export function previewTargetKey(target: PreviewTarget): string { return JSON.stringify([target.connectionId, target.revision]) }
export function previewRequestId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(value => value.toString(16).padStart(2, '0')).join('')
}

/** Capture the selected connection's endpoint and credential; never pass them to a frame. */
export function createPreviewClient({ endpoint, token, fetch: transport = globalThis.fetch }: { endpoint: string; token: string; fetch?: typeof fetch }): PreviewClient {
  const origin = new URL(endpoint)
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new PreviewRequestError('invalid-endpoint')
  const base = origin.origin + '/api/v1/preview'
  async function request<T>(path: string, method: string, body?: unknown): Promise<T> {
    let response: Response
    try {
      response = await transport(base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined, credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    } catch { throw new PreviewRequestError(method === 'POST' ? 'result-unconfirmed' : 'network-failed') }
    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      throw new PreviewRequestError(typeof error.code === 'string' ? error.code : response.status === 404 ? 'not-mounted' : response.status === 401 ? 'unauthorized' : 'request-failed', response.status)
    }
    if (response.status === 204) return undefined as T
    try { return await response.json() }
    catch { throw new PreviewRequestError(method === 'POST' ? 'result-unconfirmed' : 'network-failed') }
  }
  function resourceUrl(session: PreviewSession): string {
    const capability = session.resourcePath.match(/^\/api\/v1\/preview\/content\/([A-Za-z0-9_-]{32,})\//)?.[1]
    if (!capability) throw new PreviewRequestError('invalid-session')
    const url = new URL(session.resourcePath, origin)
    if (url.origin !== origin.origin || !url.pathname.startsWith('/api/v1/preview/content/' + capability + '/')) throw new PreviewRequestError('invalid-session')
    return url.href
  }
  function validate(session: PreviewSession, target?: PreviewTarget): PreviewSession {
    if (!session || typeof session.id !== 'string' || typeof session.bridgeToken !== 'string' || !session.bridgeToken || !Number.isFinite(session.expiresAt)
      || typeof session.address !== 'string' || typeof session.resourcePath !== 'string' || session.capabilities?.http !== true || typeof session.connectionId !== 'string' || typeof session.targetRevision !== 'string') throw new PreviewRequestError('invalid-session')
    resourceUrl(session)
    if (target && (session.connectionId !== target.connectionId || session.targetRevision !== target.revision)) throw new PreviewRequestError('target-changed')
    return session
  }
  return {
    async create(address, target, requestId) { return validate(await request<PreviewSession>('/sessions', 'POST', { address, requestId, connectionId: target.connectionId, targetRevision: target.revision }), target) },
    async status(identity) { return validate(await request<PreviewSession>('/sessions/' + encodeURIComponent(identity), 'GET')) },
    async revoke(identity) { await request('/sessions/' + encodeURIComponent(identity), 'DELETE') },
    resourceUrl,
  }
}

export interface PreviewMessage { channel: 'devwisp-preview'; sessionId: string; token: string; type: 'document-ready' | 'navigating' | 'error'; code?: string }
export function readPreviewMessage(event: MessageEvent, frame: Window | null, session: PreviewSession): PreviewMessage | null {
  const value = event.data
  if (!frame || event.source !== frame || event.origin !== 'null' || !value || typeof value !== 'object' || Array.isArray(value)
    || value.channel !== 'devwisp-preview' || value.sessionId !== session.id || value.token !== session.bridgeToken
    || !['document-ready', 'navigating', 'error'].includes(value.type) || value.code !== undefined && typeof value.code !== 'string') return null
  return value
}
