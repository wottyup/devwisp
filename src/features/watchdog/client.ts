import { RemoteApiError, request } from '../../lib/devwispClient'

export interface Target {
  key: string
  name: string
  level: 'observe'
  paused: boolean
  progressMinutes: number
  diagnoseMinutes: number
  waitMinutes: number
}

export interface Settings {
  instanceId: string | null
  paused: boolean
  until: number | null
  timezone: string
  briefingTime: string
  targets: Target[]
}

export interface Source {
  groupId?: string
  roundId?: string
  jobId?: string
  threadId?: string
  turnId?: string
  requestId?: string
  runId?: string
  cwd?: string
}

export interface WatchEvent {
  seq: number
  id: string
  target: string
  category: string
  status: string
  opened: number
  updated: number
  closed: number | null
  data: { title: string; source: Source; label?: string; phase?: string; resolution?: string; lastProgressAt?: number; gapStartedAt?: number; gapEndedAt?: number }
}

export interface EventPage { events: WatchEvent[]; before: number | null }
export interface CheckPage { checks: { seq: number; checked: number; mode: string; targets: number; error: string | null }[]; before: number | null }
export interface RunRecord { runId: string; name: string; cwd: string; state: string; exitCode: number | null; log: { text: string; nextCursor: number; hasMore: boolean } }
export interface Catalog { instanceId: string; supported: boolean; targets: { key: string; name: string; kind: string }[] }
export interface WatchStatus extends EventPage {
  revision: number
  settings: Settings
  lastCheckAt: number | null
  nextCheckAt: number | null
  lastSuccessAt: number | null
  stale: boolean
  attention: number
  error: string | null
  observations: { target: string; observedAt: number; lastSuccessAt?: number; summary?: string }[]
  briefings: { date: string; targets: number; attention: number; accepted: number; running: number; unknown: number; gaps: number; diagnoses: number; retries: number }[]
}

const base = '/api/v1/watchdog'
export const changed = 'devwisp:watchdog-changed'

async function watchdogRequest<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  try {
    return await request<T>(token, path, init, { networkRetries: 0, timeoutMs: init?.method ? 30_000 : 8000 })
  } catch (error) {
    if (error instanceof RemoteApiError && error.status === 404 && /^(?:not found|请求失败 \(404\))$/i.test(error.message.trim())) {
      throw new RemoteApiError('当前后端尚不支持 AI 值班，请更新并重启 DevWisp 后端后重试。', 404)
    }
    throw error
  }
}

export const api = {
  status: (token: string) => watchdogRequest<WatchStatus>(token, base),
  catalog: (token: string) => watchdogRequest<Catalog>(token, `${base}/catalog`),
  run: (token: string, runId: string, cursor = 0) => watchdogRequest<RunRecord>(token, `${base}/runs/${encodeURIComponent(runId)}?cursor=${cursor}`),
  events: (token: string, view: string, before?: number | null) => watchdogRequest<EventPage>(token, `${base}/events?view=${view}${before ? `&before=${before}` : ''}`),
  checks: (token: string, before?: number | null) => watchdogRequest<CheckPage>(token, `${base}/checks${before ? `?before=${before}` : ''}`),
  configure: async (token: string, settings: Settings, expectedRevision: number) => {
    const result = await watchdogRequest<WatchStatus>(token, `${base}/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings, expectedRevision }) })
    window.dispatchEvent(new Event(changed))
    return result
  },
}
