import assert from 'node:assert/strict'
import { cp, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { historyThread, startAnnotationApiMock } from '../features/composer/annotationApiMock.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(import.meta.dirname, '../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-pane-refresh-browser-'))
const catalog = [{ id: 'refresh-model', model: 'refresh-model', displayName: 'Refresh Model', isDefault: true,
  defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }, { reasoningEffort: 'low' }], inputModalities: ['text', 'image'] }]
let api, server, browser
const passed = []
try {
  api = await startAnnotationApiMock()
  const production = process.env.DEVWISP_PANE_REFRESH_BUILD_DIR
  if (!production) {
    await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(temp, 'src'), { recursive: true })
    await cp(join(repo, 'package.json'), join(temp, 'package.json'))
    await symlink(join(repo, 'node_modules'), join(temp, 'node_modules'), 'dir')
    await writeFile(join(temp, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
    await writeFile(join(temp, 'qa.tsx'), "import { createRoot } from 'react-dom/client'; import App from './src/App'; import './src/styles.css'; createRoot(document.getElementById('root')!).render(<App />)")
  }
  server = await createServer({ root: production || temp, configFile: false, cacheDir: join(temp, 'vite'), plugins: production ? [] : [react()],
    resolve: { alias: { '@': join(temp, 'src') } },
    optimizeDeps: { noDiscovery: true, include: production ? [] : ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base', '@animate-ui/react/icons', 'motion/react', '@animate-ui/react/primitives/base-ui/drawer'] },
    server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [temp, repo, await realpath(join(repo, 'node_modules')), ...(production ? [production] : [])] }, proxy: { '/api': api.origin } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server'] })

  async function scenario(name, run, { panes = 6 } = {}) {
    if (process.env.DEVWISP_PANE_REFRESH_SCENARIO && !name.includes(process.env.DEVWISP_PANE_REFRESH_SCENARIO)) return
    api.reset()
    api.state.threads = Array.from({ length: panes }, (_, i) => ({ ...historyThread('alpha'), id: `refresh-${i}`, name: `Refresh pane ${i}`,
      turns: [{ ...historyThread('alpha').turns[0], id: `turn-${i}`, items: [{ id: `reply-${i}`, type: 'agentMessage', text: `Loaded pane ${i}` }] }] }))
    const context = await browser.newContext({ viewport: { width: 2200, height: 1000 } })
    const errors = [], sockets = [], reads = []
    await context.addInitScript(({ panes }) => {
      localStorage.setItem('devwisp-token', 'pane-refresh-fixture')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.sidebar-collapsed', 'true')
      localStorage.setItem('devwisp.translation-preferences', JSON.stringify({ enabled: false, showTranslated: false, provider: 'microsoft', profileIds: {} }))
      const indexes = Array.from({ length: panes }, (_, i) => i)
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: indexes, selectedPaneIndex: panes - 1,
        threadIdsByPane: Object.fromEntries(indexes.map(i => [i, `refresh-${i}`])), enginesByPane: Object.fromEntries(indexes.map(i => [i, 'codex'])),
        panes: indexes.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: `chat:${panes - 1}` }))
    }, { panes })
    await context.route('**/api/v1/workbench/context', route => route.fulfill({ json: { ownerId: 'pane-refresh-fixture', machineId: 'fixture-machine', connectionId: 'fixture-connection', workspace: '/qa' } }))
    await context.route('**/api/v1/workbench/target', route => route.fulfill({ json: { ...route.request().postDataJSON(), machineId: 'fixture-machine', connectionId: 'fixture-connection', targetVersion: 'v1' } }))
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') {
        sockets.push(socket)
        socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
      }
    }))
    const page = await context.newPage()
    page.setDefaultTimeout(12_000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => { if (request.url().includes('/api/')) reads.push(new URL(request.url()).pathname) })
    const open = () => page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const modelButton = () => page.locator('.message-composer').getByRole('button', { name: /^模型，/ })
    const assertModel = async () => {
      await modelButton().filter({ hasText: 'Refresh Model' }).waitFor()
      await modelButton().click()
      assert.equal(await page.getByRole('option', { name: 'Refresh Model', exact: true }).count(), 1)
      await page.keyboard.press('Escape')
      const effort = page.locator('.message-composer').getByRole('button', { name: /^思考.*当前值：high/ })
      await effort.click()
      assert.equal(await page.getByRole('option', { name: 'low', exact: true }).count(), 1)
      await page.keyboard.press('Escape')
    }
    try {
      await run({ page, context, open, modelButton, assertModel, reads, sockets })
      assert.deepEqual(errors, [])
      passed.push(name); console.log('PASS ' + name)
    } catch (error) {
      console.error({ scenario: name, error: error.message, errors, requests: reads, body: (await page.locator('body').innerText()).slice(-1400) })
      throw error
    } finally { await context.close() }
  }

  await scenario('six restored panes load models before a delayed status response, then survive reload', async ({ page, context, open, modelButton, assertModel, reads }) => {
    let release
    const pending = new Promise(resolve => { release = resolve })
    await context.route('**/api/v1/codex/status', async route => { await pending; await route.fulfill({ json: { available: true, connected: true, workspace: '/qa' } }) })
    await context.route('**/api/v1/codex/models', route => route.fulfill({ json: catalog }))
    try {
      await open()
      await modelButton().filter({ hasText: 'Refresh Model' }).waitFor({ timeout: 10_000 })
      assert.equal(reads.filter(path => path.endsWith('/codex/status')).length, 1, 'pane bootstrap coalesces the shared status request')
    } finally { release() }
    await assertModel()
    for (let i = 0; i < 6; i++) {
      const pane = page.locator(`[data-pane-index="${i}"]`)
      await pane.locator('.remote-chat__title').click()
      await pane.locator(`article[data-message-id="reply-${i}"]`).waitFor()
      await assertModel()
    }
    await page.reload({ waitUntil: 'domcontentloaded' })
    await assertModel()
    assert.equal(await page.locator('.conversation-pane').count(), 6)
    assert.equal(await page.getByRole('alert').count(), 0)
  })

  await scenario('status timeout does not strand the model list after the socket recovers', async ({ page, context, open, assertModel, sockets }) => {
    await context.route('**/api/v1/codex/status', async route => {
      await new Promise(resolve => setTimeout(resolve, 10_250))
      await route.fulfill({ json: { available: true, connected: true, workspace: '/qa' } }).catch(() => {})
    })
    await context.route('**/api/v1/codex/models', route => route.fulfill({ json: catalog }))
    await open()
    await assertModel()
    assert.equal(sockets.length, 6)
    assert.equal(await page.getByRole('alert').count(), 0)
  })

  await scenario('model catalog retries a temporary failure without a page reload or socket reconnect', async ({ page, context, open, assertModel, sockets }) => {
    let attempts = 0
    await context.route('**/api/v1/codex/models', route => {
      attempts++
      return attempts <= 2 ? route.fulfill({ status: 503, json: { detail: 'Catalog warming up' } }) : route.fulfill({ json: catalog })
    })
    await open()
    await assertModel()
    assert.ok(attempts >= 3 && attempts <= 4)
    assert.equal(sockets.length, 6, 'catalog recovery must not reconnect healthy pane sockets')
    assert.equal(await page.getByRole('alert').count(), 0)
  })

  await scenario('single-pane startup retains the model and effort menus', async ({ context, open, assertModel }) => {
    await context.route('**/api/v1/codex/models', route => route.fulfill({ json: catalog }))
    await open(); await assertModel()
  }, { panes: 1 })

  await scenario('an in-flight catalog is shared and native configuration changes fetch the saved model', async ({ page, context, open, reads }) => {
    let release, attempts = 0
    const pending = new Promise(resolve => { release = resolve })
    const updated = { ...catalog[0], id: 'updated-model', model: 'updated-model', displayName: 'Updated Model' }
    await context.route('**/api/v1/codex/models', async route => {
      const attempt = ++attempts
      if (attempt === 1) await pending
      await route.fulfill({ json: attempt === 1 ? catalog : [updated] })
    })
    try {
      await open()
      await page.locator('article[data-message-id="reply-5"]').waitFor()
      assert.equal(reads.filter(path => path.endsWith('/codex/models')).length, 1)
      await page.evaluate(() => {
        window.loadedNativeModel = null
        window.addEventListener('devwisp:native-models-loaded', event => { window.loadedNativeModel = event.detail.model })
        window.dispatchEvent(new CustomEvent('devwisp:native-config-changed', { detail: { engine: 'codex', model: 'updated-model' } }))
      })
    } finally { release() }
    await page.waitForFunction(() => window.loadedNativeModel === 'updated-model')
    await page.locator('.message-composer').getByRole('button', { name: /^模型，当前值：Updated Model/ }).click()
    assert.equal(await page.getByRole('option', { name: 'Updated Model', exact: true }).count(), 1)
    assert.equal(attempts, 2)
  })

  await scenario('returning online retries a failed catalog and does not replace the conversation draft', async ({ page, context, open, assertModel }) => {
    let available = false
    await context.route('**/api/v1/codex/models', route => available ? route.fulfill({ json: catalog }) : route.fulfill({ status: 503, json: { detail: 'Offline catalog' } }))
    await open()
    await page.locator('article[data-message-id="reply-5"]').waitFor()
    const draft = page.locator('.message-composer textarea')
    await draft.fill('Keep the text while models recover')
    available = true
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await assertModel()
    assert.equal(await draft.inputValue(), 'Keep the text while models recover')
    assert.equal(api.state.writes.filter(write => /\/(submit|turns)$/.test(write.path)).length, 0)
  })
  console.log(JSON.stringify({ passed: passed.length, scenarios: passed }))
} finally {
  await browser?.close()
  await server?.close()
  await api?.close()
  await rm(temp, { recursive: true, force: true })
}
