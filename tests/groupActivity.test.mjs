import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/groupActivity.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { groupActivitySources, groupMergedFiles } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const member = { name: 'Codex 1', engine: 'codex', threadId: 'original', cwd: '/original' }
const base = () => ({ id: 'group', status: 'running', cwd: '/source', members: { m: member }, events: [], activeMemberThreads: {}, run: { requestId: 'round', jobs: {}, turns: {} } })

test('native IDs deduplicate event/active refs and preserve worker cwd and original role', () => {
  const task = base()
  task.activeMemberThreads.m = 'worker'
  task.events = [{ id: 8, role: 'm', text: 'done', native: { threadId: 'worker', turnId: 'turn', cwd: '/worker', roundId: 'round' } }]
  task.run.turns['job:r1'] = { id: 'turn', role: 'm', status: 'running', member: { ...member, threadId: 'worker', groupCwd: '/worker' } }
  const sources = groupActivitySources(task)
  assert.equal(sources.length, 1)
  assert.equal(sources[0].threadId, 'worker'); assert.equal(sources[0].cwd, '/worker')
  assert.equal(sources[0].active, true); assert.equal(sources[0].current, true)
  assert.deepEqual(sources[0].eventIds, [8])
})

test('old group reports recover native refs but unpublished plans and unowned chats are excluded', () => {
  const task = base()
  task.events = [{ id: 1, role: 'm', text: 'verified' }]
  task.run.turns = { 'job:r1': { role: 'm', id: 'job', status: 'completed', text: 'verified\n<devwisp:task-complete/>', member },
    _plan: { role: 'm', id: 'planner', status: 'completed', text: 'private plan', member } }
  const sources = groupActivitySources(task)
  assert.equal(sources.length, 1); assert.deepEqual(sources[0].eventIds, [1]); assert.equal(sources[0].turnId, 'job')
  const other = base(); other.members.m.name = 'Same display name'
  assert.deepEqual(groupActivitySources(other), [])
})

test('operation result protocols do not prevent matching native operation reports', () => {
  const task = base()
  task.events = [{ id: 9, role: 'm', text: 'built and verified' }]
  task.run.turns['operation:op:1'] = { role: 'm', id: 'op-turn', status: 'completed', member,
    text: 'built and verified\n<devwisp:operation-result>{"status":"succeeded"}</devwisp:operation-result>' }
  assert.deepEqual(groupActivitySources(task).map((source) => source.eventIds), [[9]])
})

test('ended round IDs keep only current-round changes in the summary after a refresh', () => {
  const task = base(); task.run = null; task.lastRoundId = 'latest'
  task.events = ['old', 'latest'].map((roundId, i) => ({ id: i, role: 'm', text: 'report', native: { threadId: 'worker' + i, turnId: 'turn', cwd: '/work' + i, roundId } }))
  assert.deepEqual(groupActivitySources(task).filter((source) => source.current).map((source) => source.threadId), ['worker1'])
})

test('current merged paths exclude blocked/unmerged work and never borrow previous rounds', () => {
  const task = base(); task.lastRoundFiles = ['old.txt']
  task.run.jobs = { first: { status: 'merged', files: ['new.txt', 'new.txt'] }, blocked: { status: 'blocked', files: ['blocked.txt'] } }
  assert.deepEqual(groupMergedFiles(task), ['new.txt'])
  task.run.jobs = {}; assert.deepEqual(groupMergedFiles(task), [])
  task.run = null; assert.deepEqual(groupMergedFiles(task), ['old.txt'])
})

test('legacy file summaries use exact system merge events after the latest plan only', () => {
  const task = base(); task.run = null
  task.events = [{ role: 'system', text: 'Codex（old）已合入：old.txt' }, { role: 'system', text: '方案与分工\nnew round' },
    { role: 'm', text: 'Codex（a）已合入：untrusted.txt' }, { role: 'system', text: 'Codex（a）已合入：a.txt, b.txt' }]
  assert.deepEqual(groupMergedFiles(task), ['a.txt', 'b.txt'])
})

test('paused jobs retain native records while dispatching jobs never guess an older turn', () => {
  const task = base(); task.status = 'paused'
  task.run.turns['job:a'] = { role: 'm', id: 'stopped-turn', status: 'running', member }
  assert.equal(groupActivitySources(task)[0].active, false)
  assert.equal(groupActivitySources(task)[0].turnId, 'stopped-turn')
  task.activeMemberThreads.m = member.threadId
  task.run.turns['job:a'].id = null
  task.run.turns['job:a'].status = 'dispatching'
  assert.equal(groupActivitySources(task)[0].turnId, null)
})
