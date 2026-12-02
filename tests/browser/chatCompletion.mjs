import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-completion-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const errors = [], results = []
const definitions = [
  { slot: 0, id: 'qa-codex', engine: 'codex', name: 'Codex QA' },
  { slot: 1, id: 'claude:qa', engine: 'claude-code', name: 'Claude QA' },
  { slot: 5, id: 'deepseek:qa', engine: 'deepseek-harness', name: 'DeepSeek QA' },
  { slot: 9, id: 'antigravity:qa', engine: 'antigravity', name: 'Antigravity QA' },
]
let server, browser
try {
  await mkdir(reportDir, { recursive: true })
  if (!process.env.DEVWISP_BROWSER_URL) {
    await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
    await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
    await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
    await writeFile(join(qa, 'package.json'), '{"type":"module"}')
    await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>')
    server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()], logLevel: 'error',
      optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
      server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
    await server.listen()
  }
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const scenario of [
    { width: 1800, slots: [0, 1, 5, 9], theme: 'dark' },
    { width: 1280, slots: [0], theme: 'warm' },
    { width: 390, slots: [0, 1, 5, 9], theme: 'light' },
  ]) {
    const context = await browser.newContext({ viewport: { width: scenario.width, height: 900 }, hasTouch: scenario.width < 700, isMobile: scenario.width < 700 })
    const page = await context.newPage(), sockets = new Set(), writes = []
    const threads = definitions.map(entry => ({ ...entry, cwd: '/qa', status: { type: 'idle' }, turns: [] }))
    const completedEvents = new Map()
    let turnSequence = 0
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    page.on('console', message => { if (message.type() === 'error' && message.text().includes('页面恢复边界')) errors.push(message.text()) })
    await page.addInitScript(({ slots, threads, theme }) => {
      localStorage.setItem('devwisp-token', 'qa-completion')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      const layout = { openPaneIndexes: slots, selectedPaneIndex: 0,
        threadIdsByPane: Object.fromEntries(slots.map(slot => [slot, threads.find(thread => thread.slot === slot).id])),
        enginesByPane: Object.fromEntries(slots.map(slot => [slot, threads.find(thread => thread.slot === slot).engine])),
        panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: 'chat:0' }
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify(layout))
    }, { ...scenario, threads })
    await page.routeWebSocket('**/api/v1/codex/ws*', socket => {
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw))
        if (message.type !== 'codex.client.hello') return
        sockets.add(socket)
        socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
      })
      socket.onClose(() => sockets.delete(socket))
    })
    await page.route('**/api/**', route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (request.method() !== 'GET') writes.push(path)
      let body = {}
      if (path.endsWith('/threads')) body = threads
      else if (path.includes('/threads/') && !path.endsWith('/translated-inputs') && !path.endsWith('/pins')) body = threads.find(thread => path.endsWith('/' + thread.id)) ?? {}
      else if (path.endsWith('/models')) body = []
      else if (path.endsWith('/collaboration/tasks')) body = { tasks: [] }
      else if (path.endsWith('/codex/status')) body = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/claude/status')) body = { available: true }
      else if (path.endsWith('/deepseek/status')) body = { available: true, hasApiKey: true, model: 'deepseek-default', models: [] }
      else if (path.endsWith('/antigravity/status')) body = { available: true, authenticated: true, models: [] }
      else if (path.endsWith('/pins')) body = { thread_ids: [] }
      else if (path.endsWith('/translated-inputs')) body = { messages: [] }
      else if (path.includes('/queue/')) body = { queue: [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) body = { requests: [] }
      else if (path.endsWith('/mcp/approvals')) body = { approvals: [] }
      else if (path.endsWith('/workspace/tree')) body = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) body = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json: body })
    })
    const emit = event => { assert(sockets.size > 0); for (const socket of sockets) socket.send(JSON.stringify(event)) }
    const start = async thread => {
      const turn = { id: 'qa-turn-' + (++turnSequence), status: 'inProgress', startedAt: Date.now(), items: [] }
      thread.turns.push(turn); thread.status = { type: 'active' }
      emit({ type: 'notification', method: 'turn/started', params: { threadId: thread.id, turn } })
      await page.waitForTimeout(100)
      return turn
    }
    const finish = async (thread, turn, status = 'completed', stale = false) => {
      turn.status = status; turn.completedAt = Date.now()
      turn.items = [{ id: turn.id + '-reply', type: 'agentMessage', text: 'Reply ' + turn.id }]
      thread.status = { type: 'idle' }
      const event = { type: 'notification', method: 'turn/completed', params: { threadId: thread.id, turn, stale } }
      completedEvents.set(thread.id, event); emit(event)
      await page.waitForTimeout(150)
    }
    const sidebar = page.locator('.remote-sidebar')
    const row = thread => sidebar.locator('.thread-row').filter({ hasText: thread.name })
    const tab = thread => page.locator('.workspace-pane-tab__select').filter({ hasText: thread.name })
    const openSidebar = async () => {
      if (scenario.width < 700 && !await sidebar.evaluate(element => element.classList.contains('remote-sidebar--open'))) {
        await page.getByRole('button', { name: '打开对话列表', exact: true }).filter({ visible: true }).first().click()
      }
    }
    const dots = thread => row(thread).locator('.thread-row__completion-dot')
    const waitDots = async (thread, count) => {
      await page.waitForFunction(({ name, count }) => {
        const row = [...document.querySelectorAll('.remote-sidebar .thread-row')].find(element => element.querySelector('strong')?.textContent === name)
        return row?.querySelectorAll('.thread-row__completion-dot').length === count
      }, { name: thread.name, count })
    }
    const read = async (thread, via = 'sidebar') => {
      if (via === 'tab') await tab(thread).click()
      else if (via === 'pane') await page.locator(`[data-pane-index="${thread.slot}"] .remote-chat__header strong`).click()
      else { await openSidebar(); await row(thread).click() }
      await page.waitForFunction(id => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')).threadIdsByPane[
        JSON.parse(sessionStorage.getItem('devwisp.pane-layout')).selectedPaneIndex] === id, thread.id)
    }
    await page.goto(process.env.DEVWISP_BROWSER_URL || server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await row(threads[0]).waitFor({ state: 'attached' })
    await page.waitForFunction(() => document.querySelector('.remote-chat__title strong')?.textContent === 'Codex QA')
    await page.waitForTimeout(300)
    const a = threads[0], b = threads[1]

    // Regression: clicking a conversation already open in another pane used
    // to bypass the primary controller's read acknowledgement.
    await finish(b, await start(b)); await waitDots(b, 1)
    await read(b); await waitDots(b, 0)
    if (scenario.slots.length > 1 && scenario.width > 700) assert.equal(await tab(b).locator('.thread-row__completion-dot').count(), 0)
    await read(a)
    emit(completedEvents.get(b.id)); await page.waitForTimeout(200)
    assert.equal(await dots(b).count(), 0, 'A duplicate event cannot mark a read reply unread again')

    for (const [index, thread] of threads.entries()) {
      await read(thread.id === a.id ? b : a)
      const turn = await start(thread)
      assert.equal(await dots(thread).count(), 0)
      if (scenario.slots.includes(thread.slot) && scenario.width > 700 && scenario.slots.length > 1) {
        await tab(thread).getByRole('status', { name: '正在回复', exact: true }).waitFor()
        assert.equal(await tab(thread).locator('.thread-row__completion-dot').count(), 0)
      }
      await finish(thread, turn); await waitDots(thread, 1)
      const open = scenario.slots.length > 1 && scenario.slots.includes(thread.slot)
      if (open && scenario.width > 700) assert.equal(await tab(thread).locator('.thread-row__completion-dot').count(), 1)
      await openSidebar()
      await page.screenshot({ path: join(reportDir, `${scenario.width}-${thread.engine}-unread.png`) })
      await read(thread, open && scenario.width > 700 ? index % 2 ? 'tab' : 'pane' : 'sidebar')
      await waitDots(thread, 0)
      if (open && scenario.width > 700) assert.equal(await tab(thread).locator('.thread-row__completion-dot').count(), 0)
      // Selected, visible conversations are already read even when all other
      // controllers receive the same global completion notification.
      await finish(thread, await start(thread)); await page.waitForTimeout(150)
      assert.equal(await dots(thread).count(), 0)
    }
    await read(a)
    await finish(b, await start(b)); await finish(threads[2], await start(threads[2]))
    await waitDots(b, 1); await waitDots(threads[2], 1)
    await read(b); await waitDots(b, 0); assert.equal(await dots(threads[2]).count(), 1)
    await read(threads[2]); await waitDots(threads[2], 0)
    await read(a)
    for (const status of ['interrupted', 'failed']) {
      await finish(b, await start(b), status); assert.equal(await dots(b).count(), 0, status + ' is not a completed reply')
    }
    await finish(b, await start(b), 'completed', true); assert.equal(await dots(b).count(), 0, 'Stale completions are not unread replies')

    await page.evaluate(() => {
      window.qaHidden = true
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.qaHidden ? 'hidden' : 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await finish(a, await start(a)); await waitDots(a, 1)
    await page.evaluate(() => { window.qaHidden = false; document.dispatchEvent(new Event('visibilitychange')) })
    await waitDots(a, 0)
    assert.deepEqual(writes, [], 'Completion indicators must never send messages or permission decisions')
    assert.deepEqual(errors, [])
    results.push({ ...scenario, passed: true })
    await context.close()
  }
  await writeFile(join(reportDir, 'completion-checks.json'), JSON.stringify({ passed: true, results, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, results, errors }))
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
