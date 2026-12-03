import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { afterEach, beforeEach, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import ts from 'typescript'

const modules = new Map()
async function typescriptModuleUrl(url) {
  if (modules.has(url.href)) return modules.get(url.href)
  let compiled = ts.transpileModule(await readFile(url, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText
  for (const match of [...compiled.matchAll(/from ['"]([^'"]+)['"]/g)]) {
    const dependency = match[1]
    const resolved = dependency.startsWith('.')
      ? await typescriptModuleUrl(new URL(`${dependency}.ts`, url)) : import.meta.resolve(dependency)
    compiled = compiled.replace(match[0], `from '${resolved}'`)
  }
  const result = `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
  modules.set(url.href, result)
  return result
}
const { devwispClient, RemoteApiError } = await import(await typescriptModuleUrl(new URL('../src/lib/devwispClient.ts', import.meta.url)))
const { readHistoryDownload } = await import(await typescriptModuleUrl(new URL('../src/lib/historyDownload.ts', import.meta.url)))
const originalFetch = globalThis.fetch, originalWindow = globalThis.window
const CHUNK = 128 * 1024
let sequence = 0, calls, token
beforeEach(() => {
  calls = []
  token = `history-download-test-${++sequence}`
  globalThis.window = { setTimeout(callback) { queueMicrotask(callback) } }
})
afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalWindow === undefined) delete globalThis.window
  else globalThis.window = originalWindow
})

function snapshot(payload, id = 'a'.repeat(32)) {
  const raw = Buffer.from(JSON.stringify(payload)), body = gzipSync(raw)
  const manifest = { threadId: payload.id, downloadId: id, encoding: 'gzip',
    totalBytes: body.length, decodedBytes: raw.length, chunkBytes: CHUNK }
  return { manifest, body }
}
function piece(snap, offset, headers = {}) {
  const data = snap.body.subarray(offset, offset + CHUNK)
  return new Response(data, { status: 206, headers: {
    'Content-Range': `bytes ${offset}-${offset + data.length - 1}/${snap.body.length}`, ...headers,
  } })
}
function brokenBody() {
  return new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode('{"id":'))
    controller.error(new TypeError('terminated: response body was truncated'))
  } }), { status: 200 })
}
function install(handler) {
  globalThis.fetch = async (path, init) => {
    assert.equal(init.headers.Authorization, `Bearer ${token}`)
    const url = new URL(path, 'http://localhost')
    calls.push(url)
    return handler(url, init)
  }
}
const thread = (id = 'history') => ({ id, turns: [{ id: 'turn', status: 'completed', items: [
  { id: 'user', type: 'userMessage', content: [{ type: 'text', text: '旧对话 🙂' },
    { type: 'localImage', data: 'aW1hZ2U=', mediaType: 'image/png' }] },
  { id: 'reply', type: 'agentMessage', text: '完整回答' },
] }] })

test('a truncated 200 switches to chunks, retries only the failed part, and remembers successful transport', async () => {
  const payload = thread()
  payload.turns[0].items[1].text = randomBytes(400_000).toString('base64')
  const snap = snapshot(payload), counts = new Map()
  assert.ok(snap.body.length > CHUNK * 2)
  install(async url => {
    if (!url.pathname.endsWith('/history-download')) return brokenBody()
    if (!url.searchParams.has('download_id')) return Response.json(snap.manifest)
    const offset = Number(url.searchParams.get('offset'))
    counts.set(offset, (counts.get(offset) || 0) + 1)
    if (offset === CHUNK && counts.get(offset) === 1) return brokenBody()
    if (offset === 0) await new Promise(resolve => setImmediate(resolve))
    return piece(snap, offset)
  })
  assert.deepEqual(await devwispClient.readThread(token, payload.id), payload)
  assert.equal(calls.filter(url => !url.pathname.endsWith('/history-download')).length, 1)
  for (const [offset, count] of counts) assert.equal(count, offset === CHUNK ? 2 : 1)
  const previous = calls.length
  assert.deepEqual(await devwispClient.readThread(token, payload.id), payload)
  assert.ok(calls.slice(previous).every(url => url.pathname.endsWith('/history-download')))
})

test('recovered history continues incremental merging without losing unchanged messages or images', async () => {
  const payload = thread('incremental'), full = snapshot({ ...payload, historySync: { revision: 'r1' } })
  const delta = snapshot({ id: payload.id, turns: [{ id: 'turn', status: 'completed', items: [
    { id: 'reply', type: 'agentMessage', text: '更新回答' },
  ] }], historySync: { revision: 'r2', baseRevision: 'r1', turnIds: ['turn'],
    itemIds: { turn: ['user', 'reply'] }, workspaceTurnIds: [] } }, 'b'.repeat(32))
  install(url => {
    if (!url.pathname.endsWith('/history-download')) return brokenBody()
    if (!url.searchParams.has('download_id')) return Response.json(url.searchParams.get('since') === 'r1' ? delta.manifest : full.manifest)
    return piece(url.searchParams.get('download_id') === full.manifest.downloadId ? full : delta, 0)
  })
  const first = await devwispClient.readThread(token, payload.id)
  assert.equal(first.historyContentRevision, 'r1')
  const second = await devwispClient.readThread(token, payload.id)
  assert.equal(second.historyContentRevision, 'r2')
  assert.deepEqual(second.turns[0].items[0], payload.turns[0].items[0])
  assert.equal(second.turns[0].items[1].text, '更新回答')
  assert.equal(calls.filter(url => url.searchParams.get('since') === 'r1').length, 1)
})

test('old servers retain bounded full-response retries when the recovery endpoint is absent', async () => {
  install(url => url.pathname.endsWith('/history-download')
    ? Response.json({ detail: 'Not Found' }, { status: 404 }) : brokenBody())
  await assert.rejects(devwispClient.readThread(token, 'legacy'), /truncated/)
  assert.equal(calls.filter(url => !url.pathname.endsWith('/history-download')).length, 4)
  assert.equal(calls.filter(url => url.pathname.endsWith('/history-download')).length, 1)
})

test('ordinary HTTP errors do not become repeated chunk downloads', async () => {
  for (const status of [401, 403, 404, 409, 503]) {
    const before = calls.length
    install(() => Response.json({ detail: 'explicit failure' }, { status }))
    await assert.rejects(devwispClient.readThread(token, `error-${status}`), error => error instanceof RemoteApiError && error.status === status)
    assert.equal(calls.length - before, 1)
  }
})

test('expired snapshots restart once and never loop indefinitely', async () => {
  const payload = thread('expired'), snap = snapshot(payload)
  let manifests = 0
  install(url => {
    if (!url.pathname.endsWith('/history-download')) return brokenBody()
    if (!url.searchParams.has('download_id')) { manifests++; return Response.json(snap.manifest) }
    return manifests === 1 ? Response.json({ detail: 'expired' }, { status: 410 }) : piece(snap, 0)
  })
  assert.deepEqual(await devwispClient.readThread(token, payload.id), payload)
  assert.equal(manifests, 2)
  manifests = 0
  install(url => {
    if (!url.pathname.endsWith('/history-download')) return brokenBody()
    if (!url.searchParams.has('download_id')) { manifests++; return Response.json({ ...snap.manifest, threadId: 'always-expired' }) }
    return Response.json({ detail: 'expired' }, { status: 410 })
  })
  await assert.rejects(devwispClient.readThread(token, 'always-expired'), error => error.status === 410)
  assert.equal(manifests, 2)
})

test('a wrong range is retried and never returned as partial history', async () => {
  const snap = snapshot(thread('wrong-range'))
  install(url => {
    if (!url.pathname.endsWith('/history-download')) return brokenBody()
    if (!url.searchParams.has('download_id')) return Response.json(snap.manifest)
    return piece(snap, 0, { 'Content-Range': 'bytes 1-2/3' })
  })
  await assert.rejects(devwispClient.readThread(token, 'wrong-range'), /片段传输不完整/)
  assert.equal(calls.filter(url => url.searchParams.has('download_id')).length, 4)
})

test('pausing history sync aborts all in-flight chunks without publishing a result', async () => {
  const payload = thread('aborted')
  payload.turns[0].items[1].text = randomBytes(400_000).toString('base64')
  const snap = snapshot(payload)
  let markStarted, started = new Promise(resolve => { markStarted = resolve })
  install((url, init) => {
    if (!url.pathname.endsWith('/history-download')) return brokenBody()
    if (!url.searchParams.has('download_id')) return Response.json(snap.manifest)
    markStarted()
    return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }))
  })
  const pending = devwispClient.readThread(token, payload.id)
  await started
  devwispClient.pauseHistorySync(token)
  await assert.rejects(pending, error => error.name === 'AbortError')
  assert.ok(calls.filter(url => url.searchParams.has('download_id')).length <= 2)
})

test('invalid manifests fail before allocating or downloading history', async () => {
  const snap = snapshot(thread())
  for (const change of [{ threadId: 'another' }, { downloadId: '../bad' }, { encoding: 'identity' },
    { totalBytes: 0 }, { totalBytes: 65 * 1024 * 1024 }, { decodedBytes: 129 * 1024 * 1024 }, { chunkBytes: 1 }]) {
    let chunks = 0
    await assert.rejects(readHistoryDownload('history', async () => ({ ...snap.manifest, ...change }),
      async () => { chunks++; return snap.body }, new AbortController().signal), /下载信息无效/)
    assert.equal(chunks, 0)
  }
})

test('short chunks, wrong decoded length and malformed JSON are not accepted', async () => {
  const snap = snapshot(thread()), signal = new AbortController().signal
  await assert.rejects(readHistoryDownload('history', async () => snap.manifest,
    async () => snap.body.subarray(1), signal), /片段传输不完整/)
  await assert.rejects(readHistoryDownload('history', async () => ({ ...snap.manifest, decodedBytes: 1 }),
    async () => snap.body, signal), /下载长度不匹配/)
  const body = gzipSync(Buffer.from('{broken'))
  await assert.rejects(readHistoryDownload('history', async () => ({ ...snap.manifest, totalBytes: body.length, decodedBytes: 7 }),
    async () => body, signal), SyntaxError)
})
