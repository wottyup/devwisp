import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/collaborationRoundState.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { collaborationRoundState } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const base = { id: 'alpha', kind: 'group', status: 'paused', members: { c: { name: 'Codex 1' }, d: { name: 'DeepSeek 1' } }, activeMemberThreads: {}, events: [{ role: 'human', text: '开发' }] }
const sample = () => ({ ...base, workflowPhase: 'developing', run: { version: 2, stage: 'developing',
  plan: { tasks: Array.from({ length: 6 }, (_, index) => ({ id: 'r' + (index + 1), member: index % 2 ? 'd' : 'c', goal: '分工 ' + (index + 1) })) },
  jobs: { r1: { status: 'merged' }, r2: { status: 'merged' }, r3: { status: 'merged' }, r4: { status: 'merged' }, r6: { status: 'blocked' } },
  turns: { 'job:r6': { status: 'completed' } } } })

test('operations show execution and readonly verification instead of discussion', () => {
  for (const [stage, title] of [['executing', '正在执行操作'], ['verifying', '正在只读复核']]) {
    const state = collaborationRoundState({ ...base, status: 'running', workflowPhase: stage,
      run: { stage, operation: { status: 'running' } } })
    assert.equal(state.title, title); assert.equal(state.canResume, false)
  }
})

test('scheduled restarts cannot be replayed through the continue button', () => {
  const state = collaborationRoundState({ ...base, workflowPhase: 'executing',
    run: { stage: 'executing', operation: { status: 'scheduled' } } })
  assert.equal(state.kind, 'restarting'); assert.equal(state.canResume, false)
})

test('operation completion does not claim code-review completion', () => {
  const state = collaborationRoundState({ ...base, status: 'idle', run: null, lastRoundOutcome: 'executed',
    lastOperation: { status: 'succeeded', verification: 'unavailable' } })
  assert.equal(state.title, '本次操作已执行'); assert.equal(state.total, 0)
  assert.equal(state.canResume, false)
})

test('a blocked operation resumes its own stage even if prior code jobs are merged', () => {
  const state = collaborationRoundState({ ...sample(), workflowPhase: 'executing',
    run: { ...sample().run, stage: 'executing', operation: { status: 'blocked', summary: '缺少执行记录' } } })
  assert.equal(state.title, '操作尚未完成'); assert.equal(state.resumeLabel, '核对并继续操作')
  assert.equal(state.description, '缺少执行记录')
})

test('completed member replies do not mean all assignments are done', () => {
  const state = collaborationRoundState(sample())
  assert.equal(state.title, '任务尚未完成')
  assert.equal(state.canResume, true)
  assert.equal(state.resumeLabel, '重试未完成任务')
  assert.equal(state.merged, 4); assert.equal(state.total, 6)
  assert.deepEqual(state.blocked.map((item) => item.id), ['r6'])
  assert.deepEqual(state.unstarted.map((item) => item.id), ['r5'])
})

test('idle, completed and explicit empty rounds have no continuation control', () => {
  for (const status of ['idle', 'completed', 'paused', 'failed']) {
    const state = collaborationRoundState({ ...base, status, run: null })
    assert.equal(state.kind, 'ended')
    assert.equal(state.canResume, false)
  }
  assert.equal(collaborationRoundState({ ...base, status: 'idle', run: null, events: [] }).kind, 'new')
})

test('ongoing discussion, planning and summary never show a continue action', () => {
  for (const stage of ['discussion', 'planning', 'summarizing']) {
    const state = collaborationRoundState({ ...base, status: 'running', run: { stage } })
    assert.equal(state.kind, 'active'); assert.equal(state.canResume, false)
  }
  assert.equal(collaborationRoundState({ ...base, status: 'waiting', run: { stage: 'developing' } }).kind, 'waiting')
})

test('pending native stops retain stop controls and do not pretend the round ended', () => {
  const state = collaborationRoundState({ ...sample(), activeMemberThreads: { c: 'native-c' } })
  assert.equal(state.kind, 'stopping'); assert.equal(state.canResume, false)
})

test('all merged work with an unfinished summary only offers continuing the summary', () => {
  const task = sample(); for (const item of task.run.plan.tasks) task.run.jobs[item.id] = { status: 'merged' }
  for (const stage of ['developing', 'summarizing']) {
    const state = collaborationRoundState({ ...task, workflowPhase: stage, run: { ...task.run, stage } })
    assert.equal(state.merged, 6); assert.equal(state.resumeLabel, '继续汇总'); assert.equal(state.canResume, true)
  }
})

test('a completed follow-up discussion keeps the unfinished original plan visible', () => {
  const task = sample(); task.run.followup = { status: 'completed', decision: 'discuss' }
  const state = collaborationRoundState(task)
  assert.equal(state.kind, 'blocked'); assert.match(state.description, /补充讨论已结束，原任务仍暂停/)
  assert.equal(state.resumeLabel, '根据补充要求继续'); assert.equal(state.merged, 4)
})

test('older responses with missing run keep explicit pause recovery without claiming completion', () => {
  assert.equal(collaborationRoundState(base).canResume, true)
  assert.equal(collaborationRoundState(base).kind, 'paused')
  assert.equal(collaborationRoundState({ ...base, status: 'idle' }).kind, 'ended')
})

test('conflicts count as unresolved and previously dispatched work is not labeled unstarted', () => {
  const task = sample(); task.run.jobs.r6.status = 'conflicted';task.run.jobs.r5 = { status: 'pending' };task.run.turns['job:r5'] = { status: 'running' }
  const state = collaborationRoundState(task)
  assert.equal(state.blocked.length, 1);assert.equal(state.unstarted.length, 0)
  assert.equal(state.items.find((item) => item.id === 'r5').label, '执行已暂停，待恢复')
})

test('contradictory idle data cannot claim a completed round', () => {
  const state = collaborationRoundState({ ...sample(), status: 'idle' })
  assert.equal(state.kind, 'unknown');assert.equal(state.canResume, false)
})

test('verified development completion is explicit and has no continuation regardless of stale pause status', () => {
  for (const status of ['idle', 'completed', 'paused', 'failed']) {
    const state = collaborationRoundState({ ...base, status, run: null, lastRoundOutcome: 'completed', lastRoundTaskCount: 2, lastRoundCompletedTasks: 2 })
    assert.equal(state.title, '任务已完成'); assert.equal(state.outcome, 'completed'); assert.equal(state.canResume, false)
  }
})

test('discussion-only, stopped and invalid rounds do not claim successful development', () => {
  for (const [lastRoundOutcome, title] of [['discussed', '本轮讨论已结束'], ['failed', '本轮未完成'], ['stopped', '本轮已结束']]) {
    const state = collaborationRoundState({ ...base, status: 'idle', run: null, lastRoundOutcome })
    assert.equal(state.title, title); assert.equal(state.canResume, false)
  }
})

test('an old completed result cannot terminate a newer running or blocked round', () => {
  for (const status of ['running', 'paused', 'completed']) {
    const task = { ...sample(), status, lastRoundOutcome: 'completed' }
    const state = collaborationRoundState(task)
    assert.notEqual(state.title, '任务已完成'); assert.equal(state.outcome, undefined)
    if (status === 'paused') assert.equal(state.canResume, true)
    if (status === 'completed') assert.equal(state.kind, 'unknown')
  }
})

test('legacy completion requires the last current reply to be the actual saved final result', () => {
  const task = { ...base, status: 'idle', run: null, lastResult: 'verified result', events: [{ role: 'c', text: 'verified result' }] }
  assert.equal(collaborationRoundState(task).title, '任务已完成')
  task.events.push({ role: 'human', text: 'Only discuss this next question' }, { role: 'c', text: 'Needs clarification' })
  assert.notEqual(collaborationRoundState(task).title, '任务已完成')
})
