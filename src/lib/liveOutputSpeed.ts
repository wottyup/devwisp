import type { UsageConversation } from './localUsage'
import { RollingOutputSpeed } from './usageSpeed'

type Kind = 'body' | 'reasoning' | 'summary'
type Phase = 'thinking' | 'responding' | 'tools'
type Lane = { meter: RollingOutputSpeed; received: boolean }
type Stream = {
  id: number; epoch: number; turnId: string | null; owner: symbol | null; completed: Set<string>
  active: boolean; phase: Phase; lanes: Record<Kind, Lane>; tools: Set<string>
}
type Scope = { listeners: Map<symbol, string[]>; sockets: Map<symbol, (threads: string[]) => void>; streams: Map<string, Stream> }
const scopes = new Map<string, Scope>()
let worker: Worker | null = null
let workerFailed = false
let sequence = 0
const streamIds = new Map<number, Stream>()
const deltaKinds: Record<string, Kind> = {
  'item/agentMessage/delta': 'body', 'item/reasoning/textDelta': 'reasoning',
  'item/reasoning/summaryTextDelta': 'summary', 'reasoning/summaryTextDelta': 'summary',
}
const toolTypes = new Set(['commandexecution', 'filechange', 'mcptoolcall', 'dynamictoolcall', 'collabagenttoolcall', 'websearch'])
function lanes(): Record<Kind, Lane> {
  return { body: { meter: new RollingOutputSpeed(), received: false }, reasoning: { meter: new RollingOutputSpeed(), received: false }, summary: { meter: new RollingOutputSpeed(), received: false } }
}
function scopeFor(token: string) {
  let scope = scopes.get(token)
  if (!scope) { scope = { listeners: new Map(), sockets: new Map(), streams: new Map() }; scopes.set(token, scope) }
  return scope
}
function reset(stream: Stream, turnId: string | null = null) {
  if (stream.turnId && stream.turnId !== turnId) {
    stream.completed.add(stream.turnId)
    if (stream.completed.size > 64) stream.completed.delete(stream.completed.values().next().value!)
  }
  worker?.postMessage({ id: stream.id, reset: true })
  streamIds.delete(stream.id)
  stream.id = ++sequence
  stream.epoch = 0
  stream.turnId = turnId
  stream.owner = null
  stream.active = turnId !== null
  stream.phase = 'thinking'
  stream.lanes = lanes()
  stream.tools.clear()
  streamIds.set(stream.id, stream)
}
function setPhase(stream: Stream, phase: Phase) {
  if (stream.phase === phase) return
  // Each model segment has its own BPE context and rolling window. Delayed
  // worker updates from the previous segment must not change the new phase.
  worker?.postMessage({ id: stream.id, reset: true })
  stream.epoch += 1
  stream.lanes = lanes()
  stream.phase = phase
}
function refresh(scope: Scope) {
  const threads = [...new Set([...scope.listeners.values()].flat())].slice(0, 256)
  for (const [threadId, stream] of scope.streams) if (!threads.includes(threadId)) {
    reset(stream)
    streamIds.delete(stream.id)
    scope.streams.delete(threadId)
  }
  for (const send of scope.sockets.values()) send(threads)
}
function ensureWorker() {
  if (worker || workerFailed) return
  try {
    worker = new Worker(new URL('./outputSpeed.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      if (data.failed) { workerFailed = true; worker?.terminate(); worker = null; return }
      for (const update of data.updates ?? []) {
        const stream = streamIds.get(update.id)
        if (stream?.active && stream.epoch === update.epoch) {
          stream.lanes[update.kind as Kind]?.meter.observe(update.itemId, update.count, update.at)
        }
      }
    }
    worker.onerror = () => { workerFailed = true; worker?.terminate(); worker = null }
  } catch { workerFailed = true }
}

/** Reuse paired sockets, subscribing only to native conversations shown here. */
export function watchOutputSpeed(token: string, sources: UsageConversation[]) {
  const scope = scopeFor(token), listener = Symbol()
  scope.listeners.set(listener, sources.map((source) => source.threadId))
  refresh(scope)
  ensureWorker()
  return () => {
    scope.listeners.delete(listener)
    refresh(scope)
    if (!scope.listeners.size && !scope.sockets.size) scopes.delete(token)
    if (![...scopes.values()].some((entry) => entry.listeners.size)) { worker?.terminate(); worker = null; workerFailed = false }
  }
}

export function attachOutputSpeedSocket(token: string, id: symbol, send: (threads: string[]) => void) {
  const scope = scopeFor(token)
  scope.sockets.set(id, send)
  refresh(scope)
  return () => {
    scope.sockets.delete(id)
    for (const stream of scope.streams.values()) if (stream.owner === id) reset(stream, stream.turnId)
    if (!scope.listeners.size && !scope.sockets.size) scopes.delete(token)
  }
}

export function observeOutputSpeed(token: string, owner: symbol, event: { type: string; method?: string; params?: Record<string, unknown> }, now = performance.now()) {
  if (event.type !== 'notification') return
  const params = event.params ?? {}, turn = params.turn as Record<string, unknown> | undefined
  const threadId = params.threadId ?? turn?.threadId, turnId = params.turnId ?? turn?.id
  const method = event.method ?? ''
  const kind = method === 'usage/speed/delta' ? params.kind ?? 'body' : deltaKinds[method]
  const phaseEvent = ['item/started', 'item/completed', 'usage/speed/phase'].includes(method)
  if (!kind && !phaseEvent && !['turn/started', 'turn/completed'].includes(method)) return
  const item = params.item as Record<string, unknown> | undefined
  const itemType = typeof item?.type === 'string' ? item.type.replace(/[-_]/g, '').toLowerCase() : ''
  const phase = method === 'usage/speed/phase' ? params.phase : itemType === 'reasoning' ? 'thinking' : toolTypes.has(itemType) ? 'tools' : null
  const started = method === 'item/started' || params.status === 'started'
  const phaseItemId = item?.id ?? params.itemId
  if (phaseEvent && (!['thinking', 'tools'].includes(String(phase)) || typeof phaseItemId !== 'string' || phase === 'thinking' && !started)) return
  if (kind && (!['body', 'reasoning', 'summary'].includes(String(kind)) || typeof params.delta !== 'string' || !params.delta || typeof params.itemId !== 'string')) return
  const scope = scopes.get(token)
  if (!scope || typeof threadId !== 'string' || typeof turnId !== 'string'
    || ![...scope.listeners.values()].some((threads) => threads.includes(threadId))) return
  let stream = scope.streams.get(threadId)
  if (!stream) {
    stream = { id: ++sequence, epoch: 0, turnId: null, owner: null, completed: new Set(), active: false, phase: 'thinking', lanes: lanes(), tools: new Set() }
    scope.streams.set(threadId, stream)
    streamIds.set(stream.id, stream)
  }
  if (method === 'turn/completed') {
    if (params.stale === true) return
    stream.completed.add(turnId)
    if (stream.completed.size > 64) stream.completed.delete(stream.completed.values().next().value!)
    if (stream.turnId === turnId) reset(stream)
    return
  }
  if (stream.completed.has(turnId)) return
  if (method === 'turn/started') {
    if (stream.turnId !== turnId) reset(stream, turnId)
    return
  }
  if (stream.turnId !== turnId) reset(stream, turnId)
  // Pick one socket for deltas AND phase transitions; duplicate tool completions
  // arriving on another socket cannot reset an already-started reply window.
  if (stream.owner !== null && stream.owner !== owner) return
  if (phaseEvent) {
    const itemId = phaseItemId as string
    stream.owner = owner
    if (phase === 'tools') {
      if (started) { stream.tools.add(itemId); setPhase(stream, 'tools') }
      else if (stream.tools.delete(itemId) && !stream.tools.size && stream.phase === 'tools') setPhase(stream, 'thinking')
    } else if (started) setPhase(stream, 'thinking')
    return
  }
  if (!['body', 'reasoning', 'summary'].includes(String(kind)) || typeof params.delta !== 'string' || !params.delta
    || typeof params.itemId !== 'string') return
  stream.owner = owner
  const laneKind = kind as Kind
  setPhase(stream, laneKind === 'body' ? 'responding' : 'thinking')
  const lane = stream.lanes[laneKind]
  lane.received = true
  lane.meter.begin(now)
  ensureWorker()
  const itemId = JSON.stringify([params.itemId, params.summaryIndex ?? null, params.contentIndex ?? null])
  worker?.postMessage({ id: stream.id, epoch: stream.epoch, kind: laneKind, itemId, delta: params.delta, at: now })
}

export function readOutputSpeed(token: string, sources: UsageConversation[], now = performance.now()) {
  const scope = scopes.get(token)
  let total = 0, measured = 0, active = false, thinking = 0, responding = 0, tools = 0, summaries = 0, unobserved = 0
  for (const threadId of new Set(sources.map((source) => source.threadId))) {
    const stream = scope?.streams.get(threadId)
    if (!stream?.active) continue
    active = true
    if (stream.phase === 'tools') { tools += 1; continue }
    if (stream.phase === 'thinking') thinking += 1
    else responding += 1
    // Public summaries can overlap exposed reasoning; never add them together.
    const kind = stream.phase === 'responding' ? 'body' : stream.lanes.reasoning.received ? 'reasoning' : 'summary'
    const lane = stream.lanes[kind]
    if (!lane.received) { unobserved += 1; continue }
    if (kind === 'summary') summaries += 1
    const rate = lane.meter.rate(now)
    if (rate !== null) { total += rate; measured += 1 }
  }
  return { tokensPerSecond: workerFailed ? null : measured ? total : active ? null : 0, active, measured, failed: workerFailed,
    thinking, responding, tools, summaries, unobserved }
}
