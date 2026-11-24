import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/deepseekModels.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { deepSeekModels } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)

test('normal and group composers get configured IDs, labels, default and per-model reasoning', () => {
  const catalog = deepSeekModels({ model: 'smart-model', models: [
    { model: 'fast-model', displayName: 'Fast' }, { model: 'smart-model', displayName: 'Smart' },
  ], reasoningEffortsByModel: { 'fast-model': ['default'], 'smart-model': ['default', 'medium', 'high'] } })
  assert.deepEqual(catalog.map(({ model, displayName, isDefault }) => ({ model, displayName, isDefault })), [
    { model: 'fast-model', displayName: 'Fast', isDefault: false }, { model: 'smart-model', displayName: 'Smart', isDefault: true },
  ])
  assert.deepEqual(catalog[1].supportedReasoningEfforts.map(e => e.reasoningEffort), ['default', 'medium', 'high'])
  assert.equal(catalog.some(m => m.model === 'deepseek-v4-flash'), false)
})

test('legacy status stays usable without adding unrelated provider models', () => {
  const catalog = deepSeekModels({ model: 'legacy-model' })
  assert.equal(catalog.length, 1)
  assert.equal(catalog[0].model, 'legacy-model')
  assert.equal(catalog[0].isDefault, true)
})
