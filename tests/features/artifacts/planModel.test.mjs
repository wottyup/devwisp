import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import ts from 'typescript'

const transpile = source => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const dependency = transpile(await readFile(new URL('../../../src/features/review/sha256.ts', import.meta.url), 'utf8'))
const source = transpile(await readFile(new URL('../../../src/features/artifacts/planModel.ts', import.meta.url), 'utf8')).replace('../review/sha256', `data:text/javascript;base64,${Buffer.from(dependency).toString('base64')}`)
const { readPlanSet, planSetsFromText, planBlockHandled, withoutHandledPlanBlocks, planRevision, planSelectionDocument, readPlanSelection, checkedPlanImage, planImageRevision } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
const sample = () => ({ schema: 1, id: 'page-design', version: '1', title: '方案比较', plans: [
  { id: 'quiet', title: '留白布局', description: '清楚地组织内容。', preview: { kind: 'html', content: '<h1>Quiet</h1>' } },
  { id: 'dense', title: '信息布局', description: '保留所有入口。', preview: { kind: 'image', path: '/project/preview.png' } },
] })
const fence = (v, marker = '```') => `${marker}devwisp-plans\n${JSON.stringify(v)}\n${marker}`

test('closed proposals preserve exact stable ids, versions, preview content and Unicode', () => {
  const value = sample()
  assert.deepEqual(readPlanSet(JSON.stringify(value)), value)
  assert.deepEqual(planSetsFromText('说明\n\n' + fence(value) + '\n结尾'), [value])
  assert.deepEqual(planSetsFromText(fence(value).replaceAll('\n', '\r\n')), [value])
  assert.deepEqual(planSetsFromText(fence(value, '~~~~')), [value])
})
test('incomplete streaming blocks, ordinary code examples and user source are not guessed', () => {
  assert.deepEqual(planSetsFromText(fence(sample()).slice(0, -3)), [])
  assert.deepEqual(planSetsFromText('````markdown\n' + fence(sample()) + '\n````'), [])
  assert.equal(readPlanSet('{"schema":1'), null)
})
test('invalid schemas and future behavior stay readable rather than creating partially valid cards', () => {
  for (const extra of [{ schema: 2 }, { arbitrary: true }, { version: '' }, { id: '<script>' }, { plans: [] }]) assert.equal(readPlanSet(JSON.stringify({ ...sample(), ...extra })), null)
  assert.equal(readPlanSet(JSON.stringify({ ...sample(), plans: Array(5).fill(sample().plans[0]) })), null)
})
test('duplicate ids and conflicting same-version proposals never silently replace a source', () => {
  const v = sample(); v.plans[1].id = v.plans[0].id
  assert.equal(readPlanSet(JSON.stringify(v)), null)
  const original = sample(), changed = sample(); changed.plans[0].preview.content += 'changed'
  assert.deepEqual(planSetsFromText(fence(original) + '\n' + fence(changed)), [])
  assert.deepEqual(planSetsFromText(fence(original) + '\n' + fence(original)), [original])
})
test('unsupported resources, control characters and oversized HTML use source fallback', () => {
  for (const preview of [{ kind: 'image', path: 'https://tracking.invalid/a.png' }, { kind: 'image', path: 'data:image/png;base64,abc' }, { kind: 'image', path: '/a\n.png' }, { kind: 'html', content: 'a'.repeat(100_001) }, { kind: 'script', content: 'alert(1)' }]) {
    const v = sample();v.plans[0].preview = preview; assert.equal(readPlanSet(JSON.stringify(v)), null)
  }
  const v = sample(); v.plans[0].preview = { kind: 'none', reason: '本模型未生成可预览的内容。' }
  assert.deepEqual(readPlanSet(JSON.stringify(v)), v)
})
test('only canonical proposal blocks are hidden and the number of active sets is bounded', () => {
  const v = sample(), changed = sample();changed.plans[0].title = 'translated title'
  assert.equal(planBlockHandled(JSON.stringify(v), [v]), true)
  assert.equal(planBlockHandled(JSON.stringify(changed), [v]), false)
  assert.equal(planBlockHandled('not JSON', [v]), false)
  const sets = Array.from({ length: 6 }, (_, i) => ({ ...sample(), id: `set-${i}` }))
  assert.equal(planSetsFromText(sets.map(v => fence(v)).join('\n')).length, 3)
})
test('canonical fence suppression preserves surrounding source, nested examples and original line endings', () => {
  const v = sample()
  for (const marker of ['```', '`````', '~~~~']) {
    const source = 'Before\r\n\r\n' + fence(v, marker).replaceAll('\n', '\r\n') + '\r\nAfter'
    assert.equal(withoutHandledPlanBlocks(source, [v]), 'Before\r\n\r\nAfter')
    assert.equal(withoutHandledPlanBlocks(source, []), source)
  }
  const nested = '````markdown\n' + fence(v) + '\n````'
  assert.equal(withoutHandledPlanBlocks(nested, [v]), nested)
  const unknown = fence({ ...v, schema: 2 })
  assert.equal(withoutHandledPlanBlocks(unknown, [v]), unknown)
})
test('a revision binds actual proposal content, even if a model reuses the same public version', async () => {
  const v = sample(), changed = sample();changed.plans[0].preview.content += '<p>changed</p>'
  assert.equal(await planRevision(v), createHash('sha256').update(JSON.stringify(v)).digest('hex'))
  assert.notEqual(await planRevision(v), await planRevision(changed))
})
test('selection documents round-trip exact origin, plan, version and feedback with no automatic send', async () => {
  const v = sample(), source = { threadId: 'source-thread', messageId: 'source-message', turnId: 'source-turn' }
  const revision = await planRevision(v)
  const document = planSelectionDocument(v, v.plans[0], source, revision, '缩小导航 🙂', 'request-1')
  assert.deepEqual(readPlanSelection(document), { ...source, setId: v.id, version: v.version, revision, planId: 'quiet', title: v.plans[0].title, comment: '缩小导航 🙂' })
  assert.ok(document.content.includes(v.plans[0].preview.content))
  assert.equal(readPlanSelection({ ...document, sourceFileId: 'uploaded' }), null)
  assert.equal(readPlanSelection({ ...document, content: document.content.replace(revision, 'invalid-revision') }), null)
})
test('5,000 Unicode characters are accepted and 5,001 cannot be silently truncated', async () => {
  const v = sample(), revision = await planRevision(v), origin = { threadId: 'thread', messageId: 'message' }
  assert.equal(Array.from(readPlanSelection(planSelectionDocument(v, v.plans[0], origin, revision, '🙂'.repeat(5000), 'boundary')).comment).length, 5000)
  assert.equal(readPlanSelection(planSelectionDocument(v, v.plans[0], origin, revision, '<'.repeat(5000), 'escaped-boundary')).comment, '<'.repeat(5000))
  assert.throws(() => planSelectionDocument(v, v.plans[0], origin, revision, '🙂'.repeat(5001), 'over-limit'), /5,000/)
})
test('metadata cannot break its comment envelope', async () => {
  const v = sample();v.plans[0].title = '--><img src=x onerror=alert(1)>'
  const document = planSelectionDocument(v, v.plans[0], { threadId: 'thread', messageId: 'message' }, await planRevision(v), '<script>text</script>', 'escaped')
  assert.equal(document.content.split('\n')[0].includes('<img'), false)
  assert.equal(readPlanSelection(document).title, v.plans[0].title)
})
test('image choices retain their displayed raster bytes and a deterministic content revision', async () => {
  const image = checkedPlanImage({ mediaType: 'image/png', data: 'aGVsbG8=' }, 'plan.png')
  assert.equal(await planImageRevision(image), createHash('sha256').update('image/png:aGVsbG8=').digest('hex'))
  for (const value of [{ mediaType: 'image/svg+xml', data: 'aGVsbG8=' }, { mediaType: 'image/png', data: 'bad image' }, { mediaType: 'image/png', data: 'a'.repeat(11_184_813) }]) assert.throws(() => checkedPlanImage(value, 'x'))
})
