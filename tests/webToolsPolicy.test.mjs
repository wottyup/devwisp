import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/webToolsPolicy.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText

const { isWebToolsPolicy, WEB_TOOLS_DEFAULT, webToolsPolicyEnabled, gateWebTools, sameWebToolsPolicy,
  turnWebToolsFromHistory, turnWebToolsFromEvent, readDraftWebToolsPolicies, saveDraftWebToolsPolicies } =
  await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)

const caps = {
  engines: {
    codex: { search: false, fetch: false },
    'claude-code': { search: true, fetch: true },
    'deepseek-harness': { search: true, fetch: true },
    antigravity: { search: false, fetch: false },
  },
  group: { search: false, fetch: false },
}

test('default is all-off and strictly two booleans', () => {
  assert.deepEqual(WEB_TOOLS_DEFAULT, { search: false, fetch: false })
  assert.equal(webToolsPolicyEnabled(WEB_TOOLS_DEFAULT), false)
  assert.equal(webToolsPolicyEnabled({ search: false, fetch: true }), true)
  assert.equal(webToolsPolicyEnabled({ search: true, fetch: false }), true)
  assert.equal(webToolsPolicyEnabled(undefined), false)
})

test('isWebToolsPolicy rejects everything except exact two booleans', () => {
  assert.equal(isWebToolsPolicy({ search: false, fetch: false }), true)
  assert.equal(isWebToolsPolicy({ search: true, fetch: false }), true)
  assert.equal(isWebToolsPolicy({ search: false, fetch: true }), true)
  assert.equal(isWebToolsPolicy({ search: true, fetch: true }), true)
  assert.equal(isWebToolsPolicy({ search: 1, fetch: false }), false)
  assert.equal(isWebToolsPolicy({ search: false }), false)
  assert.equal(isWebToolsPolicy({ search: false, fetch: false, extra: true }), false)
  assert.equal(isWebToolsPolicy(null), false)
  assert.equal(isWebToolsPolicy(undefined), false)
  assert.equal(isWebToolsPolicy('search'), false)
  assert.equal(isWebToolsPolicy([]), false)
})

test('Codex follows the server capability matrix, including older servers', () => {
  const gate = gateWebTools({ engine: 'codex', capabilities: caps, capabilitiesError: false })
  assert.deepEqual(gate, { searchEnabled: false, fetchEnabled: false, reason: 'engine-unsupported' })
  const upgraded = { engines: { codex: { search: true, fetch: true } } }
  assert.deepEqual(gateWebTools({ engine: 'codex', capabilities: upgraded, capabilitiesError: false }),
    { searchEnabled: true, fetchEnabled: true })
})

test('harness PTC/legacy presets are disabled, others stay gated by capabilities', () => {
  const ptc = gateWebTools({ engine: 'deepseek-harness', harnessPreset: 'ptc', capabilities: caps, capabilitiesError: false })
  assert.equal(ptc.reason, 'harness-preset')
  assert.equal(ptc.searchEnabled, false)
  const legacy = gateWebTools({ engine: 'deepseek-harness', harnessPreset: 'legacy', capabilities: caps, capabilitiesError: false })
  assert.equal(legacy.reason, 'harness-preset')
  const standard = gateWebTools({ engine: 'deepseek-harness', harnessPreset: 'standard', capabilities: caps, capabilitiesError: false })
  assert.equal(standard.reason, undefined)
  assert.equal(standard.searchEnabled, true)
  assert.equal(standard.fetchEnabled, true)
})

test('capabilities failure/unknown must never present as supported', () => {
  const failed = gateWebTools({ engine: 'claude-code', capabilities: null, capabilitiesError: true })
  assert.equal(failed.reason, 'capabilities-failed')
  assert.equal(failed.searchEnabled, false)
  const unknown = gateWebTools({ engine: 'claude-code', capabilities: null, capabilitiesError: false })
  assert.equal(unknown.reason, 'no-capabilities')
  assert.equal(unknown.searchEnabled, false)
})

test('missing engine capability is not supported', () => {
  const gate = gateWebTools({ engine: 'claude-code', capabilities: { engines: {}, group: { search: false, fetch: false } }, capabilitiesError: false })
  assert.equal(gate.reason, 'engine-unsupported')
  assert.equal(gate.fetchEnabled, false)
})

test('Claude and Antigravity follow the server capability matrix', () => {
  const gate = gateWebTools({ engine: 'claude-code', capabilities: caps, capabilitiesError: false })
  assert.equal(gate.searchEnabled, true)
  assert.equal(gate.fetchEnabled, true)
  const ag = gateWebTools({ engine: 'antigravity', capabilities: caps, capabilitiesError: false })
  assert.equal(ag.searchEnabled, false)
  assert.equal(ag.fetchEnabled, false)
  const supportedAg = gateWebTools({ engine: 'antigravity', capabilities: { ...caps,
    engines: { ...caps.engines, antigravity: { search: true, fetch: true } } }, capabilitiesError: false })
  assert.equal(supportedAg.searchEnabled, true)
  assert.equal(supportedAg.fetchEnabled, true)
})

test('sameWebToolsPolicy treats undefined/identical correctly', () => {
  assert.equal(sameWebToolsPolicy(undefined, undefined), true)
  assert.equal(sameWebToolsPolicy({ search: false, fetch: false }, undefined), false)
  assert.equal(sameWebToolsPolicy({ search: true, fetch: false }, { search: true, fetch: false }), true)
  assert.equal(sameWebToolsPolicy({ search: true, fetch: false }, { search: false, fetch: false }), false)
})

test('latest unknown turn cannot inherit an earlier accepted policy', () => {
  const history = turnWebToolsFromHistory([
    { id: 'old', webTools: { search: true, fetch: false } },
    { id: 'new', webTools: { search: 1, fetch: false } },
  ])
  assert.equal(history.latestTurnId, 'new')
  assert.equal(history.byTurn.new, 'unknown')
  assert.deepEqual(history.byTurn.old, { search: true, fetch: false })
  const running = turnWebToolsFromEvent(history, 'running', { search: false, fetch: true }, true)
  const late = turnWebToolsFromEvent(running, 'old', { search: true, fetch: false }, false)
  assert.equal(late.latestTurnId, 'running')
  assert.deepEqual(late.byTurn.running, { search: false, fetch: true })
  assert.equal(turnWebToolsFromEvent(late, 'next', undefined, true).byTurn.next, 'unknown')
  const malformedLast = turnWebToolsFromHistory([{ id: 'old', webTools: { search: true, fetch: false } }, {}])
  assert.equal(malformedLast.hasTurns, true)
  assert.equal(malformedLast.latestTurnId, null)
})

test('new draft policies stay scoped per pane and engine in session storage', () => {
  const values = new Map()
  globalThis.sessionStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  try {
    saveDraftWebToolsPolicies({ '0:claude-code': { search: true, fetch: false }, '1:claude-code': { search: false, fetch: true } })
    const restored = readDraftWebToolsPolicies()
    assert.deepEqual(restored['0:claude-code'], { search: true, fetch: false })
    assert.deepEqual(restored['1:claude-code'], { search: false, fetch: true })
    assert.equal(restored['0:deepseek-harness'], undefined)
    values.set('devwisp.web-tools-draft-policies', JSON.stringify({ '0:claude-code': { search: 1, fetch: false } }))
    assert.deepEqual(readDraftWebToolsPolicies(), {})
  } finally { delete globalThis.sessionStorage }
})
