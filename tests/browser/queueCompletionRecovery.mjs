import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { preview } from 'vite'

// Run against an existing production build; all API calls and sockets are isolated.
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(import.meta.dirname, '../..')
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR
const passed = [], errors = []
let server, browser
try {
  if (reportDir) await mkdir(reportDir, { recursive: true })
  if (!process.env.DEVWISP_BROWSER_URL) {
    server = await preview({ configFile: false, root: repo,
      build: { outDir: resolve(process.env.DEVWISP_BROWSER_DIST_ROOT || join(repo, 'dist')) },
      preview: { host: '127.0.0.1', port: 0 } })
  }
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE })
  for (const { width, panes } of [{ width: 1440, panes: 1 }, { width: 1800, panes: 3 }, { width: 390, panes: 1 }]) {
    const context = await browser.newContext({ viewport: { width, height: 950 } })
    const page = await context.newPage(), sockets = new Set(), writes = [], queue = []
    page.setDefaultTimeout(15_000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    const user = (id, text) => ({ id, type: 'userMessage', content: [{ type: 'text', text }] })
    const answer = (id, text) => ({ id, type: 'agentMessage', text })
    const oldReply = 'Earlier answer remains in its original place'
    const firstReply = 'Finished first live answer'
    const nextReply = 'Follow-up answer from the queued request'
    const active = { id: 'first', status: 'inProgress', startedAt: Date.now(), items: [user('first-user', 'Current question')] }
    const thread = { id: 'qa-queue', engine: 'codex', name: 'Queue QA', cwd: '/qa', status: { type: 'active' }, turns: [
      { id: 'previous', status: 'completed', items: [user('previous-user', 'Earlier question'), answer('previous-answer', oldReply)] }, active,
    ] }
    const threads = [thread, ...Array.from({ length: panes - 1 }, (_, i) => ({
      id: 'other-' + i, engine: 'codex', name: 'Other ' + i, cwd: '/qa', status: { type: 'idle' }, turns: [],
    }))]
    await context.addInitScript(({ ids }) => {
      localStorage.setItem('devwisp-token', 'queue-completion-qa')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      if (sessionStorage.getItem('qa.queue-seeded')) return
      sessionStorage.setItem('qa.queue-seeded', 'true')
      const slots = ids.map((_, i) => i)
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: slots, selectedPaneIndex: 0,
        threadIdsByPane: Object.fromEntries(ids.map((id, i) => [i, id])),
        enginesByPane: Object.fromEntries(slots.map(i => [i, 'codex'])),
        panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: 'chat:0' }))
    }, { ids: threads.map(entry => entry.id) })
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => {
      socket.onMessage(raw => {
        if (JSON.parse(String(raw)).type !== 'codex.client.hello') return
        sockets.add(socket)
        socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
      })
      socket.onClose(() => sockets.delete(socket))
    })
    await context.route('**/api/**', async route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      let json = {}
      if (path.endsWith('/workbench/context')) return route.fulfill({ status: 404, json: { detail: 'Isolated queue fixture' } })
      if (request.method() !== 'GET') {
        writes.push(path)
        if (path.endsWith('/queue/qa-queue/submit')) {
          queue.push({ ...request.postDataJSON(), deliveryState: 'pending' })
          return route.fulfill({ json: { queue, sent: false } })
        }
        if (path.endsWith('/resume')) return route.fulfill({ json: thread })
        return route.fulfill({ status: 405, json: { detail: 'Unexpected write' } })
      }
      if (path.endsWith('/threads')) json = threads
      else if (threads.some(entry => path.endsWith('/threads/' + entry.id))) json = threads.find(entry => path.endsWith('/' + entry.id))
      else if (path.endsWith('/history-download')) return route.fulfill({ status: 404, json: { detail: 'Not Found' } })
      else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/claude/status')) json = { available: true }
      else if (path.endsWith('/deepseek/status')) json = { available: false, hasApiKey: false, models: [] }
      else if (path.endsWith('/antigravity/status')) json = { available: false, installed: false, models: [] }
      else if (path.endsWith('/codex/models')) json = [{ id: 'qa-model', model: 'qa-model', displayName: 'QA Model',
        isDefault: true, defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }], inputModalities: ['text'] }]
      else if (path.endsWith('/models')) json = []
      else if (path.endsWith('/translated-inputs')) json = { messages: [] }
      else if (path.endsWith('/pins') || path.endsWith('/scheduled-thread-ids')) json = { thread_ids: [] }
      else if (path.includes('/queue/')) json = { queue: path.endsWith('/qa-queue') ? queue : [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
      else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
      else if (path.endsWith('/collaboration/tasks')) json = { tasks: [] }
      else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json })
    })
    const emit = event => { assert(sockets.size); for (const socket of sockets) socket.send(JSON.stringify(event)) }
    const notification = (method, params) => emit({ type: 'notification', method, params: { threadId: thread.id, ...params } })
    const chat = page.locator('.remote-pane-slot[data-pane-index="0"]')
    const input = page.locator('.message-composer textarea:visible').first()
    const status = chat.getByRole('status', { name: '正在回复', exact: true })
    await page.goto(process.env.DEVWISP_BROWSER_URL || server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await chat.getByText(oldReply, { exact: true }).waitFor()
    await input.fill('Queued follow-up question')
    await input.press('Enter')
    await page.waitForFunction(() => [...document.querySelectorAll('.composer-queue')].some(element => element.textContent.includes('Queued follow-up question'))).catch(async error => {
      console.error({ width, panes, queue, writes, body: (await page.locator('body').innerText()).slice(-3500) })
      if (reportDir) await page.screenshot({ path: join(reportDir, `${width}-${panes}-failure.png`) })
      throw error
    })
    assert.equal(queue.length, 1)
    notification('item/agentMessage/delta', { turnId: 'first', itemId: 'first-answer', delta: firstReply })
    active.items.push(answer('first-answer', firstReply))
    notification('item/completed', { turnId: 'first', item: active.items.at(-1) })
    active.status = 'completed'; active.completedAt = Date.now(); thread.status = { type: 'idle' }
    notification('turn/completed', { turn: { id: 'first', status: 'completed', completedAt: active.completedAt } })

    // Model the shared service's handoff, tested against the real service in
    // test_shared_queue.py. The UI must render it without resubmitting it.
    const pending = queue.shift()
    const next = { id: 'next', status: 'inProgress', startedAt: Date.now(), items: [user('next-user', pending.text)] }
    thread.turns.push(next); thread.status = { type: 'active' }
    emit({ type: 'remote.queue.changed', threadId: thread.id })
    notification('turn/started', { turn: next })
    notification('item/completed', { turnId: 'next', item: next.items[0] })
    notification('item/agentMessage/delta', { turnId: 'next', itemId: 'next-answer', delta: nextReply })
    await chat.getByText(nextReply, { exact: true }).waitFor()
    // A duplicate completion and late item from the old turn cannot replace
    // the new response, revive old streaming text, or stop the active turn.
    notification('turn/completed', { turn: { id: 'first', status: 'completed', completedAt: active.completedAt } })
    notification('item/completed', { turnId: 'first', item: answer('first-answer', firstReply) })
    await page.waitForTimeout(400)
    assert.equal(await chat.getByText(firstReply, { exact: true }).count(), 1)
    assert.match(await chat.innerText(), /正在思考|正在回复/)
    next.items.push(answer('next-answer', nextReply))
    notification('item/completed', { turnId: 'next', item: next.items.at(-1) })
    next.status = 'completed'; next.completedAt = Date.now(); thread.status = { type: 'idle' }
    notification('turn/completed', { turn: { id: 'next', status: 'completed', completedAt: next.completedAt } })
    for (let refresh = 0; refresh < 3; refresh++) {
      if (refresh) await page.reload({ waitUntil: 'domcontentloaded' })
      await chat.getByText(nextReply, { exact: true }).waitFor()
      await page.waitForTimeout(300)
      for (const text of [oldReply, firstReply, nextReply, 'Queued follow-up question']) {
        assert.equal(await chat.getByText(text, { exact: true }).count(), 1, text)
      }
      assert.doesNotMatch(await chat.innerText(), /正在思考|正在回复/)
      assert.equal(await status.count(), 0)
      assert.equal(await page.locator('.remote-error').count(), 0)
    }
    assert.equal(writes.filter(path => path.endsWith('/submit')).length, 1)
    assert.deepEqual(writes.filter(path => !path.endsWith('/submit') && !path.endsWith('/resume')), [])
    if (reportDir) await page.screenshot({ path: join(reportDir, `${width}-${panes}-panes.png`) })
    passed.push({ width, panes, refreshes: 2 })
    console.log('PASS ' + JSON.stringify(passed.at(-1)))
    await context.close()
  }
  assert.deepEqual(errors, [])
  if (reportDir) await writeFile(join(reportDir, 'checks.json'), JSON.stringify({ passed, errors }, null, 2))
} finally {
  await browser?.close()
  await server?.close()
}
