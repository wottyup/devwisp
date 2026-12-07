import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('./model.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
let linked = outputText
for (const path of ['../../lib/createId', './sha256']) {
  const { outputText } = ts.transpileModule(await readFile(new URL(`${path}.ts`, import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
  linked = linked.replace(path, `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}
const { captureChangeSnapshot, anchorForFile, anchorForRange, anchorNeedsReview, createReviewComment, buildReviewDraftCommand, parseRecordedPatch, reviewDraftRequestId } = await import(`data:text/javascript;base64,${Buffer.from(linked).toString('base64')}`)
const target = { connectionId: 'local', machineId: 'machine', workspaceId: 'ws', cwd: '/project', targetVersion: '1', threadId: 'thread', windowId: 'window', draftScopeId: 'draft' }
const input = (files, turnId = 'turn-1') => ({ target, source: { threadId: 'thread', turnId, messageId: null }, baseline: { kind: 'recorded-turn', ref: null }, files })
const patch = '@@ -1,2 +1,2 @@\n-old value\n+new value\n context\n'

test('file feedback keeps the complete recorded change without inventing a line selection', async () => {
  const snapshot = await captureChangeSnapshot(input([{ path: 'a.ts', kind: 'modified', patch }]))
  const file = snapshot.files[0], anchor = anchorForFile(snapshot, file.id)
  assert.equal(anchor.scope, 'file')
  assert.equal(anchor.excerpt, patch)
  const comment = createReviewComment(snapshot, anchor, 'Make the file easier to read')
  assert.equal(anchorNeedsReview(comment, snapshot), false)
  const command = buildReviewDraftCommand([comment], [snapshot], 'feedback', 50000)
  assert.match(command.documents[0].content, /整个文件/)
  assert.match(command.documents[0].content, /Make the file easier to read/)
  assert.doesNotMatch(command.documents[0].content, /L0/)
  assert.throws(() => createReviewComment(snapshot, { ...anchor, excerpt: 'current workspace file' }, 'note'))
  assert.throws(() => createReviewComment(snapshot, { ...anchor, startLine: 1 }, 'note'))
  const changed = await captureChangeSnapshot(input([{ path: 'a.ts', kind: 'modified', patch: patch.replace('new value', 'later value') }], 'later'))
  assert.equal(anchorNeedsReview(comment, changed), true)
})

test('file feedback can reference binary or metadata-only changes without claiming their content was read', async () => {
  const snapshot = await captureChangeSnapshot(input([{ path: 'icon.png', kind: 'binary' }, { path: 'removed.ts', kind: 'deleted' }]))
  for (const file of snapshot.files) {
    const comment = createReviewComment(snapshot, anchorForFile(snapshot, file.id), 'Restore this file')
    assert.equal(comment.anchor.excerpt, '')
    assert.equal(anchorNeedsReview(comment, snapshot), false)
    assert.match(buildReviewDraftCommand([comment], [snapshot], file.id, 50000).documents[0].content, /Restore this file/)
  }
  assert.throws(() => anchorForFile(snapshot, 'missing-file'))
})

test('LAN fallback preserves native snapshot, file, hunk and delivery identities, and creates editable comment IDs', async () => {
  const native = await captureChangeSnapshot(input([{ path: '目录/🙂.ts', kind: 'modified', patch }]))
  const file = native.files[0]
  const comment = createReviewComment(native, anchorForRange(native, file.id, file.hunks[0].id, 'new', 1, 1), '中文批注')
  const requestId = await reviewDraftRequestId([comment])
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  const crypto = globalThis.crypto
  try {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { getRandomValues: crypto.getRandomValues.bind(crypto) } })
    const fallback = await captureChangeSnapshot(input([{ path: '目录/🙂.ts', kind: 'modified', patch }]))
    assert.deepEqual({ ...fallback, capturedAt: '' }, { ...native, capturedAt: '' })
    assert.equal(await reviewDraftRequestId([comment]), requestId)
    const created = createReviewComment(fallback, comment.anchor, 'LAN 批注')
    assert.match(created.id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
    assert.notEqual(created.id, comment.id)
    assert.equal(anchorNeedsReview(created, native), false)
  } finally { Object.defineProperty(globalThis, 'crypto', descriptor) }
})

test('historical capture retains exact bytes and distinguishes same basenames across directories', async () => {
  const original = input([{ path: 'a/main.ts', kind: 'modified', patch }, { path: 'b/main.ts', kind: 'modified', patch }])
  const promise = captureChangeSnapshot(original)
  original.files[0].patch = '@@ -1 +1 @@\n-other\n+current\n'
  const snapshot = await promise
  assert.equal(snapshot.files[0].hunks[0].lines[0].text, 'old value')
  assert.notEqual(snapshot.files[0].id, snapshot.files[1].id)
  assert.equal(snapshot.files[0].added, null)
  const same = await captureChangeSnapshot(input([{ path: 'a/main.ts', kind: 'modified', patch }, { path: 'b/main.ts', kind: 'modified', patch }]))
  assert.equal(snapshot.id, same.id)
  assert.notEqual(snapshot.id, (await captureChangeSnapshot(input([{ path: 'a/main.ts', kind: 'modified', patch }], 'turn-2'))).id)
})

test('anchors preserve old/new sides and reject missing lines, invalid ranges and forged excerpts', async () => {
  const snapshot = await captureChangeSnapshot(input([{ path: 'a.ts', kind: 'modified', patch }]))
  const file = snapshot.files[0], hunk = file.hunks[0]
  const old = anchorForRange(snapshot, file.id, hunk.id, 'old', 1, 2)
  const added = anchorForRange(snapshot, file.id, hunk.id, 'new', 1, 1)
  assert.equal(old.excerpt, 'old value\ncontext')
  assert.equal(added.excerpt, 'new value')
  assert.throws(() => anchorForRange(snapshot, file.id, hunk.id, 'new', 1, 3))
  assert.throws(() => anchorForRange(snapshot, file.id, hunk.id, 'old', 2, 1))
  assert.throws(() => createReviewComment(snapshot, { ...old, excerpt: 'forged' }, 'note'))
  const comment = createReviewComment(snapshot, old, ' Keep this ')
  assert.equal(comment.note, 'Keep this')
  const changed = await captureChangeSnapshot(input([{ path: 'a.ts', kind: 'modified', patch: patch.replace('new value', 'changed') }], 'turn-2'))
  assert.equal(anchorNeedsReview(comment, changed), true)
  assert.equal(anchorNeedsReview(comment, snapshot), false)
  assert.equal(comment.anchor.excerpt, 'old value\ncontext')
})

test('added/deleted zero-sided hunks, renames, binaries and unavailable patches retain real availability', async () => {
  const snapshot = await captureChangeSnapshot(input([
    { path: 'new.ts', kind: 'added', patch: '@@ -0,0 +1 @@\n+new\n', added: 1, deleted: 0 },
    { path: 'deleted.ts', kind: 'deleted', patch: '@@ -1 +0,0 @@\n-old\n' },
    { path: 'new-name.ts', oldPath: 'old-name.ts', kind: 'renamed', patch: '' },
    { path: 'photo.png', kind: 'binary' },
    { path: 'missing.ts', kind: 'modified', patch: '@@ -1,2 +1,2 @@\n-incomplete\n' },
  ]))
  assert.deepEqual(snapshot.files.map(f => f.availability), ['available', 'available', 'unavailable', 'binary', 'unavailable'])
  assert.equal(snapshot.files[0].hunks[0].lines[0].oldLine, null)
  assert.equal(snapshot.files[1].hunks[0].lines[0].newLine, null)
  assert.equal(snapshot.files[0].deleted, 0)
  assert.equal(snapshot.files[1].deleted, null)
  assert.equal(snapshot.files[2].oldPath, 'old-name.ts')
  assert.equal(await parseRecordedPatch('@@ -1 +1 @@\n-a\n+b\n+extra\n'), null)
})

test('ordinary-file snapshots support ranges without pretending they are turn diffs', async () => {
  const snapshot = await captureChangeSnapshot({ ...input([{ path: 'ordinary.ts', kind: 'modified', content: 'one\r\ntwo\n' }]), baseline: { kind: 'file-selection', ref: 'recorded content version' } })
  const file = snapshot.files[0]
  assert.equal(anchorForRange(snapshot, file.id, file.hunks[0].id, 'file', 1, 2).excerpt, 'one\ntwo')
  assert.throws(() => anchorForRange(snapshot, file.id, file.hunks[0].id, 'new', 1, 1))
})

test('combined attachment preserves provenance and fences, enforces target isolation and fails without truncation', async () => {
  const snapshot = await captureChangeSnapshot(input([{ path: 'a/`file`.md', kind: 'modified', patch: '@@ -1 +1 @@\n-old\n+```html\n' }]))
  const file = snapshot.files[0]
  const comment = createReviewComment(snapshot, anchorForRange(snapshot, file.id, file.hunks[0].id, 'new', 1, 1), 'Review this')
  const command = buildReviewDraftCommand([comment], [snapshot], 'stable', 50000)
  assert.equal(command.documents.length, 1)
  assert.match(command.documents[0].content, /````\n```html\n````/)
  assert.match(command.documents[0].content, /turn-1/)
  assert.equal(command.target.draftScopeId, 'draft')
  assert.equal(command.commentRevisions[comment.id], 0)
  assert.throws(() => buildReviewDraftCommand([comment], [snapshot], 'stable', 10), /限制/)
  assert.throws(() => buildReviewDraftCommand([comment, { ...comment, target: { ...target, threadId: 'other' } }], [snapshot], 'stable', 50000), /不同目标/)
  assert.throws(() => buildReviewDraftCommand([comment], [], 'stable', 50000), /来源缺失/)
  const second = { ...comment, id: 'second' }
  assert.equal(await reviewDraftRequestId([comment, second]), await reviewDraftRequestId([second, comment]))
  assert.notEqual(await reviewDraftRequestId([comment]), await reviewDraftRequestId([{ ...comment, revision: 1 }]))
})
