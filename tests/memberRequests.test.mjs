import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/memberRequests.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { approvalThreadId, upsertApproval, resolveApproval, requestSource } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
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
  const source = requestSource('ordinary-chat', known, '/request')
  assert.equal(source.name, 'My chat')
  assert.equal(source.thread.cwd, '/project')
  const unknown = requestSource('claude:background', known, '/unknown')
  assert.equal(unknown.thread.engine, 'claude-code')
  assert.equal(unknown.thread.id, 'claude:background')
  assert.equal(unknown.thread.cwd, '/unknown')
  assert.equal(requestSource('deepseek:background', known).thread.engine, 'deepseek-harness')
  assert.equal(requestSource('antigravity:background', known).thread.engine, 'antigravity')
  assert.equal(requestSource(null, known).thread, null)
  assert.equal(requestSource('ordinary-chat', new Map([['ordinary-chat', { preview: 'x'.repeat(200) }]])).name.length, 70)
})

test('native request sources recognize all legacy thread aliases', () => {
  for (const key of ['threadId', 'thread_id', 'conversationId', 'conversation_id']) {
    assert.equal(approvalThreadId({ params: { [key]: 'native-chat' } }), 'native-chat')
  }
})
