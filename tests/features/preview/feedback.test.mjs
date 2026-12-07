import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
const compile = source => 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText).toString('base64')
const client = compile(await readFile(new URL('../../../src/features/preview/client.ts', import.meta.url), 'utf8'))
const code = (await readFile(new URL('../../../src/features/preview/feedback.ts', import.meta.url), 'utf8')).replace("from './client'", `from '${client}'`)
const { readFeedbackMessage, bindFeedbackDraft, feedbackCommand, feedbackClip } = await import(compile(code))
const frame = {}, session = { id: 'preview', bridgeToken: 'token', address: 'http://localhost:3000/' }
const document = { documentId: 'doc-1', url: session.address, viewport: { width: 390, height: 600, scrollX: 0, scrollY: 240, scale: 1 } }
const selection = { requestId: 'pick-1', kind: 'element', rect: { x: 10, y: 20, width: 100, height: 80 }, text: '宽一点', selector: '#target' }
const event = { source: frame, origin: 'null', data: { channel: 'devwisp-preview', sessionId: session.id, token: session.bridgeToken, type: 'feedback-selection', document, selection } }

test('feedback accepts only its opaque source window, token, session and bounded geometry', () => {
  assert.equal(readFeedbackMessage(event, frame, session).selection.text, '宽一点')
  for (const changed of [{ source: {} }, { origin: 'https://evil.test' }, { data: { ...event.data, sessionId: 'other' } }, { data: { ...event.data, token: 'wrong' } }, { data: { ...event.data, document: { ...document, url: 'https://evil.test/' } } }]) assert.equal(readFeedbackMessage({ ...event, ...changed }, frame, session), null)
  for (const rect of [{ ...selection.rect, x: -1 }, { ...selection.rect, width: NaN }, { ...selection.rect, width: 400 }, { ...selection.rect, height: 0 }]) assert.equal(readFeedbackMessage({ ...event, data: { ...event.data, selection: { ...selection, rect } } }, frame, session), null)
})
test('bridge fields are whitelisted and oversized page text or selectors are rejected', () => {
  const input = structuredClone(event.data)
  input.document.viewport.secret = 'not copied'; input.selection.file = '/fake/source.ts'
  const result = readFeedbackMessage({ ...event, data: input }, frame, session)
  assert.equal(result.document.viewport.secret, undefined); assert.equal(result.selection.file, undefined)
  for (const extra of [{ text: 'a'.repeat(1501) }, { selector: 'x'.repeat(513) }]) assert.equal(readFeedbackMessage({ ...event, data: { ...event.data, selection: { ...selection, ...extra } } }, frame, session), null)
})
test('a bound draft and immutable command retain the original target and source', () => {
  const input = { scope: 'original', identity: 'revision-1', connectionId: 'a', context: { paneId: 'pane-a' }, validate: async () => true, append: async () => ({ status: 'accepted' }) }
  const binding = bindFeedbackDraft(input, 'a')
  input.scope = 'new'; input.context.paneId = 'pane-b'
  const source = structuredClone({ ...document, ...selection })
  const command = feedbackCommand(binding, source, '这里加宽', new File(['real fixture supplied separately'], 'page.png', { type: 'image/png' }))
  source.rect.width = 2
  assert.equal(command.target.scope, 'original'); assert.equal(command.target.context.paneId, 'pane-a'); assert.equal(command.source.rect.width, 100)
  assert.equal(command.comment, '这里加宽'); assert.equal(typeof command.requestId, 'string')
  assert.throws(() => { command.source.rect.width = 1 }, TypeError)
  assert.equal(command.target.append, undefined)
})
test('invalid or wrong-machine targets and invalid image payloads cannot create a handoff', () => {
  const binding = { scope: 'draft', identity: 'v1', connectionId: 'a', validate: async () => true, append: async () => ({ status: 'accepted' }) }
  assert.throws(() => bindFeedbackDraft(binding, 'b'), /feedback-target-invalid/)
  assert.throws(() => bindFeedbackDraft({ ...binding, scope: '' }, 'a'), /feedback-target-invalid/)
  for (const image of [new File([], 'empty.png', { type: 'image/png' }), new File(['x'], 'text.txt', { type: 'text/plain' }), new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'huge.png', { type: 'image/png' })]) assert.throws(() => feedbackCommand(binding, { ...document, ...selection }, '', image), /capture-invalid/)
})
test('page-reported viewport cannot expand a screenshot into neighboring application UI', () => {
  const savedWidth = globalThis.innerWidth, savedHeight = globalThis.innerHeight, savedStyle = globalThis.getComputedStyle
  globalThis.innerWidth = 1280; globalThis.innerHeight = 850
  try {
    const frame = { clientWidth: 390, clientHeight: 600, getBoundingClientRect: () => ({ x: 300, y: 50, width: 390, height: 600 }) }
    const source = structuredClone({ ...document, ...selection })
    assert.deepEqual(feedbackClip(source, frame), { x: 310, y: 70, width: 100, height: 80 })
    assert.throws(() => feedbackClip({ ...source, viewport: { ...source.viewport, width: 10000 }, rect: { x: 0, y: 0, width: 700, height: 80 } }, frame), /selection-changed/)
    assert.throws(() => feedbackClip({ ...source, rect: { x: 380, y: 0, width: 100, height: 80 } }, frame), /selection-changed/)
    globalThis.getComputedStyle = () => ({ overflowX: 'auto', overflowY: 'auto' })
    frame.parentElement = { parentElement: null, clientLeft: 0, clientTop: 0, clientWidth: 390, clientHeight: 50, offsetWidth: 390, offsetHeight: 50,
      getBoundingClientRect: () => ({ left: 300, top: 50, width: 390, height: 50 }) }
    assert.throws(() => feedbackClip(source, frame), /selection-not-visible/, 'clipped iframe pixels cannot be replaced by adjacent app UI')
  } finally {
    if (savedWidth === undefined) delete globalThis.innerWidth; else globalThis.innerWidth = savedWidth
    if (savedHeight === undefined) delete globalThis.innerHeight; else globalThis.innerHeight = savedHeight
    if (savedStyle === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = savedStyle
  }
})
