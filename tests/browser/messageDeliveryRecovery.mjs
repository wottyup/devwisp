import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-delivery-browser-'))
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
let browser, server
const errors = []

try {
  await cp(join(repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<div id="root"></div><script type="module" src="/app.tsx"></script>')
  await writeFile(join(qa, 'app.tsx'), `
    import { createRoot } from 'react-dom/client'
    import { useDevWisp } from './src/hooks/useDevWisp'
    const noop = () => {}
    function App() {
      const remote = useDevWisp('delivery-test', noop, {
        initialThreadId: 'delivery-thread', initialEngine: 'codex', loadModels: false,
      })
      window.qaRemote = remote
      return <div>{remote.connection}</div>
    }
    createRoot(document.getElementById('root')).render(<App />)
  `)
  server = await createServer({ configFile: false, root: qa, plugins: [react()], cacheDir: join(qa, '.vite'),
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })

  async function scenario(saved, legacy = false) {
    const context = await browser.newContext()
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', error => errors.push(error.message))
    const state = { attempts: [], aborts: 4, queue: [], delivered: false }
    const thread = { id: 'delivery-thread', engine: 'codex', name: 'Delivery recovery', cwd: '/qa', status: { type: 'idle' }, turns: [] }
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') {
        socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
      }
    }))
    await context.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname
      let json = {}
      if (path.endsWith('/history-download')) return route.fulfill({ status: 404, json: { detail: 'Legacy history fixture' } })
      if (path.endsWith('/submit')) {
        const payload = request.postDataJSON()
        state.attempts.push(payload)
        if (saved === 'queued' && !state.queue.some(item => item.id === payload.id)) {
          state.queue.push({ ...payload, deliveryState: 'pending' })
        }
        if (saved === 'sent') state.delivered = true
        if (state.aborts-- > 0) return route.abort('failed')
        json = { sent: true, queue: state.queue }
      } else if (path.includes('/delivery/')) {
        if (legacy) return route.fulfill({ status: 404, json: { detail: 'Legacy delivery fixture' } })
        const message = state.queue[0]
        json = state.delivered ? { state: 'sent' }
          : message ? { state: 'queued', message: { id: message.id, deliveryState: message.deliveryState, webTools: message.webTools } }
            : { state: 'missing' }
      } else if (path.endsWith('/status')) json = { available: true, connected: true, handedOff: false, workspace: '/qa' }
      else if (path.endsWith('/threads')) json = [thread]
      else if (path.endsWith('/threads/delivery-thread')) json = thread
      else if (path.endsWith('/queue/delivery-thread')) json = { queue: state.queue }
      else if (path.endsWith('/models')) json = []
      else if (path.endsWith('/pins') || path.endsWith('/scheduled-thread-ids')) json = { thread_ids: [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
      else if (path.endsWith('/translated-inputs')) json = { messages: [] }
      return route.fulfill({ json })
    })
    await page.goto(server.resolvedUrls.local[0], { timeout: 60_000 })
    await page.waitForFunction(() => window.qaRemote?.connection === 'connected' && window.qaRemote.activeThread?.id === 'delivery-thread')
    const send = () => page.evaluate(async () => {
      let delivery
      const accepted = await window.qaRemote.sendMessage({ prompt: 'Keep this attachment',
        images: [{ name: 'qa.png', mediaType: 'image/png', data: 'aGVsbG8=' }],
        webTools: { search: false, fetch: false }, onDeliveryStatus: status => { delivery = status } })
      return { accepted, delivery }
    })
    return { context, page, state, send }
  }

  for (const legacy of [false, true]) {
    const run = await scenario('queued', legacy)
    assert.deepEqual(await run.send(), { accepted: true, delivery: 'queued' })
    assert.equal(run.state.attempts.length, 4)
    assert.equal(run.state.queue.length, 1)
    assert.deepEqual(run.state.queue[0].images, run.state.attempts[0].images)
    await run.page.waitForFunction(() => window.qaRemote.error === null && window.qaRemote.queuedMessages.length === 1)
    await run.context.close()
  }
  {
    const run = await scenario('sent')
    assert.deepEqual(await run.send(), { accepted: true, delivery: 'sent' })
    assert.equal(run.state.attempts.length, 4)
    await run.page.waitForFunction(() => window.qaRemote.error === null)
    await run.context.close()
  }
  {
    const run = await scenario('missing')
    assert.deepEqual(await run.send(), { accepted: false, delivery: undefined })
    assert.match(await run.page.evaluate(() => window.qaRemote.error), /发送结果尚未确认/)
    assert.deepEqual(await run.send(), { accepted: true, delivery: 'sent' })
    assert.equal(run.state.attempts.length, 5)
    for (const attempt of run.state.attempts) assert.deepEqual(attempt, run.state.attempts[0])
    await run.context.close()
  }
  assert.deepEqual(errors, [])
  console.log('PASS queued and delivered recovery, older servers, preserved attachments and manual retry identity')
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
