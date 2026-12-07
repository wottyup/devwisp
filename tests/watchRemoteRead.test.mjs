import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { afterEach, beforeEach, test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/watchRemoteRead.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { watchRemoteRead } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'))
const originalWindow = globalThis.window, originalDocument = globalThis.document
let timers, nextId, windowEvents, documentEvents
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
function runTimer() {
  const [id, timer] = timers.entries().next().value
  timers.delete(id); timer.callback()
  return timer.delay
}
beforeEach(() => {
  timers = new Map(); nextId = 0
  windowEvents = new EventTarget(); documentEvents = new EventTarget()
  globalThis.window = Object.assign(windowEvents, {
    setTimeout(callback, delay) { const id = ++nextId; timers.set(id, { callback, delay }); return id },
    clearTimeout(id) { timers.delete(id) },
  })
  globalThis.document = Object.assign(documentEvents, { visibilityState: 'visible' })
})
afterEach(() => {
  if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow
  if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument
})

test('transient failures back off, successful recovery resets the cadence', async () => {
  let attempts = 0
  const values = [], failures = []
  const stop = watchRemoteRead(async () => { if (++attempts < 3) throw new Error('offline'); return 'ready' }, { onValue: value => values.push(value), onError: error => failures.push(error.message) })
  await flush(); assert.equal(runTimer(), 1000)
  await flush(); assert.equal(runTimer(), 2000)
  await flush(); assert.deepEqual(values, ['ready']); assert.deepEqual(failures, ['offline', 'offline'])
  assert.equal(runTimer(), 30000)
  await flush(); assert.deepEqual(values, ['ready', 'ready'])
  stop(); assert.equal(timers.size, 0)
})

test('focus bursts share one request and a config change discards its stale response', async () => {
  const pending = [], values = []
  const stop = watchRemoteRead(() => new Promise(resolve => pending.push(resolve)), { onValue: value => values.push(value), events: ['changed'] })
  for (let i = 0; i < 20; i++) window.dispatchEvent(new Event('focus'))
  assert.equal(pending.length, 1)
  window.dispatchEvent(new Event('changed')); pending[0]('old')
  await flush(); assert.equal(pending.length, 2); assert.deepEqual(values, [])
  pending[1]('new'); await flush(); assert.deepEqual(values, ['new'])
  stop()
})

test('hidden pages stop retrying and resume as soon as they become visible', async () => {
  let attempts = 0
  const stop = watchRemoteRead(async () => { attempts++; throw new Error('offline') }, { onValue() {} })
  await flush(); assert.equal(timers.size, 1)
  document.visibilityState = 'hidden'; document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('online')); assert.equal(timers.size, 0); assert.equal(attempts, 1)
  document.visibilityState = 'visible'; document.dispatchEvent(new Event('visibilitychange'))
  await flush(); assert.equal(attempts, 2)
  stop()
})

test('disposing ignores late failures and removes event listeners and retries', async () => {
  let reject, attempts = 0, callbacks = 0
  const stop = watchRemoteRead(() => { attempts++; return new Promise((_, fail) => { reject = fail }) }, { onValue() { callbacks++ }, onError() { callbacks++ } })
  stop(); reject(new Error('late'))
  await flush(); window.dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(attempts, 1); assert.equal(callbacks, 0); assert.equal(timers.size, 0)
})
