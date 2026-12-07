import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// Run the actual production entry with isolated histories, never a live model.
// Set DEVWISP_MEMORY_BUILD_DIR to compare an existing build, and
// DEVWISP_MEMORY_BASELINE=1 to record the old behavior without fixed assertions.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const assets = new Map()
if (!process.env.DEVWISP_MEMORY_BUILD_DIR) {
  const bundle = await build({ root: sourceRoot, logLevel: 'error', build: { write: false } })
  const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
  for (const item of output) assets.set('/' + item.fileName, item.type === 'chunk' ? item.code : item.source)
  if (process.env.DEVWISP_MEMORY_SAVE_BUILD) {
    for (const [path, body] of assets) {
      const file = join(resolve(process.env.DEVWISP_MEMORY_SAVE_BUILD), path)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, body)
    }
  }
}
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.html': 'text/html' }
const paneCount = Number(process.env.DEVWISP_MEMORY_PANES || 6)
const turnCount = 64
const summaries = Array.from({ length: 10 }, (_, index) => ({
  id: `memory-thread-${index}`, engine: 'codex', name: `Memory window ${index + 1}`, cwd: '/qa',
  createdAt: 1796313600, updatedAt: 1796313700, historyRevision: 'fixture-v1', status: { type: 'idle' },
}))
const histories = summaries.map((summary, pane) => ({ ...summary, historyContentRevision: 'fixture-v1',
  ...(process.env.DEVWISP_MEMORY_SYNC === '1' ? { historySync: { revision: 'fixture-v1' } } : {}),
  turns: Array.from({ length: turnCount }, (_, turn) => {
    const id = `turn-${pane}-${turn}`
    const diff = `--- a/src/file-${turn}.ts\n+++ b/src/file-${turn}.ts\n@@ -1,256 +1,256 @@\n` + Array.from({ length: 256 }, (_, line) =>
      `-export const previous${line} = '${pane}-${turn}-${line}-${'previous value '.repeat(7)}';\n+export const current${line} = '${pane}-${turn}-${line}-${'updated value '.repeat(7)}';\n`).join('')
    return { id, status: 'completed', startedAt: 1796313600 + turn, completedAt: 1796313601 + turn,
      items: [
        { id: `user-${id}`, type: 'userMessage', content: [{ type: 'text', text: `Request ${turn} for window ${pane + 1}` }] },
        ...Array.from({ length: 12 }, (_, item) => ({ id: `command-${id}-${item}`, type: 'commandExecution', command: `rg example-${item} src`, status: 'completed' })),
        { id: `change-${id}`, type: 'fileChange', changes: [{ path: `src/file-${turn}.ts`, kind: 'update', diff }], status: 'completed' },
        { id: `reply-${id}`, type: 'agentMessage', text: `History ${turn} for window ${pane + 1}. ${'An isolated history with preserved file previews. '.repeat(12)}`, phase: 'final_answer' },
      ] }
  }),
}))
const fixtureBytes = Buffer.byteLength(JSON.stringify(histories[0]))
const reports = [], errors = [], mutations = [], reads = []
let browser
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--enable-automation'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  const context = await browser.newContext({ viewport: { width: 1800, height: 950 } })
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  page.on('pageerror', error => errors.push(String(error)))
  await page.addInitScript(({ paneCount }) => {
    localStorage.setItem('devwisp-token', 'qa-memory-token')
    localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    if (!sessionStorage.getItem('qa:seeded')) {
      sessionStorage.setItem('qa:seeded', 'yes')
      const slots = Array.from({ length: paneCount }, (_, index) => index)
      const layout = { openPaneIndexes: slots, selectedPaneIndex: 0,
        threadIdsByPane: Object.fromEntries(slots.map(index => [index, `memory-thread-${index}`])),
        enginesByPane: Object.fromEntries(slots.map(index => [index, 'codex'])),
        panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: 'chat:0' }
      for (const storage of [sessionStorage, localStorage]) storage.setItem('devwisp.pane-layout', JSON.stringify(layout))
    }
    window.qaCacheReads = { calls: 0, clonedBytes: 0, maxClonedBytes: 0 }
    const getAll = IDBObjectStore.prototype.getAll
    IDBObjectStore.prototype.getAll = function (...args) {
      const request = getAll.apply(this, args)
      request.addEventListener('success', () => {
        const bytes = request.result.reduce((sum, record) => sum + (record.sizeBytes || 0), 0)
        window.qaCacheReads.calls++
        window.qaCacheReads.clonedBytes += bytes
        window.qaCacheReads.maxClonedBytes = Math.max(window.qaCacheReads.maxClonedBytes, bytes)
      })
      return request
    }
  }, { paneCount })
  const sockets = []
  await page.routeWebSocket('**', socket => {
    const state = { socket, threadId: null }
    sockets.push(state)
    socket.onClose(() => { state.closed = true })
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw))
      if (message.type === 'codex.client.hello') {
        state.threadId = message.thread_id
        socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
      }
      if (message.type === 'thread.subscribe') state.threadId = message.thread_id
      if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong', id: message.id }))
    })
  })
  await page.route('http://concurrent-memory.localhost/**', async route => {
    const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
    if (path.startsWith('/api/')) {
      let json = {}
      if (request.method() !== 'GET') mutations.push(path)
      if (path.endsWith('/workbench/context')) json = { ownerId: 'qa-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa', label: 'QA' }
      else if (path.endsWith('/workbench/target')) {
        const body = request.postDataJSON()
        json = { connectionId: 'qa-connection', machineId: 'qa-machine', workspaceId: 'qa-workspace', cwd: body.cwd,
          targetVersion: body.threadId + ':' + body.windowId, threadId: body.threadId, windowId: body.windowId }
      }
      else if (path.endsWith('/threads')) json = summaries
      else if (/\/threads\/memory-thread-\d+$/.test(path)) {
        const id = path.split('/').at(-1)
        reads.push(id)
        json = histories.find(thread => thread.id === id)
      }
      else if (path.endsWith('/models')) json = []
      else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (/\/(?:claude|deepseek|antigravity)\/status$/.test(path)) json = { available: false }
      else if (path.endsWith('/pins')) json = { thread_ids: [] }
      else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
      else if (path.endsWith('/translated-inputs')) json = { messages: [] }
      else if (path.endsWith('/translation/config')) json = { providers: {} }
      else if (path.includes('/queue/')) json = { queue: [] }
      else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json })
    }
    const file = path === '/' ? '/index.html' : path
    const body = assets.get(file) ?? await readFile(join(process.env.DEVWISP_MEMORY_BUILD_DIR ? resolve(process.env.DEVWISP_MEMORY_BUILD_DIR) : join(sourceRoot, 'public'), file)).catch(() => null)
      ?? await readFile(join(sourceRoot, 'public', file)).catch(() => null)
    return route.fulfill(body === null ? { status: 404, body: 'Not found' } : { body, contentType: mime[extname(file)] || 'application/octet-stream' })
  })
  await page.goto('http://concurrent-memory.localhost/', { waitUntil: 'domcontentloaded' })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')
  let peakHeap = 0
  const sampler = setInterval(() => { void cdp.send('Runtime.getHeapUsage').then(value => { peakHeap = Math.max(peakHeap, value.usedSize) }).catch(() => {}) }, 100)
  async function measure(stage) {
    await cdp.send('HeapProfiler.collectGarbage')
    const heap = await cdp.send('Runtime.getHeapUsage')
    const dom = await cdp.send('Memory.getDOMCounters')
    const cacheReads = await page.evaluate(() => window.qaCacheReads)
    const report = { stage, heap: heap.usedSize, backing: heap.backingStorageSize, dom, peakHeap, cacheReads }
    reports.push(report); console.log(JSON.stringify(report))
    return report
  }
  try {
    for (let pane = 0; pane < paneCount; pane++) await page.locator(`.remote-pane-slot[data-pane-index="${pane}"]`).getByText(new RegExp(`History 63 for window ${pane + 1}\\.`)).waitFor()
    await page.waitForTimeout(4000)
    const opened = await measure('open')
    await page.waitForTimeout(Number(process.env.DEVWISP_MEMORY_IDLE_MS || 12000))
    const idle = await measure('idle')
    const input = page.locator('.message-composer textarea:visible').first()
    await input.fill('Concurrent memory QA draft')
    for (let pane = paneCount - 1; pane > 0; pane--) await page.locator(`.workspace-pane-tab[data-pane-index="${pane}"] .workspace-pane-tab__close`).click()
    await page.waitForTimeout(5000)
    const closed = await measure('closed-to-one')
    if (process.env.DEVWISP_MEMORY_HEAP_SNAPSHOT) {
      const chunks = []
      const collect = ({ chunk }) => chunks.push(chunk)
      cdp.on('HeapProfiler.addHeapSnapshotChunk', collect)
      await cdp.send('HeapProfiler.takeHeapSnapshot')
      cdp.off('HeapProfiler.addHeapSnapshotChunk', collect)
      await writeFile(process.env.DEVWISP_MEMORY_HEAP_SNAPSHOT, chunks.join(''))
    }
    assert.equal(await page.locator('.remote-pane-slot').count(), 1)
    assert.equal(await input.inputValue(), 'Concurrent memory QA draft')
    assert.equal(await page.locator('.app-recovery').count(), 0)
    assert.deepEqual(errors, [])
    assert.deepEqual(mutations.filter(path => !path.endsWith('/workbench/target')), [])
    if (!process.env.DEVWISP_MEMORY_BASELINE) {
      assert.equal(opened.cacheReads.maxClonedBytes, 0, 'Cache eviction never clones unrelated histories')
      if (paneCount > 1) assert(closed.heap < opened.heap * .6, 'Closing concurrent panes releases their large histories')
      assert(idle.heap < opened.heap + 5 * 1024 * 1024, 'Idle panes do not accumulate history copies')
    }
    if (process.env.DEVWISP_MEMORY_CYCLES) {
      const first = page.locator('.thread-row').filter({ has: page.locator('strong').getByText('Memory window 2', { exact: true }) })
      const openSecond = async () => {
        await first.click({ button: 'right' })
        await page.getByRole('menu').getByRole('menuitem', { name: /并发打开/ }).click()
        await page.locator('.remote-pane-slot[data-pane-index="1"]').getByText(/History 63 for window 2\./).waitFor()
      }
      const cycleCount = Number(process.env.DEVWISP_MEMORY_CYCLE_COUNT || 3)
      for (let cycle = 0; cycle < cycleCount; cycle++) {
        await openSecond()
        if (cycle === 0) {
          await input.fill('Draft for the reopened conversation')
          const pane = page.locator('.remote-pane-slot[data-pane-index="1"]')
          const card = pane.locator('.file-change-card').last()
          await card.getByRole('button', { name: '审核', exact: true }).click()
          await card.locator('.file-change-card__diff-code').filter({ hasText: 'current0' }).first().waitFor()
          await card.getByRole('button', { name: '收起审核', exact: true }).click()
          assert.equal(await page.locator('.app-recovery').count(), 0)
        }
        await page.locator('.workspace-pane-tab[data-pane-index="1"] .workspace-pane-tab__close').click()
        await page.waitForTimeout(2000)
        if ((cycle + 1) % 5 === 0) await measure(`open-close-cycle-${cycle + 1}`)
      }
      const cycled = await measure(`after-${cycleCount}-open-close-cycles`)
      if (!process.env.DEVWISP_MEMORY_BASELINE) assert(cycled.heap < closed.heap + 6 * 1024 * 1024, 'Repeated window reuse does not accumulate histories')
      await openSecond()
      assert.equal(await input.inputValue(), 'Draft for the reopened conversation')
      await page.locator('.workspace-pane-tab[data-pane-index="0"] .workspace-pane-tab__close').click()
      await page.waitForTimeout(2000)
      assert.equal(await page.locator('.remote-pane-slot[data-pane-index="1"]').count(), 1)
      await measure('primary-closed')
      const stream = sockets.findLast(state => !state.closed && state.threadId === 'memory-thread-1')
      assert(stream, 'Reopened panes receive their own subscriptions')
      stream.socket.send(JSON.stringify({ type: 'notification', method: 'turn/started', params: { threadId: 'memory-thread-1', turn: { id: 'live-turn', threadId: 'memory-thread-1', status: 'inProgress' } } }))
      stream.socket.send(JSON.stringify({ type: 'notification', method: 'item/agentMessage/delta', params: { threadId: 'memory-thread-1', turnId: 'live-turn', itemId: 'live-reply', delta: 'A live reply after releasing and reopening history.' } }))
      await page.getByText('A live reply after releasing and reopening history.', { exact: true }).waitFor()
      stream.socket.send(JSON.stringify({ type: 'notification', method: 'turn/completed', params: { threadId: 'memory-thread-1', turn: { id: 'live-turn', threadId: 'memory-thread-1', status: 'completed' } } }))
      assert.deepEqual(errors, [])
      assert.deepEqual(mutations.filter(path => !path.endsWith('/workbench/target')), [])
    }
    const result = { browser: browser.version(), paneCount, turnCount, fixtureBytes, reads: reads.length, sync: process.env.DEVWISP_MEMORY_SYNC === '1', reports }
    console.log(JSON.stringify(result))
    if (process.env.DEVWISP_MEMORY_REPORT) await writeFile(process.env.DEVWISP_MEMORY_REPORT, JSON.stringify(result, null, 2) + '\n')
  } finally { clearInterval(sampler) }
  await context.close()
} finally { await browser?.close() }
