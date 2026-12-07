import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = ts.transpileModule(await readFile(new URL('../../../src/features/artifacts/mathSyntax.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const { splitInlineMath, readMathBlock } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))

test('recognizes inline equations without changing surrounding content', () => {
  assert.deepEqual(splitInlineMath('面积 $x^2$，半径 $r$。'), [
    { type: 'text', value: '面积 ' }, { type: 'math', value: 'x^2' },
    { type: 'text', value: '，半径 ' }, { type: 'math', value: 'r' }, { type: 'text', value: '。' },
  ])
})
test('currency, escaped dollars and unfinished formulas remain text', () => {
  for (const text of ['Price $5 and $10', '价格是 $5.20', 'cost \\\\$5', 'unfinished $x', '$ text $', '$$x$$']) {
    assert.deepEqual(splitInlineMath(text), [{ type: 'text', value: text }], text)
  }
  assert.deepEqual(splitInlineMath('Pay $5 and $10, then $x$'), [
    { type: 'text', value: 'Pay $5 and $10, then ' }, { type: 'math', value: 'x' },
  ])
})
test('reads standalone single-line and multiline display formulas', () => {
  assert.deepEqual(readMathBlock(['$$ x^2 $$'], 0), { type: 'complete', value: ' x^2 ', nextLine: 1 })
  assert.deepEqual(readMathBlock(['$$', 'a+b', '=c', '$$', 'after'], 0), { type: 'complete', value: 'a+b\n=c', nextLine: 4 })
  assert.equal(readMathBlock(['text $$ x $$ text'], 0), null)
  assert.equal(readMathBlock([' $x$'], 0), null)
})
test('incomplete or empty display blocks remain complete raw source', () => {
  assert.deepEqual(readMathBlock(['$$', 'a+$x$'], 0), { type: 'unfinished', value: '$$\na+$x$', nextLine: 2 })
  assert.deepEqual(readMathBlock(['$$', '$$'], 0), { type: 'unfinished', value: '$$\n$$', nextLine: 2 })
})
