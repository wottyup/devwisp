import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/collaborationRoundState.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { collaborationRoundState } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const task = () => ({ id: 'alpha', status: 'paused', workflowPhase: 'developing',
  members: { c: { name: 'Codex 1' } }, activeMemberThreads: {}, reason: '开发目录文件过多，请将群聊工作目录缩小到目标项目后重试。',
  run: { stage: 'developing', plan: { tasks: ['t1', 't2', 't3'].map((id) => ({ id, member: 'c', files: ['src/a.ts'] })) },
    jobs: {}, turns: {}, acceptance: { status: 'pending' } } })

test('zero dispatched tasks cannot appear as completed development awaiting summary', () => {
  for (const status of ['paused', 'failed']) {
    const group = { ...task(), status }
    const state = collaborationRoundState(group)
    assert.equal(state.title, '开发尚未启动')
    assert.equal(state.resumeLabel, '重试启动开发')
    assert.equal(state.canResume, true)
    assert.equal(state.merged, 0)
    assert.equal(state.unstarted.length, 3)
    assert.doesNotMatch(state.description, /执行阶段已结束|等待继续核验/)
    assert.match(group.reason, /文件过多/)
  }
})

test('partly merged and interrupted development resume remaining work before review', () => {
  const group = task()
  group.run.jobs.t1 = { status: 'merged' }
  group.run.jobs.t2 = { status: 'pending' }
  group.run.turns['job:t2'] = { status: 'completed' }
  const state = collaborationRoundState(group)
  assert.equal(state.title, '开发尚未完成')
  assert.equal(state.resumeLabel, '继续未完成开发')
  assert.equal(state.merged, 1)
  assert.equal(state.unstarted.length, 1)
  assert.equal(state.items.find((item) => item.id === 't2').label, '执行已暂停，待恢复')
})

test('running tasks, native stop confirmation and blockers retain precedence', () => {
  const group = task()
  assert.equal(collaborationRoundState({ ...group, status: 'running' }).canResume, false)
  assert.equal(collaborationRoundState({ ...group, activeMemberThreads: { c: 'thread' } }).kind, 'stopping')
  group.run.jobs.t1 = { status: 'blocked' }
  assert.equal(collaborationRoundState(group).resumeLabel, '重试未完成任务')
})
