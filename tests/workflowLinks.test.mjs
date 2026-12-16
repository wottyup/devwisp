import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/features/workgroups/workflowLinks.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { workflowLinks, workflowReviewInfo, workflowReviewJobs, taskReview } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const members = ['manager', 'worker-a', 'reviewer', 'worker-b', 'worker-c'].map((threadId, index) => ({
  threadId, name: `Codex ${index}`, engine: 'codex', cwd: '/workspace',
}))
const job = (id, stage, member, status, extra = {}) => ({ id, stage, member, status, attempt: 1, title: id, feedback: '', ...extra })
const plan = job('plan', 'plan', 1, 'done')
const work = (id, member, status = 'done', extra = {}) => job(id, 'work', member, status,
  { teamId: 'same-team', deliveryVersion: `version-${id}`, ...extra })
const ref = branch => ({ jobId: branch.id, member: branch.member, attempt: branch.attempt, version: branch.deliveryVersion })
const review = (id, branch, status, extra = {}) => job(id, 'branchReview', 3, status,
  { teamId: branch.teamId, parentReviewId: branch.id, deliveryRefs: [ref(branch)], ...extra })
const round = jobs => ({ id: 'round', workflowVersion: 3, status: 'active', members, leader: 1, jobs })
function links(run, placeholder = true) {
  const latest = new Map(run.jobs.filter(item => item.stage === 'work').map(item => [item.member, item]))
  const nodes = run.jobs.filter(item => !item.invalidated && !['superseded', 'stopped'].includes(item.status)
    && (item.stage !== 'work' || latest.get(item.member) === item)).map(job => ({ job, stage: job.stage }))
  if (placeholder && !nodes.some(node => node.stage === 'review')) nodes.push({ stage: 'review' })
  return workflowLinks(run, nodes)
}

test('only the group leader receives the current deliveries and returns the requested branch', () => {
  const a = work('a', 2), b = work('b', 4)
  const run = { ...round([plan, a, b]), workflowVersion: 4 }
  const final = job('final', 'review', 1, 'pending', { deliveryRefs: [ref(a), ref(b)] })
  const deliveries = () => links(run).filter(edge => edge.kind === 'delivery')
  assert.deepEqual(links(run).filter(edge => edge.kind === 'waiting').map(edge => edge.from), ['a', 'b'])
  run.jobs.push(review('invalid-stage', a, 'running'), { ...final, member: 3, id: 'invalid-member' })
  assert.deepEqual(workflowReviewJobs(run), [])
  assert.deepEqual(deliveries(), [])
  run.jobs.push(final)
  assert.deepEqual(workflowReviewJobs(run), [final])
  assert.deepEqual(deliveries().map(edge => edge.tone), ['idle', 'idle'])
  final.status = 'running'
  assert.deepEqual(deliveries().map(edge => edge.tone), ['live', 'live'])
  final.deliveryRefs[1].version = 'stale'
  assert(!deliveries().some(edge => edge.pulse))
  final.deliveryRefs[1] = ref(b)
  Object.assign(final, { status: 'done', verdict: 'rework' })
  const retry = work('retry', 2, 'running', { attempt: 2, parentReviewId: final.id, feedback: '补齐 A' })
  run.jobs.push(retry)
  assert.deepEqual(links(run).filter(edge => edge.tone === 'rework').map(edge => edge.to), ['retry'])
  assert.equal(taskReview(run, { ...b, reviewId: final.id }, final), undefined)
  retry.status = 'done'
  const accepted = { ...final, id: 'accepted', verdict: 'accept', deliveryRefs: [ref(retry), ref(b)] }
  run.jobs.push(accepted)
  assert.equal(links(run).some(edge => edge.tone === 'rework'), false)
  assert.equal(taskReview(run, { ...b, reviewId: accepted.id }, accepted), accepted)
  assert.equal(taskReview(run, { ...a, reviewId: accepted.id }, accepted), undefined)
})

test('a rejected branch does not connect its same-team sibling or recolor original planning', () => {
  const a = work('a', 2), b = work('b', 4, 'running'), c = work('c', 5)
  const rejectA = review('reject-a', a, 'done', { verdict: 'rework' })
  const rejectC = review('reject-c', c, 'done', { verdict: 'rework' })
  const retryA = work('retry-a', 2, 'running', { attempt: 2, feedback: '修复 A', parentReviewId: rejectA.id })
  const retryC = work('retry-c', 5, 'running', { attempt: 2, feedback: '修复 C', parentReviewId: rejectC.id })
  const result = links(round([plan, a, b, c, rejectA, rejectC, retryA, retryC]))
  assert.deepEqual(result.filter(edge => edge.kind === 'rework').map(edge => [edge.from, edge.to]), [
    ['reject-a', 'retry-a'], ['reject-c', 'retry-c'],
  ])
  assert(result.filter(edge => edge.from === plan.id).every(edge => edge.tone === 'delivered' && !edge.pulse))
  assert.equal(result.some(edge => edge.from === 'b' && edge.to === 'reject-a'), false)
  assert.equal(result.some(edge => edge.from === 'b' && edge.tone === 'rework'), false)
  assert.equal(result.some(edge => edge.to === 'review:pending' && (edge.tone !== 'idle' || edge.pulse)), false)
})

test('deliveries connect by their exact job, member, attempt and version', () => {
  const a = work('a', 2), b = work('b', 4)
  const target = review('review-a', a, 'running')
  let result = links(round([plan, a, b, target]))
  assert.deepEqual(result.filter(edge => edge.kind === 'delivery').map(edge => [edge.from, edge.to]), [['a', 'review-a']])
  for (const mismatch of [{ jobId: 'missing' }, { member: 4 }, { attempt: 2 }, { version: 'stale' }]) {
    result = links(round([plan, a, b, { ...target, deliveryRefs: [{ ...ref(a), ...mismatch }] }]))
    assert.equal(result.some(edge => edge.kind === 'delivery'), false)
  }
})

test('pending reviews and an absent final review remain idle without a light pulse', () => {
  const a = work('a', 2)
  const target = review('review-a', a, 'pending', { startedAt: '2026-12-14T00:00:00Z', turnId: 'previous-attempt' })
  const result = links(round([plan, a, target]))
  assert.deepEqual(result.find(edge => edge.to === target.id), {
    from: a.id, to: target.id, kind: 'delivery', tone: 'idle', pulse: false,
  })
  assert(result.filter(edge => edge.to === 'review:pending').every(edge => edge.tone === 'idle' && !edge.pulse))
})

test('actual review dispatch lights only its bound input and respects paused or blocked rounds', () => {
  const a = work('a', 2), target = review('review-a', a, 'running')
  const run = round([plan, a, target])
  assert.equal(links(run).find(edge => edge.to === target.id).pulse, true)
  assert.equal(links({ ...run, paused: true }).some(edge => edge.pulse), false)
  assert.equal(links({ ...run, status: 'blocked' }).some(edge => edge.pulse), false)
})

test('only explicit rework children receive a return; a verdict alone creates none', () => {
  const a = work('a', 2), reject = review('reject', a, 'done', { verdict: 'rework' })
  const unrelated = work('b', 4, 'running', { attempt: 2, parentReviewId: reject.id, feedback: 'unrelated' })
  assert.equal(links(round([plan, a, reject, unrelated])).some(edge => edge.kind === 'rework'), false)
  const retry = work('retry', 2, 'blocked', { attempt: 2, parentReviewId: reject.id, feedback: 'fix' })
  const result = links(round([plan, a, reject, retry]))
  assert.equal(result.filter(edge => edge.kind === 'rework').length, 1)
  assert.equal(result.find(edge => edge.kind === 'rework').pulse, false)
})

test('a newly submitted review retires the previous return animation and edge', () => {
  const a = work('a', 2), reject = review('reject', a, 'done', { verdict: 'rework' })
  const retry = work('retry', 2, 'done', { attempt: 2, parentReviewId: reject.id, feedback: 'fix' })
  const next = review('review-retry', retry, 'running')
  const result = links(round([plan, a, reject, retry, next]))
  assert.equal(result.some(edge => edge.kind === 'rework'), false)
  assert.equal(result.find(edge => edge.to === next.id).tone, 'live')
  assert.equal(result.some(edge => edge.from === reject.id && edge.to === 'review:pending'), false)
  assert.deepEqual(workflowReviewJobs(round([plan, a, reject, retry, next])).map(job => job.id), [next.id])
  assert.deepEqual(workflowReviewJobs(round([plan, a, reject, retry])).map(job => job.id), [reject.id])
})

test('higher review links require accepted inputs and an actual dispatched target', () => {
  const a = work('a', 2), b = work('b', 4)
  const ra = review('ra', a, 'done', { verdict: 'accept' }), rb = review('rb', b, 'done', { verdict: 'accept' })
  const requirement = job('requirement', 'requirementReview', 3, 'done', { verdict: 'accept', deliveryRefs: [ref(a), ref(b)] })
  const final = job('final', 'review', 1, 'pending', { deliveryRefs: requirement.deliveryRefs })
  const run = round([plan, a, b, ra, rb, requirement, final])
  let result = links(run)
  assert.deepEqual(result.filter(edge => edge.to === final.id).map(edge => [edge.from, edge.tone, edge.pulse]), [['requirement', 'idle', false]])
  assert.equal(result.filter(edge => edge.to === requirement.id).length, 2)
  final.status = 'running'
  result = links(run)
  assert.equal(result.find(edge => edge.to === final.id).tone, 'live')
  requirement.verdict = 'rework'
  assert.equal(links(run).find(edge => edge.to === final.id).tone, 'idle')
})

test('same-thread aliases are self-checks and cannot activate an independent review path', () => {
  const a = work('a', 2)
  const target = review('self', a, 'done', { verdict: 'accept' })
  const run = { ...round([plan, a, target]), members: members.map((member, index) => index === 2 ? { ...member, threadId: members[1].threadId } : member) }
  assert.equal(workflowReviewInfo(run, target).independent, false)
  assert.deepEqual(workflowReviewInfo(run, target).members.map(member => member.name), [members[1].name])
  assert.equal(links(run).find(edge => edge.to === target.id).tone, 'idle')
  assert.equal(links(run).some(edge => edge.to === 'review:pending'), false)
})

test('explicit reuse is a completed link with no fake dispatch pulse', () => {
  const a = work('a', 2), source = review('source', a, 'done', { verdict: 'accept' })
  const target = job('requirement', 'requirementReview', 3, 'done', {
    deliveryRefs: [ref(a)], reusedFrom: [source.id], verdict: 'accept',
  })
  const edge = links(round([plan, a, source, target])).find(edge => edge.to === target.id)
  assert.equal(edge.kind, 'reuse')
  assert.equal(edge.tone, 'delivered')
  assert.equal(edge.pulse, false)
})

test('a final rejection returns to its requirement owner without a forward activation loop', () => {
  const a = work('a', 2), branch = review('branch', a, 'done', { verdict: 'accept' })
  const final = job('final', 'review', 1, 'done', { deliveryRefs: [ref(a)], verdict: 'rework' })
  const returned = job('returned', 'requirementReview', 3, 'running', { deliveryRefs: [ref(a)], parentReviewId: final.id })
  const result = links(round([plan, a, branch, final, returned]))
  assert.equal(result.some(edge => edge.from === returned.id && edge.to === final.id), false)
  assert.deepEqual(result.find(edge => edge.kind === 'rework'), {
    from: 'final', to: 'returned', kind: 'rework', tone: 'rework', pulse: true,
  })
})
