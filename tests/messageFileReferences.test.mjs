import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/messageFileReferences.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { splitMessageFileReferences, messageFileDownloadTarget, isMessageFileDownload } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const files = (text, literal) => splitMessageFileReferences(text, literal).filter(part => part.type === 'file')

test('only installers and archives download directly, using the actual normalized path', () => {
  for (const path of ['setup.exe', '客户端.APK', '/build/output.tar.gz', 'dist/Setup.MSIXBUNDLE', 'dist/linux.AppImage', 'dist/update.deb', 'C:\\build\\backup.7z']) {
    assert.equal(isMessageFileDownload(path), true, path)
  }
  for (const path of ['src/DevWispPage.tsx', 'src/styles.css', 'README.md', 'notes.txt', 'report.pdf', 'table.xlsx', 'photo.png', 'setup.exe.tsx', 'archive.zip.json', 'dist/output.unknown', 'dist/zip/', 'LICENSE']) {
    assert.equal(isMessageFileDownload(path), false, path)
  }
  const references = files('[installer.exe](src/DevWispPage.tsx#L30) [source.tsx](artifacts/setup.exe) [css](file:///qa/styles.css:12)')
  assert.deepEqual(references.map(part => [part.value, part.path, isMessageFileDownload(part.path)]), [
    ['installer.exe', 'src/DevWispPage.tsx', false], ['source.tsx', 'artifacts/setup.exe', true], ['css', '/qa/styles.css', false],
  ])
})

test('recognizes local Markdown files, encoded names, parentheses and sandbox links', () => {
  assert.deepEqual(files('下载[安装包](artifacts/客户端%20(1).apk) 或[压缩包](sandbox:/tmp/release.zip)。'), [
    { type: 'file', value: '安装包', path: 'artifacts/客户端 (1).apk' },
    { type: 'file', value: '压缩包', path: '/tmp/release.zip' },
  ])
  assert.deepEqual(files('[说明](<docs/使用 说明.md>)'), [{ type: 'file', value: '说明', path: 'docs/使用 说明.md' }])
  assert.deepEqual(files('[许可证](LICENSE)'), [{ type: 'file', value: '许可证', path: 'LICENSE' }])
})

test('finds paths in prose and whole inline-code paths with spaces without swallowing adjacent text', () => {
  assert.deepEqual(files('文件：/qa/中文.apk，或 artifacts/output.weird；以及 archive.tar.gz。').map(part => part.path), ['/qa/中文.apk', 'artifacts/output.weird', 'archive.tar.gz'])
  assert.deepEqual(files('/qa/build one/release.zip', true).map(part => part.path), ['/qa/build one/release.zip'])
  assert.deepEqual(files('/qa/a.zip and /qa/b.zip').map(part => part.path), ['/qa/a.zip', '/qa/b.zip'])
  assert.equal(splitMessageFileReferences('（/qa/archive.zip）').map(part => part.value).join(''), '（/qa/archive.zip）')
  assert.deepEqual(files('src/main.ts:12:4 docs/README.md#L3-L5').map(part => part.path), ['src/main.ts', 'docs/README.md'])
})

test('leaves web links, dangerous schemes, images and directories out of local downloads', () => {
  for (const text of ['https://example.com/package.zip', '[站点](https://example.com/package.zip)', '[内容](javascript:alert(1))', '[内容](data:text/plain,test.zip)', '[内容](javascript%3Aevil.zip)', '![图片](/tmp/image.png)', 'docs/', 'example.com', '版本 1.2.3']) {
    assert.deepEqual(files(text), [], text)
    assert.equal(splitMessageFileReferences(text).map(part => part.value).join(''), text)
  }
})

test('resolves each relative path against its own conversation and supports parent-directory outputs', () => {
  assert.deepEqual(messageFileDownloadTarget('./artifacts/release.zip', '/qa/first'), { cwd: '/qa/first', path: 'artifacts/release.zip', name: 'release.zip' })
  assert.deepEqual(messageFileDownloadTarget('artifacts/release.zip', '/qa/second'), { cwd: '/qa/second', path: 'artifacts/release.zip', name: 'release.zip' })
  assert.deepEqual(messageFileDownloadTarget('../release.zip', '/qa/project'), { cwd: '/qa/', path: 'release.zip', name: 'release.zip' })
  assert.deepEqual(messageFileDownloadTarget('/tmp/release.zip', '/qa/project'), { cwd: '/tmp/', path: 'release.zip', name: 'release.zip' })
  assert.deepEqual(messageFileDownloadTarget('/qa/project/artifacts/release.zip', '/qa/project'), { cwd: '/qa/project', path: 'artifacts/release.zip', name: 'release.zip' })
  assert.deepEqual(messageFileDownloadTarget('/qa/project-other/release.zip', '/qa/project'), { cwd: '/qa/project-other/', path: 'release.zip', name: 'release.zip' })
})

test('handles Windows drives, file URLs, root paths and unavailable relative parents', () => {
  const reference = files('[下载](file:///C:/Work/output%20one.zip)')[0]
  assert.equal(reference.path, 'C:/Work/output one.zip')
  assert.deepEqual(messageFileDownloadTarget('c:\\work\\output one.zip', 'C:\\Work'), { cwd: 'C:/Work', path: 'output one.zip', name: 'output one.zip' })
  assert.deepEqual(messageFileDownloadTarget('/file.zip', '/'), { cwd: '/', path: 'file.zip', name: 'file.zip' })
  assert.deepEqual(messageFileDownloadTarget('file.zip'), { path: 'file.zip', name: 'file.zip' })
  for (const path of ['../file.zip', '/', 'C:/', 'bad\u0000file.zip']) assert.equal(messageFileDownloadTarget(path), null)
})
