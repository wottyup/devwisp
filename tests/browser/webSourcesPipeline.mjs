import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-websources-pipeline-'))
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const errors = []
let server, browser

// Real DevWispPage with a switchable theme so tests can exercise genuine global
// style changes (warm -> dark) without touching production wiring.
const FIXTURE = String.raw`
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DevWispPage } from './src/components/DevWispPage'
import { readThemePreferences } from './src/lib/themePreferences'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'
setUiLanguage('zh-CN')
document.documentElement.style.setProperty('--app-viewport-height', '100dvh')
function App() {
  const [theme, setTheme] = useState({ ...readThemePreferences(), theme: 'warm' })
  const [group, setGroup] = useState(null)
  const noop = () => {}
  Object.assign(window, {
    toggleTheme: () => setTheme((t) => ({ ...t, theme: t.theme === 'warm' ? 'dark' : 'warm' })),
  })
  return <div className="app-root"><DevWispPage token="qa" visible collaborationTasks={window.qaTasks}
    collaboration={{ visible: Boolean(group), selectedId: group, listError: '', onSelect: setGroup, onRefresh: async () => {}, onDissolved: noop, onOpenChat: noop }}
    onOpenCollaboration={setGroup} onUnauthorized={noop} onUnpair={noop} themePreferences={theme} onThemePreferencesChange={setTheme} /></div>
}
createRoot(document.getElementById('root')!).render(<App />)
`

try {
  await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
  await writeFile(join(qa, 'app.tsx'), FIXTURE)
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/favicon.ico*', route => route.fulfill({ status: 404, body: '' }))
  const threadId = 'antigravity:00000000-0000-0000-0000-000000000001'
  const secondThreadId = 'antigravity:00000000-0000-0000-0000-000000000002'
  const history = { id: threadId, engine: 'antigravity', cwd: '/qa', status: { type: 'idle' }, turns: [] }
  const secondHistory = { id: secondThreadId, engine: 'antigravity', cwd: '/qa', status: { type: 'idle' }, turns: [] }
  const sockets = new Set()
  let created = false
  const model = { model: 'native-test', displayName: 'Native model', supportedReasoningEfforts: [], inputModalities: ['text'] }
  const digit = (name, value) => ({ id: name, type: 'websearch', query: name, status: 'completed', webActivity: value })
  const emit = (thread, turn, method, params = {}) => {
    for (const socket of sockets) {
      if (socket.threadIds && !socket.threadIds.has(thread)) continue
      socket.send(JSON.stringify({ type: 'notification', method, params: { threadId: thread, turnId: turn, ...params } }))
    }
  }
  const source = (sourceId, title, site) => ({ sourceId, url: `https://docs.example.com/${sourceId}`, origin: 'search', title, siteName: site, snippet: 'Reference.' })

  // Turn 1 covers the shared four-scenario contract: distinct, duplicate, empty
  // and partial-failure items, plus a real devwisp_web dynamicToolCall shape to
  // exercise the engine-agnostic decoder for Claude Code's MCP tool item.
  const turn1Item = { id: 'assistant-sources-turn', type: 'agentMessage', text: '', status: 'inProgress' }
  const webSearch1 = digit('web-search-1', { kind: 'search', queries: ['Dev Wisp'], sources: [source('ws1', 'Dev Wisp Docs', 'Example'), source('ws2', 'Deep dive', 'Example Blog')] })
  const webSearchDup = digit('web-search-dup', { kind: 'search', queries: ['dup'], sources: [source('ws1', 'Dev Wisp Docs', 'Example')] })
  const webSearchEmpty = digit('web-search-empty', { kind: 'search', queries: ['none'], sources: [] })
  const webSearchPartial = digit('web-search-partial', { kind: 'search', queries: ['partial'], error: '部分检索失败', truncated: true, sources: [source('ws3', 'Partial hit', 'Results')] })
  const mcpDynamicToolCall = { id: 'web-search-mcp', type: 'dynamicToolCall', server: 'devwisp_web', tool: 'web_search', name: 'web_search', status: 'completed',
    arguments: { queries: ['dev wisp mcp'] }, webActivity: { kind: 'search', queries: ['dev wisp mcp'], sources: [source('ws4', 'Mcp source', 'MCP')] } }
  const turn2Web = digit('web-search-2', { kind: 'search', queries: ['second turn'], sources: [source('ws5', 'Second turn', 'Turn')] })

  await page.addInitScript(() => { window.qaTasks = [] })
  await page.routeWebSocket('**', socket => {
    socket.onMessage(message => {
      const msg = JSON.parse(String(message))
      if (msg.type === 'codex.client.hello') {
        sockets.add(socket); socket.onClose(() => sockets.delete(socket))
        socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
        return
      }
      if (msg.type === 'codex.subscribe') {
        if (!socket.threadIds) socket.threadIds = new Set()
        const id = msg.thread_id || msg.threadId
        if (id) socket.threadIds.add(id)
        socket.send(JSON.stringify({ type: 'subscribed', thread_id: id }))
      }
    })
  })
  await page.route('**/api/**', route => {
    const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
    let data = {}
    if (path.endsWith('/threads') && request.method() === 'POST') { created = true; data = history }
    else if (path.endsWith('/threads')) data = created ? [history] : []
    else if (path.endsWith(`/threads/${threadId}`)) data = history
    else if (path.endsWith(`/threads/${secondThreadId}`)) data = secondHistory
    else if (path.endsWith('/models')) data = []
    else if (path.includes('/antigravity/')) data = { installed: true, available: true, authenticated: true, models: [model] }
    else if (path.endsWith('/codex/status')) data = { available: true, connected: true, workspace: '/qa' }
    else if (path.endsWith('/claude/status')) data = { available: true }
    else if (path.endsWith('/deepseek/status')) data = { available: true, hasApiKey: true }
    else if (path.endsWith('/translated-inputs')) data = { messages: [] }
    else if (path.includes('/queue/')) data = { queue: [] }
    else if (path.endsWith('/questions') || path.endsWith('/permissions')) data = { requests: [] }
    else if (path.endsWith('/mcp/approvals')) data = { approvals: [] }
    else if (path.endsWith('/translation/config')) data = { providers: {} }
    else if (path.endsWith('/pins')) data = { thread_ids: [] }
    else if (path.endsWith('/workspace/tree')) data = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
    else if (path.endsWith('/usage/local')) data = { totals: { turns: 0 }, turns: [], models: [], engines: [], daily: [] }
    return route.fulfill({ json: data })
  })

  await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
  await page.locator('.composer-new-thread-trigger').click()
  await page.locator('.composer-new-thread-rail__item[data-engine="antigravity"]').click()
  await page.locator('.remote-chat--antigravity').waitFor()
  await page.waitForTimeout(800)
  assert(sockets.size > 0, `native socket connected: ${errors.join('; ')}`)

  const startTurn = async (thread, turnId, reply) => {
    history.status.type = 'active'
    const turn = { id: turnId, status: 'inProgress', items: [reply], startedAt: new Date().toISOString() }
    history.turns.push(turn)
    emit(thread, turnId, 'turn/started', { turn })
  }
  const appendText = async (thread, turnId, reply, delta) => {
    reply.text += delta
    emit(thread, turnId, 'item/agentMessage/delta', { itemId: reply.id, delta })
  }
  // Persist the restricted tool items into the mocked server-side history turn as
  // well as streaming them. On a cold reload the app re-derives source operations
  // from the saved turn items, so the source entries restore without any extra
  // cache round-trip.
  const emitItems = async (thread, turnId, items) => {
    const turn = history.turns.find((t) => t.id === turnId)
    for (const item of items) {
      emit(thread, turnId, 'item/started', { item: { ...item, status: 'inProgress' } })
      emit(thread, turnId, 'item/completed', { item })
      if (turn && !turn.items.some((existing) => existing.id === item.id)) turn.items.push(item)
    }
  }
  const completeTurn = async (thread, turnId, reply) => {
    reply.status = 'completed'
    const turn = history.turns.find((t) => t.id === turnId)
    turn.status = 'completed'
    if (history.turns.every((t) => t.status === 'completed')) history.status.type = 'idle'
    emit(thread, turnId, 'item/completed', { item: reply })
    emit(thread, turnId, 'turn/completed', { turn })
  }

  // --- Turn 1: four-scenario contract + devwisp_web dynamicToolCall shape ---
  await startTurn(threadId, 'sources-turn', turn1Item)
  await appendText(threadId, 'sources-turn', turn1Item, '这是包含检索来源的答复正文。')
  await emitItems(threadId, 'sources-turn', [webSearch1, webSearchDup, webSearchEmpty, webSearchPartial, mcpDynamicToolCall])
  await page.waitForTimeout(600)

  const toggle = page.locator('.remote-chat--antigravity .web-sources__toggle')
  assert.equal(await toggle.count(), 1, 'one sources entry for the whole turn')
  assert.ok((await toggle.textContent()).includes('本轮检索来源'))
  assert.ok((await toggle.textContent()).includes('4'), 'de-duplicated unique sources: ws1+ws2+ws3+ws4')

  const probeShell = () => page.evaluate(() => {
    const shell = document.querySelector('.remote-shell')
    const probe = (name) => {
      const p = document.createElement('span'); p.style.color = name; shell.appendChild(p)
      const c = getComputedStyle(p).color; p.remove(); return c
    }
    const bg = (name) => {
      const p = document.createElement('span'); p.style.background = name; shell.appendChild(p)
      const c = getComputedStyle(p).backgroundColor; p.remove(); return c
    }
    return { muted: probe('var(--muted)'), accent: probe('var(--accent)'), panelRaised: bg('var(--panel-raised)') }
  })
  const pillStyle = () => page.evaluate(() => {
    const toggle = document.querySelector('.web-sources__toggle')
    const cs = getComputedStyle(toggle)
    return { color: cs.color, fontSize: cs.fontSize, background: cs.backgroundColor }
  })

  // Real global styles: the pill resolves the active theme's tokens; switching
  // the theme must change the resolved surface while the pill tracks it.
  const warm = await probeShell()
  let pill = await pillStyle()
  assert.equal(pill.color, warm.muted, 'toggle color resolves the theme --muted token')
  assert.equal(pill.background, warm.panelRaised, 'toggle surface resolves the theme --panel-raised token')
  assert.equal(pill.fontSize, '12px', 'desktop toggle font resolves --mobile-font-offset 0 -> 12px')
  assert.notEqual(pill.background, 'rgba(0, 0, 0, 0)', 'toggle has a themed surface, not transparent')
  await page.evaluate(() => window.toggleTheme())
  await page.waitForTimeout(200)
  const dark = await probeShell()
  assert.notEqual(dark.muted, warm.muted, 'theme switch changes the resolved muted token')
  assert.notEqual(dark.panelRaised, warm.panelRaised, 'theme switch changes the resolved raised surface')
  pill = await pillStyle()
  assert.equal(pill.background, dark.panelRaised, 'toggle surface tracks the switched theme token')
  assert.notEqual(pill.color, warm.muted, 'toggle foreground restyles under the dark theme')
  assert.equal(pill.fontSize, '12px', 'font stays stable after theme switch')

  // Mobile viewport applies the mobile font offset; the pill font must grow.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(200)
  const mobilePill = await pillStyle()
  assert.notEqual(mobilePill.fontSize, pill.fontSize, `mobile viewport restyles the toggle font: ${pill.fontSize} -> ${mobilePill.fontSize}`)
  await page.setViewportSize({ width: 1280, height: 850 })
  await page.waitForTimeout(200)

  const measureViewport = () => page.evaluate(() => {
    const t = document.querySelector('.web-sources__toggle')
    const rect = t.getBoundingClientRect()
    let el = t.parentElement, scroller = null
    while (el) {
      const cs = getComputedStyle(el)
      if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight) { scroller = el; break }
      el = el.parentElement
    }
    const s = scroller || { scrollTop: 0, clientHeight: window.innerHeight, scrollHeight: window.innerHeight }
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, scrollTop: s.scrollTop, clientHeight: s.clientHeight, scrollHeight: s.scrollHeight }
  })

  const beforeOpen = await measureViewport()
  await toggle.click()
  await page.locator('.web-sources__popover').waitFor()
  await page.getByText('Dev Wisp Docs', { exact: true }).waitFor()
  await page.getByText('Deep dive', { exact: true }).waitFor()
  await page.getByText('Partial hit', { exact: true }).waitFor()
  await page.getByText('Mcp source', { exact: true }).waitFor()
  assert.equal(await page.locator('.web-sources__title').count(), 4, 'all four distinct sources listed, incl. devwisp_web dynamicToolCall')
  const openState = await measureViewport()
  assert.deepEqual(openState, beforeOpen, 'opening the popover does not move the anchor or chat scroll')
  const titleColor = await page.evaluate(() => getComputedStyle(document.querySelector('.web-sources__title')).color)
  const foreground = await page.locator('.remote-shell').evaluate((element) => getComputedStyle(element).color)
  assert.equal(titleColor, foreground, 'source titles use the selected theme foreground for readable reference-style results')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.web-sources__popover').count(), 0)
  const afterClose = await measureViewport()
  assert.deepEqual(afterClose, beforeOpen, 'closing restores the same anchor and chat scroll')

  // Complete turn 1; the entry must remain on the finalized reply.
  await completeTurn(threadId, 'sources-turn', turn1Item)
  await page.waitForTimeout(400)
  assert.equal(await toggle.count(), 1, 'entry persists after turn completion')

  // --- Turn 2 on the same thread: isolation, old turn sources must not bleed ---
  const turn2Reply = { id: 'assistant-sources-turn-2', type: 'agentMessage', text: '', status: 'inProgress' }
  await startTurn(threadId, 'sources-turn-2', turn2Reply)
  await appendText(threadId, 'sources-turn-2', turn2Reply, '第二轮的答复正文。\n'.repeat(40))
  await emitItems(threadId, 'sources-turn-2', [turn2Web])
  await page.waitForTimeout(500)
  const badgeTexts = async () => (await page.locator('.web-sources__toggle small').allTextContents()).map((t) => t.trim()).sort()
  assert.deepEqual(await badgeTexts(), ['1', '4'], 'turn 1 keeps its four sources, turn 2 shows exactly one')
  assert.equal(await page.locator('.web-sources__toggle').count(), 2, 'one entry per turn, no duplication')
  await completeTurn(threadId, 'sources-turn-2', turn2Reply)
  // Let the app persist its thread snapshot so the later reload can restore the
  // conversation (sources themselves come from the saved mock history turn items).
  await page.waitForTimeout(2500)

  // --- A scrollable chat area: scroll away from the bottom using a real element
  // handle, then toggle the popover; the floating popover must not move the chat
  // scroll or viewport height. ---
  const scrollerHandle = await page.evaluateHandle(() => {
    const t = document.querySelector('.remote-chat--antigravity .web-sources__toggle')
    let el = t.parentElement, scroller = null
    while (el) {
      const cs = getComputedStyle(el)
      if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight) { scroller = el; break }
      el = el.parentElement
    }
    return scroller
  })
  const scroller = scrollerHandle.asElement()
  assert.ok(scroller, 'chat area is scrollable after a long second turn')
  // Scroll so the first sources entry sits inside the visible viewport, then
  // record the stream metrics. The popover below must leave them untouched.
  const scrollState = await page.evaluate(() => {
    const sel = '.remote-chat--antigravity .web-sources__toggle'
    let first = document.querySelector(sel)
    let el = first.parentElement, scroller = null
    while (el) {
      const cs = getComputedStyle(el)
      if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight) { scroller = el; break }
      el = el.parentElement
    }
    const s = scroller || document.documentElement
    const sRect = s.getBoundingClientRect(), fRect = first.getBoundingClientRect()
    s.scrollTop += fRect.top - sRect.top - 48
    const after = document.querySelector(sel).getBoundingClientRect()
    return {
      scrollTop: s.scrollTop,
      clientHeight: s.clientHeight,
      scrollHeight: s.scrollHeight,
      distFromBottom: (s.scrollHeight - s.clientHeight) - s.scrollTop,
      firstVisible: after.top >= sRect.top && after.bottom <= sRect.bottom,
    }
  })
  assert.ok(scrollState.scrollTop > 0, `chat actually scrolled away from the top: ${scrollState.scrollTop}`)
  assert.ok(scrollState.distFromBottom > 0, `chat is not pinned to the bottom: ${scrollState.distFromBottom}`)
  assert.ok(scrollState.firstVisible, 'first sources entry is visible inside the scrolled viewport')

  const beforeScrollOpen = await measureViewport()
  assert.equal(beforeScrollOpen.scrollTop, scrollState.scrollTop, 'viewport metrics reflect the applied scroll')
  await toggle.nth(0).click()
  await page.locator('.web-sources__popover').waitFor()
  const midOpen = await measureViewport()
  assert.equal(midOpen.scrollTop, beforeScrollOpen.scrollTop, 'popover open leaves chat scroll untouched')
  assert.equal(midOpen.clientHeight, beforeScrollOpen.clientHeight, 'popover open leaves chat viewport height untouched')
  await page.keyboard.press('Escape')
  await page.locator('.web-sources__popover').waitFor({ state: 'detached' })
  const midClosed = await measureViewport()
  assert.equal(midClosed.scrollTop, beforeScrollOpen.scrollTop, 'popover close restores chat scroll')
  assert.equal(midClosed.clientHeight, beforeScrollOpen.clientHeight)

  // --- Reload restores the conversation and its sources from the saved mock
  // history: the tool items were persisted into the turn items in emitItems, so
  // the app re-derives source operations on read. ---
  await page.reload({ waitUntil: 'load' })
  await page.waitForTimeout(1000)
  await page.locator('.thread-row').first().waitFor({ timeout: 10000 })
  await page.locator('.thread-row').first().click()
  await page.waitForTimeout(800)
  await page.getByText('这是包含检索来源的答复正文。', { exact: true }).waitFor({ timeout: 10000 })
  await page.getByText('第二轮的答复正文。', { exact: false }).first().waitFor()
  assert.equal(await page.locator('.remote-chat--antigravity').count(), 1, 'restored thread opens in the Antigravity pane')

  // Sources restore from the persisted history turn items.
  await page.waitForFunction(() => document.querySelectorAll('.remote-chat--antigravity .web-sources__toggle small').length >= 2, null, { timeout: 10000 })
  const restoredBadges = await badgeTexts()
  assert.deepEqual(restoredBadges, ['1', '4'], 'reload restores per-turn source badges from saved history')
  assert.equal(await page.locator('.remote-chat--antigravity .web-sources__toggle').count(), 2, 'one saved entry per restored turn')
  // First turn's restored popover lists all four saved sources with their links.
  await page.locator('.remote-chat--antigravity .web-sources__toggle').nth(0).click()
  await page.locator('.web-sources__popover').waitFor()
  assert.equal(await page.locator('.web-sources__title').count(), 4, 'reload restores all four distinct turn-1 sources')
  await page.getByText('Dev Wisp Docs', { exact: true }).waitFor()
  await page.getByText('Mcp source', { exact: true }).waitFor()
  const restoredLinks = await page.locator('.web-sources__title').evaluateAll((els) => els.map((el) => ({ href: el.getAttribute('href'), target: el.getAttribute('target') })))
  assert.ok(restoredLinks.every((link) => link.href.startsWith('https://docs.example.com/') && link.target === '_blank'), 'restored links keep their off-site href and _blank target')
  await page.keyboard.press('Escape')
  // Second turn got restored popover shows only its single saved source.
  await page.locator('.remote-chat--antigravity .web-sources__toggle').nth(1).click()
  await page.locator('.web-sources__popover').waitFor()
  assert.equal(await page.locator('.web-sources__title').count(), 1, 'reload restores the single turn-2 source')
  await page.getByText('Second turn', { exact: true }).waitFor()
  await page.keyboard.press('Escape')

  assert.deepEqual(errors, [])
  console.log('WEB SOURCES PIPELINE (REAL APP): single-thread PASSED')

  // ---------------------------------------------------------------------------
  // Scenario 2 — real App per-mode routing across four engines, opened as actual
  // chat panes from the persisted pane layout. Each pane reads its own thread
  // history and must show exactly its own source entry; switching selection and
  // cold reload must not cross-bleed sources between windows.
  // ---------------------------------------------------------------------------
  const engineScenarios = [
    { index: 0, engine: 'codex', threadId: 'codex:qa', turnId: 'kx-turn', title: 'Codex Source',
      items: [{ id: 'kx-reply', type: 'agentMessage', text: 'Codex answer.', status: 'completed' },
        { id: 'kx-tool', type: 'mcpToolCall', server: 'devwisp_web', tool: 'web_search', name: 'web_search', status: 'completed',
          arguments: { queries: ['codex'] }, webActivity: { kind: 'search', queries: ['codex'], sources: [source('kx1', 'Codex Source', 'Kx')] } }] },
    { index: 1, engine: 'claude-code', threadId: 'claude:qa', turnId: 'cl-turn', title: 'Claude MCP Source',
      items: [{ id: 'cl-reply', type: 'agentMessage', text: 'Claude answer.', status: 'completed' },
        { id: 'cl-tool', type: 'dynamicToolCall', server: 'devwisp_web', tool: 'web_search', name: 'web_search', status: 'completed',
          arguments: { queries: ['claude'] }, webActivity: { kind: 'search', queries: ['claude'], sources: [source('cl1', 'Claude MCP Source', 'Cl')] } }] },
    { index: 2, engine: 'deepseek-harness', threadId: 'deepseek:qa', turnId: 'hs-turn', title: 'Harness Source',
      items: [{ id: 'hs-reply', type: 'agentMessage', text: 'Harness answer.', status: 'completed' },
        { id: 'hs-tool', type: 'websearch', query: 'harness', status: 'completed',
          webActivity: { kind: 'search', queries: ['harness'], sources: [source('hs1', 'Harness Source', 'Hs')] } }] },
    { index: 3, engine: 'antigravity', threadId: 'antigravity:qa', turnId: 'ag-turn', title: 'Antigravity Source',
      items: [{ id: 'ag-reply', type: 'agentMessage', text: 'Antigravity answer.', status: 'completed' },
        { id: 'ag-tool', type: 'dynamicToolCall', server: 'antigravity', tool: 'web_search', name: 'web_search', status: 'completed', nativeKind: 'search',
          arguments: { queries: ['ag'] }, webActivity: { kind: 'search', queries: ['ag'], sources: [source('ag1', 'Antigravity Source', 'Ag')] } }] },
  ]
  const engineThreads = engineScenarios.map((s) => ({ id: s.threadId, engine: s.engine, name: s.engine, cwd: '/qa', status: { type: 'idle' },
    turns: [{ id: s.turnId, status: 'completed', items: s.items }] }))

  const engineContext = await browser.newContext({ viewport: { width: 1800, height: 950 } })
  await engineContext.route('**/favicon.ico*', route => route.fulfill({ status: 404, body: '' }))
  const enginePage = await engineContext.newPage()
  enginePage.setDefaultTimeout(16000)
  const engineErrors = []
  enginePage.on('pageerror', error => engineErrors.push(error.message))
  await enginePage.addInitScript(() => {
    window.qaTasks = []
    localStorage.setItem('devwisp-token', 'qa')
    localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    const layout = {
      openPaneIndexes: [0, 1, 2, 3], selectedPaneIndex: 0,
      threadIdsByPane: { 0: 'codex:qa', 1: 'claude:qa', 2: 'deepseek:qa', 3: 'antigravity:qa' },
      enginesByPane: { 0: 'codex', 1: 'claude-code', 2: 'deepseek-harness', 3: 'antigravity' },
      collaborationIds: [],
      panes: [{ kind: 'chat', index: 0 }, { kind: 'chat', index: 1 }, { kind: 'chat', index: 2 }, { kind: 'chat', index: 3 }],
      selectedWorkspacePane: 'chat:0',
    }
    for (const store of [sessionStorage, localStorage]) store.setItem('devwisp.pane-layout', JSON.stringify(layout))
  })
  const engineSockets = new Set()
  await enginePage.routeWebSocket('**', socket => {
    socket.onMessage(message => {
      const msg = JSON.parse(String(message))
      if (msg.type === 'codex.client.hello') {
        engineSockets.add(socket); socket.onClose(() => engineSockets.delete(socket))
        socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
      } else if (msg.type === 'codex.subscribe') {
        socket.send(JSON.stringify({ type: 'subscribed', thread_id: msg.thread_id || msg.threadId }))
      }
    })
  })
  await enginePage.route('**/api/**', route => {
    const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
    let data = {}
    if (path.endsWith('/threads')) data = engineThreads
    else {
      const thread = engineThreads.find((t) => path.endsWith('/' + t.id))
      if (thread) data = thread
      else if (path.endsWith('/models')) data = []
      else if (path.includes('/antigravity/')) data = { installed: true, available: true, authenticated: true, models: [model] }
      else if (path.includes('/deepseek/native/')) data = { handedOff: false }
      else if (path.endsWith('/codex/status')) data = { available: true, connected: true, workspace: '/qa' }
      else if (path.endsWith('/claude/status')) data = { available: true }
      else if (path.endsWith('/deepseek/status')) data = { available: true, hasApiKey: true }
      else if (path.endsWith('/translated-inputs')) data = { messages: [] }
      else if (path.includes('/queue/')) data = { queue: [] }
      else if (path.endsWith('/questions') || path.endsWith('/permissions')) data = { requests: [] }
      else if (path.endsWith('/mcp/approvals')) data = { approvals: [] }
      else if (path.endsWith('/pins')) data = { thread_ids: [] }
      else if (path.endsWith('/workspace/tree')) data = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) data = { totals: { turns: 0 }, turns: [], models: [], engines: [], daily: [] }
    }
    return route.fulfill({ json: data })
  })
  await enginePage.goto(server.resolvedUrls.local[0], { timeout: 60000 })
  await enginePage.waitForTimeout(1500)

  const paneToggle = (index) => enginePage.locator(`[data-pane-index="${index}"] .web-sources__toggle`)
  const openedTitle = (title) => enginePage.locator('.web-sources__title').filter({ hasText: title })

  for (const scenario of engineScenarios) {
    const toggle = paneToggle(scenario.index)
    await toggle.first().waitFor({ timeout: 15000 })
    assert.equal(await toggle.count(), 1, `${scenario.engine} pane shows exactly one source entry`)
    await toggle.click()
    await enginePage.locator('.web-sources__popover').waitFor()
    await openedTitle(scenario.title).waitFor()
    // Cross-engine isolation: no other mode's title may appear inside this pane's popover.
    for (const other of engineScenarios) {
      if (other.index === scenario.index) continue
      assert.equal(await openedTitle(other.title).count(), 0, `${scenario.engine} popover does not leak ${other.engine} sources`)
    }
    // Link shape is engine-agnostic and opens off-site.
    const href = await enginePage.locator('.web-sources__title').first().getAttribute('href')
    assert.ok((href ?? '').startsWith('https://docs.example.com/'), `${scenario.engine} source link is an off-site URL`)
    await enginePage.keyboard.press('Escape')
    await enginePage.locator('.web-sources__popover').waitFor({ state: 'detached' })
  }

  // ---------------------------------------------------------------------------
  // Real-time interleaving across the four panes (same round, matching tool
  // shapes). Keep pane 0 selected; each window gets one more tool item streamed
  // live. Start/completed events are deliberately sent in different orders, and
  // every completed item is persisted into the mocked server-side history so a
  // cold reload later restores it. This proves live concurrent interleaving,
  // not merely a history change followed by a refresh.
  // ---------------------------------------------------------------------------
  const liveScenarios = [
    { index: 0, engine: 'codex', threadId: 'codex:qa', turnId: 'kx-turn', oldTitle: 'Codex Source', title: 'Codex Live',
      tool: { id: 'kx-tool-2', type: 'mcpToolCall', server: 'devwisp_web', tool: 'web_search', name: 'web_search', status: 'completed',
        arguments: { queries: ['codex live'] }, webActivity: { kind: 'search', queries: ['codex live'], sources: [source('kx2', 'Codex Live', 'Kx2')] } } },
    { index: 1, engine: 'claude-code', threadId: 'claude:qa', turnId: 'cl-turn', oldTitle: 'Claude MCP Source', title: 'Claude MCP Live',
      tool: { id: 'cl-tool-2', type: 'dynamicToolCall', server: 'devwisp_web', tool: 'web_search', name: 'web_search', status: 'completed',
        arguments: { queries: ['claude live'] }, webActivity: { kind: 'search', queries: ['claude live'], sources: [source('cl2', 'Claude MCP Live', 'Cl2')] } } },
    { index: 2, engine: 'deepseek-harness', threadId: 'deepseek:qa', turnId: 'hs-turn', oldTitle: 'Harness Source', title: 'Harness Live',
      tool: { id: 'hs-tool-2', type: 'websearch', query: 'harness-live', status: 'completed',
        webActivity: { kind: 'search', queries: ['harness-live'], sources: [source('hs2', 'Harness Live', 'Hs2')] } } },
    { index: 3, engine: 'antigravity', threadId: 'antigravity:qa', turnId: 'ag-turn', oldTitle: 'Antigravity Source', title: 'Antigravity Live',
      tool: { id: 'ag-tool-2', type: 'dynamicToolCall', server: 'antigravity', tool: 'web_search', name: 'web_search', status: 'completed', nativeKind: 'search',
        arguments: { queries: ['ag live'] }, webActivity: { kind: 'search', queries: ['ag live'], sources: [source('ag2', 'Antigravity Live', 'Ag2')] } } },
  ]
  const engineEmit = (threadId, turnId, method, params = {}) => {
    // Live notifications are routed by the threadId in the payload; the running
    // app delivers each thread's update to the right pane regardless of which
    // socket carries it, so broadcast to every open engine socket.
    for (const socket of engineSockets) {
      socket.send(JSON.stringify({ type: 'notification', method, params: { threadId, turnId, ...params } }))
    }
  }
  const readBadge = async (toggle) => {
    const match = (await toggle.locator('small').textContent()).trim().match(/(\d+)/)
    return match ? match[1] : ''
  }
  const waitBadge = (index, digits) => enginePage.waitForFunction(([i, d]) => {
    const small = document.querySelector(`[data-pane-index="${i}"] .web-sources__toggle small`)
    if (!small) return false
    const match = small.textContent.trim().match(/(\d+)/)
    return Boolean(match && match[1] === d)
  }, [index, digits], { timeout: 12000 })

  // Stream one more matching tool item into each window's existing turn. Item
  // /started arrives with empty sources in the order 1, 0, 3, 2; item/completed
  // with each window's own new source in the order 2, 0, 1, 3. The per-turn
  // source count must stay at 1 while items are only started, and grow to 2
  // only as that window's completion lands.
  for (const position of [1, 0, 3, 2]) {
    const s = liveScenarios[position]
    engineEmit(s.threadId, s.turnId, 'item/started', {
      item: { ...s.tool, status: 'inProgress', webActivity: { kind: s.tool.webActivity.kind, queries: s.tool.webActivity.queries, sources: [] } },
    })
  }
  for (const s of liveScenarios) {
    assert.equal(await readBadge(paneToggle(s.index)), '1', `${s.engine} badge is still 1 while its item is only started`)
  }
  for (const position of [2, 0, 1, 3]) {
    const s = liveScenarios[position]
    const thread = engineThreads.find((t) => t.id === s.threadId)
    const turn = thread.turns.find((t) => t.id === s.turnId)
    engineEmit(s.threadId, s.turnId, 'item/completed', { item: s.tool })
    if (!turn.items.some((existing) => existing.id === s.tool.id)) turn.items.push(s.tool)
  }

  // Before any refresh: each window's turn grows from 1 to 2 sources, and its
  // popover lists exactly its own old + new sources — no other window's live
  // source leaks in.
  for (const s of liveScenarios) {
    const toggle = paneToggle(s.index)
    await waitBadge(s.index, '2')
    assert.equal(await toggle.count(), 1, `${s.engine} keeps a single entry for the turn`)
    assert.equal(await readBadge(toggle), '2', `${s.engine} grew from 1 to 2 live sources`)
    await toggle.click()
    await enginePage.locator('.web-sources__popover').waitFor()
    await openedTitle(s.oldTitle).waitFor()
    await openedTitle(s.title).waitFor()
    for (const other of liveScenarios) {
      if (other.index === s.index) continue
      assert.equal(await openedTitle(other.title).count(), 0, `${s.engine} live popover does not leak ${other.engine}`)
    }
    await enginePage.keyboard.press('Escape')
    await enginePage.locator('.web-sources__popover').waitFor({ state: 'detached' })
  }

  // Switch selection to another window, then cold-reload; every pane must restore
  // exactly its own old + live sources, with no cross-window bleed.
  await enginePage.locator('[data-pane-index="2"]').first().click()
  await enginePage.waitForTimeout(400)
  await enginePage.reload({ waitUntil: 'load' })
  await enginePage.waitForTimeout(1500)
  for (const s of liveScenarios) {
    const toggle = paneToggle(s.index)
    await waitBadge(s.index, '2')
    await toggle.click()
    await enginePage.locator('.web-sources__popover').waitFor()
    await openedTitle(s.oldTitle).waitFor()
    await openedTitle(s.title).waitFor()
    for (const other of liveScenarios) {
      if (other.index === s.index) continue
      assert.equal(await openedTitle(other.title).count(), 0, `after reload ${s.engine} stays isolated from ${other.engine}`)
    }
    await enginePage.keyboard.press('Escape')
    await enginePage.locator('.web-sources__popover').waitFor({ state: 'detached' })
  }

  // A real DeepSeek native-fetch shape can arrive again without webActivity.
  // Keep the four already verified sources through weaker events and history;
  // the retention boundary is the thread + turn + tool item, never a reply's
  // prose or another turn's tools. These fixtures contain no user content.
  const harness = engineThreads.find((thread) => thread.id === 'deepseek:qa')
  const retainedTurnId = 'native-fetch-retention'
  const retainedReply = { id: 'native-fetch-answer', type: 'agentMessage', text: 'Anonymous retention answer', status: 'inProgress' }
  const nativeFetches = Array.from({ length: 4 }, (_, index) => {
    const url = `https://source-${index + 1}.example/page`
    return { id: `actual-shape-tool-${index + 1}`, type: 'dynamicToolCall', server: 'DeepSeek Harness', tool: 'web_fetch', name: 'web_fetch',
      status: 'completed', arguments: { url }, webActivity: { kind: 'fetch', requestedUrl: url,
        sources: [{ sourceId: `actual-shape-source-${index + 1}`, url, origin: 'fetch', fetchedUrl: url, fetchStatus: 200, truncated: false }] } }
  })
  const retainedTurn = { id: retainedTurnId, status: 'inProgress', items: [retainedReply, ...nativeFetches] }
  harness.status.type = 'active'
  harness.turns.push(retainedTurn)
  engineEmit(harness.id, retainedTurnId, 'turn/started', { turn: retainedTurn })
  engineEmit(harness.id, retainedTurnId, 'item/agentMessage/delta', { itemId: retainedReply.id, delta: retainedReply.text })
  for (const item of nativeFetches) engineEmit(harness.id, retainedTurnId, 'item/completed', { item })
  const retentionToggle = () => paneToggle(2).last()
  await enginePage.getByText(retainedReply.text, { exact: true }).waitFor()
  await enginePage.waitForFunction(() => {
    const toggles = document.querySelectorAll('[data-pane-index="2"] .web-sources__toggle small')
    return /4/.test(toggles[toggles.length - 1]?.textContent ?? '')
  })
  const assertRetainedFour = async (reason) => {
    assert.equal(await readBadge(retentionToggle()), '4', reason)
    await retentionToggle().click()
    assert.equal(await enginePage.locator('.web-sources__title').count(), 4, `${reason}: four source links`)
    const hrefs = await enginePage.locator('.web-sources__title').evaluateAll((links) => links.map((link) => link.href).sort())
    assert.deepEqual(hrefs, nativeFetches.map((item) => item.webActivity.sources[0].url).sort(), `${reason}: exact known URLs`)
    await enginePage.keyboard.press('Escape')
    await enginePage.locator('.web-sources__popover').waitFor({ state: 'detached' })
  }
  await assertRetainedFour('native fetch history starts with four actual-shaped sources')

  const weakFetch = (item, empty) => {
    const { webActivity, ...withoutActivity } = item
    return empty ? { ...withoutActivity, webActivity: { kind: 'fetch', sources: [] } } : withoutActivity
  }
  for (const [suffix, empty] of [['missing', false], ['empty', true]]) {
    for (const item of nativeFetches) engineEmit(harness.id, retainedTurnId, 'item/completed', { item: weakFetch(item, empty) })
    // The assistant delta is a socket-order barrier: all prior item updates
    // have run before asserting that the source button has not disappeared.
    retainedReply.text += ` [${suffix}]`
    engineEmit(harness.id, retainedTurnId, 'item/agentMessage/delta', { itemId: retainedReply.id, delta: ` [${suffix}]` })
    await enginePage.getByText(retainedReply.text, { exact: true }).waitFor()
    await assertRetainedFour(`${suffix} same-ID update preserves verified sources`)
  }

  // A partial update may repeat the same ID or enrich a subset. It must neither
  // duplicate known entries nor erase the other sources from that tool call.
  const duplicate = { ...nativeFetches[0], webActivity: { kind: 'fetch', sources: [
    { ...nativeFetches[0].webActivity.sources[0], title: 'Verified fetch metadata' },
    nativeFetches[1].webActivity.sources[0],
    nativeFetches[0].webActivity.sources[0],
  ] } }
  engineEmit(harness.id, retainedTurnId, 'item/completed', { item: duplicate })
  retainedReply.text += ' [duplicate]'
  engineEmit(harness.id, retainedTurnId, 'item/agentMessage/delta', { itemId: retainedReply.id, delta: ' [duplicate]' })
  await enginePage.getByText(retainedReply.text, { exact: true }).waitFor()
  await assertRetainedFour('duplicate source IDs remain a single entry')
  engineEmit(harness.id, retainedTurnId, 'item/completed', { item: { ...nativeFetches[0], webActivity: { kind: 'fetch', sources: [nativeFetches[1].webActivity.sources[0]] } } })
  retainedReply.text += ' [partial]'
  engineEmit(harness.id, retainedTurnId, 'item/agentMessage/delta', { itemId: retainedReply.id, delta: ' [partial]' })
  await enginePage.getByText(retainedReply.text, { exact: true }).waitFor()
  await assertRetainedFour('a subset update retains the other verified sources in the same operation')

  let historyRevision = 0
  const reconcileHarness = async () => {
    retainedReply.text += ` [history-${++historyRevision}]`
    const response = enginePage.waitForResponse((response) => decodeURIComponent(new URL(response.url()).pathname).endsWith(`/threads/${harness.id}`))
    for (const socket of engineSockets) socket.send(JSON.stringify({ type: 'thread.history.changed', threadId: harness.id, revision: historyRevision }))
    await response
    // A following DOM assertion observes React's history merge, not only fetch.
    await enginePage.getByText(retainedReply.text, { exact: true }).waitFor()
  }
  retainedTurn.items = [retainedReply, ...nativeFetches.map((item) => weakFetch(item, false))]
  await reconcileHarness()
  await assertRetainedFour('weaker history preserves stronger live operations')
  await enginePage.waitForTimeout(800) // let the real history cache persist
  await enginePage.reload({ waitUntil: 'load' })
  await enginePage.getByText(retainedReply.text, { exact: true }).waitFor()
  await assertRetainedFour('refresh merges weaker history with the verified persistent cache')

  retainedTurn.items = [retainedReply, ...nativeFetches]
  await reconcileHarness()
  await assertRetainedFour('strong history also keeps sources after a weaker snapshot')
  for (const index of [0, 1, 3]) assert.equal(await readBadge(paneToggle(index)), '2', `retention does not alter pane ${index}`)

  // Reusing tool IDs in a new turn is not evidence of any source. Failure,
  // unknown formats and links in prose must not borrow the previous four.
  retainedTurn.status = 'interrupted'
  engineEmit(harness.id, retainedTurnId, 'turn/completed', { turn: retainedTurn })
  const unknownTurn = { id: 'native-fetch-unknown', status: 'inProgress', items: [
    { id: 'unknown-answer', type: 'agentMessage', status: 'completed', text: 'No verified sources. https://source-1.example/page' },
    ...nativeFetches.map((item) => ({ ...weakFetch(item, true), status: 'failed' })),
    { id: 'unknown-tool', type: 'unknownToolType', webActivity: { sources: nativeFetches[0].webActivity.sources } },
  ] }
  harness.turns.push(unknownTurn)
  engineEmit(harness.id, unknownTurn.id, 'turn/started', { turn: unknownTurn })
  for (const item of unknownTurn.items) engineEmit(harness.id, unknownTurn.id, 'item/completed', { item })
  await enginePage.getByText(unknownTurn.items[0].text, { exact: true }).waitFor()
  const unknownMessage = enginePage.locator('[data-pane-index="2"] .chat-message--assistant').filter({ hasText: 'No verified sources.' })
  assert.equal(await unknownMessage.count(), 1, 'the new reply actually rendered')
  assert.equal(await unknownMessage.locator('.web-sources__toggle').count(), 0, 'a new failed/unknown turn does not inherit previous sources')
  await assertRetainedFour('interrupted previous turn keeps its established sources')

  engineThreads.splice(engineThreads.indexOf(harness), 1)
  engineEmit(harness.id, unknownTurn.id, 'thread/deleted', { threadId: harness.id })
  await enginePage.waitForFunction(() => document.querySelectorAll('[data-pane-index="2"] .web-sources__toggle').length === 0)
  for (const index of [0, 1, 3]) assert.equal(await readBadge(paneToggle(index)), '2', `deleting the DeepSeek thread leaves pane ${index} intact`)

  assert.deepEqual(engineErrors, [])
  await engineContext.close()

  console.log('WEB SOURCES PIPELINE (REAL APP) PASSED')
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
