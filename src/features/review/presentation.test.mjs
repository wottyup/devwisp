import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'
const { outputText } = ts.transpileModule(await readFile(new URL('./presentation.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
const { reviewFilePath, presentReviewFiles } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
const file = (path, patch = null) => ({ path, oldPath: null, kind: 'modified', availability: patch === null ? 'unavailable' : 'available', patch, content: null })

test('display paths trim only the actual workspace and preserve external paths and directory identity', () => {
  assert.equal(reviewFilePath('/project/src/a.ts', '/project'), 'src/a.ts')
  assert.equal(reviewFilePath('./src/a.ts', '/project/'), 'src/a.ts')
  assert.equal(reviewFilePath('/project-other/a.ts', '/project'), '/project-other/a.ts')
  assert.equal(reviewFilePath('C:\\Project\\src\\a.ts', 'c:\\project\\'), 'src/a.ts')
  assert.equal(reviewFilePath('/elsewhere/a.ts', '/project'), '/elsewhere/a.ts')
})
test('redundant absolute/relative aliases prefer recorded code without changing stored files', () => {
  const metadata = file('/project/src/a.ts'), recorded = file('src/a.ts', 'the recorded patch')
  const before = structuredClone([metadata, recorded])
  assert.deepEqual(presentReviewFiles([metadata, recorded], '/project'), [recorded])
  assert.deepEqual(presentReviewFiles([recorded, metadata], '/project'), [recorded])
  assert.deepEqual([metadata, recorded], before)
})
test('different recorded patches, file kinds and same basenames in other directories remain available', () => {
  const files = [file('/project/a/main.ts', 'first'), file('a/main.ts', 'second'), file('b/main.ts', 'first'), { ...file('a/main.ts', 'first'), kind: 'deleted' }]
  assert.equal(presentReviewFiles(files, '/project').length, 4)
})
