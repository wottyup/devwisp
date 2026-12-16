import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const repo = process.env.DEVWISP_BROWSER_SOURCE_DIR || resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const buildDirectory = process.env.DEVWISP_BROWSER_BUILD_DIR
let assets = new Map()
if (!buildDirectory) {
  const bundle = await build({ root: repo, logLevel: 'error', build: { write: false } })
  const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
  assets = new Map(output.map(item => ['/' + item.fileName, item.type === 'chunk' ? item.code : item.source]))
}
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.html': 'text/html' }
const errors = [], checks = []
let browser
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  for (const scenario of [
    { count: 1, width: 1366, height: 900 },
    { count: 2, width: 1904, height: 1053 },
    { count: 6, width: 1600, height: 900 },
    { count: 10, width: 1100, height: 800 },
  ]) {
    const context = await browser.newContext({ viewport: { width: scenario.width, height: scenario.height } })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    const indexes = Array.from({ length: scenario.count }, (_, i) => i)
    const threads = indexes.map(index => ({ id: `height-${index}`, name: `Window ${index + 1}`,
      engine: 'codex', cwd: '/qa', status: { type: 'idle' } }))
    let pending, release
    const holdHistory = () => { pending = new Promise(resolve => { release = resolve }) }
    holdHistory()
    await context.addInitScript(({ indexes }) => {
      localStorage.setItem('devwisp-token', 'qa-height-token')
      localStorage.setItem('devwisp.sidebar-collapsed', 'true')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme: 'dark' }))
      const layout = { openPaneIndexes: indexes, selectedPaneIndex: 0,
        panes: indexes.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: 'chat:0',
        threadIdsByPane: Object.fromEntries(indexes.map(index => [index, `height-${index}`])),
        enginesByPane: Object.fromEntries(indexes.map(index => [index, 'codex'])) }
      for (const store of [localStorage, sessionStorage]) store.setItem('devwisp.pane-layout', JSON.stringify(layout))
    }, { indexes })
    await context.routeWebSocket('**', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({
        type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await context.route('http://pane-height.test/**', async route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (path.startsWith('/api/')) {
        let json = {}
        if (path.endsWith('/workbench/context')) json = { ownerId: 'qa-height-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa' }
        else if (path.endsWith('/workbench/target')) json = { ...request.postDataJSON(), machineId: 'qa-machine', connectionId: 'qa-connection', targetVersion: 'qa-v1' }
        else if (path.endsWith('/threads')) { await pending; json = threads }
        else if (/\/threads\/height-\d+$/.test(path)) {
          const index = Number(path.split('-').at(-1))
          await pending
          json = { ...threads[index], turns: [{ id: `turn-${index}`, status: 'completed', items: [
            { id: `reply-${index}`, type: 'agentMessage', text: `Loaded history ${index}` },
          ] }] }
        }
        else if (path.endsWith('/models')) json = [{ id: 'qa-height-model', model: 'qa-height-model', displayName: 'QA model',
          isDefault: true, defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }]
        else if (path.endsWith('/codex/status')) json = { available: true, connected: true, workspace: '/qa' }
        else if (path.endsWith('/watchdog')) json = { revision: 0,
          settings: { instanceId: null, paused: true, until: null, timezone: 'UTC', briefingTime: '08:00', targets: [] },
          events: [], before: null, lastCheckAt: null, nextCheckAt: null, lastSuccessAt: null, stale: true, attention: 0,
          error: null, observations: [], briefings: [] }
        else if (/\/(claude|deepseek|antigravity)\/status$/.test(path)) json = { available: false, models: [] }
        else if (path.endsWith('/pins')) json = { thread_ids: [] }
        else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
        else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
        else if (path.endsWith('/translated-inputs')) json = { messages: [] }
        else if (path.includes('/queue/')) json = { queue: [] }
        else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
        else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
        return route.fulfill({ json })
      }
      const file = path === '/' ? '/index.html' : path
      const body = assets.get(file) ?? (buildDirectory ? await readFile(join(buildDirectory, file)).catch(() => null) : null)
        ?? await readFile(join(repo, 'public', file)).catch(() => null)
      return route.fulfill(body === null ? { status: 404, body: 'Not found' } : { body, contentType: mime[extname(file)] || 'application/octet-stream' })
    })
    const geometry = () => page.evaluate(() => {
      const box = element => { const r = element.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, width: r.width } }
      const workspace = document.querySelector('.remote-workspace--shared-composer:not([hidden])')
      if (!workspace) return { error: 'shared composer workspace is missing', workspaces: [...document.querySelectorAll('.remote-workspace')].map(element => element.className) }
      const grid = workspace.querySelector(':scope > .remote-pane-grid')
      const dock = workspace.querySelector(':scope > .shared-chat-composer')
      if (!grid || !dock) return { error: 'workspace grid or shared composer dock is missing', workspace: workspace.className, children: [...workspace.children].map(element => element.className) }
      return { viewportHeight: innerHeight, workspace: box(workspace), grid: box(grid), rows: getComputedStyle(grid).gridTemplateRows,
        dock: box(dock),
        panes: [...grid.querySelectorAll(':scope > .remote-pane-slot')].filter(e => e.getClientRects().length).map(slot => ({
          slot: box(slot), pane: box(slot.querySelector(':scope > .conversation-pane')),
        })) }
    })
    const assertHeight = async state => {
      const g = await geometry()
      assert.ok(!g.error, `${state}: ${g.error ?? ''} ${JSON.stringify(g)}`)
      assert.ok(g.grid.height > g.viewportHeight / 2, `${state}: conversation area fills the available viewport: ${JSON.stringify(g)}`)
      assert.ok(Math.abs(g.grid.bottom - g.dock.top) <= 1, `${state}: grid reaches the composer`)
      assert.ok(g.dock.bottom <= g.viewportHeight + 1, `${state}: composer stays inside the viewport`)
      for (const { slot, pane } of g.panes) {
        assert.ok(Math.abs(slot.top - g.grid.top) <= 1 && Math.abs(slot.bottom - g.grid.bottom) <= 1,
          `${state}: each window fills the conversation area: ${JSON.stringify(g)}`)
        assert.ok(Math.abs(pane.top - slot.top) <= 1 && Math.abs(pane.bottom - slot.bottom) <= 1,
          `${state}: pane fills its window: ${JSON.stringify(g)}`)
      }
    }
    try {
      if (scenario.count === 1) {
        release()
        await page.goto('http://pane-height.test/', { waitUntil: 'domcontentloaded' })
        await page.locator('.message-composer textarea:visible').waitFor()
        await assertHeight('single window')
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.locator('.message-composer textarea:visible').waitFor()
        await assertHeight('single window after refresh')
        checks.push('single-window height remains correct before/after refresh')
        console.log('PASS', checks.at(-1))
        continue
      }
      for (let cycle = 0; cycle < 2; cycle++) {
        if (cycle) { holdHistory(); await page.reload({ waitUntil: 'domcontentloaded' }) }
        else await page.goto('http://pane-height.test/', { waitUntil: 'domcontentloaded' })
        await page.locator('.message-composer textarea:visible').waitFor()
        await page.locator('.conversation-loading:visible').first().waitFor()
        await assertHeight(`loading ${cycle}`)
        if (scenario.count === 2 && cycle === 0) {
          await page.setViewportSize({ width: 390, height: 844 })
          await page.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 1)
          await assertHeight('loading in a narrow viewport')
          await page.setViewportSize({ width: scenario.width, height: scenario.height })
          await page.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 2)
          await assertHeight('loading after restoring desktop width')
        }
        if (process.env.DEVWISP_PANE_HEIGHT_REPORT_DIR && scenario.count === 2) {
          await mkdir(process.env.DEVWISP_PANE_HEIGHT_REPORT_DIR, { recursive: true })
          await page.screenshot({ path: join(process.env.DEVWISP_PANE_HEIGHT_REPORT_DIR, `loading-${cycle ? 'after-refresh' : 'initial'}.png`) })
        }
        release()
        await page.getByText('Loaded history 0', { exact: true }).waitFor()
        await assertHeight(`loaded ${cycle}`)
      }
      checks.push(`${scenario.count} restored windows at ${scenario.width}×${scenario.height}, loading and loaded before/after refresh`)
      console.log('PASS', checks.at(-1))
    } catch (error) {
      console.error(JSON.stringify({ scenario, geometry: await geometry(), errors }, null, 2))
      console.error('Rendered application:', await page.locator('#root').evaluate(element => element.innerHTML.slice(0, 3500)).catch(() => 'root unavailable'))
      if (process.env.DEVWISP_PANE_HEIGHT_REPORT_DIR) {
        await mkdir(process.env.DEVWISP_PANE_HEIGHT_REPORT_DIR, { recursive: true })
        await page.screenshot({ path: join(process.env.DEVWISP_PANE_HEIGHT_REPORT_DIR, `height-${scenario.count}-${scenario.width}.png`) })
      }
      throw error
    } finally { release(); await context.close() }
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ checks, pageErrors: errors }, null, 2))
} finally { await browser?.close() }
