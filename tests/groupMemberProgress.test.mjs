import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/groupMemberProgress.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { groupMemberProgress } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const tool = (id, name, status, path = 'src/a.ts') => ({ id, type: 'dynamicToolCall', tool: name, name, status, arguments: { paths: [{ path }] } })

test('DeepSeek reads and repeated successful edits expose real counts and the latest file', () => {
  const state = groupMemberProgress([tool('read', 'read', 'completed'), tool('edit1', 'edit', 'completed'), tool('edit2', 'edit', 'completed'), tool('current', 'edit', 'inProgress', 'src/当前.ts')], undefined, 1000)
  assert.equal(state.completed, 3)
  assert.equal(state.editedFiles, 1)
  assert.deepEqual(state.editedPaths, ['src/a.ts'])
  assert.equal(state.running.action, 'edit')
  assert.deepEqual(state.running.paths, ['src/当前.ts'])
  assert.equal(state.receivedAt, 1000)
})

test('Claude JSON arguments, commands and unsuccessful writes never fabricate edited files', () => {
  const failed = { ...tool('failed', 'Write', 'failed'), arguments: JSON.stringify({ file_path: 'src/fail.ts', content: 'private body' }) }
  const state = groupMemberProgress([failed, tool('ok', 'Edit', 'completed', 'src/good.ts'), tool('bash', 'Bash', 'inProgress')])
  assert.equal(state.failed, 1)
  assert.equal(state.editedFiles, 1)
  assert.equal(state.completed, 1)
  assert.equal(state.running.action, 'command')
  assert.doesNotMatch(state.fingerprint, /private body/)
})

test('Codex commands, reads, tests and multi-file patches use native records', () => {
  const state = groupMemberProgress([
    { id: 'read', type: 'commandExecution', status: 'completed', commandActions: [{ type: 'read', path: 'src/a.ts' }] },
    { id: 'patch', type: 'fileChange', status: 'completed', changes: [{ path: 'src/a.ts' }, { path: 'src/b.ts' }] },
    { id: 'test', type: 'commandExecution', status: 'inProgress', command: 'pnpm test -- --watch=false' },
  ])
  assert.equal(state.completed, 2)
  assert.equal(state.editedFiles, 2)
  assert.equal(state.running.action, 'test')
  assert.doesNotMatch(state.fingerprint, /watch/)
})

test('identical polls and token telemetry do not refresh the operation clock', () => {
  const items = [tool('edit', 'edit', 'completed')]
  const first = groupMemberProgress(items, undefined, 1000)
  const repeated = groupMemberProgress([...items, { id: 'usage', type: 'harnessTelemetry', context: { tokens: 500 } }, { id: 'reason', type: 'reasoning' }], first, 120_000)
  assert.equal(repeated.receivedAt, 1000)
  assert.equal(repeated.fingerprint, first.fingerprint)
  const changed = groupMemberProgress([...items, tool('new', 'read', 'completed')], repeated, 130_000)
  assert.equal(changed.receivedAt, 130_000)
  assert.equal(changed.completed, 2)
})

test('status transitions update activity age and an operation ID is counted once', () => {
  const running = tool('edit', 'edit', 'inProgress')
  const first = groupMemberProgress([running], undefined, 1000)
  const completed = { ...running, status: 'completed' }
  const next = groupMemberProgress([running, completed], first, 2000)
  assert.equal(next.running, null)
  assert.equal(next.completed, 1)
  assert.equal(next.editedFiles, 1)
  assert.equal(next.receivedAt, 2000)
})

test('empty turns, stopped tools, unknown statuses and planning preserve honest state', () => {
  assert.equal(groupMemberProgress([]).receivedAt, null)
  const state = groupMemberProgress([tool('plan', 'todo_write', 'completed'), tool('stop', 'write_file', 'canceled'), tool('unknown', 'read_file', 'unknown')])
  assert.equal(state.completed, 1)
  assert.equal(state.editedFiles, 0)
  assert.equal(state.running, null)
  assert.equal(state.latest.status, 'unknown')
})

test('native turn changes start independent summaries and Windows/CJK paths remain readable', () => {
  const path = 'C:\\项目\\very-long-directory\\文件.ts'
  const one = groupMemberProgress([tool('group-one:edit', 'apply_patch', 'completed', path)], undefined, 1000)
  const two = groupMemberProgress([tool('group-two:read', 'read_file', 'completed', 'other.ts')], undefined, 5000)
  assert.equal(one.editedFiles, 1)
  assert.deepEqual(one.latest.paths, [path])
  assert.equal(two.editedFiles, 0)
  assert.equal(two.receivedAt, 5000)
})
