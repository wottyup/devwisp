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
const qa = await mkdtemp(join(tmpdir(), 'devwisp-pane-recovery-'))
const errors = [], results = []
const threads = Array.from({ length: 10 }, (_, index) => ({
  id: `qa-thread-${index}`, engine: 'codex', name: `Window ${index + 1}`, cwd: '/qa', status: { type: 'idle' },
  turns: [{ id: `turn-${index}`, status: 'completed', items: [{ id: `reply-${index}`, type: 'agentMessage', text: `History for window ${index + 1}` }] }],
}))
const group = { id: 'qa-group', title: 'Recovery group', kind: 'group', status: 'idle', goal: '', cwd: '/qa', phase: '',
  round: 1, maxRounds: 1, createdAt: '2026-11-28T00:00:00Z', updatedAt: '2026-11-28T00:00:00Z', run: null,
  members: {}, activeMemberThreads: {}, events: [] }
let server, browser
try {
  await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  // Run the real entry point, including StrictMode and the recovery boundary.
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } }, logLevel: 'error' })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const scenario of [
    { slots: [0, 1, 2, 3, 4, 5], width: 1800 },
    { slots: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], width: 1800 },
    { slots: [5, 9], width: 1800 },
    { slots: [0, 5, 9], group: true, width: 1800 },
    { slots: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], width: 390 },
  ]) {
    const context = await browser.newContext({ viewport: { width: scenario.width, height: 950 } })
    const page = await context.newPage(), reads = new Set(), mutations = []
    page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    page.on('console', message => { if (message.type() === 'error' && message.text().includes('页面恢复边界')) errors.push(message.text()) })
    await page.addInitScript(({ slots, group }) => {
      if (sessionStorage.getItem('qa:seeded')) return
      sessionStorage.setItem('qa:seeded', 'yes')
      localStorage.setItem('devwisp-token', 'qa-token')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      const layout = { openPaneIndexes: slots, selectedPaneIndex: slots.at(-1),
        threadIdsByPane: Object.fromEntries(slots.map(index => [index, `qa-thread-${index}`])),
        enginesByPane: Object.fromEntries(slots.map(index => [index, 'codex'])),
        collaborationIds: group ? ['qa-group'] : [], panes: [...slots.map(index => ({ kind: 'chat', index })), ...(group ? [{ kind: 'collaboration', id: 'qa-group' }] : [])],
        selectedWorkspacePane: `chat:${slots.at(-1)}` }
      for (const store of [sessionStorage, localStorage]) store.setItem('devwisp.pane-layout', JSON.stringify(layout))
    }, scenario)
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      const message = JSON.parse(String(raw))
      if (message.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('**/api/**', route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      let body = {}
      if (request.method() !== 'GET') mutations.push(path)
      if (path.endsWith('/threads')) body = threads
      else if (/\/threads\/qa-thread-\d+$/.test(path)) { reads.add(path.split('/').at(-1)); body = threads.find(thread => path.endsWith('/' + thread.id)) }
      else if (path.endsWith('/models')) body = []
      else if (path.endsWith('/collaboration/tasks')) body = { tasks: [group] }
      else if (path.endsWith('/collaboration/tasks/qa-group')) body = group
      else if (path.endsWith('/codex/status')) body = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/claude/status')) body = { available: true }
      else if (path.endsWith('/antigravity/status')) body = { available: false, authenticated: false, models: [] }
      else if (path.endsWith('/deepseek/status')) body = { available: false }
      else if (path.endsWith('/pins')) body = { thread_ids: [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) body = { requests: [] }
      else if (path.endsWith('/mcp/approvals')) body = { approvals: [] }
      else if (path.endsWith('/translated-inputs')) body = { messages: [] }
      else if (path.includes('/queue/')) body = { queue: [] }
      else if (path.endsWith('/workspace/tree')) body = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) body = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json: body })
    })
    const last = scenario.slots.at(-1)
    const selected = page.locator(`[data-pane-index="${last}"]`)
    const assertRestored = async () => {
      await selected.getByText(`History for window ${last + 1}`, { exact: true }).waitFor()
      assert.equal(await page.locator('.app-recovery').count(), 0)
      const displayed = await page.locator('.remote-pane-slot').count()
      if (scenario.width >= 768) assert.equal(displayed, scenario.slots.length + (scenario.group ? 1 : 0))
      else assert(displayed >= 1, 'The restored active chat remains visible on mobile')
      assert.equal(await selected.locator('.conversation-pane--selected').count(), 1)
      const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')))
      assert.deepEqual(saved.openPaneIndexes, scenario.slots)
      assert.equal(saved.selectedPaneIndex, last)
      assert.equal(saved.threadIdsByPane[last], `qa-thread-${last}`)
      assert.equal(await page.evaluate(() => localStorage.getItem('devwisp-token')), 'qa-token')
    }
    await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await assertRestored()
    const input = page.locator('.message-composer textarea:visible').first()
    await input.fill('Draft survives restoring window ' + (last + 1))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await assertRestored()
    assert.equal(await input.inputValue(), 'Draft survives restoring window ' + (last + 1))
    if (scenario.width > 768) {
      for (const index of scenario.slots) await page.locator(`[data-pane-index="${index}"]`).getByText(`History for window ${index + 1}`, { exact: true }).waitFor()
      assert(scenario.slots.every(index => reads.has(`qa-thread-${index}`)), 'Every open slot restores its own history')
      const first = scenario.slots[0]
      await page.locator(`[data-pane-index="${first}"]`).getByText(`History for window ${first + 1}`, { exact: true }).click()
      await page.waitForFunction(index => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')).selectedPaneIndex === index, first)
      await selected.getByText(`History for window ${last + 1}`, { exact: true }).click()
      assert.equal(await input.inputValue(), 'Draft survives restoring window ' + (last + 1))
    }
    assert.deepEqual(mutations, [], 'Restoration never resends chat messages or changes approvals')
    assert.deepEqual(errors, [])
    results.push({ ...scenario, passed: true })
    await context.close()
  }
  for (const scenario of [
    { native: 4, groups: ['alpha'], width: 1800, height: 950, failure: true },
    { native: 9, groups: ['alpha'], width: 1800, height: 950 },
    { native: 2, groups: ['alpha', 'beta'], width: 1280, height: 800 },
    { native: 0, groups: ['alpha'], width: 1280, height: 800 },
    { native: 4, groups: ['alpha'], width: 390, height: 750, mobile: true },
  ]) {
    const context = await browser.newContext({ viewport: { width: scenario.width, height: scenario.height },
      ...(scenario.mobile ? { isMobile: true, hasTouch: true } : {}) })
    const page = await context.newPage(), mutations = [], reads = []
    const tasks = scenario.groups.map(id => ({ ...group, id, title: `Team ${id}`, reason: '',
      members: { coder: { name: 'Codex 1', engine: 'codex', model: 'qa-group-model' } } }))
    const releases = new Map(), modes = new Map(scenario.groups.map(id => [id, 'pending']))
    const gates = new Map(scenario.groups.map(id => [id, new Promise(resolve => releases.set(id, resolve))]))
    page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    await page.addInitScript(({ native, groups }) => {
      if (sessionStorage.getItem('qa:seeded')) return
      sessionStorage.setItem('qa:seeded', 'yes')
      localStorage.setItem('devwisp-token', 'qa-token')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.composer-table-draft.' + encodeURIComponent('thread:collaboration:alpha'), JSON.stringify([{ name: 'pasted-table.md', content: '| Alpha | Draft |\n| --- | --- |\n| Keep | Attachment |' }]))
      localStorage.setItem('devwisp.group-composer-settings:alpha', JSON.stringify({ codex: { model: 'qa-group-model', effort: 'high' } }))
      const slots = Array.from({ length: native }, (_, index) => index)
      const layout = { openPaneIndexes: slots, selectedPaneIndex: 0,
        threadIdsByPane: Object.fromEntries(slots.map(index => [index, `qa-thread-${index}`])),
        enginesByPane: Object.fromEntries(slots.map(index => [index, 'codex'])), collaborationIds: groups,
        panes: [...slots.map(index => ({ kind: 'chat', index })), ...groups.map(id => ({ kind: 'collaboration', id }))],
        selectedWorkspacePane: 'group:alpha', selectedCollaborationId: 'alpha' }
      for (const store of [sessionStorage, localStorage]) store.setItem('devwisp.pane-layout', JSON.stringify(layout))
    }, scenario)
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      const message = JSON.parse(String(raw))
      if (message.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('**/api/**', async route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      let body = {}
      if (request.method() !== 'GET') {
        mutations.push({ path, payload: request.postDataJSON() })
        return route.fulfill({ json: { sent: true, queue: [] } })
      }
      if (path.endsWith('/collaboration/tasks')) body = { tasks }
      else if (/\/collaboration\/tasks\/[^/]+$/.test(path)) {
        const id = path.split('/').at(-1)
        reads.push(id)
        if (modes.get(id) === 'pending') await gates.get(id)
        if (modes.get(id) === 'failed') return route.fulfill({ status: 503, json: { detail: '群聊读取暂不可用' } })
        body = tasks.find(task => task.id === id)
      }
      else if (path.endsWith('/threads')) body = threads
      else if (/\/threads\/qa-thread-\d+$/.test(path)) body = threads.find(thread => path.endsWith('/' + thread.id))
      else if (path.endsWith('/models')) body = [{ id: 'qa-group-model', model: 'qa-group-model', displayName: 'QA model', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }]
      else if (path.endsWith('/codex/status')) body = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/claude/status')) body = { available: true }
      else if (path.endsWith('/antigravity/status')) body = { available: false, authenticated: false, models: [] }
      else if (path.endsWith('/deepseek/status')) body = { available: false }
      else if (path.endsWith('/pins')) body = { thread_ids: [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) body = { requests: [] }
      else if (path.endsWith('/mcp/approvals')) body = { approvals: [] }
      else if (path.endsWith('/translated-inputs')) body = { messages: [] }
      else if (path.includes('/queue/')) body = { queue: [] }
      else if (path.endsWith('/workspace/tree')) body = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) body = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json: body })
    })
    const input = page.locator('.message-composer textarea:visible')
    const visibleInput = async () => {
      await input.waitFor()
      assert.equal(await input.count(), 1, 'Exactly one shared composer is visible, including while group details are pending')
      const geometry = await page.evaluate(() => {
        const workspace = document.querySelector('.remote-workspace:not([hidden])')
        const dock = workspace.querySelector(':scope > .shared-chat-composer').getBoundingClientRect()
        const grid = workspace.querySelector(':scope > .remote-pane-grid').getBoundingClientRect()
        const editor = [...workspace.querySelectorAll('textarea')].find(element => element.getClientRects().length)
        const form = editor.closest('.message-composer'), send = form.querySelector('.send-button')
        const rect = send.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        return { dock: { top: dock.top, bottom: dock.bottom, height: dock.height }, gridBottom: grid.bottom,
          send: { bottom: rect.bottom, right: rect.right, height: rect.height }, clickable: send === hit || send.contains(hit), width: innerWidth, height: innerHeight }
      })
      assert(geometry.dock.height > 40, 'The shared composer owns a real bottom layout row')
      assert(geometry.gridBottom <= geometry.dock.top + 1, 'Chat windows cannot occupy the composer row')
      assert(geometry.dock.bottom <= geometry.height + 1, 'The bottom input dock stays in the viewport')
      assert(geometry.send.bottom <= geometry.height && geometry.send.right <= geometry.width && geometry.send.height >= 24)
      assert(geometry.clickable, 'The send button is not covered by a window or loading layer')
      assert.equal(await page.locator('.app-recovery').count(), 0)
    }
    await page.goto(process.env.DEVWISP_BROWSER_BASE_URL || server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')).selectedWorkspacePane === 'group:alpha')
    await visibleInput()
    await page.locator('[data-collaboration-id="alpha"] .collaboration-loading').waitFor()
    assert(reads.includes('alpha'), 'The group-detail request is still pending')
    await page.locator('.message-composer:visible .composer-tables').waitFor()
    const editor = await input.elementHandle()
    const draft = `Pending draft ${scenario.native}/${scenario.width}`
    await input.fill(draft)
    await input.press('Enter')
    await input.press('Control+Enter')
    assert.equal((await input.inputValue()).trim(), draft)
    await input.fill(draft)
    assert.deepEqual(mutations, [], 'Neither keyboard shortcut submits before authoritative group details arrive')
    assert(await page.locator('.message-composer:visible .send-button').isDisabled())
    if (process.env.DEVWISP_BROWSER_REPORT_DIR) {
      await mkdir(process.env.DEVWISP_BROWSER_REPORT_DIR, { recursive: true })
      await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, `loading-${scenario.native}-${scenario.width}.png`) })
    }
    // Switching targets while another group is pending must keep drafts separate.
    if (scenario.native && !scenario.mobile) {
      await page.getByRole('tab', { name: 'Window 1', exact: true }).click()
      await visibleInput()
      assert.equal(await page.locator('.message-composer:visible .composer-tables').count(), 0)
      await input.fill('Native draft')
      await page.getByRole('tab', { name: 'Team alpha', exact: true }).click()
      assert.equal(await input.inputValue(), draft)
    }
    if (scenario.failure) {
      modes.set('alpha', 'failed'); releases.get('alpha')()
      const notice = page.locator('[data-collaboration-id="alpha"] .collaboration-notice')
      await notice.waitFor()
      await visibleInput()
      assert.equal(await input.inputValue(), draft)
      assert(await input.evaluate((element, previous) => element === previous, editor))
      modes.set('alpha', 'ready')
      await notice.getByRole('button', { name: '重试', exact: true }).click()
    } else { modes.set('alpha', 'ready'); releases.get('alpha')() }
    await page.locator('[data-collaboration-id="alpha"] .collaboration-feed').waitFor()
    await visibleInput()
    assert(await input.evaluate((element, previous) => element === previous, editor), 'Pending-to-ready keeps the same textarea instance')
    assert.equal(await input.inputValue(), draft)
    await input.focus()
    await page.waitForTimeout(300)
    assert(await input.evaluate(element => document.activeElement === element))
    assert.equal(await page.locator('.message-composer:visible .send-button').isDisabled(), false)
    if (scenario.groups.length > 1) {
      await page.getByRole('tab', { name: 'Team beta', exact: true }).click()
      await visibleInput()
      await input.fill('Second group draft')
      modes.set('beta', 'ready'); releases.get('beta')()
      await page.locator('[data-collaboration-id="beta"] .collaboration-feed').waitFor()
      assert.equal(await input.inputValue(), 'Second group draft')
      await page.getByRole('tab', { name: 'Team alpha', exact: true }).click()
      assert.equal(await input.inputValue(), draft)
    }
    // Refresh selected groups without losing the draft, even when detail reads stall again.
    modes.set('alpha', 'pending')
    gates.set('alpha', new Promise(resolve => releases.set('alpha', resolve)))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await visibleInput()
    assert.equal(await input.inputValue(), draft)
    await page.locator('.message-composer:visible .composer-tables').waitFor()
    const refreshedEditor = await input.elementHandle()
    await input.focus()
    modes.set('alpha', 'ready'); releases.get('alpha')()
    await page.locator('[data-collaboration-id="alpha"] .collaboration-feed').waitFor()
    assert(await input.evaluate((element, previous) => element === previous && document.activeElement === element, refreshedEditor), 'Readiness retains the draft editor and its focus')
    assert.deepEqual(mutations, [], 'Restoring, retrying and switching never cause chat or permission mutations')
    await input.press('Enter')
    await page.waitForFunction(() => [...document.querySelectorAll('.message-composer textarea')].some(element => element.getClientRects().length && element.value === ''))
    assert.equal(mutations.length, 1, 'Only the explicit send after readiness submits a message')
    assert.match(mutations[0].path, /queue\/collaboration:alpha\//)
    assert.equal(mutations[0].payload.text, draft)
    assert.equal(mutations[0].payload.documents[0].name, 'pasted-table.md')
    assert.match(mutations[0].payload.documents[0].content, /Keep.*Attachment/)
    assert.equal(mutations[0].payload.collaborationSettings.codex.model, 'qa-group-model')
    assert.equal(mutations[0].payload.collaborationSettings.codex.effort, 'high')
    assert.deepEqual(errors, [])
    if (process.env.DEVWISP_BROWSER_REPORT_DIR) {
      await mkdir(process.env.DEVWISP_BROWSER_REPORT_DIR, { recursive: true })
      await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, `composer-${scenario.native}-${scenario.groups.length}-${scenario.width}.png`) })
    }
    results.push({ ...scenario, passed: true })
    await context.close()
  }
  console.log(JSON.stringify({ passed: true, scenarios: results, errors }))
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
