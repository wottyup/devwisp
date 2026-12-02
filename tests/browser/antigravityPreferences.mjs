import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-antigravity-preferences-'))
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const a = 'antigravity:00000000-0000-0000-0000-000000000001'
const b = 'antigravity:00000000-0000-0000-0000-000000000002'
const models = [
  { model: 'native-fast', displayName: 'Native Fast', isDefault: true, defaultReasoningEffort: 'high',
    supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }], inputModalities: ['text'] },
  { model: 'native-balanced', displayName: 'Native Balanced', defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }], inputModalities: ['text'] },
]
const readyStatus = { installed: true, available: true, authenticated: true, version: 'test', models, loginCommand: '', error: null }
const threads = [
  { id: a, engine: 'antigravity', name: 'Native chat A', cwd: '/qa', status: { type: 'idle' }, turns: [] },
  { id: b, engine: 'antigravity', name: 'Native chat B', cwd: '/qa', status: { type: 'idle' }, turns: [] },
  { id: 'codex-control', engine: 'codex', name: 'Codex control', cwd: '/qa', status: { type: 'idle' }, turns: [] },
]
const errors = []
let server, browser, releaseStatus
try {
  await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
  await cp(new URL('./groupParityApp.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.setDefaultTimeout(12000)
    page.on('pageerror', (error) => { errors.push(error.message); console.log('Browser error:', error.stack) })
    let statusGate = new Promise((resolve) => { releaseStatus = resolve })
    let statusMode = 'ready', statusRequests = 0
    const submissions = []
    await page.addInitScript(({ a, b }) => {
      window.qaTasks = []
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      if (localStorage.getItem('qa-preferences-seeded')) return
      localStorage.setItem('qa-preferences-seeded', '1')
      localStorage.setItem('devwisp.active-thread-id', a)
      localStorage.setItem('devwisp.composer-preferences', JSON.stringify({ model: 'codex-test', effort: 'medium' }))
      localStorage.setItem('devwisp.thread-composer-preferences', JSON.stringify({
        [a]: { model: 'native-fast', effort: 'high' }, [b]: { model: 'native-balanced', effort: 'low' },
        'codex-control': { model: 'codex-test', effort: 'medium' },
      }))
    }, { a, b })
    await page.routeWebSocket('**', (socket) => socket.onMessage((raw) => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('**/api/**', async (route) => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      let body = {}
      if (path.endsWith('/antigravity/status')) {
        statusRequests++
        await statusGate
        if (statusMode === 'error') return route.fulfill({ status: 503, json: { detail: 'Temporarily unavailable' } })
        body = { ...readyStatus, models: statusMode === 'empty' ? [] : models }
      } else if (path.endsWith('/threads')) body = threads
      else if (path.endsWith('/translated-inputs')) body = { messages: [] }
      else if (path.includes('/threads/')) body = threads.find((thread) => path.endsWith('/' + thread.id)) ?? {}
      else if (path.endsWith('/models')) body = [{ model: 'codex-test', displayName: 'Codex Test', isDefault: true,
        supportedReasoningEfforts: [{ reasoningEffort: 'medium' }], defaultReasoningEffort: 'medium' }]
      else if (path.includes('/queue/')) {
        if (request.method() === 'POST') submissions.push(request.postDataJSON())
        body = { sent: true, queue: [] }
      } else if (path.endsWith('/codex/status')) body = { connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/claude/status')) body = { available: true }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) body = { requests: [] }
      else if (path.endsWith('/pins')) body = { thread_ids: [] }
      else if (path.endsWith('/usage/local')) body = { totals: {}, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      else if (path.endsWith('/workspace/tree')) body = { cwd: '/qa', path: '', entries: [] }
      return route.fulfill({ json: body })
    })
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('devwisp.thread-composer-preferences')))
    const settle = async () => {
      await page.locator('.remote-chat--antigravity').waitFor()
      // Let mount effects and their follow-up preference writes settle while
      // the catalog response is held, rather than racing it with a short timeout.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }
    const openSettings = async () => {
      if (width >= 768) return
      const button = page.getByRole('button', { name: /^(打开|关闭)对话设置$/ })
      if (await button.getAttribute('aria-expanded') !== 'true') await button.click()
    }
    const assertControls = async (model, effort) => {
      await openSettings()
      try {
        await page.getByRole('button', { name: `模型，当前值：${model}`, exact: true }).waitFor()
        await page.getByRole('button', { name: `思考，当前值：${effort}`, exact: true }).waitFor()
      } catch (error) {
        console.log('Preference recovery diagnostics:', { width, statusMode, statusRequests, saved: await saved(),
          controls: await page.locator('.composer-menu__trigger').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))),
          composerCount: await page.locator('.message-composer').count(), text: (await page.locator('body').innerText()).slice(-1600) })
        throw error
      }
    }
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    await settle()
    assert(statusRequests > 0)
    assert.deepEqual((await saved())[a], { model: 'native-fast', effort: 'high' }, 'loading a catalog must not overwrite the saved model or thinking level')
    releaseStatus(); statusGate = Promise.resolve()
    await assertControls('Native Fast', 'high')

    // Choose both controls through the real composer and reload before the next
    // catalog arrives. Another conversation retains its own saved settings.
    await page.getByRole('button', { name: '模型，当前值：Native Fast', exact: true }).click()
    await page.getByRole('listbox', { name: '模型', exact: true }).getByText('Native Balanced', { exact: true }).click()
    await page.getByRole('listbox', { name: '思考', exact: true }).getByText('medium', { exact: true }).click()
    await page.keyboard.press('Escape')
    assert.deepEqual((await saved())[a], { model: 'native-balanced', effort: 'medium' })
    statusGate = new Promise((resolve) => { releaseStatus = resolve })
    await page.reload(); await settle()
    assert.deepEqual((await saved())[a], { model: 'native-balanced', effort: 'medium' }, 'real user selections survive a slow page reload')
    releaseStatus(); statusGate = Promise.resolve()
    await assertControls('Native Balanced', 'medium')

    const selectChat = async (name) => {
      await page.keyboard.press('Escape')
      if (width < 768) await page.getByRole('button', { name: '打开对话列表', exact: true }).click()
      await page.locator('.thread-row').filter({ hasText: name }).click()
    }
    await selectChat('Native chat B'); await assertControls('Native Balanced', 'low')
    await selectChat('Native chat A'); await assertControls('Native Balanced', 'medium')

    for (const mode of ['empty', 'error']) {
      statusMode = mode
      const received = page.waitForResponse((response) => response.url().endsWith('/antigravity/status'))
      await page.reload(); await (await received).finished(); await settle()
      assert.deepEqual((await saved())[a], { model: 'native-balanced', effort: 'medium' }, `${mode} native status must retain preferences`)
      await page.evaluate((detail) => window.dispatchEvent(new CustomEvent('devwisp:antigravity-status', { detail })), readyStatus)
      await assertControls('Native Balanced', 'medium')
    }
    assert.deepEqual((await saved())[b], { model: 'native-balanced', effort: 'low' })
    assert.deepEqual((await saved())['codex-control'], { model: 'codex-test', effort: 'medium' })
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('devwisp.composer-preferences'))), { model: 'codex-test', effort: 'medium' })

    // Once a successful native catalog really removes a model, normal fallback
    // and effort validation must still work, including the outgoing request.
    await page.evaluate((detail) => window.dispatchEvent(new CustomEvent('devwisp:antigravity-status', { detail })), { ...readyStatus, models: [models[0]] })
    await assertControls('Native Fast', 'high')
    await page.keyboard.press('Escape')
    await page.locator('textarea:visible').first().fill('Check the restored model settings')
    const sent = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().includes('/queue/') && response.url().endsWith('/submit'))
    await page.getByRole('button', { name: '发送消息', exact: true }).click(); await sent
    assert.equal(submissions.at(-1).model, 'native-fast')
    assert.equal(submissions.at(-1).effort, 'high')
    console.log(`Antigravity saved model/thinking, slow reload, empty/error recovery, per-chat isolation and native fallback passed at ${width}px`)
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  releaseStatus?.()
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
