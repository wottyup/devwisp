import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'
import { Tiktoken } from 'js-tiktoken/lite'
import ranks from 'js-tiktoken/ranks/o200k_base'

async function load(name) {
  const source = await readFile(new URL(`../../src/lib/${name}.ts`, import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
}
const { RollingOutputSpeed } = await load('usageSpeed')
const { StreamTokenCounter } = await load('streamTokenCounter')
const encoder = new Tiktoken(ranks)
const count = (text) => encoder.encode(text, [], []).length

test('live speed uses recent arrivals and falls to zero when output pauses', () => {
  const meter = new RollingOutputSpeed()
  assert.equal(meter.rate(0), null)
  meter.begin(0)
  meter.observe('a', 20, 500)
  assert.equal(meter.rate(499), null)
  assert.equal(meter.rate(500), 40)
  meter.observe('a', 40, 1500)
  assert.equal(meter.rate(1500), 40 / 1.5)
  assert.equal(meter.rate(3500), 20 / 3)
  assert.equal(meter.rate(4500), 0)
  meter.observe('a', 70, 5000)
  assert.equal(meter.rate(5000), 10, 'resuming output never returns unavailable')
})

test('a slowdown affects the three-second window instead of retaining a historical average', () => {
  const meter = new RollingOutputSpeed()
  meter.begin(0)
  for (let i = 1; i <= 6; i++) meter.observe('a', i * 50, i * 500)
  assert.equal(meter.rate(3000), 100)
  for (let i = 1; i <= 6; i++) meter.observe('a', 300 + i * 10, 3000 + i * 500)
  assert.equal(meter.rate(6000), 20)
})

test('multiple response segments contribute their increments, not their cumulative totals', () => {
  const meter = new RollingOutputSpeed()
  meter.begin(0)
  meter.observe('a', 10, 500)
  meter.observe('a', 10, 600)
  meter.observe('b', 20, 1000)
  assert.equal(meter.rate(1000), 30)
  meter.observe('a', 15, 1500)
  assert.equal(meter.rate(1500), 35 / 1.5)
})

test('suffix token merges can correct a count without showing a negative speed', () => {
  const meter = new RollingOutputSpeed()
  meter.begin(0)
  meter.observe('a', 10, 500)
  meter.observe('a', 9, 1000)
  assert.equal(meter.rate(1000), 9)
  assert.equal(meter.rate(3500), 0)
  for (const value of [-1, 1.5, Infinity, NaN]) meter.observe('a', value, 4000)
  assert.equal(meter.rate(4000), 0)
})

for (const text of ['hello world development streaming', '正在实时输出中文，速度不能突然消失。', 'const x = () => ({ value: 42 });\nconsole.log(x());', '👩‍💻✨ hello，世界！', '<|endoftext|>']) {
  test(`fragmented streaming BPE agrees with complete text: ${text.slice(0, 18)}`, () => {
    const counter = new StreamTokenCounter(count)
    let total = 0
    for (let i = 0; i < text.length; i++) total = counter.append(text[i])
    assert.equal(total, count(text), 'WebSocket fragment boundaries must not inflate tokens')
  })
}

test('long streams retain bounded suffix context without losing committed output', () => {
  const counter = new StreamTokenCounter(count)
  const text = 'This is a long stream. 中文内容持续生成。 const x = 42;\n'.repeat(800)
  let total = 0
  for (let i = 0; i < text.length; i += 200) total = counter.append(text.slice(i, i + 200))
  const expected = count(text)
  assert.ok(Math.abs(total - expected) / expected < 0.01, `${total} differs from ${expected}`)
})
