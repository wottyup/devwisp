import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const compile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const moduleUrl = (source) => `data:text/javascript;base64,${Buffer.from(compile(source)).toString('base64')}`
const meterUrl = moduleUrl(await readFile(new URL('../../src/lib/usageSpeed.ts', import.meta.url), 'utf8'))
const pending = []
class WorkerFixture {
  counts = new Map()
  postMessage(data) {
    if (data.reset) { for (const key of this.counts.keys()) if (key.startsWith(`${data.id}:`)) this.counts.delete(key); return }
    const key = `${data.id}:${data.epoch}:${data.kind}:${data.itemId}`
    const count = (this.counts.get(key) ?? 0) + data.delta.length
    this.counts.set(key, count)
    pending.push(() => this.onmessage({ data: { updates: [{ ...data, count }] } }))
  }
  terminate() { pending.length = 0 }
}
globalThis.Worker = WorkerFixture
const source = (await readFile(new URL('../../src/lib/liveOutputSpeed.ts', import.meta.url), 'utf8'))
  .replace("from './usageSpeed'", `from '${meterUrl}'`)
  .replace("new URL('./outputSpeed.worker.ts', import.meta.url)", "'worker-fixture'")
const { watchOutputSpeed, observeOutputSpeed, readOutputSpeed, attachOutputSpeedSocket } = await import(moduleUrl(source))
const flush = () => { for (const task of pending.splice(0)) task() }
let sequence = 0
function setup(t, ids = ['thread']) {
  const token = `fixture-${++sequence}`, owner = Symbol(), other = Symbol()
  const sources = ids.map(threadId => ({ engine: 'codex', threadId }))
  const stop = watchOutputSpeed(token, sources)
  t.after(stop)
  const send = (method, extra = {}, at = 0, socket = owner, threadId = ids[0]) => observeOutputSpeed(token, socket, {
    type: 'notification', method, params: { threadId, turnId: 'turn', itemId: 'item', ...extra },
  }, at)
  const read = (at = 1000, members = sources) => readOutputSpeed(token, members, at)
  return { token, owner, other, send, read, sources }
}

test('a long thinking-only turn remains thinking without inventing a hidden speed', t => {
  const { send, read } = setup(t)
  send('turn/started')
  const speed = read(106000)
  assert.equal(speed.active, true)
  assert.equal(speed.thinking, 1)
  assert.equal(speed.unobserved, 1)
  assert.equal(speed.tokensPerSecond, null)
})

test('modern and legacy reasoning streams produce live speeds without body or final usage', t => {
  for (const method of ['item/reasoning/textDelta', 'item/reasoning/summaryTextDelta', 'reasoning/summaryTextDelta']) {
    const { send, read } = setup(t)
    send(method, { delta: 'live thought' })
    flush()
    assert.equal(read().tokensPerSecond, 12)
    assert.equal(read().thinking, 1)
    assert.equal(read().summaries, method.includes('summary') ? 1 : 0)
    assert.equal(read(5000).tokensPerSecond, 0)
    send(method, { delta: ' resumed' }, 5100)
    flush()
    assert.ok(read(5500).tokensPerSecond > 0)
  }
})

test('reasoning and summary overlap is not counted twice', t => {
  const { send, read } = setup(t)
  send('item/reasoning/summaryTextDelta', { delta: 'summary of thought' })
  send('item/reasoning/textDelta', { delta: 'thought' })
  flush()
  assert.equal(read().tokensPerSecond, 7)
  assert.equal(read().summaries, 0)
})

test('thinking to body to tools to another thought resets each measurement window', t => {
  const { send, read } = setup(t)
  send('item/reasoning/textDelta', { delta: 'old thought' })
  // Leave its worker result pending while the body arrives.
  send('item/agentMessage/delta', { delta: 'body' }, 1000)
  flush()
  assert.equal(read(2000).tokensPerSecond, 4)
  assert.equal(read(2000).responding, 1)
  send('item/started', { item: { id: 'tool-1', type: 'commandExecution' } }, 2100)
  send('item/started', { item: { id: 'tool-2', type: 'mcpToolCall' } }, 2200)
  assert.equal(read(2300).tools, 1)
  send('item/completed', { item: { id: 'tool-1', type: 'commandExecution' } }, 2400)
  assert.equal(read(2500).tools, 1)
  send('item/completed', { item: { id: 'tool-2', type: 'mcpToolCall' } }, 2600)
  assert.equal(read(2700).unobserved, 1)
  assert.equal(read(2700).thinking, 1)
  send('item/reasoning/textDelta', { delta: 'new thought' }, 3000)
  flush()
  assert.equal(read(4000).tokensPerSecond, 11)
})

test('background group subscriptions sum distinct native sources and deduplicate sockets', t => {
  const { send, read, other, sources } = setup(t, ['a', 'b'])
  send('usage/speed/delta', { kind: 'reasoning', delta: 'thinking' }, 0)
  send('item/reasoning/textDelta', { delta: 'thinking' }, 0, other)
  send('usage/speed/delta', { kind: 'body', delta: 'answer' }, 0, other, 'b')
  flush()
  assert.equal(read(1000, [...sources, sources[0]]).tokensPerSecond, 14)
  assert.equal(read().thinking, 1)
  assert.equal(read().responding, 1)
  send('usage/speed/phase', { phase: 'tools', status: 'started', itemId: 'tool' }, 1100)
  assert.equal(read(1200).tools, 1)
  send('usage/speed/phase', { phase: 'tools', status: 'completed', itemId: 'tool' }, 1300)
  assert.equal(read(1400).unobserved, 1)
})

test('completion clears immediately and late thought/phase events cannot reopen it', t => {
  const { send, read } = setup(t)
  send('item/reasoning/textDelta', { delta: 'queued thought' })
  send('turn/completed')
  flush()
  send('item/reasoning/textDelta', { delta: 'late thought' }, 100)
  send('item/started', { item: { id: 'late', type: 'reasoning' } }, 200)
  assert.equal(read().active, false)
  assert.equal(read().tokensPerSecond, 0)
  send('turn/started', { turnId: 'new' }, 2000)
  send('item/reasoning/textDelta', { turnId: 'new', delta: 'fresh' }, 2100)
  flush()
  assert.equal(read(3100).tokensPerSecond, 5)
})

test('historical snapshots and empty deltas cannot open a new measurement turn', t => {
  const { send, read } = setup(t)
  send('item/completed', { item: { id: 'thought', type: 'reasoning', text: 'snapshot' } })
  send('item/completed', { item: { id: 'answer', type: 'agentMessage', text: 'snapshot' } })
  send('item/reasoning/textDelta', { delta: '' })
  assert.equal(read().active, false)
  assert.equal(read().tokensPerSecond, 0)
})

test('a closed collection socket permits another paired socket to take over', t => {
  const { token, send, read, owner, other } = setup(t)
  const detach = attachOutputSpeedSocket(token, owner, () => {})
  send('item/reasoning/textDelta', { delta: 'old' })
  flush()
  detach()
  send('item/reasoning/textDelta', { delta: 'new' }, 2000, other)
  flush()
  assert.equal(read(3000).tokensPerSecond, 3)
})
