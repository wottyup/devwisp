import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/localUsage.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { localUsageDayKey, localUsageQuery } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const query = (date, range = 'today') => new URLSearchParams(localUsageQuery({ range, engine: '', model: '', offset: 0 }, new Date(date)))
function inZone(zone, check) {
  const previous = process.env.TZ
  process.env.TZ = zone
  try { check() } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous }
}

test('today includes the local calendar day across all engines and conversations', () => inZone('Asia/Shanghai', () => {
  const params = query('2026-11-23T18:00:00Z')
  assert.equal(Number(params.get('since')), Date.parse('2026-11-23T16:00:00Z'))
  assert.equal(Number(params.get('until')), Date.parse('2026-11-23T18:00:00Z') + 1)
  assert.equal(params.get('offset_minutes'), '-480')
  for (const name of ['engine', 'model', 'thread_id']) assert.equal(params.has(name), false)
}))

test('daily cache identity changes at local midnight while all-time queries remain unbounded', () => inZone('America/Los_Angeles', () => {
  const before = new Date('2026-11-24T07:59:59.999Z'), after = new Date('2026-11-24T08:00:00Z')
  assert.equal(localUsageDayKey(before), localUsageDayKey(new Date('2026-11-23T08:00:00Z')))
  assert.notEqual(localUsageDayKey(before), localUsageDayKey(after))
  assert.equal(Number(query(after).get('since')), after.getTime())
  assert.equal(query(after, 'all').get('since'), '0')
  const key = localUsageDayKey(after)
  inZone('Asia/Shanghai', () => assert.notEqual(localUsageDayKey(after), key))
}))

test('today uses real local midnight on 23-hour and 25-hour daylight-saving days', () => inZone('America/Los_Angeles', () => {
  const spring = query('2026-03-08T20:00:00Z'), springNext = query('2026-03-09T20:00:00Z')
  assert.equal(Number(spring.get('since')), Date.parse('2026-03-08T08:00:00Z'))
  assert.equal(spring.get('offset_minutes'), '420')
  assert.equal(Number(springNext.get('since')) - Number(spring.get('since')), 23 * 3600000)
  const fall = query('2026-11-01T20:00:00Z'), fallNext = query('2026-11-02T20:00:00Z')
  assert.equal(Number(fall.get('since')), Date.parse('2026-11-01T07:00:00Z'))
  assert.equal(fall.get('offset_minutes'), '480')
  assert.equal(Number(fallNext.get('since')) - Number(fall.get('since')), 25 * 3600000)
}))
