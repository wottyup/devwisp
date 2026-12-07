import assert from 'node:assert/strict'
import { cp, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { startAnnotationApiMock } from '../features/composer/annotationApiMock.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(import.meta.dirname, '../..'), temp = await mkdtemp(join(tmpdir(), 'devwisp-engine-status-browser-'))
const paths = { deepseek: '/api/v1/deepseek/status', claude: '/api/v1/claude/status', antigravity: '/api/v1/antigravity/status', runtime: '/api/v1/codex/status', threads: '/api/v1/codex/threads' }
const passed = []
let api, server, browser
try {
  api = await startAnnotationApiMock()
  const production = process.env.DEVWISP_BROWSER_DIST_ROOT
  if (!production) {
    const source = process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo
    await cp(join(source, 'src'), join(temp, 'src'), { recursive: true })
    await cp(join(repo, 'public'), join(temp, 'public'), { recursive: true })
    await cp(join(repo, 'package.json'), join(temp, 'package.json'))
    await symlink(join(repo, 'node_modules'), join(temp, 'node_modules'), 'dir')
    await writeFile(join(temp, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>')
  }
  server = await createServer({ root: production || temp, configFile: false, cacheDir: join(temp, 'vite'), plugins: production ? [] : [react()],
    resolve: { alias: { '@': join(temp, 'src') } },
    optimizeDeps: { noDiscovery: true, include: production ? [] : ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base', '@animate-ui/react/primitives/base-ui/drawer'] },
    server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [temp, repo, await realpath(join(repo, 'node_modules')), ...(production ? [production] : [])] }, proxy: { '/api': api.origin } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server'] })

  async function scenario(name, run, { fail = [], slow = [], width = 1440, panes = 1, noHello = false, holdThreads = false, frozenCache = false, emptyModels = false, failModels = false } = {}) {
    if (process.env.DEVWISP_STATUS_SCENARIO && !name.includes(process.env.DEVWISP_STATUS_SCENARIO)) return
    api.reset()
    const context = await browser.newContext({ viewport: { width, height: 950 } }), errors = [], sockets = []
    const state = { fail: new Set(fail), slow: new Set(slow), counts: {}, active: {}, maxActive: {}, release: null, heldRequest: null, holdDeepseek: false, model: 'harness-v1', available: true, holdThreads, releaseThreads: null, emptyModels, failModels, modelReads: 0 }
    await context.addInitScript(({ panes, noHello, shortListTimeout, shortRequestTimeout, frozenCache }) => {
      localStorage.setItem('devwisp-token', 'status-fixture')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      const slots = Array.from({ length: panes }, (_, i) => i)
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: slots, selectedPaneIndex: 0,
        threadIdsByPane: Object.fromEntries(slots.map(i => [i, i % 2 ? 'annotation-beta' : 'annotation-alpha'])),
        enginesByPane: Object.fromEntries(slots.map(i => [i, 'codex'])), panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: 'chat:0' }))
      const timeout = window.setTimeout.bind(window)
      // Exercise the real AbortController timeout path without waiting ten seconds.
      window.setTimeout = (fn, ms, ...args) => timeout(fn, shortRequestTimeout && ms === 10_000 ? 1000 : (noHello && ms === 60_000) || (shortListTimeout && ms === 30_000) ? 100 : ms, ...args)
      if (frozenCache) {
        const open = indexedDB.open.bind(indexedDB)
        indexedDB.open = (name, version) => name.includes('thread-history') ? {} : open(name, version)
      }
    }, { panes, noHello, shortListTimeout: slow.includes('threads'), shortRequestTimeout: slow.length > 0, frozenCache })
    await context.route('**/api/v1/workbench/context', route => route.fulfill({ json: { ownerId: 'status-fixture', machineId: 'fixture', connectionId: 'local', workspace: '/qa' } }))
    await context.route('**/api/v1/workbench/target', route => route.fulfill({ json: { ...route.request().postDataJSON(), machineId: 'fixture', connectionId: 'local', targetVersion: 'v1' } }))
    await context.route('**/api/v1/claude/models', route => route.fulfill({ json: [{ value: 'claude-model', label: 'Claude Model' }] }))
    await context.route('**/api/v1/codex/models', route => {
      state.modelReads++
      if (state.failModels) return route.abort('failed')
      return route.fulfill({ json: state.emptyModels ? [] : [{ id: 'codex-model', model: 'codex-model', displayName: 'Codex Model', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'high' }], inputModalities: ['text'] }] })
    })
    for (const [key, path] of Object.entries(paths)) await context.route('**' + path, async route => {
      state.counts[key] = (state.counts[key] || 0) + 1
      state.active[key] = (state.active[key] || 0) + 1
      state.maxActive[key] = Math.max(state.maxActive[key] || 0, state.active[key])
      const model = state.model
      try {
        if (state.slow.has(key)) await new Promise(resolve => setTimeout(resolve, key === 'runtime' ? 1500 : 500))
        if (key === 'threads' && state.holdThreads) await new Promise(resolve => { state.releaseThreads = resolve })
        if (key === 'deepseek' && state.holdDeepseek) await new Promise(resolve => { state.release = resolve; state.heldRequest = route.request() })
        if (state.fail.has(key)) return await route.abort('failed')
        const json = key === 'threads' ? api.state.threads
          : key === 'deepseek' ? { available: state.available, hasApiKey: true, model, models: [{ model, displayName: model }] }
          : key === 'claude' ? { available: state.available }
          : key === 'antigravity' ? { available: state.available, installed: true, authenticated: true, models: [] }
          : { available: true, connected: true, ready: true, workspace: '/qa' }
        await route.fulfill({ json })
      } catch (error) {
        if (!/closed|already handled|intercepted|invalid interception/i.test(error.message)) throw error
      } finally { state.active[key]-- }
    })
    let helloBlocked = noHello
    const emit = event => sockets.forEach(socket => { try { socket.send(JSON.stringify(event)) } catch {} })
    const connected = { type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => {
      sockets.push(socket)
      socket.onMessage(raw => { if (JSON.parse(String(raw)).type === 'codex.client.hello' && !helloBlocked) socket.send(JSON.stringify(connected)) })
    })
    const page = await context.newPage(); page.setDefaultTimeout(10_000)
    page.on('pageerror', error => errors.push(error.message))
    const summary = page.locator('.sidebar-status-summary')
    const statuses = async () => summary.getAttribute('data-tooltip')
    const waitStatuses = async labels => {
      await page.waitForFunction(labels => {
        const text = document.querySelector('.sidebar-status-summary')?.getAttribute('data-tooltip') || ''
        return labels.every(label => text.includes(label))
      }, labels, { timeout: 6000 })
    }
    const input = page.locator('.message-composer textarea:visible').first()
    try {
      await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await input.waitFor({ timeout: 60_000 })
      await run({ page, context, state, input, statuses, waitStatuses, emit, connected, unblockHello: () => { helloBlocked = false } })
      assert.deepEqual(errors, [])
      passed.push(name); console.log('PASS ' + name)
    } catch (error) {
      console.error({ name, error: error.message, errors, counts: state.counts, statuses: await statuses(), alerts: await page.locator('.remote-error').allTextContents(), body: (await page.locator('body').innerText()).slice(-1200) })
      throw error
    } finally { state.release?.(); state.holdThreads = false; state.releaseThreads?.(); await context.close() }
  }

  await scenario('initial engine probe failures recover automatically without refresh and do not claim unavailable', async ({ state, waitStatuses, statuses }) => {
    await waitStatuses(['Codex 已连接', 'DeepSeek 状态获取失败', 'Claude Code 状态获取失败', 'Antigravity 状态获取失败'])
    assert.doesNotMatch(await statuses(), /Claude Code 不可用/)
    state.fail.clear()
    await waitStatuses(['DeepSeek 可用', 'Claude Code 可用', 'Antigravity 已登录'])
    for (const key of ['deepseek', 'claude', 'antigravity']) {
      assert.ok(state.counts[key] >= 2, key)
      assert.equal(state.maxActive[key], 1, key)
    }
  }, { fail: ['deepseek', 'claude', 'antigravity'] })

  await scenario('online and mobile resume recheck failed probes and retain confirmed unavailability', async ({ page, state, waitStatuses }) => {
    await waitStatuses(['DeepSeek 可用', 'Claude Code 可用'])
    state.fail.add('deepseek'); state.fail.add('claude')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await waitStatuses(['DeepSeek 状态获取失败', 'Claude Code 状态获取失败'])
    state.fail.clear()
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await waitStatuses(['DeepSeek 可用', 'Claude Code 可用'])
    state.available = false
    await page.evaluate(() => window.dispatchEvent(new Event('devwisp:resume')))
    await waitStatuses(['DeepSeek 不可用', 'Claude Code 不可用'])
    state.available = true
    await page.evaluate(() => window.dispatchEvent(new Event('devwisp:resume')))
    await waitStatuses(['DeepSeek 可用', 'Claude Code 可用'])
  }, { width: 390 })

  await scenario('a timed-out conversation list clears its own error after automatic recovery while Codex stays connected', async ({ page, state, waitStatuses }) => {
    await waitStatuses(['Codex 已连接'])
    await page.locator('.remote-error').filter({ hasText: '请求服务器超时' }).waitFor()
    state.slow.clear()
    await page.locator('.remote-error').waitFor({ state: 'hidden', timeout: 6000 })
    await page.getByText('alpha original reply', { exact: true }).waitFor()
    await waitStatuses(['Codex 已连接'])
    assert.ok(state.counts.threads >= 3)
  }, { slow: ['threads'] })

  await scenario('a runtime timeout is replaced by the successful socket handshake', async ({ page, waitStatuses }) => {
    await waitStatuses(['Codex 已连接'])
    await page.getByText('alpha original reply', { exact: true }).waitFor()
    assert.equal(await page.locator('.remote-error').count(), 0)
  }, { slow: ['runtime'] })

  await scenario('a socket handshake timeout is cleared when its retry connects', async ({ page, waitStatuses, unblockHello }) => {
    await page.locator('.remote-error').filter({ hasText: '连接服务器超时' }).waitFor()
    unblockHello()
    await waitStatuses(['Codex 已连接'])
    await page.locator('.remote-error').waitFor({ state: 'hidden' })
  }, { noHello: true })

  await scenario('successful connection and list refreshes preserve an unresolved message send error', async ({ page, context, input, emit, connected, waitStatuses }) => {
    await waitStatuses(['Codex 已连接'])
    await page.getByText('alpha original reply', { exact: true }).waitFor()
    await context.route('**/api/v1/codex/queue/*/submit', route => route.fulfill({ status: 400, json: { detail: 'Local send rejected' } }))
    await input.fill('Keep this rejected message')
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    await input.press('Enter')
    await page.locator('.remote-error').getByText('Local send rejected', { exact: true }).waitFor()
    emit(connected)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await waitStatuses(['Codex 已连接', 'DeepSeek 可用'])
    assert.equal(await page.locator('.remote-error').getByText('Local send rejected', { exact: true }).isVisible(), true)
    assert.equal(await input.inputValue(), 'Keep this rejected message')
  })

  await scenario('bursts of focus and config changes never overlap a slow probe or overwrite the newer model', async ({ page, state, waitStatuses }) => {
    await waitStatuses(['DeepSeek 可用'])
    state.holdDeepseek = true
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    const deadline = Date.now() + 5000
    while (!state.release && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
    assert.ok(state.release, 'a status request is pending')
    const count = state.counts.deepseek
    state.model = 'harness-v2'
    await page.evaluate(() => {
      for (let i = 0; i < 15; i++) { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('online')) }
      window.dispatchEvent(new Event('devwisp:deepseek-config-changed'))
    })
    assert.equal(state.counts.deepseek, count)
    const newResponse = page.waitForResponse(response => response.url().endsWith(paths.deepseek) && response.status() === 200 && response.request() !== state.heldRequest)
    state.holdDeepseek = false; state.release()
    assert.equal((await (await newResponse).json()).model, 'harness-v2')
    assert.equal(state.maxActive.deepseek, 1)
    assert.ok(state.counts.deepseek > count)
  })

  await scenario('six restored windows recover their shared probes and keep all model menus available', async ({ page, state, waitStatuses }) => {
    await waitStatuses(['DeepSeek 状态获取失败', 'Claude Code 状态获取失败'])
    state.fail.clear()
    await waitStatuses(['DeepSeek 可用', 'Claude Code 可用', 'Codex 已连接'])
    await page.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 6)
    for (let i = 0; i < 6; i++) {
      await page.locator(`[data-pane-index="${i}"] .remote-chat__title`).click()
      const model = page.locator('.composer-preferences button[aria-label^="模型，"]:visible')
      await model.filter({ hasText: 'Codex Model' }).waitFor()
      assert.equal(await model.isDisabled(), false)
    }
    assert.equal(state.maxActive.deepseek, 1)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await waitStatuses(['DeepSeek 可用', 'Claude Code 可用', 'Codex 已连接'])
    await page.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 6)
    await page.locator('.composer-preferences button[aria-label^="模型，"]:visible').filter({ hasText: 'Codex Model' }).waitFor()
  }, { fail: ['deepseek', 'claude'], panes: 6 })
  await scenario('restored windows show their histories while the conversation list is still pending', async ({ page, state }) => {
    await page.getByText('alpha original reply', { exact: true }).waitFor({ timeout: 3000 })
    await page.getByText('beta original reply', { exact: true }).waitFor({ timeout: 3000 })
    assert.ok(state.releaseThreads, 'the list has not resolved')
    assert.equal(await page.locator('.loading-state').count(), 0)
    await page.locator('.composer-preferences button[aria-label^="模型，"]:visible').filter({ hasText: 'Codex Model' }).waitFor()
    state.holdThreads = false; state.releaseThreads()
  }, { panes: 2, holdThreads: true })

  await scenario('restored windows bypass a frozen browser history cache before and after reload', async ({ page }) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.getByText('alpha original reply', { exact: true }).waitFor({ timeout: 6000 })
      await page.getByText('beta original reply', { exact: true }).waitFor({ timeout: 6000 })
      assert.equal(await page.locator('.loading-state').count(), 0)
      if (!attempt) await page.reload({ waitUntil: 'domcontentloaded' })
    }
  }, { panes: 2, frozenCache: true })

  await scenario('an empty Codex catalog retries automatically instead of leaving the model menu loading forever', async ({ page, state }) => {
    await page.locator('.remote-error').filter({ hasText: '模型' }).waitFor()
    await page.getByText('alpha original reply', { exact: true }).waitFor()
    state.emptyModels = false
    await page.locator('.composer-preferences button[aria-label^="模型，"]:visible').filter({ hasText: 'Codex Model' }).waitFor({ timeout: 5000 })
    assert.ok(state.modelReads >= 2)
    await page.locator('.remote-error').waitFor({ state: 'hidden' })
  }, { emptyModels: true })

  await scenario('failed model reads recover on focus without clearing a restored conversation or its draft', async ({ page, state, input }) => {
    await page.locator('.remote-error').filter({ hasText: '模型' }).waitFor()
    await page.getByText('alpha original reply', { exact: true }).waitFor()
    await input.fill('Keep this draft while models recover')
    state.failModels = false
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.locator('.composer-preferences button[aria-label^="模型，"]:visible').filter({ hasText: 'Codex Model' }).waitFor()
    await page.locator('.remote-error').waitFor({ state: 'hidden' })
    assert.equal(await input.inputValue(), 'Keep this draft while models recover')
    assert.equal(await page.getByText('alpha original reply', { exact: true }).isVisible(), true)
  }, { failModels: true })

  console.log(JSON.stringify({ scenarios: passed.length, passed, pageErrors: [] }))
} finally {
  await browser?.close(); await server?.close(); await api?.close()
  await rm(temp, { recursive: true, force: true })
}
