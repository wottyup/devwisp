import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const compile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const dataModule = (source) => `data:text/javascript;base64,${Buffer.from(compile(source)).toString('base64')}`
const localModule = dataModule(await readFile(new URL('../src/lib/localUsage.ts', import.meta.url), 'utf8'))
const module = dataModule((await readFile(new URL('../src/lib/conversationUsage.ts', import.meta.url), 'utf8')).replace("from './localUsage'", `from '${localModule}'`))
const { collaborationUsageConversations, uniqueUsageConversations, sumUsageTotals, loadConversationUsage } = await import(module)

const source = (threadId, engine = 'codex') => ({ engine, threadId })
const counters = (input, output) => ({ inputTokens: input, outputTokens: output, totalTokens: input === null && output === null ? null : (input ?? 0) + (output ?? 0), cacheReadTokens: null, cacheWriteTokens: null, reasoningTokens: null })
function response(member, input = 10, output = 5, model = 'model', revision = 1) {
  const usage = counters(input, output)
  const row = { ...usage, turns: 1 }
  return { threadId: member.threadId, enabledAt: 100, revision,
    totals: { ...row, reportedTurns: usage.totalTokens === null ? 0 : 1, missingTurns: usage.totalTokens === null ? 1 : 0, partialTurns: input === null && output !== null || output === null && input !== null ? 1 : 0, activeTurns: 0 },
    models: [{ ...row, model }], engines: [{ ...row, engine: member.engine }], daily: [{ ...row, day: '2026-11-20' }],
    turns: [{ ...usage, engine: member.engine, threadId: member.threadId, turnId: 'turn', model, startedAt: 100 }], modelOptions: [model], offset: 0, limit: 50 }
}
const load = (members, reader, signal) => loadConversationUsage({ range: 'all', engine: '', model: '', offset: 0, threadId: 'collaboration:group', conversations: members }, reader, signal)

test('group membership includes native, departed and development sessions without counting an active session twice', () => {
  const members = collaborationUsageConversations({ members: { a: { ...source('a'), model: '' }, b: { ...source(null, 'claude-code'), model: '' } },
    departedMembers: { c: { ...source('c', 'deepseek-harness'), model: '' } }, workerMembers: { w: { ...source('worker'), model: '', role: 'a' } },
    activeMemberThreads: { a: 'worker', b: 'active-claude' } })
  assert.deepEqual(members, uniqueUsageConversations([source('a'), source('c', 'deepseek-harness'), source('worker'), source('active-claude', 'claude-code')]))
})

test('same native ID from separate engines remains separate; source ordering is stable', () => {
  const members = [source('same'), source('same', 'claude-code'), source('same')]
  assert.equal(uniqueUsageConversations(members).length, 2)
  assert.deepEqual(uniqueUsageConversations(members), uniqueUsageConversations(members.toReversed()))
})

test('mixed engines aggregate totals and complete model details once per native session', async () => {
  const a = source('a'), b = source('b', 'claude-code'), worker = source('worker')
  const data = new Map([['a', response(a, 10, 5, 'shared', 3)], ['b', response(b, 20, 6, 'claude', 4)], ['worker', response(worker, 30, 7, 'shared', 5)]])
  const calls = []
  const result = await load([a, b, worker, worker], async (member) => { calls.push(member.threadId); return data.get(member.threadId) })
  assert.equal(calls.length, 3)
  assert.equal(result.threadId, 'collaboration:group')
  assert.equal(result.totals.totalTokens, 78)
  assert.equal(result.totals.turns, 3)
  assert.equal(result.models.find((row) => row.model === 'shared').totalTokens, 52)
  assert.equal(result.models.find((row) => row.model === 'shared').turns, 2)
  assert.equal(result.daily[0].totalTokens, 78)
  assert.equal(result.engines.find((row) => row.engine === 'codex').totalTokens, 52)
  assert.equal(result.revision, 5)
  assert.equal(result.conversations.length, 3)
})

test('empty groups do not fall back to project totals or fabricate recorded usage', async () => {
  const result = await load([], async () => { assert.fail('Empty groups must not query the project') })
  assert.equal(result.totals.turns, 0)
  assert.equal(result.totals.totalTokens, null)
  assert.deepEqual(result.models, [])
  assert.deepEqual(result.conversations, [])
})

test('group snapshots retain the native latest turn and its server clock for speed updates', async () => {
  const members = [source('a'), source('b', 'claude-code')]
  const result = await load(members, async (member) => ({ ...response(member), measuredAt: 5000 }))
  assert.deepEqual(result.conversations.map(({ engine, threadId, measuredAt, turn }) => ({ engine, threadId, measuredAt, turnId: turn.turnId })),
    uniqueUsageConversations(members).map((member) => ({ ...member, measuredAt: 5000, turnId: 'turn' })))
})

test('unknown, partial and explicitly zero usage keep their distinct meanings', () => {
  const missing = response(source('missing'), null, null).totals
  const partial = response(source('partial'), 12, null).totals
  const zero = response(source('zero'), 0, 0).totals
  assert.equal(sumUsageTotals([missing]).totalTokens, null)
  assert.equal(sumUsageTotals([zero]).totalTokens, 0)
  const result = sumUsageTotals([missing, partial, zero])
  assert.equal(result.totalTokens, 12)
  assert.equal(result.outputTokens, 0)
  assert.equal(result.missingTurns, 1)
  assert.equal(result.partialTurns, 1)
  assert.equal(result.turns, 3)
})

test('a backend ignoring thread or engine filters cannot be displayed as group usage', async () => {
  const a = source('a')
  await assert.rejects(load([a], async () => ({ ...response(a), threadId: null })), /filtering is unavailable/)
  await assert.rejects(load([a], async () => response(source('a', 'claude-code'))), /filtering is unavailable/)
})

test('one failed member read rejects the aggregate instead of showing a misleading smaller total', async () => {
  await assert.rejects(load([source('a'), source('b')], async (member) => {
    if (member.threadId === 'b') throw new TypeError('Failed to fetch')
    return response(member)
  }), /Failed to fetch/)
})

test('group reads limit concurrency and stop dispatching after cancellation', async () => {
  const controller = new AbortController(), calls = [], pending = []
  const result = load(Array.from({ length: 12 }, (_, i) => source(String(i))), async (member) => {
    calls.push(member)
    await new Promise((resolve) => pending.push(resolve))
    return response(member)
  }, controller.signal)
  assert.equal(calls.length, 4)
  controller.abort()
  pending.forEach((resolve) => resolve())
  await assert.rejects(result, { name: 'AbortError' })
  assert.equal(calls.length, 4)
})

test('a failed batch does not dispatch the rest of a large group', async () => {
  const calls = []
  await assert.rejects(load(Array.from({ length: 12 }, (_, i) => source(String(i))), async (member) => {
    calls.push(member)
    throw new Error('Offline')
  }), /Offline/)
  assert.equal(calls.length, 4)
})
