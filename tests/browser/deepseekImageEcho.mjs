import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-image-echo-'))
const playwrightModule = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const chromium = playwrightModule.chromium ?? playwrightModule.default?.chromium
const errors = []

let browser, server
let capsFail = false
const caps = {
  engines: { codex: { search: false, fetch: false }, 'claude-code': { search: true, fetch: true },
    'deepseek-harness': { search: true, fetch: true }, antigravity: { search: true, fetch: true } },
  group: { search: false, fetch: false },
}

const claudeThread = {
  id: 'claude:qa', engine: 'claude-code', name: 'Claude QA', cwd: '/qa',
  status: { type: 'idle' },
  turns: [{
    id: 't-web', status: 'completed', startedAt: '2026-11-01T09:00:00Z', completedAt: '2026-11-01T09:01:00Z',
    webTools: { search: false, fetch: true },
    items: [
      { id: 'u1', type: 'userMessage', content: '帮我读取示例页面', sentAt: '2026-11-01T09:00:00Z' },
      { id: 'a1', type: 'agentMessage', text: '已读取示例页面。', createdAt: '2026-11-01T09:01:00Z' },
    ],
  }],
}
const antigravityThread = {
  id: 'antigravity:qa', engine: 'antigravity', name: 'Antigravity QA', cwd: '/qa',
  status: { type: 'idle' }, turns: [],
}
const harnessThread = { id: 'deepseek:qa', engine: 'deepseek-harness', name: 'Harness QA', cwd: '/qa',
  status: { type: 'idle' }, deepseekAgentPreset: 'standard', turns: [] }
const codexThread = { id: 'codex-qa', engine: 'codex', name: 'Codex QA', cwd: '/qa', status: { type: 'idle' }, turns: [] }
const threads = [claudeThread, antigravityThread, harnessThread, codexThread]
const groupTask = { id: 'group-qa', title: 'Web Tools Group', kind: 'group', status: 'idle', goal: '', cwd: '/qa',
  phase: '', round: 1, maxRounds: 1, createdAt: '2026-11-01T09:00:00Z', updatedAt: '2026-11-01T09:00:00Z', run: null,
  members: { member: { name: 'Group Member', engine: 'claude-code', model: '', threadId: 'claude:group-member' } },
  activeMemberThreads: {}, events: [] }

const switchBtns = (page) => page.locator('.composer-web-tools__switch:visible')
const searchSwitch = (page) => switchBtns(page).nth(0)
const fetchSwitch = (page) => switchBtns(page).nth(1)
const noteText = (page) => page.locator('.composer-web-tools__note:visible').innerText()
const acceptedValue = (page) => page.locator('.composer-web-tools__accepted-value:visible').innerText()

async function sendMessage(page, text, direct = false) {
  const input = page.locator('.message-composer input[type="text"], .message-composer textarea').first()
  await input.fill(text)
  await input.press(direct ? 'Control+Enter' : 'Enter')
  await page.waitForTimeout(250)
}

function startMockTurn(scenario, turnId, policy) {
  const state = scenario.state
  state.running = true
  state.runningTurnId = turnId
  const thread = state.threads.find(item => item.id === state.thread.id)
  thread.status = { type: 'active' }
  thread.turns.push({ id: turnId, status: 'inProgress', ...(policy ? { webTools: policy } : {}), items: [] })
  scenario.emit({ type: 'notification', method: 'turn/started', params: { threadId: thread.id,
    turn: { id: turnId, status: 'inProgress', ...(policy ? { webTools: policy } : {}) } } })
}

function completeMockTurn(state, body, threadId, turnId, policy) {
  const thread = state.threads.find(item => item.id === threadId)
  if (thread) {
    thread.status = { type: 'idle' }
    thread.turns.push({ id: turnId, status: 'completed', ...(policy ? { webTools: policy } : {}), items: [
      { id: body.id || body.request_id || 'user', type: 'userMessage', content: [{ type: 'text', text: body.text || body.prompt || '' }] },
      { id: `reply-${turnId}`, type: 'agentMessage', text: 'Local mock reply' },
    ] })
  }
  const eventTurn = { id: turnId, threadId, ...(policy ? { webTools: policy } : {}) }
  state.emit({ type: 'turn.delivery', request_id: body.id || body.request_id, params: { threadId, turnId } })
  state.emit({ type: 'notification', method: 'turn/started', params: { threadId, turn: { ...eventTurn, status: 'inProgress' } } })
  state.emit({ type: 'notification', method: 'turn/completed', params: { threadId, turn: { ...eventTurn, status: 'completed' } } })
}

async function installMockApi(page, state) {
  await page.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
    const body = request.postData() ? JSON.parse(request.postData()) : {}
    if (request.method() === 'GET') state.reads.push(path)
    if (request.method() !== 'GET') {
      state.writes.push({ path, body })
      if (path.endsWith('/turns')) state.startBodies.push(body)
      else if (path.endsWith('/steer')) state.steerBodies.push(body)
    }
    let json = {}
    if (path.endsWith('/web-tools/capabilities')) {
      if (capsFail || state.capsFail) return route.fulfill({ status: 500, json: { detail: 'Temporarily unavailable' } })
      json = caps
    } else if (path.endsWith('/web-tools/settings')) {
      json = { provider: state.provider, endpoint: '', allowPrivateNetwork: false, hasApiKey: false, configured: state.provider !== 'none' }
    } else if (path.endsWith('/translated-inputs')) json = { messages: [] }
    else if (path.endsWith('/translation')) {
      state.translationStarted?.()
      if (state.translationGate) await state.translationGate
      json = { text: 'translated message' }
    }
    else if (path.endsWith('/enqueue-translating') && state.translationQueue404) {
      return route.fulfill({ status: 404, json: { detail: 'Not Found' } })
    }
    else if (path.endsWith('/enqueue-translating') || path.endsWith('/schedule')) {
      state.queue.push({ ...body, deliveryState: 'pending' })
      json = { queue: state.queue }
    }
    else if (path.endsWith('/submit')) {
      if (state.echoHold) { state.echoBody=body; await new Promise(resolve => { state.echoRelease=resolve }); return route.fulfill({json:{queue:[],sent:true}}) }
      if (state.submit404) return route.fulfill({ status: 404, json: { detail: 'Not Found' } })
      if (state.abortSubmitCount > 0) {
        state.abortSubmitCount--
        if (state.receiptBeforeAbort) state.emit({ type: 'turn.delivery', request_id: body.id,
          params: { threadId: state.thread.id, turnId: 'receipt-turn' } })
        return route.abort('failed')
      }
      if (state.running) {
        const queued = { ...body, deliveryState: 'pending' }
        if (state.suppressQueueWebTools) delete queued.webTools
        state.queue.push(queued)
      }
      await route.fulfill({ json: { queue: state.queue, sent: !state.running } })
      if (!state.running && state.autoEvents) completeMockTurn(state, body, path.split('/queue/')[1].split('/')[0], `submit-${++state.turnSerial}`, body.webTools)
      return
    }
    else if (path.endsWith('/edit/begin')) {
      state.queue = state.queue.map(item => item.id === body.message_id ? { ...item, editing: true } : item)
      json = { queue: state.queue }
    }
    else if (path.endsWith('/edit/update')) {
      state.queue = state.queue.map(item => item.id === body.id ? { ...body, editing: true, deliveryState: 'pending' } : item)
      json = { queue: state.queue }
    }
    else if (path.endsWith('/edit/end')) {
      state.queue = state.queue.map(item => item.id === body.message_id ? { ...item, editing: false } : item)
      json = { queue: state.queue }
    }
    else if (path.endsWith('/translation/retry')) {
      state.queue = state.queue.map(item => item.id === body.message_id ? { ...item, translationStatus: 'pending' } : item)
      json = { queue: state.queue }
    }
    else if (path.endsWith('/send-now') || path.endsWith('/start-if-idle')) {
      if (path.endsWith('/send-now') && state.rejectQueueSteer) {
        return route.fulfill({ status: 409, json: { detail: '当前回复的网页工具策略不能在追加消息时更改。' } })
      }
      state.queue = state.queue.filter(item => item.id !== body.message_id)
      json = { queue: state.queue, sent: true }
    }
    else if (path.endsWith('/continue')) json = { queue: state.queue, continued: true, turn_id: 'continued-turn' }
    else if (path.endsWith('/steer')) {
      if (state.echoHold) { state.echoBody = body; await new Promise(resolve => { state.echoRelease = resolve }); return route.fulfill({json:{turn_id: state.runningTurnId}}) }
      if (state.rejectSteer) return route.fulfill({ status: 409, json: { detail: '当前回复的网页工具策略不能在追加消息时更改。' } })
      json = { turn_id: state.runningTurnId ?? 'steer-turn' }
    }
    else if (path.endsWith('/turns')) {
      const turnId = `started-${++state.turnSerial}`
      await route.fulfill({ json: { turn_id: turnId } })
      if (state.autoEvents) completeMockTurn(state, body, path.split('/threads/')[1].split('/')[0], turnId, body.web_tools)
      return
    }
    else if (path.endsWith('/resume')) json = { id: state.thread.id, engine: state.thread.engine, status: { type: 'idle' } }
    else if (path.endsWith('/threads') && request.method() === 'POST') {
      const thread = { id: `${body.engine || 'codex'}:created-${++state.threadSerial}`, engine: body.engine || 'codex', name: '新对话', cwd: '/qa', status: { type: 'idle' }, turns: [] }
      state.threads.push(thread)
      json = thread
    }
    else if (path.endsWith('/threads')) {
      json = state.threads
    } else if (request.method() === 'GET' && /\/threads\/[^/]+$/.test(path)) {
      const thread = state.threads.find((entry) => path.endsWith('/' + entry.id))
      json = thread ? JSON.parse(JSON.stringify(thread)) : {}
    } else if (path.endsWith('/claude/models')) json = [
      { value: 'default', label: '本机默认模型' }, { value: 'sonnet', label: 'Claude Sonnet' },
    ]
    else if (path.endsWith('/models')) json = []
    else if (path.includes('/collaboration/tasks/') && state.group) json = state.group
    else if (path.endsWith('/collaboration/tasks')) json = { tasks: state.group ? [state.group] : [] }
    else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
    else if (path.endsWith('/claude/status')) json = { available: true }
    else if (path.endsWith('/deepseek/status')) json = { available: true, hasApiKey: true, models: [], agentPresets: ['standard', 'ptc'] }
    else if (path.endsWith('/antigravity/status')) json = { installed: true, available: true, authenticated: true, version: '1.5.16', models: [], loginCommand: '', error: null }
    else if (path.endsWith('/antigravity/quota')) json = { status: 'ok', source: 'official-api', plan: null, updatedAt: null, checkedAt: Date.now(), stale: false, error: null, groups: [] }
    else if (path.endsWith('/pins')) json = { thread_ids: [] }
    else if (path.endsWith('/queue/scheduled-thread-ids')) json = { thread_ids: [] }
    else if (path.includes('/queue/')) json = { queue: state.queue }
    else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
    else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
    else if (state.previewFixtures && /\/workspace\/(?:file|image)$/.test(path)) {
      const fixture = state.previewFixtures
      const requestedPath = body.path ?? url.searchParams.get('path'), cwd = body.cwd ?? url.searchParams.get('cwd')
      state.previewReads.push({ path, requestedPath, cwd, method: request.method() })
      assert.equal(cwd, fixture.cwd, 'preview and save preserve the conversation cwd')
      const resolvedPath = resolve(cwd, requestedPath)
      assert.ok([fixture.text, fixture.image, fixture.internal].includes(resolvedPath), 'only temporary preview fixtures may be read')
      const external = resolvedPath !== fixture.internal
      if (request.method() === 'POST') {
        assert.equal(external, false, 'the UI never attempts an external save')
        assert.equal(body.path, 'inside.txt')
        await writeFile(fixture.internal, body.content)
      }
      json = path.endsWith('/image')
        ? { path: resolvedPath, mediaType: 'image/png', data: (await readFile(fixture.image)).toString('base64'), size: 68, readOnly: true }
        : { path: external ? resolvedPath : 'inside.txt', content: await readFile(resolvedPath, 'utf8'),
          size: 30, revision: request.method() === 'POST' ? 'saved-revision' : 'preview-revision', ...(external ? { readOnly: true } : {}) }
    }
    else if (state.previewFixtures && path.endsWith('/viewed-image')) {
      state.previewReads.push({ path, requestedPath: url.searchParams.get('path'), method: request.method() })
      assert.equal(url.searchParams.get('path'), state.previewFixtures.image)
      json = { path: 'outside.png', mediaType: 'image/png', data: (await readFile(state.previewFixtures.image)).toString('base64'), size: 68 }
    }
    else if (path.endsWith('/workspace/tree')) {
      if (state.previewFixtures) state.previewTrees.push(url.searchParams.get('cwd'))
      json = { cwd: state.previewFixtures?.cwd ?? '/qa', path: '', entries: [], total: 0, hasMore: false }
    }
    else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
    return route.fulfill({ json })
  })
}

async function newScenario({ width, thread, secondThread, threadPreferences, defaultPreferences, translation, provider = 'searxng', initialQueue = [], group = null, theme = 'warm', capabilitiesUnavailable = false, previewFixtures = null }) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 600, isMobile: width < 600 })
  const page = await context.newPage(), sockets = new Set(), writes = []
  const state = { thread, threads: structuredClone(threads), writes, reads: [], startBodies: [], steerBodies: [], queue: structuredClone(initialQueue), running: false, provider,
    capsFail: capabilitiesUnavailable, translationQueue404: false, abortSubmitCount: 0, rejectSteer: false, autoEvents: true, turnSerial: 0, threadSerial: 0, group,
    previewFixtures, previewReads: [], previewTrees: [] }
  state.threads = state.threads.map(item => item.id === thread.id ? structuredClone(thread) : item)
  if (thread.id && !state.threads.some(item => item.id === thread.id)) state.threads.push(structuredClone(thread))
  if (secondThread && !state.threads.some(item => item.id === secondThread.id)) state.threads.push(structuredClone(secondThread))
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.stack || error.message))
  await context.addInitScript(({ thread, secondThread, threadPreferences, defaultPreferences, translation, group, theme }) => {
    window.qaTasks = group ? [group] : []
    if (sessionStorage.getItem('qa.web-tools-initialized')) return
    sessionStorage.setItem('qa.web-tools-initialized', 'true')
    localStorage.setItem('devwisp-token', 'qa-web-tools-app')
    localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
    const layout = { openPaneIndexes: secondThread ? [thread.slot, secondThread.slot] : [thread.slot], selectedPaneIndex: thread.slot,
      threadIdsByPane: { ...(thread.id ? { [thread.slot]: thread.id } : {}), ...(secondThread?.id ? { [secondThread.slot]: secondThread.id } : {}) },
      enginesByPane: { [thread.slot]: thread.engine, ...(secondThread ? { [secondThread.slot]: secondThread.engine } : {}) },
      panes: [{ kind: 'chat', index: thread.slot }, ...(secondThread ? [{ kind: 'chat', index: secondThread.slot }] : [])], selectedWorkspacePane: `chat:${thread.slot}` }
    sessionStorage.setItem('devwisp.pane-layout', JSON.stringify(layout))
    if (threadPreferences && !localStorage.getItem('devwisp.thread-composer-preferences')) localStorage.setItem('devwisp.thread-composer-preferences', JSON.stringify(threadPreferences))
    if (defaultPreferences) localStorage.setItem('devwisp.composer-preferences', JSON.stringify(defaultPreferences))
    if (translation && !localStorage.getItem('devwisp.translation-preferences')) localStorage.setItem('devwisp.translation-preferences', JSON.stringify(translation))
  }, { thread, secondThread, threadPreferences, defaultPreferences, translation, group, theme })
  await context.routeWebSocket('**/api/v1/codex/ws*', socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw))
      if (message.type !== 'codex.client.hello') return
      sockets.add(socket)
      socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
    })
    socket.onClose(() => sockets.delete(socket))
  })
  await installMockApi(context, state)
  await page.goto(process.env.DEVWISP_BROWSER_URL || server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await page.locator('.message-composer textarea:visible').first().waitFor({ timeout: 8000 })
  if (thread.engine === 'codex' || thread.engine === 'deepseek-harness' || Object.values(group?.members ?? {}).some(member => member.threadId === thread.id)) {
    await page.locator('.composer-web-tools').waitFor({ state: 'detached', timeout: 8000 })
  } else {
    await switchBtns(page).first().waitFor({ state: 'attached', timeout: 8000 })
  }
  await page.waitForTimeout(400)
  const emit = event => { assert(sockets.size > 0); for (const socket of sockets) socket.send(JSON.stringify(event)) }
  state.emit = emit
  return { context, page, emit, ...state, state }
}

const fixtureImage = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII='

async function attachImage(page, alternate = false) {
  await page.locator('.message-composer textarea').evaluate((el, { data, alternate }) => {
    if (alternate) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 2
      canvas.getContext('2d').fillStyle = '#fa1234'
      canvas.getContext('2d').fillRect(0, 0, 2, 2)
      data = canvas.toDataURL('image/png').split(',')[1]
    }
    const dt = new DataTransfer(), bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0))
    dt.items.add(new File([bytes], 'qa.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, { data: fixtureImage, alternate })
  await page.locator('.composer-image').waitFor()
}

async function startObservation(page) {
  await page.evaluate(() => {
    window.__obs?.disconnect()
    window.__history = []
    const sample = () => window.__history.push([...document.querySelectorAll('.chat-message--user')]
      .map(r => ({ text: r.innerText, images: r.querySelectorAll('img').length })))
    window.__obs = new MutationObserver(sample)
    window.__obs.observe(document.body, { childList: true, subtree: true })
    sample()
  })
}

async function waitForBody(scenario, path) {
  await scenario.page.waitForFunction(() => document.querySelectorAll('.chat-message--user').length >= 1)
  for (let i = 0; i < 150 && !scenario.state.echoBody; i++) await scenario.page.waitForTimeout(20)
  assert.ok(scenario.state.echoBody, `${path} body received`)
  return scenario.state.echoBody
}

function userEvent(scenario, method, turnId, itemId, requestId, text = 'Inspect image') {
  scenario.emit({ type: 'notification', method, params: { threadId: harnessThread.id, turnId,
    item: { id: itemId, requestId, type: 'userMessage', status: 'completed',
      createdAt: new Date().toISOString(), content: [{ type: 'text', text }] } } })
}

async function assertSingleImageThroughout(page, expectedRows = 1) {
  await page.waitForTimeout(350)
  const snapshots = await page.evaluate(() => window.__history)
  const duplicate = snapshots.filter(rows => rows.length > expectedRows)
  assert.deepEqual(duplicate, [], 'no duplicate user bubble at any observed DOM mutation')
  const rows = await page.locator('.chat-message--user').evaluateAll(es => es.map(e => ({
    text: e.innerText, images: e.querySelectorAll('img').length,
  })))
  assert.equal(rows.length, expectedRows)
  assert.equal(rows.at(-1).images, 1, 'original image remains visible')
}

try {
  if (!process.env.DEVWISP_BROWSER_URL) {
    await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
    await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
    await cp(new URL('./webToolsComposerApp.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
    await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
    await writeFile(join(qa, 'package.json'), '{"type":"module"}')
    await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
    server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
      optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
      server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
    await server.listen()
  }
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })

  // Choice replies use the queue's immediate-send path while the turn is live.
  // Codex enriches the uploaded image with its stored UUID filename, which is
  // different from the clipboard filename even though the bytes are unchanged.
  for (const width of [1280, 390]) for (const order of ['socket-first', 'http-first']) {
    const turnId = 'choice-live', question = '报错时填写的 API 地址和模型名称是什么？'
    const thread = { ...codexThread, slot: 0, status: { type: 'active' }, turns: [{
      id: turnId, status: 'inProgress', startedAt: new Date().toISOString(), items: [
        { id: 'initial-user', type: 'userMessage', content: '帮我检查配置' },
        { id: 'assistant-choices', type: 'agentMessage', text: question,
          questions: [{ title: question, options: [{ label: '默认配置' }] }], delivery: 'async' },
      ],
    }] }
    const x = await newScenario({ width, thread }), page = x.page
    x.state.running = true
    x.state.runningTurnId = turnId
    x.state.echoHold = true
    const choices = page.locator('[aria-label="助手提出的选择题"]')
    await choices.getByRole('button', { name: '其他答案（没有合适选项时填写）', exact: true }).click()
    await choices.locator('textarea').evaluate((element, data) => {
      const clipboard = new DataTransfer()
      clipboard.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], 'image.png', { type: 'image/png' }))
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }))
    }, fixtureImage)
    await choices.locator('.question-answer-images img').waitFor()
    await startObservation(page)
    await choices.getByRole('button', { name: '发送并继续', exact: true }).click()
    const body = await waitForBody(x, 'choice submit')
    assert.equal(body.text, `1. ${question}\n答：已附加图片`)
    assert.equal(body.images.length, 1)
    const item = { id: 'server-choice-answer', type: 'userMessage', createdAt: new Date().toISOString(), content: [
      { type: 'text', text: body.text },
      { type: 'localImage', path: '/qa/images/upload-uuid.png', name: 'upload-uuid.png',
        mediaType: body.images[0].mediaType, data: body.images[0].data },
    ] }
    const echo = () => {
      for (const method of ['item/started', 'item/completed']) x.emit({ type: 'notification', method,
        params: { threadId: thread.id, turnId, item } })
    }
    if (order === 'socket-first') {
      echo()
      await page.waitForFunction(() => document.querySelectorAll('.chat-message--user').length === 2)
    }
    x.emit({ type: 'turn.delivery', request_id: body.id, params: { threadId: thread.id, turnId } })
    x.state.echoRelease()
    if (order === 'http-first') {
      await page.waitForFunction(() => document.querySelectorAll('.chat-message--user').length === 2)
      echo()
    }
    await assertSingleImageThroughout(page, 2)
    assert.equal(x.writes.filter(write => write.path.endsWith('/submit')).length, 1, 'one choice answer is sent once')
    x.state.threads.find(entry => entry.id === thread.id).turns[0].items.push(item)
    await page.reload()
    await page.waitForFunction(() => document.querySelectorAll('.chat-message--user').length === 2)
    assert.equal(await page.locator('.chat-message--user').last().locator('img').count(), 1)
    assert.ok((await page.locator('.chat-message--user').last().innerText()).includes(body.text))
    await x.context.close()
    console.log(`choice image echo: ${order} passed at ${width}px`)
  }

  // New turn: the live event arrives before the submit HTTP response.
  {
    const x = await newScenario({ width: 1280, thread: { ...harnessThread, slot: 0 } }), page = x.page
    x.state.echoHold = true
    await attachImage(page)
    await startObservation(page)
    await page.locator('.message-composer textarea').fill('Inspect image')
    await page.locator('.message-composer textarea').press('Enter')
    const body = await waitForBody(x, 'submit'), turnId = 'b2572c49-fcaa-4d45-877d-7c9099a2cd8d'
    assert.equal(body.images.length, 1)
    assert.equal(x.writes.filter(write => write.path.endsWith('/submit')).length, 1)
    startMockTurn(x, turnId, { search: false, fetch: false })
    userEvent(x, 'item/started', turnId, `user-${turnId}`, body.id)
    userEvent(x, 'item/completed', turnId, `user-${turnId}`, body.id)
    await assertSingleImageThroughout(page)
    x.state.echoRelease()
    x.emit({ type: 'turn.delivery', request_id: body.id, params: { threadId: harnessThread.id, turnId } })
    await assertSingleImageThroughout(page)
    // A second request with identical text but different image must remain separate.
    x.state.echoBody = null
    await attachImage(page, true)
    await startObservation(page)
    await page.locator('.message-composer textarea').fill('Inspect image')
    await page.locator('.message-composer textarea').press('Control+Enter')
    const follow = await waitForBody(x, 'steer')
    assert.notEqual(follow.request_id, body.id)
    assert.equal(follow.images.length, 1)
    assert.notEqual(follow.images[0].data, body.images[0].data)
    assert.equal(x.writes.filter(w => w.path.endsWith('/steer')).length, 1)
    userEvent(x, 'item/started', turnId, `user-${follow.request_id}`, follow.request_id)
    userEvent(x, 'item/completed', turnId, `user-${follow.request_id}`, follow.request_id)
    await assertSingleImageThroughout(page, 2)
    const imageSources = await page.locator('.chat-message--user img').evaluateAll(images => images.map(image => image.src))
    assert.equal(imageSources.length, 2)
    assert.notEqual(imageSources[0], imageSources[1])
    x.state.echoRelease()
    x.emit({ type: 'turn.delivery', request_id: follow.request_id, params: { threadId: harnessThread.id, turnId } })
    await assertSingleImageThroughout(page, 2)
    await x.context.close()
  }
  // HTTP response first, followed by a same-text message from another request.
  {
    const x = await newScenario({ width: 1280, thread: { ...harnessThread, slot: 0 } }), page = x.page
    x.state.autoEvents = false
    await attachImage(page)
    await startObservation(page)
    await page.locator('.message-composer textarea').fill('Inspect image')
    await page.locator('.message-composer textarea').press('Enter')
    for (let i = 0; i < 150 && !x.writes.some(w => w.path.endsWith('/submit')); i++) await page.waitForTimeout(20)
    const body = x.writes.find(w => w.path.endsWith('/submit'))?.body
    assert.ok(body)
    assert.equal(body.images.length, 1)
    assert.equal(x.writes.filter(w => w.path.endsWith('/submit')).length, 1)
    await page.waitForTimeout(250)
    const turnId = '57d5b690-fcaa-4d45-877d-7c9099a2cd8d', itemId = `user-${turnId}`
    startMockTurn(x, turnId, { search: false, fetch: false })
    userEvent(x, 'item/started', turnId, itemId, body.id)
    await assertSingleImageThroughout(page)
    userEvent(x, 'item/started', turnId, 'user-unrelated', 'queued-unrelated-2')
    await page.waitForFunction(() => document.querySelectorAll('.chat-message--user').length === 2)
    const before = await page.locator('.chat-message--user').evaluateAll(rows => rows.map(r => r.querySelectorAll('img').length))
    assert.deepEqual(before, [1, 0], 'another request with identical text is not consumed')
    const liveThread = x.state.threads.find(thread => thread.id === harnessThread.id)
    liveThread.turns[0].items = [
      { id: itemId, type: 'userMessage', content: [{ type: 'text', text: 'Inspect image' }] },
      { id: 'user-unrelated', type: 'userMessage', content: [{ type: 'text', text: 'Inspect image' }] },
    ]
    liveThread.turns[0].status = 'completed'
    liveThread.status = { type: 'idle' }
    const readsBefore = x.state.reads.filter(path => path.endsWith('/threads/' + harnessThread.id)).length
    x.emit({ type: 'notification', method: 'turn/completed', params: { threadId: harnessThread.id,
      turn: { id: turnId, threadId: harnessThread.id, status: 'completed' } } })
    for (let i = 0; i < 150 && x.state.reads.filter(path => path.endsWith('/threads/' + harnessThread.id)).length <= readsBefore; i++) await page.waitForTimeout(20)
    assert.ok(x.state.reads.filter(path => path.endsWith('/threads/' + harnessThread.id)).length > readsBefore, 'completion requests fresh history')
    await page.waitForTimeout(300)
    const after = await page.locator('.chat-message--user').evaluateAll(rows => rows.map(r => r.querySelectorAll('img').length))
    assert.deepEqual(after, [1, 0], 'history keeps the image with its confirmed item')
    await x.context.close()
  }
  // Image-only direct steer: the old server's user-<requestId> is also an exact identity.
  {
    const x = await newScenario({ width: 1280, thread: { ...harnessThread, slot: 0 } }), page = x.page
    const turnId = 'steer-live-turn'
    startMockTurn(x, turnId, { search: false, fetch: false })
    userEvent(x, 'item/started', turnId, 'user-prior', 'queued-prior-123', 'Earlier question')
    await page.waitForFunction(() => document.querySelectorAll('.chat-message--user').length === 1)
    x.state.echoHold = true
    await attachImage(page)
    await startObservation(page)
    await page.locator('.message-composer textarea').press('Control+Enter')
    const body = await waitForBody(x, 'steer')
    assert.equal(body.images.length, 1)
    assert.equal(x.writes.filter(w => w.path.endsWith('/steer')).length, 1)
    const itemId = `user-${body.request_id}`
    // Missing requestId is intentional: DeepSeek steer historically embeds it in the item ID.
    userEvent(x, 'item/started', turnId, itemId, undefined, '已附加图片')
    userEvent(x, 'item/completed', turnId, itemId, undefined, '已附加图片')
    await assertSingleImageThroughout(page, 2)
    x.state.echoRelease()
    x.emit({ type: 'turn.delivery', request_id: body.request_id, params: { threadId: harnessThread.id, turnId } })
    await assertSingleImageThroughout(page, 2)
    await x.context.close()
  }
  // One failed transport attempt is retried with exactly the same request identity and attachment.
  {
    const x = await newScenario({ width: 1280, thread: { ...harnessThread, slot: 0 } }), page = x.page
    x.state.abortSubmitCount = 1
    await attachImage(page)
    await startObservation(page)
    await page.locator('.message-composer textarea').fill('Inspect image')
    await page.locator('.message-composer textarea').press('Enter')
    for (let i = 0; i < 200 && x.writes.filter(w => w.path.endsWith('/submit')).length < 2; i++) await page.waitForTimeout(20)
    const submits = x.writes.filter(w => w.path.endsWith('/submit'))
    assert.equal(submits.length, 2)
    assert.deepEqual(submits[0].body, submits[1].body, 'network retry reuses request id and attachment')
    assert.equal(submits[0].body.images.length, 1)
    await assertSingleImageThroughout(page)
    await x.context.close()
  }
  // All retries fail: keep the draft and attachment and report uncertainty.
  {
    const x = await newScenario({ width: 1280, thread: { ...harnessThread, slot: 0 } }), page = x.page
    x.state.abortSubmitCount = 4
    await attachImage(page)
    await page.locator('.message-composer textarea').fill('Inspect image')
    await page.locator('.message-composer textarea').press('Enter')
    await page.getByText('连接中断，发送结果尚未确认。请先核对聊天记录和排队消息，避免重复发送。').first().waitFor({ timeout: 10000 })
    assert.equal(await page.locator('.message-composer textarea').inputValue(), 'Inspect image')
    assert.equal(await page.locator('.composer-image').count(), 1)
    const submits = x.writes.filter(w => w.path.endsWith('/submit'))
    assert.equal(submits.length, 4)
    for (const submit of submits) assert.deepEqual(submit.body, submits[0].body)
    assert.equal(submits[0].body.images.length, 1)
    assert.equal(await page.locator('.chat-message--user').count(), 0)
    await x.context.close()
  }
  assert.deepEqual(errors, [])
  console.log('deepseek image echo: HTTP/WS ordering, repeated events, distinct images, history, image-only steer and failed send passed')
} finally {
  if (browser) await browser.close()
  if (server) await server.close()
  await rm(qa, { recursive: true, force: true })
}
