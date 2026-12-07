import assert from 'node:assert/strict'
import { preview } from 'vite'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
import { startAnnotationApiMock } from '../features/composer/annotationApiMock.mjs'
const repo = resolve(import.meta.dirname, '../..')
const root = await mkdtemp(join(tmpdir(), 'devwisp-concurrent-terminals-'))
const build = resolve(process.env.DEVWISP_BROWSER_DIST_ROOT || join(repo, 'dist'))
let api, server, browser, activePage
const errors = [], connections = [], checks = []
try {
  api = await startAnnotationApiMock()
  for (const thread of api.state.threads) thread.cwd = '/qa/' + (thread.id.endsWith('alpha') ? 'alpha' : 'beta')
  server = await preview({ configFile: false, root, build: { outDir: build }, preview: { host: '127.0.0.1', port: 0, proxy: { '/api': api.origin } } })
  browser = await chromium.launch({ executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, headless: true, args: ['--no-sandbox', '--no-proxy-server'] })
  async function open(panes) {
    const context = await browser.newContext({ viewport: { width: 1680, height: 950 } })
    await context.addInitScript(panes => {
      localStorage.setItem('devwisp-token', 'terminal-probe')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      const slots = Array.from({ length: panes }, (_, i) => i)
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: slots, selectedPaneIndex: 0,
        threadIdsByPane: Object.fromEntries(slots.map(i => [i, i ? 'annotation-beta' : 'annotation-alpha'])),
        enginesByPane: Object.fromEntries(slots.map(i => [i, 'codex'])), panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: 'chat:0' }))
    }, panes)
    await context.route('**/api/v1/codex/models', route => route.fulfill({ json: [{ id: 'probe-model', model: 'probe-model', displayName: 'Probe model', isDefault: true, supportedReasoningEfforts: [] }] }))
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
    }))
    await context.routeWebSocket('**/api/v1/codex/terminal', socket => socket.onMessage(raw => {
      const data = JSON.parse(String(raw))
      if (data.type !== 'terminal.connect') return
      connections.push({ threadId: data.threadId, cwd: data.cwd })
      socket.send(JSON.stringify({ type: 'ready', cwd: data.cwd, shell: 'mock-shell', persistent: true }))
    }))
    const page = await context.newPage(); activePage = page; page.setDefaultTimeout(10000)
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await page.getByText('alpha original reply', { exact: true }).waitFor()
    if (panes > 1) await page.getByText('beta original reply', { exact: true }).waitFor()
    return { page, context }
  }
  const { page, context } = await open(2)
  const headers = page.locator('.remote-chat__header')
  assert.equal(await headers.locator('.terminal-open-button').count(), 2)
  const first = page.locator('[data-pane-index="0"] .terminal-open-button')
  const second = page.locator('[data-pane-index="1"] .terminal-open-button')
  await first.click()
  const terminal = page.getByRole('dialog', { name: '本机终端', exact: true })
  await terminal.waitFor(); await terminal.locator('.terminal-dialog__status').filter({ hasText: '已连接' }).waitFor()
  assert.deepEqual(connections, [{ threadId: 'annotation-alpha', cwd: '/qa/alpha' }])
  assert.equal(await first.getAttribute('aria-expanded'), 'true')
  await terminal.getByRole('button', { name: '关闭本机终端', exact: true }).click()
  await terminal.waitFor({ state: 'hidden' })
  assert.equal(await first.getAttribute('aria-expanded'), 'false')
  checks.push('First pane: mouse opening, correct thread/cwd, close state')
  await second.focus(); await second.press('Enter')
  await terminal.waitFor(); await terminal.locator('.terminal-dialog__status').filter({ hasText: '已连接' }).waitFor()
  assert.deepEqual(connections[1], { threadId: 'annotation-beta', cwd: '/qa/beta' })
  assert.equal(await page.locator('[data-pane-index="1"] .conversation-pane').evaluate(node => node.classList.contains('conversation-pane--selected')), true)
  await terminal.getByRole('button', { name: '关闭本机终端', exact: true }).click()
  await terminal.waitFor({ state: 'hidden' })
  checks.push('Second pane: keyboard opening activates its own conversation and cwd')
  await first.click(); await terminal.waitFor()
  await terminal.locator('.terminal-dialog__status').filter({ hasText: '已连接' }).waitFor()
  assert.equal(connections.length, 2)
  assert.equal(await terminal.locator('.terminal-dialog__title code').innerText(), '/qa/alpha')
  await terminal.getByRole('button', { name: '关闭本机终端', exact: true }).click(); await terminal.waitFor({ state: 'hidden' })
  checks.push('Reopening a pane preserves its terminal without creating another connection')
  for (const theme of ['dark', 'light', 'warm', 'custom', 'retro', 'pixel', 'chinese-retro']) {
    await page.evaluate(theme => {
      const current = JSON.parse(localStorage.getItem('devwisp.theme-preferences') || '{}')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ ...current, theme }))
    }, theme)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText('beta original reply', { exact: true }).waitFor()
    assert.equal(await headers.locator('.terminal-open-button:visible').count(), 2)
    const boxes = await headers.locator('.terminal-open-button').evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { x: r.x, right: r.right, width: r.width, height: r.height } }))
    assert.ok(boxes.every(box => box.width > 0 && box.height > 0 && box.x >= 0 && box.right <= 1680), theme)
  }
  checks.push('Both terminal buttons remain visible after refresh in seven themes')
  await context.close()
  const single = await open(1)
  assert.equal(await single.page.locator('.remote-chat__header .terminal-open-button').count(), 0)
  checks.push('Single-pane header remains compact')
  await single.context.close()
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ checks, connections, pageErrors: errors }))
} catch (error) {
  console.error({ error: error.message, errors, connections, body: await activePage?.locator('body').innerText(), terminal: await activePage?.locator('.terminal-dialog').count() })
  throw error
} finally { await browser?.close(); await server?.close(); await api?.close(); await rm(root, { recursive: true, force: true }) }
