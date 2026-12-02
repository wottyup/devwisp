import type { WebToolsCapabilities } from './devwispClient'

export interface WebToolsPolicy {
  search: boolean
  fetch: boolean
}

export const WEB_TOOLS_DEFAULT: WebToolsPolicy = { search: false, fetch: false }
const draftPoliciesKey = 'devwisp.web-tools-draft-policies'

export function isWebToolsPolicy(value: unknown): value is WebToolsPolicy {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return Object.keys(record).length === 2
    && (record.search === true || record.search === false)
    && (record.fetch === true || record.fetch === false)
}

export function sameWebToolsPolicy(a: WebToolsPolicy | undefined, b: WebToolsPolicy | undefined): boolean {
  if (!a || !b) return a === b
  return a.search === b.search && a.fetch === b.fetch
}

export type AcceptedWebToolsPolicy = WebToolsPolicy | 'unknown'
export interface TurnWebToolsState {
  latestTurnId: string | null
  hasTurns: boolean
  byTurn: Record<string, AcceptedWebToolsPolicy>
}

/** Only server history and lifecycle events may populate this display state. */
export function turnWebToolsFromHistory(value: unknown): TurnWebToolsState {
  const byTurn: Record<string, AcceptedWebToolsPolicy> = Object.create(null)
  let latestTurnId: string | null = null
  const turns = Array.isArray(value) ? value.slice(-256) : []
  for (const entry of turns) {
    latestTurnId = null
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const turn = entry as Record<string, unknown>
    if (typeof turn.id !== 'string' || !turn.id) continue
    latestTurnId = turn.id
    byTurn[turn.id] = isWebToolsPolicy(turn.webTools) ? { ...turn.webTools } : 'unknown'
  }
  return { latestTurnId, hasTurns: turns.length > 0, byTurn }
}

export function turnWebToolsFromEvent(previous: TurnWebToolsState | undefined, turnId: string,
  value: unknown, started: boolean): TurnWebToolsState {
  const byTurn = { ...previous?.byTurn, [turnId]: isWebToolsPolicy(value) ? { ...value } : 'unknown' as const }
  const ids = Object.keys(byTurn)
  if (ids.length > 256) delete byTurn[ids[0]]
  return { latestTurnId: started || !previous?.latestTurnId ? turnId : previous.latestTurnId, hasTurns: true, byTurn }
}

export function webToolsPolicyEnabled(policy: WebToolsPolicy | undefined): boolean {
  return Boolean(policy && (policy.search || policy.fetch))
}

export function readDraftWebToolsPolicies(): Record<string, WebToolsPolicy> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(draftPoliciesKey) ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter(([key, policy]) =>
      /^\d+:(codex|claude-code|deepseek-harness|antigravity)$/.test(key) && isWebToolsPolicy(policy),
    ).map(([key, policy]) => [key, { ...(policy as WebToolsPolicy) }]))
  } catch {
    return {}
  }
}

export function saveDraftWebToolsPolicies(value: Record<string, WebToolsPolicy>): void {
  try { sessionStorage.setItem(draftPoliciesKey, JSON.stringify(value)) } catch { /* Storage may be unavailable. */ }
}

export type WebToolsGateReason =
  | 'group'
  | 'codex'
  | 'harness-preset'
  | 'no-capabilities'
  | 'capabilities-failed'
  | 'engine-unsupported'

export interface WebToolsGate {
  searchEnabled: boolean
  fetchEnabled: boolean
  reason?: WebToolsGateReason
}

const HARNESS_UNAVAILABLE_PRESETS = new Set(['ptc', 'legacy'])

export function gateWebTools(opts: {
  engine: string
  harnessPreset?: string
  capabilities: WebToolsCapabilities | null
  capabilitiesError: boolean
}): WebToolsGate {
  const { engine, harnessPreset, capabilities, capabilitiesError } = opts
  if (engine === 'codex') return { searchEnabled: false, fetchEnabled: false, reason: 'codex' }
  if (engine === 'deepseek-harness' && harnessPreset && HARNESS_UNAVAILABLE_PRESETS.has(harnessPreset)) {
    return { searchEnabled: false, fetchEnabled: false, reason: 'harness-preset' }
  }
  if (!capabilities) {
    return { searchEnabled: false, fetchEnabled: false, reason: capabilitiesError ? 'capabilities-failed' : 'no-capabilities' }
  }
  const engineCaps = capabilities.engines?.[engine]
  if (!engineCaps) return { searchEnabled: false, fetchEnabled: false, reason: 'engine-unsupported' }
  return { searchEnabled: engineCaps.search === true, fetchEnabled: engineCaps.fetch === true }
}
