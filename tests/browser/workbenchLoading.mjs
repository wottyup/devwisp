import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR
let server, browser
const checks = [], errors = []
try {
  if (reportDir) await mkdir(reportDir, { recursive: true })
  server = await preview({ configFile: false, root: repo,
    build: { outDir: resolve(process.env.DEVWISP_BROWSER_DIST_ROOT || join(repo, 'dist')) },
    preview: { host: '127.0.0.1', port: 0 } })
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE })
  for (const scenario of [
    { name: 'fast connection', width: 1440, panes: 1, mode: 'fast' },
    { name: 'slow connection with concurrent windows', width: 1800, panes: 2, mode: 'slow' },
    { name: 'slow mobile connection', width: 390, panes: 1, mode: 'slow', theme: 'custom' },
    { name: 'slow light-theme connection', width: 1440, panes: 1, mode: 'slow', theme: 'light' },
    { name: 'connection error and retry', width: 1440, panes: 1, mode: 'error' },
    { name: 'legacy server', width: 1440, panes: 1, mode: 'legacy' },
  ]) {
    const context = await browser.newContext({ viewport: { width: scenario.width, height: 900 } })
    const page = await context.newPage(), writes = []
    page.setDefaultTimeout(15_000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    let releaseContext, releaseHistory, contextRequested
    const contextGate = new Promise(resolve => { releaseContext = resolve })
    const historyGate = new Promise(resolve => { releaseHistory = resolve })
    const requested = new Promise(resolve => { contextRequested = resolve })
    let mode = scenario.mode
    const threads = Array.from({ length: scenario.panes }, (_, index) => ({ id: `loading-${index}`, name: `Loading QA ${index}`,
      engine: 'codex', cwd: '/qa', status: { type: 'idle' } }))
    await context.addInitScript(({ threads, theme }) => {
      localStorage.setItem('devwisp-token', 'loading-qa')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      if (theme) localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme, customBackgroundColor: '#6b585d', customTextColor: '#ffffff' }))
      const slots = threads.map((_, index) => index)
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: slots, selectedPaneIndex: 0,
        threadIdsByPane: Object.fromEntries(threads.map((thread, index) => [index, thread.id])),
        enginesByPane: Object.fromEntries(slots.map(index => [index, 'codex'])),
        panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: 'chat:0' }))
      window.qaConnectionFlashes = 0
      window.qaBootstrapIndicators = 0
      new MutationObserver(() => {
        if (document.querySelector('.workbench-connect')?.textContent?.includes('正在连接工作台')) window.qaConnectionFlashes++
        if (document.querySelector('.workbench-loading .conversation-loading')) window.qaBootstrapIndicators++
      }).observe(document, { subtree: true, childList: true, characterData: true })
    }, { threads, theme: scenario.theme })
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({
        type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true,
      }))
    }))
    await context.route('**/api/**', async route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (request.method() !== 'GET') writes.push(path)
      if (path.endsWith('/workbench/context')) {
        contextRequested()
        if (mode === 'fast' || mode === 'slow' || mode === 'retry') await contextGate
        if (mode === 'error') return route.fulfill({ status: 503, json: { detail: '测试连接失败' } })
        if (mode === 'legacy') return route.fulfill({ status: 404, json: { detail: 'Legacy' } })
        return route.fulfill({ json: { ownerId: 'loading-owner', machineId: 'fixture', connectionId: 'local', workspace: '/qa' } })
      }
      let json = {}
      if (path.endsWith('/workbench/target')) json = { ...request.postDataJSON(), machineId: 'fixture', connectionId: 'local', targetVersion: 'v1' }
      else if (path.endsWith('/threads')) { await historyGate; json = threads }
      else if (/\/threads\/loading-\d+$/.test(path)) {
        await historyGate
        const thread = threads.find(entry => path.endsWith('/' + entry.id))
        json = { ...thread, turns: [{ id: 'turn-' + thread.id, status: 'completed', items: [
          { id: 'reply-' + thread.id, type: 'agentMessage', text: 'Loaded history ' + thread.id },
        ] }] }
      } else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (/\/(claude|deepseek|antigravity)\/status$/.test(path)) json = { available: false, models: [] }
      else if (path.endsWith('/codex/models')) json = [{ id: 'qa-model', model: 'qa-model', displayName: 'QA Model', isDefault: true,
        defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }], inputModalities: ['text'] }]
      else if (path.endsWith('/models')) json = []
      else if (path.endsWith('/translated-inputs')) json = { messages: [] }
      else if (path.endsWith('/pins') || path.endsWith('/scheduled-thread-ids')) json = { thread_ids: [] }
      else if (path.includes('/queue/')) json = { queue: [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
      else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
      else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json })
    })
    try {
      await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
      await requested
      if (mode === 'fast') releaseContext()
      if (mode === 'slow') {
        const loading = page.locator('.workbench-loading .conversation-loading')
        await loading.waitFor({ state: 'visible' })
        assert.equal(await loading.innerText(), '正在加载对话…')
        assert.equal(await loading.locator('svg.app-level-bars').count(), 1)
        if (reportDir) await page.screenshot({ path: join(reportDir, `${scenario.width}-connecting.png`) })
        releaseContext()
      }
      if (mode === 'error') {
        await page.getByRole('alert').getByText('测试连接失败').waitFor()
        mode = 'retry'
        await page.getByRole('button', { name: '重试', exact: true }).click()
        await page.locator('.workbench-loading .conversation-loading').waitFor({ state: 'visible' })
        releaseContext()
      }
      await page.locator('.message-composer textarea:visible').first().waitFor({ timeout: 30_000 })
      await page.locator('.remote-pane-slot[data-pane-index="0"] .conversation-loading').waitFor({ state: 'visible' })
      assert.equal(await page.locator('.workbench-loading').count(), 0)
      if (reportDir && mode !== 'fast') await page.screenshot({ path: join(reportDir, `${scenario.width}-${scenario.mode}-history.png`) })
      releaseHistory()
      await page.getByText('Loaded history loading-0', { exact: true }).waitFor()
      await page.waitForFunction(() => ![...document.querySelectorAll('.conversation-loading')].some(element => element.checkVisibility()))
      assert.equal(await page.evaluate(() => window.qaConnectionFlashes), 0)
      if (scenario.mode === 'fast') assert.equal(await page.evaluate(() => window.qaBootstrapIndicators), 0)
      assert.deepEqual(writes.filter(path => !path.endsWith('/workbench/target') && !path.endsWith('/resume')), [])
      checks.push(scenario.name)
      console.log('PASS ' + scenario.name)
    } finally {
      releaseContext(); releaseHistory()
      await context.close()
    }
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ checks, errors }))
} finally {
  await browser?.close()
  await server?.close()
}
