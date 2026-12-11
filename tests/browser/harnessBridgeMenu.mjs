import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// Production UI and real Chromium, isolated from native sessions by mocked APIs.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const buildDirectory = process.env.DEVWISP_BROWSER_BUILD_DIR
const assets = new Map()
if (!buildDirectory) {
  const bundle = await build({ root: repo, logLevel: 'error', build: { write: false } })
  const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
  for (const item of output) assets.set('/' + item.fileName, item.type === 'chunk' ? item.code : item.source)
}
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.html': 'text/html' }
const errors = [], checks = []
let browser
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  async function open({ width = 1440, slots = [0, 1], running = false } = {}) {
    const threads = Array.from({ length: 3 }, (_, index) => ({
      id: index === 2 ? 'codex-bridge' : `deepseek:bridge-${index}`, engine: index === 2 ? 'codex' : 'deepseek-harness',
      name: ['Bridge empty', 'Bridge history', 'Codex history'][index], cwd: `/qa/project-${index}`, status: { type: running && index === 1 ? 'active' : 'idle' },
      turns: index === 0 ? [] : [{ id: `turn-${index}`, status: running && index === 1 ? 'inProgress' : 'completed',
        items: [{ id: `reply-${index}`, type: 'agentMessage', text: `Saved reply ${index}` }] }],
    }))
    const nativeReads = [], mutations = [], interruptions = []
    const native = new Map(threads.map((thread, index) => [thread.id, { sessionId: `native-${index}`, workspace: thread.cwd, nativeExists: index !== 0, handedOff: false, running: running && index === 1 }]))
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 701, isMobile: width < 701, reducedMotion: 'reduce' })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', async message => { if (message.type() === 'error') { const details = await Promise.all(message.args().map(arg => arg.evaluate(value => value?.stack || String(value)).catch(() => 'unavailable'))); errors.push(details.join(' ')); console.error(details.join(' ')) } })
    await page.addInitScript(({ threads, slots }) => {
      localStorage.setItem('devwisp-token', 'qa-bridge')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme: 'dark' }))
      const layout = { openPaneIndexes: slots, selectedPaneIndex: slots[0], panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: `chat:${slots[0]}`,
        threadIdsByPane: Object.fromEntries(slots.map(index => [index, threads[index].id])), enginesByPane: Object.fromEntries(slots.map(index => [index, threads[index].engine])) }
      for (const storage of [sessionStorage, localStorage]) storage.setItem('devwisp.pane-layout', JSON.stringify(layout))
    }, { threads, slots })
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
    }))
    await page.route('http://harness-menu.test/**', async route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (path.startsWith('/api/')) {
        if (path.endsWith('/interrupt') || path.endsWith('/stop')) interruptions.push(path)
        let json = {}
        if (path.includes('/deepseek/native/')) {
          const id = path.split('/native/')[1].replace(/\/publish$/, ''), state = native.get(id)
          assert(state, 'native requests must name a known conversation')
          if (request.method() === 'GET') nativeReads.push(id)
          else {
            mutations.push({ id, path, body: request.postDataJSON() })
            if (!path.endsWith('/publish')) state.handedOff = request.postDataJSON().handedOff
          }
          json = path.endsWith('/publish') ? { registered: true } : state
        } else if (path.endsWith('/workbench/context')) json = { ownerId: 'qa-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa', label: 'QA' }
        else if (path.endsWith('/workbench/target')) { const body = request.postDataJSON(); json = { connectionId: 'qa-connection', machineId: 'qa-machine', workspaceId: 'qa-workspace', cwd: body.cwd, targetVersion: body.threadId + ':' + body.windowId, threadId: body.threadId, windowId: body.windowId } }
        else if (path.endsWith('/threads')) json = threads
        else if (/\/threads\/(deepseek:bridge-\d+|codex-bridge)$/.test(path)) json = threads.find(thread => path.endsWith('/' + thread.id))
        else if (path.endsWith('/models')) json = []
        else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
        else if (path.endsWith('/claude/status')) json = { available: true }
        else if (path.endsWith('/deepseek/status')) json = { available: true, hasApiKey: true, model: 'fixture', models: [] }
        else if (path.endsWith('/antigravity/status')) json = { available: false, authenticated: false, models: [] }
        else if (path.endsWith('/pins')) json = { thread_ids: [] }
        else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
        else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
        else if (path.endsWith('/translated-inputs')) json = { messages: [] }
        else if (path.includes('/queue/')) json = { queue: [] }
        else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], nextOffset: null, truncated: false }
        else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
        return route.fulfill({ json })
      }
      const file = path === '/' ? '/index.html' : path
      const body = assets.get(file) ?? (buildDirectory ? await readFile(join(buildDirectory, file)).catch(() => null) : null) ?? await readFile(join(repo, 'public', file)).catch(() => null)
      if (body === null) return route.fulfill({ status: 404, body: 'Not found' })
      return route.fulfill({ body, contentType: mime[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' })
    })
    await page.goto('http://harness-menu.test/', { waitUntil: 'domcontentloaded' })
    for (const index of width < 701 ? [slots[0]] : slots) {
      const pane = page.locator(`.remote-pane-grid > [data-pane-index="${index}"]`)
      if (index === 0) { try { await pane.locator('.welcome-state').waitFor() } catch (error) { console.error(JSON.stringify({ errors, body: (await page.locator('body').innerText()).slice(0, 2400) })); throw error } }
      else await pane.getByText(`Saved reply ${index}`, { exact: true }).waitFor()
    }
    assert.equal(await page.locator('.message-stream .harness-bridge').count(), 0)
    assert.equal(await page.getByRole('dialog', { name: '本机 Harness 会话', exact: true }).count(), 0)
    assert.deepEqual(nativeReads, [], 'normal chat does not fetch handoff status')
    async function menu(index) {
      if (width < 701) await page.getByRole('button', { name: '打开对话列表', exact: true }).click()
      const row = page.locator('.thread-row-item').filter({ has: page.getByText(threads[index].name, { exact: true }) })
      await row.hover()
      if (width < 701) {
        const rect = await row.locator('.thread-row').boundingBox(), cdp = await context.newCDPSession(page)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, id: 1 }] })
        try { await page.waitForTimeout(600) } finally { await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await cdp.detach() }
      } else await row.getByRole('button', { name: '更多操作', exact: true }).click()
    }
    return { page, context, nativeReads, mutations, interruptions, menu }
  }
  {
    const { page, context, nativeReads, mutations, interruptions, menu } = await open()
    await menu(1)
    await page.getByRole('menuitem').filter({ hasText: '本机 Harness 会话' }).click()
    const dialog = page.getByRole('dialog', { name: '本机 Harness 会话', exact: true })
    await dialog.getByText('会话：native-1', { exact: true }).waitFor()
    assert.deepEqual(nativeReads, ['deepseek:bridge-1'], 'inactive conversation menu targets that conversation')
    assert.equal(await page.locator('.message-stream .harness-bridge').count(), 0)
    page.once('dialog', dialog => dialog.dismiss())
    await dialog.getByRole('button', { name: '交还本机 Harness', exact: true }).click()
    assert.equal(mutations.length, 0, 'cancelled confirmation performs no mutation')
    page.once('dialog', dialog => dialog.accept())
    await dialog.getByRole('button', { name: '交还本机 Harness', exact: true }).click()
    await dialog.getByRole('button', { name: '网页接管', exact: true }).waitFor()
    assert.deepEqual(mutations.map(item => [item.id, item.body]), [['deepseek:bridge-1', { handedOff: true }]])
    page.once('dialog', dialog => dialog.accept())
    await dialog.getByRole('button', { name: '发布这条网页会话到桌面工作区', exact: true }).click()
    await dialog.getByRole('status').filter({ hasText: '已登记到桌面工作区' }).waitFor()
    assert.equal(mutations.at(-1).path, '/api/v1/deepseek/native/deepseek:bridge-1/publish')
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('.harness-bridge:visible').count(), 0)
    checks.push('desktop empty/history concurrent chats stay clean; menu opens the selected session; confirmation, handoff, publish and Escape still work')
    await context.close()
  }
  for (const scenario of [{ width: 390, slots: [0] }, { width: 1440, slots: [1], running: true }]) {
    const { page, context, nativeReads, mutations, interruptions, menu } = await open(scenario)
    const index = scenario.slots[0]
    await menu(index)
    await page.getByRole('menuitem').filter({ hasText: '本机 Harness 会话' }).click()
    const dialog = page.getByRole('dialog', { name: '本机 Harness 会话', exact: true })
    await dialog.getByText(`会话：native-${index}`, { exact: true }).waitFor()
    assert.deepEqual(nativeReads, [`deepseek:bridge-${index}`])
    assert(await dialog.getByRole('button', { name: '发布这条网页会话到桌面工作区', exact: true }).isDisabled())
    if (scenario.running) assert(await dialog.getByRole('button', { name: '交还本机 Harness', exact: true }).isDisabled())
    if (scenario.width === 390) {
      assert(await dialog.getByText(/尚无原生记录/).isVisible())
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert.equal(await page.evaluate(() => window.DevWispHandleBack()), true)
    } else await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(mutations, [])
    assert.deepEqual(interruptions, [], 'closing management must not stop a reply')
    checks.push(scenario.running ? 'running sessions disable handoff; Escape closes management without stopping the conversation' : 'mobile empty chat stays clean; session management opens on demand and closes with app Back')
    await context.close()
  }
  {
    const { page, context, menu } = await open({ slots: [2] })
    await menu(2)
    assert.equal(await page.getByRole('menuitem').filter({ hasText: '本机 Harness 会话' }).count(), 0)
    checks.push('Codex conversation menus do not gain a DeepSeek-only action')
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: checks, pageErrors: errors }, null, 2))
} finally { await browser?.close() }
