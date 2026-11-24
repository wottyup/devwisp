import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/collaborationEvents.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { visibleCollaborationEvents } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const legacy = '成员需要你的回答或审批，请打开成员会话处理。'
const current = '成员需要你的回答或审批，请在全局弹窗中处理。'

test('current pause reason appears once while earlier notices and attachments survive', () => {
  const reason = '成员尚未确认任务完成或验证通过，后续分工已暂停；处理后可继续。'
  const earlier = { role: 'system', text: reason }, reply = { role: 'coder', text: '尚未完成验证' }, latest = { role: 'system', text: reason }
  assert.deepEqual(visibleCollaborationEvents([earlier, reply, latest], reason), [earlier, reply])
  assert.deepEqual(visibleCollaborationEvents([earlier, reply, latest]), [earlier, reply, latest])
  const attached = { ...latest, documents: [{ name: '成果.md' }] }
  assert.deepEqual(visibleCollaborationEvents([reply, attached], reason), [reply, attached])
  assert.deepEqual(visibleCollaborationEvents([latest, reply], reason), [latest, reply])
})

test('old approval wait noise does not crowd out member replies and real task events', () => {
  const first = { id: 1, role: 'human', text: 'Please implement this' }
  const reply = { id: 2, role: 'coder', text: 'Implementation details' }
  const paused = { id: 53, role: 'system', text: 'Work paused due to a real file conflict' }
  const noise = Array.from({ length: 50 }, (_, index) => ({ id: index + 3, role: 'system', text: index % 2 ? legacy : ` ${current}\n` }))
  const input = [first, reply, ...noise, paused]
  assert.deepEqual(visibleCollaborationEvents(input), [first, reply, paused])
  assert.equal(input.length, 53)
})

test('matching user/member text and events with attachments remain available', () => {
  const keep = [
    { id: 1, role: 'human', text: legacy },
    { id: 2, role: 'coder', text: current },
    { id: 3, role: 'system', text: legacy, documents: [{ name: 'evidence.txt', content: 'keep' }] },
    { id: 4, role: 'system', text: current, images: [{ name: 'evidence.png' }] },
    { id: 5, role: 'system', text: legacy + '\nActual detail needing attention' },
  ]
  assert.deepEqual(visibleCollaborationEvents(keep), keep)
  assert.deepEqual(visibleCollaborationEvents([{ id: 6, role: 'system', text: legacy, images: [], documents: [] }]), [])
})
