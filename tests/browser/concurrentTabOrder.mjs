import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// Exercise the production entry without a backend or browser fallback.
// DEVWISP_CHROMIUM can pin the browser used by CI/local verification.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const buildDirectory = process.env.DEVWISP_BROWSER_BUILD_DIR
const bundle = buildDirectory ? null : await build({ root: repo, logLevel: 'error', build: { write: false } })
const output = !bundle ? [] : Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
const assets = new Map(output.map(item => ['/' + item.fileName, item.type === 'chunk' ? item.code : item.source]))
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.html': 'text/html' }
const threads = Array.from({ length: 10 }, (_, index) => ({
  id: `order-thread-${index}`, engine: 'codex', name: `Window ${index + 1}`, cwd: '/qa', status: { type: index === 5 ? 'active' : 'idle' },
  turns: [{ id: `turn-${index}`, status: index === 5 ? 'inProgress' : 'completed',
    items: [{ id: `reply-${index}`, type: 'agentMessage', text: `History for window ${index + 1}` }] }],
}))
const errors = [], checks = [], mutations = []
let browser, activePage
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  const open = async (slots, width = 1600, theme = 'dark') => {
    const context = await browser.newContext({ viewport: { width, height: 950 } })
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    page.on('console', message => {
      if (message.type() === 'error' && message.text().includes('页面恢复边界')) errors.push(message.text())
    })
    await page.addInitScript(({ slots, theme }) => {
      if (sessionStorage.getItem('qa:seeded')) return
      sessionStorage.setItem('qa:seeded', 'yes')
      localStorage.setItem('devwisp-token', 'qa-token')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      const layout = { openPaneIndexes: slots, selectedPaneIndex: slots[0],
        panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: `chat:${slots[0]}`,
        threadIdsByPane: Object.fromEntries(slots.map(index => [index, `order-thread-${index}`])),
        enginesByPane: Object.fromEntries(slots.map(index => [index, 'codex'])) }
      for (const storage of [sessionStorage, localStorage]) storage.setItem('devwisp.pane-layout', JSON.stringify(layout))
    }, { slots, theme })
    const sockets = []
    await page.routeWebSocket('**', socket => {
      sockets.push(socket)
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw))
        if (message.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
      })
    })
    await page.route('http://tab-order.test/**', async route => {
      const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
      if (path.startsWith('/api/')) {
        let json = {}
        if (request.method() !== 'GET') mutations.push({ path, body: request.postData() })
        if (path.endsWith('/workbench/context')) json = { ownerId: 'qa-order-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa', label: 'QA' }
        else if (path.endsWith('/workbench/target')) {
          const body = request.postDataJSON()
          json = { connectionId: 'qa-connection', machineId: 'qa-machine', workspaceId: 'qa-workspace', cwd: body.cwd,
            targetVersion: body.threadId + ':' + body.windowId, threadId: body.threadId, windowId: body.windowId }
        }
        else if (path.endsWith('/threads')) json = threads
        else if (/\/threads\/order-thread-\d+$/.test(path)) json = threads.find(thread => path.endsWith('/' + thread.id))
        else if (path.endsWith('/models')) json = [{ id: 'qa-model', model: 'qa-model', displayName: 'QA Model', isDefault: true, supportedReasoningEfforts: [] }]
        else if (['/api/v1/agent-chats', '/api/v1/agent-providers', '/api/v1/workgroups'].includes(path)) json = []
        else if (path === '/api/v1/watchdog') json = { revision: 1,
          settings: { instanceId: null, paused: false, until: null, timezone: 'UTC', briefingTime: '08:00', targets: [] },
          lastCheckAt: Math.floor(Date.now() / 1000), nextCheckAt: null, lastSuccessAt: null, stale: false,
          attention: 0, error: null, observations: [], briefings: [], events: [], before: null }
        else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
        else if (path.endsWith('/claude/status')) json = { available: false }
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
      const body = assets.get(file) ?? (buildDirectory ? await readFile(join(buildDirectory, file)).catch(() => null) : null)
        ?? await readFile(join(repo, 'public', file)).catch(() => null)
      if (body === null) return route.fulfill({ status: 404, body: 'Not found' })
      const extension = file.slice(file.lastIndexOf('.'))
      return route.fulfill({ body, contentType: mime[extension] || 'application/octet-stream' })
    })
    await page.goto('http://tab-order.test/', { waitUntil: 'domcontentloaded' })
    try {
      for (const slot of slots) await pane(page, slot).getByText(`History for window ${slot + 1}`, { exact: true }).waitFor()
    } catch (error) {
      console.error(JSON.stringify({ errors, body: (await page.locator('body').innerText()).slice(0, 3000), layout: await layout(page) }))
      throw error
    }
    return { context, page, sockets }
  }
  const tabs = page => page.locator('.workspace-pane-tabs')
  const tab = (page, slot) => tabs(page).locator(`[data-pane-index="${slot}"]`)
  const select = (page, slot) => tab(page, slot).getByRole('tab')
  const pane = (page, slot) => page.locator(`.remote-pane-grid > [data-pane-index="${slot}"]`)
  const input = page => page.locator('.message-composer textarea:visible')
  const order = page => tabs(page).locator('[data-pane-index]').evaluateAll(elements => elements.map(element => Number(element.dataset.paneIndex)))
  const layout = page => page.evaluate(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')))
  const assertOrder = async (page, expected) => {
    assert.deepEqual(await order(page), expected)
    assert.deepEqual(await page.locator('.remote-pane-grid > [data-pane-index]').evaluateAll(elements => elements.map(element => Number(element.dataset.paneIndex))), expected)
    assert.deepEqual((await layout(page)).panes.map(pane => pane.index), expected)
  }
  const startHold = async (page, slot) => {
    const box = await select(page, slot).boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.locator('.workspace-pane-tabs--reordering').waitFor()
  }
  const moveTo = async (page, slot, position = 'after') => {
    const box = await tab(page, slot).boundingBox()
    await page.mouse.move(box.x + box.width * (position === 'before' ? .15 : .85), box.y + box.height / 2, { steps: 6 })
  }
  const { context, page, sockets } = await open([0, 5, 9])
  await assertOrder(page, [0, 5, 9])
  await select(page, 5).click()
  assert.equal((await layout(page)).selectedPaneIndex, 5, 'A short click still activates the window')
  assert.equal(await page.locator('.workspace-pane-tab-reorder-preview').count(), 0)
  await input(page).fill('Draft belongs to window six')
  await select(page, 0).click()
  await input(page).fill('Draft belongs to window one')
  checks.push('short clicks activate; each session keeps its draft')

  const source = await select(page, 0).boundingBox()
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await moveTo(page, 9)
  await page.waitForTimeout(550)
  assert.equal(await page.locator('.workspace-pane-tabs--reordering').count(), 0, 'Movement before the hold threshold cancels the gesture')
  await page.mouse.up()
  await assertOrder(page, [0, 5, 9])
  assert.equal((await layout(page)).selectedPaneIndex, 0)
  checks.push('moving without a long press never reorders or activates another tab')

  const node = await pane(page, 5).elementHandle()
  const editor = await input(page).elementHandle()
  assert.equal(await tab(page, 5).getByRole('status', { name: '正在回复' }).count(), 1)
  await startHold(page, 9)
  await moveTo(page, 0, 'before')
  await page.mouse.up()
  await assertOrder(page, [9, 0, 5])
  assert.equal((await layout(page)).selectedPaneIndex, 0, 'Dragging an inactive window never changes selection')
  assert.equal(await input(page).inputValue(), 'Draft belongs to window one')
  assert(await pane(page, 5).evaluate((element, before) => element === before, node), 'The running window is not remounted')
  assert(await input(page).evaluate((element, before) => element === before, editor), 'Sorting retains the composer DOM')
  assert.equal(await tab(page, 5).getByRole('status', { name: '正在回复' }).count(), 1)
  const delta = { type: 'notification', method: 'item/agentMessage/delta', params: { threadId: 'order-thread-5', turnId: 'turn-5', itemId: 'reply-5', delta: ' Stream after reorder' } }
  for (const socket of sockets) socket.send(JSON.stringify(delta))
  await pane(page, 5).getByText(/Stream after reorder/).waitFor()
  assert.equal(await pane(page, 0).getByText(/Stream after reorder/).count(), 0)
  await select(page, 5).click()
  assert.equal(await input(page).inputValue(), 'Draft belongs to window six')
  await startHold(page, 5)
  await moveTo(page, 9, 'before')
  await page.mouse.up()
  await assertOrder(page, [5, 9, 0])
  assert.equal((await layout(page)).selectedPaneIndex, 5, 'Dragging the active running window preserves its identity')
  assert.equal(await input(page).inputValue(), 'Draft belongs to window six')
  checks.push('drag inactive and running windows; retain active slot, composer, drafts and streaming destination')

  for (const ending of ['escape', 'outside', 'pointercancel', 'lostcapture', 'blur']) {
    await startHold(page, 0)
    await moveTo(page, 5, 'before')
    if (ending === 'escape') await page.keyboard.press('Escape')
    if (ending === 'outside') await page.mouse.move(800, 400)
    if (ending === 'pointercancel') await select(page, 0).dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse' })
    if (ending === 'lostcapture') await select(page, 0).evaluate(element => element.releasePointerCapture(1))
    if (ending === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await page.mouse.up()
    await page.locator('.workspace-pane-tab-reorder-preview').waitFor({ state: 'detached' })
    await assertOrder(page, [5, 9, 0])
    assert.equal((await layout(page)).selectedPaneIndex, 5)
  }
  await startHold(page, 0)
  await page.mouse.up()
  await assertOrder(page, [5, 9, 0])
  assert.equal((await layout(page)).selectedPaneIndex, 5, 'Holding without moving never activates an inactive tab')
  checks.push('Escape, outside release, pointer cancellation, lost capture, blur and unmoved hold cancel cleanly')

  await select(page, 0).focus()
  await page.keyboard.press('Alt+Shift+ArrowLeft')
  await assertOrder(page, [5, 0, 9])
  assert(await select(page, 0).evaluate(element => element === document.activeElement), 'Keyboard reordering retains focus')
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await assertOrder(page, [5, 9, 0])
  checks.push('keyboard alternative retains focus and selection')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await select(page, 5).waitFor()
  await assertOrder(page, [5, 9, 0])
  assert.equal((await layout(page)).selectedPaneIndex, 5)
  assert.equal((await layout(page)).threadIdsByPane[5], 'order-thread-5')
  assert.equal(await input(page).inputValue(), 'Draft belongs to window six')
  assert.equal(await page.evaluate(() => localStorage.getItem('devwisp.pane-layout')), await page.evaluate(() => sessionStorage.getItem('devwisp.pane-layout')))
  await tab(page, 9).getByRole('button', { name: '关闭窗口 Window 10', exact: true }).click()
  await assertOrder(page, [5, 0])
  assert.equal((await layout(page)).selectedPaneIndex, 5)
  checks.push('reload restores order, active slot and draft; close still targets the correct window')
  await context.close()

  for (const theme of ['light', 'custom', 'retro', 'pixel']) {
    const scenario = await open([0, 1, 2], 1280, theme)
    await startHold(scenario.page, 0)
    await moveTo(scenario.page, 2)
    const marker = scenario.page.locator('.workspace-pane-tab--drop-after')
    assert.equal(await marker.count(), 1)
    assert.notEqual(await marker.evaluate(element => getComputedStyle(element, '::after').backgroundColor), 'rgba(0, 0, 0, 0)')
    await scenario.page.mouse.up()
    await assertOrder(scenario.page, [1, 2, 0])
    await scenario.context.close()
  }
  checks.push('visible insertion markers and successful sorting in light, custom, retro and pixel themes')

  const overflow = await open(Array.from({ length: 10 }, (_, index) => index), 1000)
  await startHold(overflow.page, 0)
  const strip = await tabs(overflow.page).boundingBox()
  await overflow.page.mouse.move(strip.x + strip.width - 2, strip.y + strip.height / 2)
  await overflow.page.waitForFunction(() => {
    const list = document.querySelector('.workspace-pane-tabs')
    return list.scrollLeft + list.clientWidth >= list.scrollWidth - 2
  })
  await overflow.page.mouse.up()
  await assertOrder(overflow.page, [1, 2, 3, 4, 5, 6, 7, 8, 9, 0])
  checks.push('overflowing tab strip scrolls at the edge so the first of ten windows can move to the end')
  await overflow.page.locator('.thread-row').filter({ hasText: 'Window 2' }).click()
  await overflow.page.waitForFunction(() => {
    const list = document.querySelector('.workspace-pane-tabs').getBoundingClientRect()
    const active = document.querySelector('.workspace-pane-tab--active').getBoundingClientRect()
    return active.left >= list.left && active.right <= list.right
  })
  checks.push('selecting an off-screen conversation reveals its full tab')
  await overflow.context.close()
  assert.deepEqual(errors, [])
  assert.deepEqual(mutations.filter(request => !request.path.endsWith('/workbench/target')), [], 'Reordering never sends, interrupts, approves or otherwise mutates backend sessions')
  console.log(JSON.stringify({ passed: true, browser: browser.version(), checks }))
} catch (error) {
  console.error(JSON.stringify({ checks, errors, mutations,
    body: activePage && !activePage.isClosed() ? (await activePage.locator('body').innerText()).slice(0, 3000) : null }))
  throw error
} finally {
  await browser?.close()
}
