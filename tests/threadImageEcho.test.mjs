import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/threadMessageMerge.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const { deliveredQueuedMessageIdsFromHistory, insertDeliveredLocalMessage, insertRemoteUserMessage, mergeObservedUserMessages, preserveLocalQueuedMessages, preserveUserMessageImages, reconcileDeliveredLocalMessage, startsNewAssistantStreamSegment } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`,
)
function userMessage(id, turnId, text, extra = {}) {
  return { id, role: 'user', turnId, text, createdAt: '2026-10-12T15:00:00.000Z', ...extra }
}

test('request identity binds a text-only event to the complete image message, even before React commits', () => {
  const image = { name: 'photo.png', previewUrl: 'data:image/png;base64,aaa' }
  const local = userMessage('queued-first', undefined, 'same text', { images: [image] })
  const event = userMessage('remote-user-item-first', 'turn-first', 'same text', { sourceItemId: 'item-first' })
  const bound = insertRemoteUserMessage([local], event, local.id)
  assert.deepEqual(bound, [{ ...local, turnId: 'turn-first', sourceItemId: 'item-first' }])
  assert.equal(startsNewAssistantStreamSegment([local], event, local.id), false)
  assert.deepEqual(insertRemoteUserMessage(bound, event, local.id), bound)
  assert.deepEqual(mergeObservedUserMessages([local], bound), bound)
})

test('explicit request identity never consumes another image or a prior turn', () => {
  const a = userMessage('queued-a', 'turn-a', 'same', { images: [{ name: 'a', previewUrl: 'data:a' }] })
  const b = userMessage('queued-b', 'turn-b', 'same', { images: [{ name: 'b', previewUrl: 'data:b' }] })
  const remote = userMessage('remote-user-b', 'turn-b', 'same', { sourceItemId: 'server-b' })
  assert.deepEqual(insertRemoteUserMessage([a, b], remote, b.id), [a, { ...b, sourceItemId: 'server-b' }])
  assert.deepEqual(insertRemoteUserMessage([a, b], remote, 'queued-unknown'), [a, b, remote])
  assert.deepEqual(insertRemoteUserMessage([a], remote, a.id), [a, remote])
})

test('history restores images by exact item identity rather than same text or order', () => {
  const a = userMessage('queued-a', 'turn-a', 'same', { sourceItemId: 'server-a', images: [{ name: 'a', previewUrl: 'data:a' }] })
  const b = userMessage('queued-b', 'turn-b', 'same', { sourceItemId: 'server-b', images: [{ name: 'b', previewUrl: 'data:b' }] })
  const bare = userMessage('unrelated', 'turn-a', 'same')
  const historyA = userMessage('server-a', 'turn-a', 'same')
  const historyB = userMessage('server-b', 'turn-b', 'same')
  assert.deepEqual(preserveUserMessageImages([bare, historyB, historyA], [a, b]), [
    bare, { ...historyB, images: b.images }, { ...historyA, images: a.images },
  ])
})

test('an image answer confirmed by the socket before HTTP is not added again under its original filename', () => {
  const text = '1. 请提供截图\n答：已附加图片'
  const remote = userMessage('remote-user-answer', 'turn-live', text, {
    sourceItemId: 'answer', images: [{ name: 'server-uuid.png', previewUrl: 'data:image/png;base64,aaa' }],
  })
  const local = userMessage('queued-answer', 'turn-live', text, {
    images: [{ name: 'image.png', previewUrl: 'data:image/png;base64,aaa' }],
  })
  assert.deepEqual(insertDeliveredLocalMessage([remote], local, new Set()), [remote])
  assert.deepEqual(reconcileDeliveredLocalMessage([remote, local], local.id, 'turn-live', new Set()), [remote])
  assert.deepEqual(preserveLocalQueuedMessages([{ ...remote, id: 'answer' }], [local]), [{ ...remote, id: 'answer' }])
})

test('server filenames cannot make different image answers or an earlier identical answer disappear', () => {
  const image = { name: 'upload-uuid.png', previewUrl: 'data:image/png;base64,aaa' }
  const remote = userMessage('remote-user-answer', 'turn-live', 'same answer', { sourceItemId: 'answer', images: [image] })
  const local = userMessage('queued-answer', 'turn-live', 'same answer', {
    images: [{ name: 'image.png', previewUrl: 'data:image/png;base64,bbb' }],
  })
  assert.deepEqual(insertDeliveredLocalMessage([remote], local, new Set()), [remote, local])
  const repeated = { ...local, images: [{ ...image, name: 'image.png' }] }
  assert.deepEqual(insertDeliveredLocalMessage([remote], repeated, new Set(['answer'])), [remote, repeated])
  assert.deepEqual(insertDeliveredLocalMessage([remote], { ...repeated, turnId: 'turn-next' }, new Set()),
    [remote, { ...repeated, turnId: 'turn-next' }])
})

test('history confirms an image delivery after a lost receipt even when storage renames the image', () => {
  const queued = { id: 'queued-answer', text: 'same answer', images: [{ name: 'image.png', mediaType: 'image/png', data: 'aaa' }],
    sendAttempt: { at: '2026-10-12T15:00:00.000Z', inTurnId: 'turn-live' } }
  const history = userMessage('server-answer', 'turn-live', queued.text, {
    images: [{ name: 'upload-uuid.png', previewUrl: 'data:image/png;base64,aaa' }],
  })
  assert.deepEqual([...deliveredQueuedMessageIdsFromHistory([queued], [history])], [queued.id])
  assert.equal(deliveredQueuedMessageIdsFromHistory([queued], [{ ...history,
    images: [{ name: 'image.png', previewUrl: 'data:image/png;base64,bbb' }],
  }]).size, 0)
})
