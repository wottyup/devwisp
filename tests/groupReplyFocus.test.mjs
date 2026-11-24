import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'
import { screenshotReply, englishReply, detailText } from './fixtures/groupReplySample.mjs'

const source = await readFile(new URL('../src/lib/groupReplyFocus.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { groupReplyFocus } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const highlights = (text) => groupReplyFocus(text).highlights.join('\n\n')

test('screenshot reply emphasizes completion, unverified work and the user decision', () => {
  const focus = groupReplyFocus(screenshotReply)
  assert(focus.folded)
  assert.match(highlights(screenshotReply), /任务 r4 已完成/)
  assert.match(highlights(screenshotReply), /尚未在真机运行/)
  assert.match(highlights(screenshotReply), /请确认真机测试设备/)
  assert.doesNotMatch(highlights(screenshotReply), /I have all the material|The file is created|语音包导入|引擎初始化|米读组抽查/)
})

test('English outcomes, failures inside detail lists and decisions remain visible', () => {
  const value = highlights(englishReply)
  assert.match(value, /Task r2 completed|24 tests passed/)
  assert.match(value, /Blocker: physical-device verification|Please confirm which device/)
  assert.doesNotMatch(value, /Let me inspect|文件 12/)
})

test('short answers stay complete including questions and errors', () => {
  for (const text of ['已经修好，刷新即可。', '请确认设备？', '构建失败，缺少签名。', '这段普通回答保持原样。']) assert.equal(groupReplyFocus(text).folded, false)
})

test('thoughts and code cannot impersonate results or critical requests', () => {
  const text = `<think>测试失败，请确认我的内部猜测。</think>\n\n\`\`\`md\n## 结果\n已完成：只是代码样例。\n需要你提供密码。\n\`\`\`\n\n    验证失败：缩进代码样例。\n\n**结论**\n\n任务 r1 已完成：配置保存正常。\n\n### 变更内容\n\n${detailText}`
  assert.match(highlights(text), /任务 r1 已完成/)
  assert.doesNotMatch(highlights(text), /内部猜测|代码样例|提供密码/)
})

test('unstructured replies use a conservative original excerpt without inventing success', () => {
  const text = `我先检查所有文件。\n\n这个方案可以按两步实施，先准备数据再生成报表。\n\n${detailText}`
  const focus = groupReplyFocus(text)
  assert(focus.folded)
  assert.equal(focus.preview, '这个方案可以按两步实施，先准备数据再生成报表。')
  assert.deepEqual(focus.highlights, [])
})

test('all-critical long replies are never hidden merely for exceeding a length threshold', () => {
  const text = Array.from({ length: 15 }, (_, index) => `- 风险 ${index + 1}：签名与设备验证尚未完成，需要你确认设备。`).join('\n')
  assert.equal(groupReplyFocus(text).folded, false)
})

test('warnings and pending tests remain visible even under a change-details heading', () => {
  const text = `## 变更内容\n\n${detailText}\n\n- 构建失败：缺少 SDK。\n- 未测试：真机录音。\n- 是否继续使用旧版本？`
  const value = highlights(text)
  for (const expected of ['构建失败', '未测试', '是否继续']) assert(value.includes(expected))
  assert.doesNotMatch(value, /文件 12/)
})

test('a conclusion after an inline thought closing tag is not swallowed', () => {
  const text = `<analysis>我先检查。${'内部过程。'.repeat(100)}</analysis>任务 r3 已完成：已交付清单。`
  assert.match(highlights(text), /任务 r3 已完成/)
  assert.doesNotMatch(highlights(text), /内部过程/)
})

test('CRLF and nested list continuations keep original links and validation caveats', () => {
  const text = screenshotReply.replaceAll('\n', '\r\n')
  const value = highlights(text)
  assert.match(value, /\[on-device-verification-checklist.md\]\(<wotty-Aivoice-chat\/docs/)
  assert.match(value, /尚未在真机/)
  assert.equal(text, screenshotReply.replaceAll('\n', '\r\n'))
})

test('large code-only or thought-only replies remain available without fabricated conclusions', () => {
  for (const text of ['```js\n' + 'console.log("failed");\n'.repeat(60) + '```', '<think>' + '测试失败。'.repeat(100)]) {
    const focus = groupReplyFocus(text)
    assert(focus.folded)
    assert.deepEqual(focus.highlights, [])
    assert.equal(focus.preview, '')
  }
})

test('long successful checklists remain details while a failed check stays visible', () => {
  const text = `任务 r1 已完成：检查结束。\n\n## 验证明细\n\n${Array.from({ length: 30 }, (_, index) => `- 验证 ${index + 1}：安装与资源检查通过。`).join('\n')}\n- 验证失败：真机录音仍需处理。`
  assert(groupReplyFocus(text).folded)
  assert.match(highlights(text), /任务 r1 已完成|验证失败/)
  assert.doesNotMatch(highlights(text), /验证 30/)
})

test('reasoning headings and even short explicit thought tags do not impersonate the final answer', () => {
  const text = `## 思考过程\n\n验证失败，请确认我的内部推测。${'继续分析。'.repeat(100)}\n\n## 结论\n\n任务 r2 已完成：配置正常。`
  assert.match(highlights(text), /配置正常/)
  assert.doesNotMatch(highlights(text), /内部推测|继续分析/)
  assert(groupReplyFocus('<think>我先检查文件。</think>\n\n已完成：保存正常。').folded)
})

test('nested list warnings are not mistaken for indented code', () => {
  const text = `## 变更内容\n\n${detailText}\n\n    - 风险：真机测试尚未执行。`
  assert.match(highlights(text), /真机测试尚未执行/)
})
