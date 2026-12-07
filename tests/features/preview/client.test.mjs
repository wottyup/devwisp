import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
const source = await readFile(new URL('../../../src/features/preview/client.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { createPreviewClient, readPreviewMessage, PreviewRequestError } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'))
const target = { connectionId: 'connection-a', revision: '3' }
const session = { id: 'preview-a', connectionId: 'connection-a', targetRevision: '3', address: 'http://localhost:3000/', resourcePath: '/api/v1/preview/content/'+'a'.repeat(43)+'/', bridgeToken: 'bridge-only', expiresAt: Date.now()+30000, capabilities: { http: true, websocket: true, elements: false, screenshot: false } }

test('control requests keep bearer credentials out of frame URLs and preserve request IDs', async () => {
  const requests = []
  const client = createPreviewClient({ endpoint: 'https://remote.test', token: 'private-pairing-token', fetch: async (url, options) => { requests.push({ url, options }); return Response.json(session) } })
  await client.create(session.address, target, 'stable-request-id')
  await client.create(session.address, target, 'stable-request-id')
  assert.equal(requests[0].options.headers.Authorization, 'Bearer private-pairing-token')
  assert.equal(requests[0].options.credentials, 'omit')
  assert.equal(JSON.parse(requests[0].options.body).requestId, JSON.parse(requests[1].options.body).requestId)
  assert.doesNotMatch(client.resourceUrl(session), /private-pairing-token|localhost/)
})
test('failed response, unconfirmed creation and unavailable integration stay distinct', async () => {
  for (const [response, code] of [[() => { throw Error('disconnected') }, 'result-unconfirmed'], [() => new Response('{"id":', { status: 200 }), 'result-unconfirmed'], [() => new Response('', { status: 404 }), 'not-mounted'], [() => Response.json({ code: 'target-changed' }, { status: 409 }), 'target-changed']]) {
    const client = createPreviewClient({ endpoint: 'https://remote.test', token: 'qa', fetch: response })
    await assert.rejects(client.create(session.address, target, 'id'), error => error instanceof PreviewRequestError && error.code === code)
  }
})
test('mismatched targets and resource URLs escaping the grant are rejected', async () => {
  const client = createPreviewClient({ endpoint: 'https://remote.test', token: 'qa', fetch: async () => Response.json({ ...session, connectionId: 'other' }) })
  await assert.rejects(client.create(session.address, target, 'id'), error => error.code === 'target-changed')
  for (const path of ['https://evil.test/', '/api/v1/codex/threads', session.resourcePath+'../../../codex/threads', session.resourcePath+'../'+'b'.repeat(43)+'/']) assert.throws(() => client.resourceUrl({ ...session, resourcePath: path }))
  for (const endpoint of ['https://user:secret@remote.test/', 'file:///tmp', 'https://remote.test/nested']) assert.throws(() => createPreviewClient({ endpoint, token: 'qa' }))
})
test('bridge accepts only its actual sandboxed frame, session, token and known message shape', () => {
  const frame = {}, value = { channel: 'devwisp-preview', sessionId: session.id, token: session.bridgeToken, type: 'document-ready' }
  const event = { source: frame, origin: 'null', data: value }
  assert.equal(readPreviewMessage(event, frame, session), value)
  for (const invalid of [{ ...event, source: {} }, { ...event, origin: 'https://evil.test' }, { ...event, data: { ...value, token: 'other' } }, { ...event, data: { ...value, sessionId: 'old-navigation' } }, { ...event, data: { ...value, type: 'send-message' } }, { ...event, data: [] }]) assert.equal(readPreviewMessage(invalid, frame, session), null)
})
