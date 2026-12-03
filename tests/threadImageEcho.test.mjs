import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/threadMessageMerge.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const { insertRemoteUserMessage, mergeObservedUserMessages, preserveUserMessageImages, startsNewAssistantStreamSegment } = await import(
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
