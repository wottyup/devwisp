import assert from 'node:assert/strict'
import { test } from 'node:test'
import { engineCapability, runtimeCapability } from './engineCapabilities.ts'
import { RequestAttempt } from './requestAttempt.ts'

test('source support never grants an unverified runtime capability or a CLI version', () => {
  for (const engine of ['codex', 'claude-code', 'deepseek-harness', 'antigravity']) {
    for (const operation of ['send', 'stop', 'approval', 'question', 'quota', 'account-switch']) {
      assert.equal(engineCapability(engine, operation).version, null)
      assert.equal(runtimeCapability(engine, operation).state, 'unknown')
    }
    assert.equal(engineCapability(engine, 'native-fork').state, 'unsupported')
    assert.equal(engineCapability(engine, 'rollback').state, 'unsupported')
  }
  assert.equal(engineCapability('codex', 'quota').state, 'unknown')
  assert.equal(engineCapability('antigravity', 'quota').state, 'supported')
})

test('runtime evidence is operation and engine specific and cannot enable missing adapters', () => {
  const probe = { engine: 'codex', operation: 'send', state: 'supported', version: 'fixture-version', evidence: 'fixture only', reason: 'test' }
  assert.equal(runtimeCapability('claude-code', 'send', probe).state, 'unknown')
  assert.equal(runtimeCapability('codex', 'stop', probe).state, 'unknown')
  assert.equal(runtimeCapability('codex', 'send', { ...probe, evidence: ' ' }).state, 'unknown')
  assert.equal(runtimeCapability('codex', 'send', probe).version, 'fixture-version')
  assert.equal(runtimeCapability('codex', 'native-fork', { ...probe, operation: 'native-fork' }).state, 'unsupported')
})

test('an uncertain acknowledgement is not success and cannot automatically repeat a request', () => {
  const request = new RequestAttempt()
  const first = request.begin()
  assert.equal(request.begin(), null)
  request.uncertain(first)
  assert.equal(request.phase, 'unknown')
  assert.equal(request.begin(), null)
  request.retry()
  const second = request.begin()
  assert.notEqual(second, first)
  assert.equal(request.fail(first), false)
  assert.equal(request.uncertain(first), false)
  assert.equal(request.phase, 'submitting')
  assert.equal(request.fail(second), true)
  assert.equal(request.phase, 'failed')
  assert.ok(request.begin())
})

test('requests retain independent phases', () => {
  const first = new RequestAttempt(), second = new RequestAttempt()
  first.uncertain(first.begin())
  second.fail(second.begin())
  assert.equal(first.phase, 'unknown')
  assert.equal(second.phase, 'failed')
})
