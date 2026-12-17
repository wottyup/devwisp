import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// Exercise the production entry without a backend, browser fallback or on-disk build.
// DEVWISP_CHROMIUM can pin the browser used by CI/local verification.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const buildDirectory = process.env.DEVWISP_BROWSER_BUILD_DIR
let assets = new Map()
if (!buildDirectory) {
  const bundle = await build({ root: repo, logLevel: 'error', build: { write: false } })
  const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
  assets = new Map(output.map(item => ['/' + item.fileName, item.type === 'chunk' ? item.code : item.source]))
}
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.html': 'text/html' }
const threads = Array.from({ length: 10 }, (_, index) => ({
  id: `new-pane-thread-${index}`, engine: 'codex', name: `Window ${index + 1}`, cwd: `/qa/work-${index}`, status: { type: index === 5 ? 'active' : 'idle' },
  turns: [{ id: `turn-${index}`, status: index === 5 ? 'inProgress' : 'completed',
    items: [{ id: `reply-${index}`, type: 'agentMessage', text: `History for window ${index + 1}` }] }],
}))
const errors = [], checks = []
let browser
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  const open = async (slots, width = 1600, selectedPane = slots[0]) => {
    const theme = 'dark'
    const created = []
    const state = { fail: false, delay: null }
    const currentThreads = structuredClone(threads)
    const context = await browser.newContext({ viewport: { width, height: 950 } })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    page.on('console', message => {
      if (message.type() === 'error' && message.text().includes('页面恢复边界')) errors.push(message.text())
    })
    await page.addInitScript(({ slots, theme, selectedPane }) => {
      if (sessionStorage.getItem('qa:seeded')) return
      sessionStorage.setItem('qa:seeded', 'yes')
      localStorage.setItem('devwisp-token', 'qa-token')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      const layout = { openPaneIndexes: slots, selectedPaneIndex: selectedPane,
        panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: `chat:${selectedPane}`,
        threadIdsByPane: Object.fromEntries(slots.map(index => [index, `new-pane-thread-${index}`])),
        enginesByPane: Object.fromEntries(slots.map(index => [index, 'codex'])) }
      for (const storage of [sessionStorage, localStorage]) storage.setItem('devwisp.pane-layout', JSON.stringify(layout))
      localStorage.setItem('devwisp.thread-composer-preferences', JSON.stringify(Object.fromEntries(slots.map(index => [`new-pane-thread-${index}`, { model: index === selectedPane ? 'source-model' : 'other-model', effort: 'high' }]))))
    }, { slots, theme, selectedPane })
    const sockets = []
    await page.routeWebSocket('**', socket => {
      sockets.push(socket)
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw))
        if (message.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
      })
    })
    await page.route('http://new-pane.test/**', async route => {
      const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
      if (path.startsWith('/api/')) {
        let json = {}
        if (path.endsWith('/codex/threads') && request.method() === 'POST') {
          created.push(request.postDataJSON())
          if (state.delay) await state.delay
          if (state.fail) return route.fulfill({ status: 422, json: { detail: '新建失败（测试）' } })
          json = { id: `created-${created.length}`, name: `Created ${created.length}`, engine: created.at(-1).engine, cwd: created.at(-1).cwd || '/qa', status: { type: 'idle' }, turns: [] }
          currentThreads.push(json)
        }
        else if (path.endsWith('/workbench/context')) json = { ownerId: 'qa-order-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa', label: 'QA' }
        else if (path.endsWith('/workbench/target')) {
          const body = request.postDataJSON()
          json = { connectionId: 'qa-connection', machineId: 'qa-machine', workspaceId: 'qa-workspace', cwd: body.cwd,
            targetVersion: body.threadId + ':' + body.windowId, threadId: body.threadId, windowId: body.windowId }
        }
        else if (path.endsWith('/threads')) json = currentThreads
        else if (/\/threads\/(new-pane-thread-\d+|created-\d+)$/.test(path)) json = currentThreads.find(thread => path.endsWith('/' + thread.id))
        else if (path.endsWith('/models')) json = ['source-model', 'other-model'].map(model => ({ model, displayName: model, isDefault: model === 'source-model', defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }))
        else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
        else if (path.endsWith('/claude/status')) json = { available: true }
        else if (path.endsWith('/deepseek/status')) json = { available: false }
        else if (path.endsWith('/antigravity/status')) json = { available: false, authenticated: false, models: [] }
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
      const body = assets.get(file) ?? (buildDirectory ? await readFile(join(buildDirectory, file)).catch(() => null) : null) ?? await readFile(join(repo, 'public', file)).catch(() => null)
      if (body === null) return route.fulfill({ status: 404, body: 'Not found' })
      const extension = file.slice(file.lastIndexOf('.'))
      return route.fulfill({ body, contentType: mime[extension] || 'application/octet-stream' })
    })
    await page.goto('http://new-pane.test/', { waitUntil: 'domcontentloaded' })
    try {
      for (const slot of width < 701 ? [selectedPane] : slots) await pane(page, slot).getByText(`History for window ${slot + 1}`, { exact: true }).waitFor()
    } catch (error) {
      console.error(JSON.stringify({ errors, body: (await page.locator('body').innerText()).slice(0, 3000), layout: await layout(page) }))
      throw error
    }
    return { context, page, sockets, created, state }
  }
  const tabs = page => page.locator('.workspace-pane-tabs')
  const tab = (page, slot) => tabs(page).locator(`[data-pane-index="${slot}"]`)
  const select = (page, slot) => tab(page, slot).getByRole('tab')
  const pane = (page, slot) => page.locator(`.remote-pane-grid > [data-pane-index="${slot}"]`)
  const input = page => page.locator('.message-composer textarea:visible')
  const layout = page => page.evaluate(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')))

  const waitFor = async (condition, label) => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      if (await condition()) return
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    throw new Error('Timeout: ' + label)
  }
  const createFromComposer = async (page, engine = 'codex') => {
    await page.locator('.composer-new-thread-trigger').click()
    await page.locator(`.composer-new-thread-rail[data-open="true"] [data-engine="${engine}"]`).click()
  }
  const waitCreated = async (page, slot, id) => waitFor(async () => (await layout(page)).threadIdsByPane[slot] === id, 'new conversation bound to new window')
  {
    const { page, context, created, state, sockets } = await open([5, 0], 1600, 5)
    await input(page).fill('Keep the original draft')
    const originalPane = await pane(page, 5).elementHandle()
    let release
    state.delay = new Promise(resolve => { release = resolve })
    await createFromComposer(page)
    await waitFor(() => created.length === 1, 'create request starts')
    assert.deepEqual((await layout(page)).openPaneIndexes, [5, 0, 1], 'new slot is appended without changing the existing order')
    assert.equal((await layout(page)).threadIdsByPane[5], 'new-pane-thread-5')
    await pane(page, 5).getByText('History for window 6', { exact: true }).waitFor()
    release()
    await waitCreated(page, 1, 'created-1')
    assert.equal((await layout(page)).selectedPaneIndex, 1)
    assert.equal(created[0].engine, 'codex')
    assert.equal(created[0].cwd, '/qa/work-5', 'new window uses the source project')
    assert.equal(created[0].model, 'source-model', 'new window uses the source model')
    assert(await pane(page, 5).evaluate((element, before) => element === before, originalPane), 'running original pane is not remounted')
    assert.equal(await input(page).inputValue(), '', 'new conversation does not take the original draft')
    for (const socket of sockets) socket.send(JSON.stringify({ type: 'notification', method: 'item/agentMessage/delta', params: { threadId: 'new-pane-thread-5', turnId: 'turn-5', itemId: 'reply-5', delta: ' Stream after creation' } }))
    await pane(page, 5).getByText(/Stream after creation/).waitFor()
    await select(page, 5).click()
    assert.equal(await input(page).inputValue(), 'Keep the original draft')
    await page.reload()
    await waitCreated(page, 1, 'created-1')
    assert.deepEqual((await layout(page)).openPaneIndexes, [5, 0, 1], 'reload retains the new window')
    await select(page, 5).click()
    assert.equal(await input(page).inputValue(), 'Keep the original draft', 'reload preserves the original draft')
    await createFromComposer(page, 'claude-code')
    await waitCreated(page, 2, 'created-2')
    assert.deepEqual((await layout(page)).openPaneIndexes, [5, 0, 1, 2])
    assert.equal((await layout(page)).threadIdsByPane[5], 'new-pane-thread-5')
    assert.equal(created[1].engine, 'claude-code')
    assert.equal(created[1].cwd, '/qa/work-5')
    await pane(page, 5).getByText('History for window 6', { exact: true }).waitFor()
    await page.locator('.sidebar-new-button').click()
    await page.locator('.new-chat-menu__popover').getByRole('menuitem', { name: /新建.*Codex.*对话/ }).click()
    await waitCreated(page, 3, 'created-3')
    assert.deepEqual((await layout(page)).openPaneIndexes, [5, 0, 1, 2, 3])
    assert.equal((await layout(page)).threadIdsByPane[2], 'created-2')
    checks.push('sparse/reordered windows, pending creation, model/project inheritance, draft and running pane preservation, reload, composer engine selection and sidebar')
    await context.close()
  }
  {
    const slots = Array.from({ length: 10 }, (_, index) => index)
    const { page, context, created } = await open(slots)
    await createFromComposer(page)
    await page.getByRole('status').filter({ hasText: '最多同时打开 10 个对话窗口' }).waitFor()
    assert.equal(created.length, 0, 'full layout never creates a replacement conversation')
    assert.deepEqual((await layout(page)).openPaneIndexes, slots)
    for (const slot of slots) assert.equal((await layout(page)).threadIdsByPane[slot], `new-pane-thread-${slot}`)
    checks.push('ten-window limit preserves every existing thread and makes no create request')
    await context.close()
  }
  {
    const { page, context, created, state } = await open([0, 1])
    state.fail = true
    await createFromComposer(page)
    await pane(page, 2).getByText('新建失败（测试）', { exact: true }).waitFor()
    assert.equal(created.length, 1)
    for (const slot of [0, 1]) {
      assert.equal((await layout(page)).threadIdsByPane[slot], `new-pane-thread-${slot}`)
      await pane(page, slot).getByText(`History for window ${slot + 1}`, { exact: true }).waitFor()
    }
    checks.push('failed creation shows its error in the new window without replacing existing conversations')
    await context.close()
  }
  for (const scenario of [{ slots: [0], width: 1600 }, { slots: [0, 1], width: 390 }]) {
    const { page, context, created } = await open(scenario.slots, scenario.width)
    await createFromComposer(page)
    await waitCreated(page, 0, 'created-1')
    assert.deepEqual((await layout(page)).openPaneIndexes, scenario.slots, 'single-window/mobile layouts keep their existing creation behavior')
    assert.equal(created.length, 1)
    checks.push(scenario.width === 390 ? 'mobile remains single-window' : 'desktop single-window behavior preserved')
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: checks, pageErrors: errors }, null, 2))
} finally {
  await browser?.close()
}
