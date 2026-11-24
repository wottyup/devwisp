import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/groupFileSummary.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { groupFileSummary, groupRelativeFile } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
const empty = () => ({ files: [], additions: 0, deletions: 0 })
const doc = () => ({ files: [{ path: 'doc.md', additions: 196, deletions: 0 }], additions: 196, deletions: 0 })

test('live edits advance the one-file composer without inventing their line totals', () => {
  const summary = groupFileSummary(doc(), ['src/a.ts', 'src/b.ts'], ['doc.md'])
  assert.equal(summary.files.length, 3)
  assert.equal(summary.pendingLineStats, 2)
  assert.equal(summary.additions, 196)
  assert.deepEqual(summary.files.slice(1), ['src/a.ts', 'src/b.ts'].map((path) => ({ path, additions: 0, deletions: 0 })))
})

test('repeat edits, merged files and native paths never double-count a filename', () => {
  const summary = groupFileSummary(doc(), ['src/a.ts', 'src/a.ts', 'doc.md'], ['doc.md', 'src/a.ts'])
  assert.equal(summary.files.length, 2)
  assert.equal(summary.pendingLineStats, 2)
  assert.equal(summary.files[0].additions, 196)
})

test('authoritative final diffs replace unknown paths and pending totals disappear', () => {
  const known = { files: [{ path: 'doc.md', additions: 196, deletions: 0 }, { path: 'src/a.ts', additions: 4, deletions: 2 }], additions: 200, deletions: 2 }
  const final = groupFileSummary(known, [], ['doc.md', 'src/a.ts'])
  assert.equal(final.files.length, 2)
  assert.equal(final.pendingLineStats, 0)
  assert.equal(final.additions, 200)
  assert.equal(final.deletions, 2)
})

test('a new empty round has no stale previous-round file summary', () => {
  assert.equal(groupFileSummary(empty(), [], []), null)
  assert.equal(groupFileSummary(empty(), [], ['saved.md']).files.length, 1)
})

test('worker absolute and Windows paths normalize only inside their own workspace', () => {
  assert.equal(groupRelativeFile('/tmp/worker/work/devwisp/src/a.ts', '/tmp/worker/work'), 'devwisp/src/a.ts')
  assert.equal(groupRelativeFile('devwisp\\src\\a.ts', '/tmp/worker/work'), 'devwisp/src/a.ts')
  assert.equal(groupRelativeFile('C:\\WORK\\src\\文件.ts', 'c:\\work'), 'src/文件.ts')
  assert.equal(groupRelativeFile('/tmp/worker-other/a.ts', '/tmp/worker'), null)
  assert.equal(groupRelativeFile('../../other.ts', '/tmp/worker/work'), null)
})

test('file previews use the project for merged files and the exact worker for unmerged edits', () => {
  const known = { files: [
    { path: 'doc.md', additions: 196, deletions: 0, cwd: '/removed-worker' },
    { path: 'src/a.ts', additions: 4, deletions: 2, cwd: '/worker-a' },
  ], additions: 200, deletions: 2 }
  const summary = groupFileSummary(known, ['src/b.ts', 'src/a.ts'], ['doc.md'], {
    projectCwd: '/project', pendingCwds: new Map([['src/a.ts', '/worker-retry'], ['src/b.ts', '/worker-b']]),
  })
  assert.deepEqual(summary.files.map(({ path, cwd }) => ({ path, cwd })), [
    { path: 'doc.md', cwd: '/project' }, { path: 'src/a.ts', cwd: '/worker-retry' }, { path: 'src/b.ts', cwd: '/worker-b' },
  ])
  assert.equal(summary.additions, 200)
  assert.equal(summary.deletions, 2)
})
