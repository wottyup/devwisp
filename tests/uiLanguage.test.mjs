import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/uiLanguage.ts', import.meta.url), 'utf8')
const dictionary = JSON.parse(await readFile(new URL('../src/lib/uiEnglish.json', import.meta.url), 'utf8'))
const migrationSource = await readFile(new URL('../src/lib/legacyStorageMigration.ts', import.meta.url), 'utf8')
const migrationCompiled = ts.transpileModule(migrationSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const migrationUrl = `data:text/javascript;base64,${Buffer.from(migrationCompiled).toString('base64')}`
let compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
compiled = compiled.replace("from 'react'", `from '${import.meta.resolve('react')}'`)
compiled = compiled.replace("from './legacyStorageMigration'", `from '${migrationUrl}'`)
compiled = compiled.replace("import english from './uiEnglish.json';", `const english = ${JSON.stringify(dictionary)};`)

async function createLanguage(initial = null) {
  const storage = new Map(initial ? [['code-remote-ui-language', initial]] : [])
  const handlers = new Map()
  globalThis.window = {
    localStorage: {
      get length() { return storage.size },
      key: (index) => [...storage.keys()][index] ?? null,
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    addEventListener: (type, handler) => handlers.set(type, handler),
  }
  globalThis.document = { documentElement: { lang: '' } }
  const module = await import(`data:text/javascript;base64,${Buffer.from(compiled + `\n// ${Math.random()}`).toString('base64')}`)
  return { ...module, storage, handlers }
}

test('language switches immediately, persists, and updates the document language', async () => {
  const language = await createLanguage()
  assert.equal(language.getUiLanguage(), 'zh-CN')
  assert.equal(language.ui('设置'), '设置')
  language.setUiLanguage('en')
  assert.equal(language.storage.get('devwisp-ui-language'), 'en')
  assert.equal(document.documentElement.lang, 'en')
  assert.equal(language.ui('设置'), 'Settings')
  assert.equal(language.uiFormat('请等待 {0} 秒', 5), 'Please wait 5 seconds')
  language.setUiLanguage('zh-CN')
  assert.equal(document.documentElement.lang, 'zh-CN')
  assert.equal(language.ui('设置'), '设置')
})

test('restores a saved language and follows changes from another browser tab', async () => {
  const language = await createLanguage('en')
  assert.equal(language.getUiLanguage(), 'en')
  assert.equal(document.documentElement.lang, 'en')
  assert.equal(language.storage.get('devwisp-ui-language'), 'en')
  assert.equal(language.storage.has('code-remote-ui-language'), false)
  language.storage.set('devwisp-ui-language', 'zh-CN')
  language.handlers.get('storage')({ key: 'devwisp-ui-language' })
  assert.equal(language.getUiLanguage(), 'zh-CN')
})

test('known formatted errors are translated without changing their details', async () => {
  const language = await createLanguage('en')
  const originalPath = '项目/测试 file.txt'
  const text = language.uiMessage(`目标中已存在 ${originalPath}`)
  assert.match(text, /already exists/i)
  assert.ok(text.includes(originalPath))
  assert.equal(language.uiMessage('未知外部错误内容'), '未知外部错误内容')
})

test('English strings preserve every format placeholder', () => {
  for (const [sourceText, translatedText] of Object.entries(dictionary)) {
    const placeholders = (text) => [...text.matchAll(/\{\d+\}/g)].map((match) => match[0]).sort()
    assert.deepEqual(placeholders(translatedText), placeholders(sourceText), sourceText)
  }
})
