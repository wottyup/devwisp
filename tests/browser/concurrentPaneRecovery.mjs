import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_DIR || repo)
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const buildDirectory = process.env.DEVWISP_BROWSER_BUILD_DIR
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.html': 'text/html' }
let assets = new Map()
if (!buildDirectory) {
  const bundle = await build({ root: sourceRoot, logLevel: 'error', build: { write: false } })
  const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
  assets = new Map(output.map(item => ['/' + item.fileName, item.type === 'chunk' ? item.code : item.source]))
}
async function serveBuiltAsset(route, path) {
  const file = path === '/' ? '/index.html' : path
  const body = assets.get(file) ?? (buildDirectory ? await readFile(join(buildDirectory, file)).catch(() => null) : null)
    ?? await readFile(join(sourceRoot, 'public', file)).catch(() => null)
  return route.fulfill(body === null ? { status: 404, body: 'Not found' } : { body, contentType: mime[extname(file)] || 'application/octet-stream' })
}
const errors = [], results = []
const threads = Array.from({ length: 10 }, (_, index) => ({
  id: `qa-thread-${index}`, engine: 'codex', name: `Window ${index + 1}`, cwd: '/qa', status: { type: 'idle' },
  turns: [{ id: `turn-${index}`, status: 'completed', items: [{ id: `reply-${index}`, type: 'agentMessage', text: `History for window ${index + 1}` }] }],
}))
const group = { id: 'qa-group', name: 'Team qa-group', revision: 1, members: [
  { threadId: 'qa-group-member', name: 'QA member', engine: 'codex', cwd: '/qa', model: 'qa-group-model', effort: 'high' },
], leaderId: 'qa-group-member', status: 'active' }
let browser
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  const paneScenarios = [
    { slots: [0, 1, 2, 3, 4, 5], width: 1800 },
    { slots: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], width: 1800 },
    { slots: [5, 9], width: 1800 },
    { slots: [0, 5, 9], group: true, width: 1800 },
    { slots: [0], group: true, width: 1800 },
    { slots: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], width: 390 },
  ]
  const selectedPaneScenarios = paneScenarios.filter(scenario => !process.env.DEVWISP_RECOVERY_PANE_SCENARIO
    || `${scenario.group ? 'group-' : ''}${scenario.slots.length}-${scenario.width}` === process.env.DEVWISP_RECOVERY_PANE_SCENARIO)
  if (process.env.DEVWISP_RECOVERY_COMPOSER_ONLY !== '1') for (const scenario of selectedPaneScenarios) {
    const context = await browser.newContext({ viewport: { width: scenario.width, height: 950 } })
    const page = await context.newPage(), reads = new Set(), mutations = []
    page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    page.on('console', message => { if (message.type() === 'error' && message.text().includes('页面恢复边界')) errors.push(message.text()) })
    await page.addInitScript(({ slots, group }) => {
      const legacyLayout = sessionStorage.getItem('qa:legacy-concurrency-layout')
      if (legacyLayout) {
        sessionStorage.removeItem('qa:legacy-concurrency-layout')
        for (const store of [sessionStorage, localStorage]) store.setItem('devwisp.pane-layout', legacyLayout)
      }
      if (sessionStorage.getItem('qa:seeded')) return
      sessionStorage.setItem('qa:seeded', 'yes')
      localStorage.setItem('devwisp-token', 'qa-token')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      const layout = { openPaneIndexes: slots, selectedPaneIndex: slots.at(-1),
        threadIdsByPane: Object.fromEntries(slots.map(index => [index, `qa-thread-${index}`])),
        enginesByPane: Object.fromEntries(slots.map(index => [index, 'codex'])),
        panes: [...slots.map(index => ({ kind: 'chat', index })), ...(group ? [{ kind: 'group', groupId: 'qa-group' }] : [])],
        selectedWorkspacePane: `chat:${slots.at(-1)}` }
      for (const store of [sessionStorage, localStorage]) store.setItem('devwisp.pane-layout', JSON.stringify(layout))
    }, scenario)
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      const message = JSON.parse(String(raw))
      if (message.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('**/*', async route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (!path.startsWith('/api/')) return serveBuiltAsset(route, path)
      let body = {}
      if (request.method() !== 'GET' && !path.endsWith('/workbench/target')) mutations.push(path)
      if (path.endsWith('/workbench/context')) body = { ownerId: 'qa-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa', label: 'QA' }
      else if (path.endsWith('/workbench/target')) body = { ...request.postDataJSON(), ownerId: 'qa-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspaceId: 'qa-workspace', targetVersion: 'qa-v1' }
      else if (path.endsWith('/threads')) body = threads
      else if (/\/threads\/qa-thread-\d+$/.test(path)) { reads.add(path.split('/').at(-1)); body = threads.find(thread => path.endsWith('/' + thread.id)) }
      else if (path.endsWith('/models')) body = []
      else if (path === '/api/v1/workgroups') body = scenario.group ? [group] : []
      else if (path === '/api/v1/workgroups/qa-group') body = { group, rounds: [], before: null }
      else if (path.endsWith('/overview')) body = { group, requirements: [], teams: [], totalReview: {}, resources: {} }
      else if (path.endsWith('/codex/status')) body = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/watchdog')) body = { revision: 0,
        settings: { instanceId: null, paused: true, until: null, timezone: 'UTC', briefingTime: '08:00', targets: [] },
        events: [], before: null, lastCheckAt: null, nextCheckAt: null, lastSuccessAt: null, stale: true, attention: 0,
        error: null, observations: [], briefings: [] }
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
    const selected = page.locator(`.remote-pane-slot[data-pane-index="${last}"]`)
    const assertRestored = async () => {
      try {
        await selected.getByText(`History for window ${last + 1}`, { exact: true }).waitFor()
      } catch (error) {
        console.error('Pane restore diagnostic:', JSON.stringify({
          body: await page.locator('body').innerText().catch(() => ''),
          selected: await selected.innerText().catch(() => ''),
          historyReads: [...reads], pageErrors: errors,
          saved: await page.evaluate(() => sessionStorage.getItem('devwisp.pane-layout')),
        }, null, 2))
        throw error
      }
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
    await page.goto(process.env.DEVWISP_BROWSER_BASE_URL || 'http://pane-recovery.test/', { waitUntil: 'domcontentloaded' })
    await assertRestored()
    const input = page.locator('.message-composer textarea:visible').first()
    await input.fill('Draft survives restoring window ' + (last + 1))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await assertRestored()
    assert.equal(await input.inputValue(), 'Draft survives restoring window ' + (last + 1))
    if (scenario.width > 768) {
      for (const index of scenario.slots) await page.locator(`.remote-pane-slot[data-pane-index="${index}"]`).getByText(`History for window ${index + 1}`, { exact: true }).waitFor()
      assert(scenario.slots.every(index => reads.has(`qa-thread-${index}`)), 'Every open slot restores its own history')
      const first = scenario.slots[0]
      await page.locator(`.remote-pane-slot[data-pane-index="${first}"]`).getByText(`History for window ${first + 1}`, { exact: true }).click()
      await page.waitForFunction(index => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')).selectedPaneIndex === index, first)
      await selected.getByText(`History for window ${last + 1}`, { exact: true }).click()
      assert.equal(await input.inputValue(), 'Draft survives restoring window ' + (last + 1))
    }
    if (scenario.group && scenario.slots.length === 1) {
      await page.locator('.workspace-pane-tab[data-pane-key="group:qa-group"]').getByRole('tab').click()
      await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')).selectedWorkspacePane === 'group:qa-group')
      await page.evaluate(() => {
        const layout = JSON.parse(sessionStorage.getItem('devwisp.pane-layout'))
        sessionStorage.setItem('qa:legacy-concurrency-layout', JSON.stringify({ ...layout, concurrentEnabled: false }))
      })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.locator('.remote-pane-slot[data-pane-key="group:qa-group"]').waitFor()
      await page.locator('.workspace-pane-tab[data-pane-key="group:qa-group"] .workspace-pane-tab__close').click()
      await selected.getByText(`History for window ${last + 1}`, { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: '开启并发模式', exact: true }).count(), 1,
        'closing the group from a restored single-pane layout leaves an entry to re-enable concurrency in the remaining chat')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await selected.getByText(`History for window ${last + 1}`, { exact: true }).waitFor()
      const enable = page.getByRole('button', { name: '开启并发模式', exact: true })
      await enable.waitFor()
      assert.equal(await input.inputValue(), 'Draft survives restoring window ' + (last + 1))
      await enable.click()
      await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')).concurrentEnabled === true)
      assert.equal(await page.locator('.remote-pane-slot').count(), 1, 'enabling concurrency never revives the closed group')
      assert.equal(await page.locator('.workspace-pane-mode-toggle').count(), 0, 'an enabled singleton does not show an exit control')
    }
    assert.deepEqual(mutations, [], 'Restoration never resends chat messages or changes approvals')
    assert.deepEqual(errors, [])
    results.push({ ...scenario, passed: true })
    await context.close()
  }
  const composerScenarios = [
    { native: 4, groups: ['alpha'], width: 1800, height: 950, failure: true },
    { native: 9, groups: ['alpha'], width: 1800, height: 950 },
    { native: 2, groups: ['alpha', 'beta'], width: 1280, height: 800 },
    { native: 0, groups: ['alpha'], width: 1280, height: 800 },
    { native: 4, groups: ['alpha'], width: 390, height: 750, mobile: true },
  ]
  const selectedComposerScenarios = composerScenarios.filter(scenario => !process.env.DEVWISP_RECOVERY_SCENARIO
    || `${scenario.native}-${scenario.groups.length}-${scenario.width}` === process.env.DEVWISP_RECOVERY_SCENARIO)
  for (const scenario of selectedComposerScenarios) {
    console.log('Composer recovery scenario', JSON.stringify(scenario))
    const context = await browser.newContext({ viewport: { width: scenario.width, height: scenario.height },
      ...(scenario.mobile ? { isMobile: true, hasTouch: true } : {}) })
    const page = await context.newPage(), mutations = [], reads = []
    const tasks = scenario.groups.map(id => ({ ...group, id, name: `Team ${id}`, members: [
      { threadId: `qa-member-${id}`, name: `Member ${id}`, engine: 'codex', cwd: '/qa', model: 'qa-group-model', effort: 'high' },
    ], leaderId: `qa-member-${id}` }))
    const releases = new Map(), modes = new Map(scenario.groups.map(id => [id, 'pending']))
    const gates = new Map(scenario.groups.map(id => [id, new Promise(resolve => releases.set(id, resolve))]))
    page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    page.on('console', message => {
      if (message.type() === 'error' && !message.text().includes('responded with a status of 503')) errors.push(message.text())
    })
    await page.addInitScript(({ native, groups }) => {
      if (sessionStorage.getItem('qa:seeded')) return
      sessionStorage.setItem('qa:seeded', 'yes')
      localStorage.setItem('devwisp-token', 'qa-token')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      sessionStorage.setItem('devwisp.workgroups.draft.alpha', '')
      const slots = Array.from({ length: native }, (_, index) => index)
      const layout = { openPaneIndexes: slots, selectedPaneIndex: 0,
        threadIdsByPane: Object.fromEntries(slots.map(index => [index, `qa-thread-${index}`])),
        enginesByPane: Object.fromEntries(slots.map(index => [index, 'codex'])),
        panes: [...slots.map(index => ({ kind: 'chat', index })), ...groups.map(groupId => ({ kind: 'group', groupId }))],
        selectedWorkspacePane: 'group:alpha', selectedCollaborationId: 'alpha' }
      for (const store of [sessionStorage, localStorage]) store.setItem('devwisp.pane-layout', JSON.stringify(layout))
    }, scenario)
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      const message = JSON.parse(String(raw))
      if (message.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('**/*', async route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (!path.startsWith('/api/')) return serveBuiltAsset(route, path)
      let body = {}
      if (request.method() !== 'GET') {
        if (path.endsWith('/workbench/target')) return route.fulfill({ json: { ...request.postDataJSON(), ownerId: 'qa-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspaceId: 'qa-workspace', targetVersion: 'qa-v1' } })
        mutations.push({ path, payload: request.postDataJSON() })
        return route.fulfill({ json: { sent: true, queue: [] } })
      }
      if (path.endsWith('/workbench/context')) body = { ownerId: 'qa-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa', label: 'QA' }
      else if (path === '/api/v1/workgroups') body = tasks
      else if (/^\/api\/v1\/workgroups\/[^/]+$/.test(path)) {
        const id = path.split('/').at(-1)
        reads.push(id)
        if (modes.get(id) === 'pending') await gates.get(id)
        if (modes.get(id) === 'failed') return route.fulfill({ status: 503, json: { detail: '群聊读取暂不可用' } })
        body = { group: tasks.find(task => task.id === id), rounds: [], before: null }
      }
      else if (path.endsWith('/threads')) body = threads
      else if (/\/threads\/qa-thread-\d+$/.test(path)) body = threads.find(thread => path.endsWith('/' + thread.id))
      else if (path.endsWith('/models')) body = [{ id: 'qa-group-model', model: 'qa-group-model', displayName: 'QA model', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }]
      else if (path.endsWith('/codex/status')) body = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/watchdog')) body = { revision: 0,
        settings: { instanceId: null, paused: true, until: null, timezone: 'UTC', briefingTime: '08:00', targets: [] },
        events: [], before: null, lastCheckAt: null, nextCheckAt: null, lastSuccessAt: null, stale: true, attention: 0,
        error: null, observations: [], briefings: [] }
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
    const input = page.locator('.shared-workspace-composer__content textarea:visible')
    const visibleInput = async () => {
      try { await input.waitFor() } catch (error) {
        console.error('Shared composer diagnostic:', JSON.stringify({
          body: await page.locator('body').innerText().catch(() => ''),
          panes: await page.locator('.remote-pane-slot').evaluateAll(elements => elements.map(element => ({ key: element.dataset.paneKey, text: element.innerText.slice(0, 180) }))).catch(() => []),
          shared: await page.locator('.shared-chat-composer').evaluateAll(elements => elements.map(element => ({ hidden: element.closest('[hidden]') !== null, html: element.innerHTML.slice(0, 300) }))).catch(() => []),
          pageErrors: errors, reads,
        }, null, 2))
        throw error
      }
      assert.equal(await input.count(), 1, 'Exactly one shared composer is visible, including while group details are pending')
      const geometry = await page.evaluate(() => {
        const workspace = document.querySelector('.remote-workspace--shared-composer:not([hidden])')
        const dock = workspace.querySelector(':scope > .shared-chat-composer').getBoundingClientRect()
        const grid = workspace.querySelector(':scope > .remote-pane-grid').getBoundingClientRect()
        const editor = [...document.querySelectorAll('.shared-workspace-composer__content textarea')].find(element => element.getClientRects().length)
        const form = editor.closest('.wg-composer, .message-composer'), send = form.querySelector('.wg-send, .send-button')
        const rect = send.getBoundingClientRect(), hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        return { dock: { top: dock.top, bottom: dock.bottom, height: dock.height }, gridBottom: grid.bottom,
          send: { bottom: rect.bottom, right: rect.right, height: rect.height, className: send.className },
          hit: hit ? { tag: hit.tagName, className: hit.className, text: hit.textContent } : null,
          clickable: send === hit || send.contains(hit), width: innerWidth, height: innerHeight }
      })
      assert(geometry.dock.height > 40, 'The shared composer owns a real bottom layout row')
      assert(geometry.gridBottom <= geometry.dock.top + 1, 'Chat windows cannot occupy the composer row')
      assert(geometry.dock.bottom <= geometry.height + 1, 'The bottom input dock stays in the viewport')
      assert(geometry.send.bottom <= geometry.height && geometry.send.right <= geometry.width && geometry.send.height >= 24)
      assert(geometry.clickable, `The send button is not covered by a window or loading layer: ${JSON.stringify(geometry)}`)
      assert.equal(await page.locator('.app-recovery').count(), 0)
    }
    await page.goto(process.env.DEVWISP_BROWSER_BASE_URL || 'http://pane-recovery.test/', { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')).selectedWorkspacePane === 'group:alpha')
    await visibleInput()
    const groupPane = page.locator('.remote-pane-slot[data-pane-key="group:alpha"] .wg-chat')
    await groupPane.waitFor()
    assert(reads.includes('alpha'), 'The group-detail request is still pending')
    await input.waitFor()
    const draft = `Pending draft ${scenario.native}/${scenario.width}`
    await input.fill(draft)
    assert.equal((await input.inputValue()).trim(), draft)
    assert.deepEqual(mutations, [], 'Restoring while group details are pending never submits the draft implicitly')
    if (process.env.DEVWISP_BROWSER_REPORT_DIR) {
      await mkdir(process.env.DEVWISP_BROWSER_REPORT_DIR, { recursive: true })
      await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, `loading-${scenario.native}-${scenario.width}.png`) })
    }
    // Switching targets while another group is pending must keep drafts separate.
    if (scenario.native && !scenario.mobile) {
      await page.getByRole('tab', { name: 'Window 1', exact: true }).click()
      await visibleInput()
      await input.fill('Native draft')
      await page.locator('.workspace-pane-tab[data-pane-key="group:alpha"] [role="tab"]').click()
      assert.equal(await input.inputValue(), draft)
    }
    if (scenario.failure) {
      modes.set('alpha', 'failed'); releases.get('alpha')()
      const notice = groupPane.getByRole('alert')
      await notice.waitFor()
      await visibleInput()
      assert.equal(await input.inputValue(), draft)
      await input.focus()
      assert(await input.evaluate(element => document.activeElement === element), 'The shared group editor remains focusable after a history read failure')
      modes.set('alpha', 'ready')
      await page.evaluate(() => window.dispatchEvent(new Event('devwisp:workgroups-changed')))
    } else { modes.set('alpha', 'ready'); releases.get('alpha')() }
    await groupPane.getByText('群聊成员', { exact: true }).waitFor()
    await visibleInput()
    assert.equal(await input.inputValue(), draft)
    await input.focus()
    await page.waitForTimeout(300)
    assert(await input.evaluate(element => document.activeElement === element))
    assert.equal(await page.locator('.shared-workspace-composer__content .send-button:visible').isDisabled(), false)
    if (scenario.groups.length > 1) {
      await page.locator('.workspace-pane-tab[data-pane-key="group:beta"] [role="tab"]').click()
      await visibleInput()
      await input.fill('Second group draft')
      modes.set('beta', 'ready'); releases.get('beta')()
      await page.locator('.remote-pane-slot[data-pane-key="group:beta"] .wg-chat').getByText('群聊成员', { exact: true }).waitFor()
      assert.equal(await input.inputValue(), 'Second group draft')
      await page.locator('.workspace-pane-tab[data-pane-key="group:alpha"] [role="tab"]').click()
      assert.equal(await input.inputValue(), draft)
    }
    // Refresh selected groups without losing the draft, even when detail reads stall again.
    modes.set('alpha', 'pending')
    gates.set('alpha', new Promise(resolve => releases.set('alpha', resolve)))
    const refreshedRequest = page.waitForRequest(request => new URL(request.url()).pathname === '/api/v1/workgroups/alpha')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await refreshedRequest
    await visibleInput()
    assert.equal(await input.inputValue(), draft)
    await input.focus()
    modes.set('alpha', 'ready'); releases.get('alpha')()
    await groupPane.getByText('群聊成员', { exact: true }).waitFor()
    assert.equal(await input.inputValue(), draft)
    await input.focus()
    assert(await input.evaluate(element => document.activeElement === element), 'Readiness leaves the shared editor focusable')
    assert.deepEqual(mutations, [], 'Restoring, retrying and switching never cause chat or permission mutations')
    await page.locator('.shared-workspace-composer__content .wg-shared-composer-adapter .image-input').setInputFiles({
      name: 'pasted-table.md', mimeType: 'text/markdown', buffer: Buffer.from('| Alpha | Draft |\n| --- | --- |\n| Keep | Attachment |'),
    })
    await page.locator('.shared-workspace-composer__content .pasted-table-preview').waitFor()
    if (scenario.mobile) await page.locator('.shared-workspace-composer__content .send-button:visible').click()
    else await input.press('Enter')
    await page.waitForFunction(() => [...document.querySelectorAll('.shared-workspace-composer__content textarea')].some(element => element.getClientRects().length && element.value === ''))
    assert.equal(mutations.length, 1, 'Only the explicit send after readiness submits a message')
    assert.match(mutations[0].path, /\/workgroups\/alpha\/messages$/)
    assert.equal(mutations[0].payload.text, draft)
    assert.equal(mutations[0].payload.documents[0].name, 'pasted-table.md')
    assert.match(mutations[0].payload.documents[0].content, /Keep.*Attachment/)
    assert.equal(mutations[0].payload.targetId, 'qa-member-alpha')
    assert.equal(mutations[0].payload.settings['qa-member-alpha'].memberEffort, 'high')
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
}
