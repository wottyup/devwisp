import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test, beforeEach } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/approvalTypeMemory.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const memory = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const command = memory.codexApprovalType({ method: 'item/commandExecution/requestApproval' })
const fileChange = memory.codexApprovalType({ method: 'item/fileChange/requestApproval' })
let stored

beforeEach(() => {
  stored = new Map()
  globalThis.window = new EventTarget()
  window.localStorage = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
    removeItem: (key) => stored.delete(key),
  }
  memory.pruneApprovalAttempts(new Set())
})

test('operation types cover modern and legacy approvals without including questions or unknown requests', () => {
  assert.deepEqual(memory.codexApprovalType({ method: 'execCommandApproval' }), command)
  assert.deepEqual(memory.codexApprovalType({ method: 'applyPatchApproval' }), fileChange)
  assert.notEqual(command.id, fileChange.id)
  for (const method of ['item/tool/requestUserInput', 'mcpServer/elicitation/request', 'unknown']) {
    assert.equal(memory.codexApprovalType({ method }), null)
  }
})

test('permission types share the exact tool across chats but stay separate across engines and tools', () => {
  const read = memory.permissionApprovalType({ threadId: 'claude:first', toolName: 'Read' })
  assert.deepEqual(read, memory.permissionApprovalType({ threadId: 'claude:other', toolName: 'Read' }))
  assert.notEqual(read.id, memory.permissionApprovalType({ threadId: 'deepseek:first', toolName: 'Read' }).id)
  assert.notEqual(read.id, memory.permissionApprovalType({ threadId: 'claude:first', toolName: 'Write' }).id)
  for (const toolName of ['', ' Read', 'Read\nWrite']) assert.equal(memory.permissionApprovalType({ threadId: 'claude:first', toolName }), null)
  for (const toolName of ['AskUserQuestion', 'ExitPlanMode', 'functions/ask_user_question', 'functions/exit_plan_mode']) {
    assert.equal(memory.permissionApprovalType({ threadId: 'claude:first', toolName }), null)
  }
  assert.equal(memory.permissionApprovalType({ threadId: 'unknown', toolName: 'Read' }), null)
})

test('remembered choices survive reloading, publish updates, and can be revoked independently', () => {
  let updates = 0
  const unsubscribe = memory.subscribeApprovalTypes(() => updates++)
  memory.rememberApprovalType(command)
  memory.rememberApprovalType(command)
  memory.rememberApprovalType(fileChange)
  const read = memory.permissionApprovalType({ threadId: 'claude:member', toolName: 'Read' })
  memory.rememberApprovalType(read)
  assert.deepEqual(memory.parseApprovalTypeGrants(stored.get(memory.approvalTypeStorageKey)).map((grant) => grant.id), [command.id, fileChange.id, read.id])
  memory.revokeApprovalType(command.id)
  assert.deepEqual(memory.parseApprovalTypeGrants(memory.approvalTypeSnapshot()).map((grant) => grant.id), [fileChange.id, read.id])
  assert.equal(updates, 4)
  unsubscribe()
})

test('Antigravity grants persist independently and never auto-answer user questions', () => {
  const permissions = ['antigravity:first', 'antigravity:second', 'claude:first', 'deepseek:first']
    .map((threadId) => ({ threadId, permissionId: 'read', toolName: 'read' }))
  const type = memory.permissionApprovalType(permissions[0])
  assert.equal(type.label, 'Antigravity · read')
  memory.rememberApprovalType(type)
  const grants = memory.parseApprovalTypeGrants(memory.approvalTypeSnapshot())
  assert.deepEqual(grants.map((grant) => grant.id), ['antigravity:tool:read'])
  assert.deepEqual([...memory.automaticApprovalKeys([], permissions, grants)],
    permissions.slice(0, 2).map(memory.permissionApprovalAttemptKey))
  for (const toolName of ['ask_user_question', 'devwisp_interactions/ask_user_question', 'request_user_input']) {
    assert.equal(memory.permissionApprovalType({ threadId: 'antigravity:first', toolName }), null)
  }
  memory.revokeApprovalType(type.id)
  assert.deepEqual([...memory.automaticApprovalKeys([], permissions,
    memory.parseApprovalTypeGrants(memory.approvalTypeSnapshot()))], [])
})

test('unrecognized/corrupt grants do not authorize anything and storage failures are observable', () => {
  for (const raw of ['invalid', '{}', '[{"id":"codex:all","createdAt":"today"}]']) assert.deepEqual(memory.parseApprovalTypeGrants(raw), [])
  assert.throws(() => memory.rememberApprovalType({ id: 'codex:all', label: 'all' }))
  window.localStorage.setItem = () => { throw new Error('blocked storage') }
  assert.throws(() => memory.rememberApprovalType(command), /blocked storage/)
  assert.deepEqual(memory.parseApprovalTypeGrants(memory.approvalTypeSnapshot()), [])
})

test('response attempts preserve ID types and avoid repeats while an acknowledgement is pending', () => {
  const numeric = memory.codexApprovalAttemptKey({ requestId: 1 })
  const text = memory.codexApprovalAttemptKey({ requestId: '1' })
  assert.notEqual(numeric, text)
  assert.equal(memory.claimAutomaticApproval(numeric), true)
  assert.equal(memory.claimAutomaticApproval(numeric), false)
  assert.equal(memory.claimAutomaticApproval(text), true)
  memory.markApprovalAttempt('manual')
  assert.equal(memory.claimAutomaticApproval('manual'), false)
  memory.pruneApprovalAttempts(new Set())
  // A different page's in-flight claim is still respected during replay.
  assert.equal(memory.claimAutomaticApproval(numeric), false)
  assert.notEqual(memory.permissionApprovalAttemptKey({ threadId: 'claude:a', permissionId: 'same' }), memory.permissionApprovalAttemptKey({ threadId: 'claude:b', permissionId: 'same' }))
})

test('automatic dialog candidates span group and individual chats without hiding other operations or questions', () => {
  const approvals = [
    { requestId: 1, method: 'execCommandApproval', params: { threadId: 'group-worker' } },
    { requestId: '1', method: 'item/commandExecution/requestApproval', params: { threadId: 'individual' } },
    { requestId: 2, method: 'applyPatchApproval', params: {} },
    { requestId: 3, method: 'item/tool/requestUserInput', params: {} },
  ]
  const permissions = [
    { threadId: 'claude:group', permissionId: 'read', toolName: 'Read' },
    { threadId: 'claude:individual', permissionId: 'read', toolName: 'Read' },
    { threadId: 'deepseek:group', permissionId: 'read', toolName: 'Read' },
    { threadId: 'claude:group', permissionId: 'write', toolName: 'Write' },
    { threadId: 'claude:group', permissionId: 'question', toolName: 'AskUserQuestion' },
  ]
  memory.rememberApprovalType(command)
  memory.rememberApprovalType(memory.permissionApprovalType(permissions[0]))
  const grants = memory.parseApprovalTypeGrants(memory.approvalTypeSnapshot())
  assert.deepEqual([...memory.automaticApprovalKeys(approvals, permissions, grants)], [
    ...approvals.slice(0, 2).map(memory.codexApprovalAttemptKey),
    ...permissions.slice(0, 2).map(memory.permissionApprovalAttemptKey),
  ])
  // Revoking a grant makes the same pending requests manual again.
  memory.revokeApprovalType(command.id)
  const remaining = memory.parseApprovalTypeGrants(memory.approvalTypeSnapshot())
  assert.deepEqual([...memory.automaticApprovalKeys(approvals, permissions, remaining)], permissions.slice(0, 2).map(memory.permissionApprovalAttemptKey))
  assert.deepEqual([...memory.automaticApprovalKeys(approvals, permissions, [])], [])
})
