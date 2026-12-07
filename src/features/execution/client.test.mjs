import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

async function load(file) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
  const { outputText: idModule } = ts.transpileModule(await readFile(new URL('../../lib/createId.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
  const linked = outputText.replace('../../lib/createId', `data:text/javascript;base64,${Buffer.from(idModule).toString('base64')}`)
  return import(`data:text/javascript;base64,${Buffer.from(linked).toString('base64')}`)
}
const { executionRequestIdentity } = await load('./requestIdentity.ts')
const { createExecutionClient } = await load('./client.ts')
const target = { connectionId: 'local', machineId: 'machine', workspaceId: 'ws', cwd: '/tmp', targetVersion: '1', threadId: 'one', windowId: 'w' }

test('ambiguous requests survive remount, isolate targets, and are cleared only on receipt', () => {
  const entries = new Map()
  const storage = { getItem: k => entries.get(k) ?? null, setItem: (k, v) => entries.set(k, v), removeItem: k => entries.delete(k) }
  const first = executionRequestIdentity(target, 'build', false, storage)
  assert.equal(executionRequestIdentity(target, 'build', false, storage).requestId, first.requestId)
  assert.notEqual(executionRequestIdentity({ ...target, threadId: 'two' }, 'build', false, storage).requestId, first.requestId)
  assert.notEqual(executionRequestIdentity(target, 'build', true, storage).requestId, first.requestId)
  first.acknowledge()
  assert.notEqual(executionRequestIdentity(target, 'build', false, storage).requestId, first.requestId)
})

test('failure to save retry identity prevents submitting an untraceable write', () => {
  assert.throws(() => executionRequestIdentity(target, 'test', false, { getItem: () => null, setItem: () => { throw new Error('quota') } }), /quota/)
})

test('LAN crypto without randomUUID creates unique UUIDs and retains the persisted retry identity', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  const crypto = globalThis.crypto
  try {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { getRandomValues: crypto.getRandomValues.bind(crypto) } })
    const entries = new Map()
    const storage = { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) }
    const ids = new Set()
    for (let index = 0; index < 1000; index++) {
      const bound = { ...target, windowId: `window-${index}` }
      const identity = executionRequestIdentity(bound, 'build', false, storage)
      assert.match(identity.requestId, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
      assert.equal(executionRequestIdentity(bound, 'build', false, storage).requestId, identity.requestId)
      ids.add(identity.requestId)
    }
    assert.equal(ids.size, 1000)
  } finally { Object.defineProperty(globalThis, 'crypto', descriptor) }
})

test('client sends bound target, stable ID and explicit parallel flag; never retries writes', async () => {
  const original = globalThis.fetch
  const calls = []
  try {
    globalThis.fetch = async (url, options) => { calls.push({ url, options }); throw new TypeError('offline') }
    await assert.rejects(createExecutionClient('test-token').run(target, 'build', 'stable', true), e => e.code === 'network_unknown')
    assert.equal(calls.length, 1)
    assert.deepEqual(JSON.parse(calls[0].options.body), { target, actionId: 'build', requestId: 'stable', allowParallel: true })
    assert.equal(calls[0].options.headers.Authorization, 'Bearer test-token')
    globalThis.fetch = async () => new Response(JSON.stringify({ detail: { code: 'target_invalid', message: 'stale' } }), { status: 409 })
    await assert.rejects(createExecutionClient('test-token').runs(target), e => e.code === 'target_invalid' && e.status === 409)
  } finally { globalThis.fetch = original }
})
