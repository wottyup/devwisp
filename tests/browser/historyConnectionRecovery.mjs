import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { cp, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { createServer, preview } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const distRoot = process.env.DEVWISP_BROWSER_DIST_ROOT
const qa = await mkdtemp(join(tmpdir(), 'devwisp-history-recovery-'))
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const errors = []
let browser, server, fragmentState
const chunkBytes = 128 * 1024

const thread = {
  id: 'deepseek:history-recovery', engine: 'deepseek-harness', name: 'Old conversation', cwd: '/qa',
  status: { type: 'idle' }, turns: [{ id: 'turn-1', status: 'completed', items: [
    { id: 'user-1', type: 'userMessage', content: 'Previous question' },
    { id: 'answer-1', type: 'agentMessage', text: 'Previous answer' },
  ] }],
}
const otherThread = {
  id: 'deepseek:other', engine: 'deepseek-harness', name: 'Other conversation', cwd: '/qa',
  status: { type: 'idle' }, turns: [{ id: 'other-turn', status: 'completed', items: [
    { id: 'other-answer', type: 'agentMessage', text: 'Other answer' },
  ] }],
}

async function openScenario({ failures = 0, status = 200, fragmented = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage(), sockets = new Set(), state = { failures, status, attempts: 0, writes: [] }
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.stack || error.message))
  if (fragmented) {
    const payload = structuredClone(thread)
    payload.turns[0].items.splice(1, 0, { id: 'large-answer', type: 'agentMessage', text: randomBytes(300_000).toString('base64') })
    const raw = Buffer.from(JSON.stringify(payload))
    fragmentState = { raw, body: gzipSync(raw), fullReads: 0, manifests: 0, chunks: new Map(), failures: [], methods: [], headers: [] }
    page.on('requestfailed', request => fragmentState.failures.push(request.failure()?.errorText))
  }
  await context.addInitScript((id) => {
    localStorage.setItem('devwisp-token', 'history-recovery-qa')
    localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    if (sessionStorage.getItem('qa.history-recovery-seeded')) return
    sessionStorage.setItem('qa.history-recovery-seeded', 'true')
    sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({
      openPaneIndexes: [0], selectedPaneIndex: 0, threadIdsByPane: { 0: id },
      enginesByPane: { 0: 'deepseek-harness' }, panes: [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0',
    }))
  }, thread.id)
  await context.routeWebSocket('**/api/v1/codex/ws*', socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw))
      if (message.type === 'codex.client.hello') {
        sockets.add(socket)
        socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
      }
    })
    socket.onClose(() => sockets.delete(socket))
  })
  await context.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
    if (request.method() !== 'GET') state.writes.push(path)
    if (path === '/api/v1/workbench/context') return route.fulfill({ status: 404, json: { detail: 'Legacy history fixture' } })
    if (fragmented && (path === '/api/v1/codex/threads/' + thread.id || path === '/api/v1/codex/threads/' + thread.id + '/history-download')) {
      return route.continue()
    }
    let json = {}
    if (path === '/api/v1/codex/threads/' + thread.id && !url.searchParams.has('activity_only')) {
      state.attempts++
      if (state.failures > 0) { state.failures--; return route.abort('failed') }
      if (state.status !== 200) return route.fulfill({ status: state.status, json: { detail: '找不到这条对话。' } })
      json = thread
    } else if (path.endsWith('/history-download')) return route.fulfill({ status: 404, json: { detail: 'Not Found' } })
    else if (path === '/api/v1/codex/threads/' + otherThread.id) json = otherThread
    else if (path.endsWith('/threads')) json = [thread, otherThread]
    else if (path.endsWith('/web-tools/capabilities')) json = { engines: { 'deepseek-harness': { search: true, fetch: true } } }
    else if (path.endsWith('/web-tools/settings')) json = { provider: 'none', endpoint: '', configured: false }
    else if (path.endsWith('/translated-inputs')) json = { messages: [] }
    else if (path.endsWith('/codex/status')) json = { available: true, connected: true, workspace: '/qa' }
    else if (path.endsWith('/deepseek/status')) json = { available: true, hasApiKey: true, models: [] }
    else if (path.endsWith('/claude/status')) json = { available: true }
    else if (path.endsWith('/antigravity/status')) json = { installed: true, available: false, authenticated: null, models: [] }
    else if (path.endsWith('/models')) json = []
    else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
    else if (path.endsWith('/pins')) json = { thread_ids: [] }
    else if (path.includes('/queue/')) json = { queue: [] }
    else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [] }
    else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
    return route.fulfill({ json })
  })
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await page.locator('.message-composer textarea:visible').first().waitFor({ timeout: 60000 })
  return { page, context, state, sockets }
}

function serveFragmentedHistory(request, response, next) {
  const url = new URL(request.url, 'http://localhost'), path = decodeURIComponent(url.pathname)
  if (!fragmentState || !path.startsWith('/api/v1/codex/threads/' + thread.id)) return next()
  const state = fragmentState
  state.methods.push(request.method)
  state.headers.push(request.headers.authorization)
  if (path === '/api/v1/codex/threads/' + thread.id) {
    state.fullReads++
    // Send real HTTP headers, then terminate before Content-Length bytes.
    // A browser route.abort mock cannot reproduce this body-read failure.
    response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': state.raw.length, Connection: 'close' })
    response.end(state.raw.subarray(0, 4096))
  } else if (!url.searchParams.has('download_id')) {
    state.manifests++
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify({ downloadId: 'a'.repeat(32), threadId: thread.id, encoding: 'gzip',
      totalBytes: state.body.length, decodedBytes: state.raw.length, chunkBytes }))
  } else {
    const offset = Number(url.searchParams.get('offset')), part = state.body.subarray(offset, offset + chunkBytes)
    state.chunks.set(offset, (state.chunks.get(offset) || 0) + 1)
    response.writeHead(206, { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'identity',
      'Content-Range': `bytes ${offset}-${offset + part.length - 1}/${state.body.length}`, 'Content-Length': part.length, Connection: 'close' })
    response.end(offset === chunkBytes && state.chunks.get(offset) === 1 ? part.subarray(0, 4096) : part)
  }
}

try {
  if (distRoot) {
    server = await preview({ configFile: false, root: qa, build: { outDir: resolve(distRoot) },
      plugins: [{ name: 'history-transport-fault', configurePreviewServer(server) { server.middlewares.use(serveFragmentedHistory) } }],
      preview: { host: '127.0.0.1', port: 0 } })
  } else {
    await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
    await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
    await cp(new URL('./webToolsComposerApp.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
    await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
    await writeFile(join(qa, 'package.json'), '{"type":"module"}')
    await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
    server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react(), { name: 'history-transport-fault', configureServer(server) { server.middlewares.use(serveFragmentedHistory) } }],
      optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
      server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
    await server.listen()
  }
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })

  const fragmented = await openScenario({ fragmented: true })
  try {
    await fragmented.page.getByText('Previous answer', { exact: true }).waitFor({ timeout: 20000 })
    assert.equal(await fragmented.page.locator('.remote-error').count(), 0)
    assert.equal(fragmentState.fullReads, 1, 'the entire broken response is not downloaded repeatedly')
    assert.equal(fragmentState.manifests, 1)
    assert.equal(fragmentState.chunks.size, Math.ceil(fragmentState.body.length / chunkBytes))
    for (const [offset, count] of fragmentState.chunks) assert.equal(count, offset === chunkBytes ? 2 : 1)
    assert.equal(fragmentState.failures.filter(error => error === 'net::ERR_CONTENT_LENGTH_MISMATCH').length, 2)
    assert.ok(fragmentState.methods.every(method => method === 'GET'))
    assert.ok(fragmentState.headers.every(value => value === `Bearer ${distRoot ? 'history-recovery-qa' : 'qa'}`))
    assert.deepEqual(fragmented.state.writes, [])
  } finally { await fragmented.context.close(); fragmentState = null }

  const online = await openScenario({ failures: 4 })
  try {
    await online.page.locator('.remote-error').waitFor({ timeout: 15000 })
    assert.match(await online.page.locator('.remote-error').innerText(), /Failed to fetch/)
    assert.equal(online.state.attempts, 4)
    await online.page.locator('.message-composer textarea').fill('Draft retained during recovery')
    await online.page.evaluate(() => window.dispatchEvent(new Event('online')))
    await online.page.getByText('Previous answer', { exact: true }).waitFor()
    assert.equal(online.state.attempts, 5)
    assert.equal(await online.page.locator('.remote-error').count(), 0)
    assert.equal(await online.page.locator('.message-composer textarea').inputValue(), 'Draft retained during recovery')
    assert.deepEqual(online.state.writes, [])
    await online.page.reload({ waitUntil: 'domcontentloaded' })
    await online.page.getByText('Previous answer', { exact: true }).waitFor()
    assert.equal(await online.page.locator('.remote-error').count(), 0)
    assert.deepEqual(online.state.writes, [])
  } finally { await online.context.close() }

  const missing = await openScenario({ status: 404 })
  try {
    await missing.page.locator('.remote-error').waitFor()
    assert.match(await missing.page.locator('.remote-error').innerText(), /找不到这条对话/)
    assert.equal(missing.state.attempts, 1)
    await missing.page.evaluate(() => window.dispatchEvent(new Event('online')))
    await missing.page.waitForTimeout(1200)
    assert.equal(missing.state.attempts, 1, 'a missing thread is not retried on network recovery')
    assert.match(await missing.page.locator('.remote-error').innerText(), /找不到这条对话/)
    assert.deepEqual(missing.state.writes, [])
  } finally { await missing.context.close() }

  const reconnect = await openScenario({ failures: 4 })
  try {
    await reconnect.page.locator('.remote-error').waitFor({ timeout: 15000 })
    assert.equal(reconnect.state.attempts, 4)
    assert.ok(reconnect.sockets.size > 0)
    for (const socket of reconnect.sockets) socket.close({ code: 1000, reason: 'mock restart' })
    await reconnect.page.getByText('Previous answer', { exact: true }).waitFor({ timeout: 15000 })
    assert.equal(reconnect.state.attempts, 5)
    assert.equal(await reconnect.page.locator('.remote-error').count(), 0)
    assert.deepEqual(reconnect.state.writes, [])
  } finally { await reconnect.context.close() }

  const switching = await openScenario({ failures: 4 })
  try {
    await switching.page.locator('.remote-error').waitFor({ timeout: 15000 })
    await switching.page.getByRole('button', { name: /Other conversation/ }).click()
    await switching.page.getByText('Other answer', { exact: true }).waitFor()
    assert.equal(await switching.page.locator('.remote-error').count(), 0)
    await switching.page.getByRole('button', { name: /Old conversation/ }).click()
    await switching.page.getByText('Previous answer', { exact: true }).waitFor()
    assert.equal(switching.state.attempts, 5)
    assert.equal(await switching.page.locator('.remote-error').count(), 0)
    assert.deepEqual(switching.state.writes, [])
  } finally { await switching.context.close() }

  const unrelated = await openScenario({ failures: 4 })
  try {
    await unrelated.page.locator('.remote-error').waitFor({ timeout: 15000 })
    for (const socket of unrelated.sockets) socket.send(JSON.stringify({ type: 'error', message: 'Separate error' }))
    await unrelated.page.locator('.remote-error').getByText('Separate error', { exact: true }).waitFor()
    await unrelated.page.evaluate(() => window.dispatchEvent(new Event('online')))
    await unrelated.page.getByText('Previous answer', { exact: true }).waitFor()
    assert.equal(unrelated.state.attempts, 5)
    assert.match(await unrelated.page.locator('.remote-error').innerText(), /Separate error/)
    assert.deepEqual(unrelated.state.writes, [])
  } finally { await unrelated.context.close() }

  assert.deepEqual(errors, [])
  console.log('history connection recovery: real Content-Length truncation, per-chunk retry, online, reconnect, switching, reload, legacy 404, separate error passed; pageerrors=0')
} finally {
  await browser?.close()
  if (server?.close) await server.close()
  else if (server?.httpServer) await new Promise(resolve => server.httpServer.close(resolve))
  await rm(qa, { recursive: true, force: true })
}
