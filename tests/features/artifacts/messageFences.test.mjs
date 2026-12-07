import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = ts.transpileModule(await readFile(new URL('../../../src/features/artifacts/messageFences.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const { splitMessageFences } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
const ticks = String.fromCharCode(96)

test('recognizes closed Markdown fences and preserves text around them across line endings', () => {
  for (const newline of ['\n', '\r\n']) {
    const text = ['before', '', ticks.repeat(3) + 'mermaid', 'flowchart LR', 'A --> B', ticks.repeat(3), '', 'after'].join(newline)
    assert.deepEqual(splitMessageFences(text), [
      { type: 'text', value: 'before' + newline.repeat(2) },
      { type: 'code', language: 'mermaid', value: 'flowchart LR' + newline + 'A --> B' },
      { type: 'text', value: newline.repeat(2) + 'after' },
    ])
  }
})

test('nested examples do not become diagrams; outer and inner fence lengths are respected', () => {
  const inner = [ticks.repeat(3) + 'mermaid', 'graph LR', 'A --> B', ticks.repeat(3)].join('\n')
  const outer = [ticks.repeat(4) + 'markdown', inner, ticks.repeat(4)].join('\n')
  assert.deepEqual(splitMessageFences(outer), [{ type: 'code', language: 'markdown', value: inner }])
  assert.deepEqual(splitMessageFences(outer.slice(0, -4)), [{ type: 'raw', value: outer.slice(0, -4) }])
  assert.deepEqual(splitMessageFences(['~~~mermaid', 'graph TD', 'A --> B', '~~~~'].join('\n')), [
    { type: 'code', language: 'mermaid', value: 'graph TD\nA --> B' },
  ])
})

test('streaming fragments, ordinary inline text and mismatched closers remain visible', () => {
  const unfinished = ticks.repeat(3) + 'mermaid\nA --> B\n~~~/'
  assert.deepEqual(splitMessageFences(unfinished), [{ type: 'raw', value: unfinished }])
  const inline = 'ordinary ' + ticks.repeat(3) + 'not an opening fence\nnext line'
  assert.deepEqual(splitMessageFences(inline), [{ type: 'text', value: inline }])
  const incompleteExample = ticks.repeat(4) + 'markdown\n' + ticks.repeat(3) + 'mermaid\ngraph LR\n' + ticks.repeat(3)
  assert.deepEqual(splitMessageFences(incompleteExample), [{ type: 'raw', value: incompleteExample }])
})

test('multiple adjacent code and text blocks retain their exact boundaries', () => {
  const text = '~~~js\nconst x = 1\n~~~\ntext\n' + ticks.repeat(3) + 'mermaid\nflowchart LR\nA-->B\n' + ticks.repeat(3)
  assert.deepEqual(splitMessageFences(text), [
    { type: 'code', language: 'js', value: 'const x = 1' },
    { type: 'text', value: '\ntext\n' },
    { type: 'code', language: 'mermaid', value: 'flowchart LR\nA-->B' },
  ])
})
