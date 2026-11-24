import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/memberRequests.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { approvalThreadId, upsertApproval, resolveApproval, groupRequestOwners, requestSource } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const approval = (requestId, threadId, method = 'item/commandExecution/requestApproval') => ({ requestId, method, params: { threadId, command: `command-${requestId}` } })

test('simultaneous member requests remain queued and resolve independently in either order', () => {
  let requests = upsertApproval([], approval(1, 'first-member'))
  requests = upsertApproval(requests, approval(2, 'second-member'))
  requests = upsertApproval(requests, approval(3, 'first-member'))
  assert.deepEqual(requests.map((request) => request.requestId), [1, 2, 3])
  requests = resolveApproval(requests, 2)
  assert.deepEqual(requests.map((request) => request.requestId), [1, 3])
})

test('a replay updates the existing request without moving or duplicating another member request', () => {
  const requests = [approval('a', 'first'), approval('b', 'second')]
  const updated = upsertApproval(requests, { ...requests[0], params: { threadId: 'first', command: 'updated command' } })
  assert.deepEqual(updated.map((request) => request.requestId), ['a', 'b'])
  assert.equal(updated[0].params.command, 'updated command')
  assert.equal(updated[1], requests[1])
})

test('numeric and string request IDs remain distinct and stale resolutions leave live requests alone', () => {
  const requests = [approval(1, 'numeric'), approval('1', 'string')]
  assert.equal(resolveApproval(requests, 1)[0].params.threadId, 'string')
  assert.deepEqual(resolveApproval(requests, 'expired'), requests)
})

test('global request sources cover ordinary chats and unknown metadata without dropping requests', () => {
  const known = new Map([['ordinary-chat', { id: 'ordinary-chat', name: 'My chat', engine: 'codex', cwd: '/project' }]])
  const source = requestSource('ordinary-chat', new Map(), known, '/request')
  assert.equal(source.groupName, null)
  assert.equal(source.name, 'My chat')
  assert.equal(source.thread.cwd, '/project')
  const unknown = requestSource('claude:background', new Map(), known, '/unknown')
  assert.equal(unknown.thread.engine, 'claude-code')
  assert.equal(unknown.thread.id, 'claude:background')
  assert.equal(unknown.thread.cwd, '/unknown')
  assert.equal(requestSource('deepseek:background', new Map(), known).thread.engine, 'deepseek-harness')
  assert.equal(requestSource(null, new Map(), known).thread, null)
  assert.equal(requestSource('ordinary-chat', new Map(), new Map([['ordinary-chat', { preview: 'x'.repeat(200) }]])).name.length, 70)
})

test('global sources recognize legacy thread aliases and prioritize group worker identity', () => {
  for (const key of ['threadId', 'thread_id', 'conversationId', 'conversation_id']) {
    assert.equal(approvalThreadId({ params: { [key]: 'worker' } }), 'worker')
  }
  const owners = new Map([['worker', { groupName: 'Team', name: 'Codex 2', threadId: 'worker', engine: 'codex', cwd: '/isolated' }]])
  const source = requestSource('worker', owners, new Map([['worker', { id: 'worker', name: 'native title', cwd: '/source' }]]))
  assert.equal(source.groupName, 'Team')
  assert.equal(source.name, 'Codex 2')
  assert.equal(source.thread.cwd, '/isolated')
})

test('group ownership covers original and isolated worker conversations with the correct member identity', () => {
  const tasks = [{ id: 'group-a', title: 'Project A', cwd: '/source/a', members: {
    m1: { engine: 'codex', threadId: 'original-a', name: 'Codex 2' },
    m2: { engine: 'claude-code', threadId: null, name: 'Claude 3' },
  }, workerMembers: {
    'round:t1': { engine: 'codex', role: 'm1', threadId: 'worker-a', cwd: '/isolated/a' },
  } }, { id: 'group-b', title: 'Project B', cwd: '/source/b', members: {
    m3: { engine: 'deepseek-harness', threadId: 'deepseek:b', name: 'DeepSeek 1' },
  } }]
  const owners = groupRequestOwners(tasks)
  assert.equal(owners.get('worker-a').groupId, 'group-a')
  assert.equal(owners.get('worker-a').name, 'Codex 2')
  assert.equal(owners.get('worker-a').cwd, '/isolated/a')
  assert.equal(owners.get('original-a').cwd, '/source/a')
  assert.equal(owners.get('deepseek:b').groupId, 'group-b')
  assert.equal(owners.has('unrelated-single'), false)
  assert.equal(owners.size, 3)
})
