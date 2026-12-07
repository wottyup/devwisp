import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-web-tools-app-'))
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

const sharedThread = {
  id: 'antigravity:shared-qa', engine: 'antigravity', name: 'Antigravity Shared QA', cwd: '/qa',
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
const claudeNativeThread = { ...sharedThread, id: 'claude:qa', engine: 'claude-code', name: 'Claude QA' }
const threads = [sharedThread, claudeNativeThread, antigravityThread, harnessThread, codexThread]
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
  const state = { thread, threads: structuredClone(threads), writes, startBodies: [], steerBodies: [], queue: structuredClone(initialQueue), running: false, provider,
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
  if (thread.engine === 'codex' || thread.engine === 'deepseek-harness' || thread.engine === 'claude-code' || Object.values(group?.members ?? {}).some(member => member.threadId === thread.id)) {
    await page.locator('.composer-web-tools').waitFor({ state: 'detached', timeout: 8000 })
  } else {
    await switchBtns(page).first().waitFor({ state: 'attached', timeout: 8000 })
  }
  await page.waitForTimeout(400)
  const emit = event => { assert(sockets.size > 0); for (const socket of sockets) socket.send(JSON.stringify(event)) }
  state.emit = emit
  return { context, page, emit, ...state, state }
}

try {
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
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })

  // Real chat operation links preserve cwd and the original absolute/parent
  // request, while the server response determines whether editing is allowed.
  const previewFixtures = { cwd: join(qa, 'preview-fixtures', 'project'), text: join(qa, 'preview-fixtures', 'AGENTS.md'),
    image: join(qa, 'preview-fixtures', 'outside.png'), internal: join(qa, 'preview-fixtures', 'project', 'inside.txt') }
  await mkdir(previewFixtures.cwd, { recursive: true })
  await writeFile(previewFixtures.text, 'Temporary external preview fixture.\n')
  await writeFile(previewFixtures.image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII=', 'base64'))
  for (const width of [1280, 390]) {
    await writeFile(previewFixtures.internal, 'Original internal text.\n')
    const previewThread = { ...harnessThread, slot: 0, cwd: previewFixtures.cwd, turns: [{ id: 'preview-turn', status: 'completed', items: [
      { id: 'preview-user', type: 'userMessage', content: 'Preview temporary files.' },
      ...[previewFixtures.text, '../AGENTS.md', 'inside.txt'].map((path, index) => ({ id: `read-${index}`, type: 'commandExecution',
        command: `cat ${path}`, commandActions: [{ type: 'read', path }], status: 'completed' })),
      ...[previewFixtures.image, '../outside.png'].map((path, index) => ({ id: `view-${index}`, type: 'imageView', path, status: 'completed' })),
      { id: 'preview-reply', type: 'agentMessage', text: 'Temporary fixtures are available to preview.' },
    ] }] }
    const preview = await newScenario({ width, thread: previewThread, previewFixtures })
    try {
      const { page } = preview, panel = page.locator('.workspace-file-preview-panel')
      const initialTreeReads = preview.state.previewTrees.length
      const treeRootBeforePreview = await page.getByRole('textbox', { name: '服务端目录路径', includeHidden: true }).inputValue()
      assert.equal(treeRootBeforePreview, previewFixtures.cwd)
      const openOperation = async path => {
        const button = page.locator(`.operation-log button[title=${JSON.stringify(path)}]`).first()
        await button.waitFor({ state: 'attached' })
        if (!await button.isVisible()) await button.locator('xpath=ancestor::details[1]').locator('summary').click()
        if (width < 600) await button.tap()
        else await button.click()
        await panel.waitFor({ state: 'visible' })
      }
      for (const path of [previewFixtures.text, '../AGENTS.md']) {
        await openOperation(path)
        await page.waitForFunction(() => document.querySelector('.workspace-file-preview__code')?.textContent.includes('Temporary external preview fixture.'))
        assert.equal(await panel.locator('.workspace-file-preview__toolbar > code').innerText(), previewFixtures.text)
        assert.equal(await panel.getByRole('button', { name: '编辑', exact: true }).isDisabled(), true)
        assert.equal(await panel.getByRole('button', { name: '保存', exact: true }).count(), 0)
        assert.match(await panel.locator('.workspace-explorer__eyebrow').innerText(), /只读预览/)
        if (width === 1280 && path === previewFixtures.text) {
          const line = panel.locator('.workspace-file-preview__line-content').first()
          await line.evaluate(element => {
            const range = document.createRange()
            range.selectNodeContents(element)
            window.getSelection().removeAllRanges()
            window.getSelection().addRange(range)
          })
          await line.click({ button: 'right', position: { x: 8, y: 8 } })
          const menu = page.locator('.workspace-selection-context-menu')
          await menu.waitFor()
          assert.equal(await menu.locator('.workspace-file-context-menu__name').getAttribute('data-tooltip'), previewFixtures.text)
          assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['添加到对话'])
          await page.keyboard.press('Escape')
          await menu.waitFor({ state: 'detached' })
        }
        const before = preview.state.previewReads.length
        await panel.getByRole('button', { name: '重新读取文件', exact: true }).click()
        await page.waitForFunction(() => !document.querySelector('.workspace-explorer__loading'))
        assert.equal(preview.state.previewReads.length, before + 1)
        assert.equal(preview.state.previewReads.at(-1).requestedPath, path)
        assert.equal(preview.state.previewReads.at(-1).cwd, previewFixtures.cwd)
        if (process.env.DEVWISP_PREVIEW_SCREENSHOTS && path === '../AGENTS.md') {
          await mkdir(process.env.DEVWISP_PREVIEW_SCREENSHOTS, { recursive: true })
          await page.screenshot({ path: join(process.env.DEVWISP_PREVIEW_SCREENSHOTS, `preview-${width}.png`) })
        }
        await panel.getByRole('button', { name: '关闭工作区文件预览', exact: true }).click()
        await panel.waitFor({ state: 'detached' })
      }
      for (const path of [previewFixtures.image, '../outside.png']) {
        await openOperation(path)
        const image = panel.locator('.workspace-image-preview img')
        await image.waitFor()
        await page.waitForFunction(() => { const image = document.querySelector('.workspace-image-preview img'); return image?.complete && image.naturalWidth > 0 })
        assert.equal(await image.getAttribute('alt'), previewFixtures.image)
        assert.equal(await panel.locator('.workspace-file-preview__toolbar > code').innerText(), previewFixtures.image)
        assert.equal(await panel.getByRole('button', { name: '编辑', exact: true }).count(), 0)
        assert.equal(preview.state.previewReads.at(-1).path, '/api/v1/codex/workspace/image')
        assert.equal(preview.state.previewReads.at(-1).requestedPath, path)
        await panel.getByRole('button', { name: '重新读取图片', exact: true }).click()
        await page.waitForFunction(() => !document.querySelector('.workspace-explorer__loading'))
        assert.equal(preview.state.previewReads.at(-1).requestedPath, path)
        await panel.getByRole('button', { name: '关闭工作区图片预览', exact: true }).click()
        await panel.waitFor({ state: 'detached' })
      }
      await openOperation('inside.txt')
      const edit = panel.getByRole('button', { name: '编辑', exact: true })
      await edit.waitFor()
      await page.waitForFunction(() => !document.querySelector('.workspace-file-preview__toolbar button[title="编辑并保存文件"]')?.disabled)
      assert.equal(await edit.isEnabled(), true)
      await edit.click()
      await panel.locator('.workspace-file-preview__editor').fill('Edited internal text.\n')
      await panel.getByRole('button', { name: '保存', exact: true }).click()
      await page.waitForFunction(() => !document.querySelector('.workspace-file-preview__editor')
        && document.querySelector('.workspace-file-preview__code')?.textContent.includes('Edited internal text.'))
      assert.equal(await readFile(previewFixtures.internal, 'utf8'), 'Edited internal text.\n')
      assert.deepEqual(preview.state.writes.filter(write => write.path.endsWith('/workspace/file')).map(write => write.body),
        [{ cwd: previewFixtures.cwd, path: 'inside.txt', content: 'Edited internal text.\n', revision: 'preview-revision' }])
      assert.equal(preview.state.writes.some(write => /\/threads\//.test(write.path)), false, 'preview never updates a chat workspace')
      assert.ok(preview.state.previewTrees.slice(initialTreeReads).every(cwd => cwd === previewFixtures.cwd), 'file tree never rebinds to an external parent')
      assert.equal(await page.getByRole('textbox', { name: '服务端目录路径', includeHidden: true }).inputValue(), treeRootBeforePreview)
      assert.equal(await readFile(previewFixtures.text, 'utf8'), 'Temporary external preview fixture.\n')
    } finally { await preview.context.close() }
  }
  const codexPreview = await newScenario({ width: 1280, previewFixtures, thread: { ...codexThread, slot: 0, cwd: previewFixtures.cwd,
    turns: [{ id: 'codex-image', status: 'completed', items: [
      { id: 'codex-view', type: 'imageView', path: previewFixtures.image, status: 'completed' },
      { id: 'codex-reply', type: 'agentMessage', text: 'Viewed a temporary image.' },
    ] }] } })
  try {
    const button = codexPreview.page.locator('.operation-log button').filter({ hasText: '打开图片' })
    if (!await button.isVisible()) await button.locator('xpath=ancestor::details[1]').locator('summary').click()
    await button.click()
    await codexPreview.page.locator('.workspace-image-preview img').waitFor()
    assert.equal(codexPreview.state.previewReads.length, 1)
    assert.equal(codexPreview.state.previewReads[0].path, `/api/v1/codex/threads/${codexThread.id}/viewed-image`)
  } finally { await codexPreview.context.close() }

  if (process.env.DEVWISP_BROWSER_SCENARIO !== 'workspace-preview') {
  // Claude has native tools: legacy shared selections stay stored but cannot
  // display controls or affect submit/start/steer when the shared service fails.
  for (const width of [1280, 390]) {
    const native = await newScenario({ width, thread: { ...claudeNativeThread, slot: 0 }, provider: 'none',
      capabilitiesUnavailable: true,
      threadPreferences: { [claudeNativeThread.id]: { claudePermissionMode: 'acceptEdits', webTools: { search: true, fetch: true } } } })
    try {
      assert.equal(await native.page.locator('.composer-web-tools').count(), 0)
      if (width === 1280) {
        // Bug #1: changing the permission mode must not erase webTools.
        const permissionTrigger = native.page.getByRole('button', { name: /权限模式/ }).first()
        await permissionTrigger.click()
        await native.page.locator('.composer-menu__option').filter({ hasText: '本机默认权限' }).click()
        await native.page.waitForTimeout(250)
        const saved = await native.page.evaluate((id) => {
          const raw = localStorage.getItem('devwisp.thread-composer-preferences')
          return raw ? JSON.parse(raw)[id] : null
        }, claudeNativeThread.id)
        assert.equal(saved.claudePermissionMode, 'default')
        assert.deepEqual(saved.webTools, { search: true, fetch: true })
        await native.page.getByRole('button', { name: /Claude 模型/ }).click()
        await native.page.getByRole('option', { name: 'Claude Sonnet' }).click()
        await native.page.getByRole('option', { name: 'high', exact: true }).click()
        await native.page.keyboard.press('Escape')
        const afterModels = await native.page.evaluate(id => JSON.parse(localStorage.getItem('devwisp.thread-composer-preferences'))[id], claudeNativeThread.id)
        assert.equal(afterModels.claudeModel, 'sonnet')
        assert.equal(afterModels.claudeEffort, 'high')
        assert.deepEqual(afterModels.webTools, { search: true, fetch: true })
      }
      await sendMessage(native.page, 'Claude native submit')
      const submits = native.writes.filter(entry => entry.path.endsWith('/submit'))
      assert.equal(submits.length, 1)
      assert.deepEqual(submits[0].body.webTools, { search: false, fetch: false })
      await sendMessage(native.page, 'Claude native start', true)
      assert.equal(native.startBodies.length, 1)
      assert.deepEqual(native.startBodies[0].web_tools, { search: false, fetch: false })
      startMockTurn(native, 'claude-native-running', { search: false, fetch: false })
      await sendMessage(native.page, 'Claude native steer', true)
      assert.equal(native.steerBodies.length, 1)
      assert.deepEqual(native.steerBodies[0].web_tools, { search: false, fetch: false })
      const saved = await native.page.evaluate(id => JSON.parse(localStorage.getItem('devwisp.thread-composer-preferences'))[id], claudeNativeThread.id)
      assert.deepEqual(saved.webTools, { search: true, fetch: true })
      assert.equal(await native.page.locator('.composer-web-tools').count(), 0)
      assert.equal(await native.page.locator('.composer-attachment-error').count(), 0)
    } finally { await native.context.close() }
  }

  // --- Shared tools remain available in Antigravity, with authoritative history.

  const shared = await newScenario({
    width: 1280, thread: { ...sharedThread, slot: 0 },
    threadPreferences: {
      [sharedThread.id]: { webTools: { search: false, fetch: true } },
    },
  })
  try {
    // Accepted policy from history is displayed, not just a generic hint.
    assert.equal(await acceptedValue(shared.page), '网页读取')
    // Current selection comes from per-thread saved prefs.
    assert.equal(await fetchSwitch(shared.page).getAttribute('aria-checked'), 'true')
    assert.equal(await searchSwitch(shared.page).getAttribute('aria-checked'), 'false')
    // Ordinary submit carries the exact snapshot.
    await sendMessage(shared.page, '读取一下这个页面')
    await shared.page.waitForFunction(() => !document.querySelector('.message-composer--running'))
    const submits = () => shared.writes.filter(entry => entry.path.endsWith('/submit'))
    assert.equal(submits().length, 1)
    assert.deepEqual(submits()[0].body.webTools, { search: false, fetch: true })
    // All-off remains explicit in the queued submission.
    await fetchSwitch(shared.page).click()
    await sendMessage(shared.page, '普通消息')
    await shared.page.waitForFunction(() => !document.querySelector('.message-composer--running'))
    assert.equal(submits().length, 2)
    assert.deepEqual(submits()[1].body.webTools, { search: false, fetch: false })
    // Direct start uses the snake_case field, including explicit all-off.
    await sendMessage(shared.page, '直接发送', true)
    await shared.page.waitForFunction(() => !document.querySelector('.message-composer--running'))
    assert.equal(shared.startBodies.length, 1)
    assert.deepEqual(shared.startBodies[0].web_tools, { search: false, fetch: false })
    // A new unknown turn cannot inherit the older known one, even on late completion.
    startMockTurn(shared, 't-unknown', undefined)
    await shared.page.waitForFunction(() => document.querySelector('.composer-web-tools__accepted-value')?.textContent?.includes('未知'))
    assert.match(await acceptedValue(shared.page), /未知/)
    shared.emit({ type: 'notification', method: 'turn/completed', params: { threadId: sharedThread.id,
      turn: { id: 'started-3', status: 'completed', webTools: { search: false, fetch: false } } } })
    assert.match(await acceptedValue(shared.page), /未知/)
    startMockTurn(shared, 't-run', { search: false, fetch: true })
    await shared.page.waitForFunction(() => document.querySelector('.composer-web-tools__accepted-value')?.textContent === '网页读取')
    assert.match(await shared.page.locator('.composer-web-tools__accepted-label').innerText(), /当前轮/)
    // A conflicting all-off steer retains the draft and is not silently inherited.
    shared.state.rejectSteer = true
    await sendMessage(shared.page, '继续追查', true)
    assert.equal(shared.steerBodies.length, 1)
    assert.deepEqual(shared.steerBodies[0].web_tools, { search: false, fetch: false })
    assert.equal(await shared.page.locator('.message-composer textarea').inputValue(), '继续追查')
    shared.state.rejectSteer = false
    await fetchSwitch(shared.page).click()
    await shared.page.locator('.message-composer textarea').press('Control+Enter')
    await shared.page.waitForTimeout(250)
    assert.equal(shared.steerBodies.length, 2)
    assert.deepEqual(shared.steerBodies[1].web_tools, { search: false, fetch: true })
    assert.equal(shared.startBodies.length, 1, 'steer must not create a start request')
  } finally {
    await shared.context.close()
  }

  // --- Capability failure: retry via real mouse click, never claims support.
  capsFail = true
  const fail = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 } })
  try {
    assert.equal(await searchSwitch(fail.page).isEnabled(), false)
    assert.match(await noteText(fail.page), /读取共享工具能力失败/)
    assert.equal(await fail.page.locator('.composer-web-tools__retry').count(), 1)
    capsFail = false
    await fail.page.locator('.composer-web-tools__retry').click()
    await fail.page.waitForFunction(() => {
      const b = document.querySelector('.composer-web-tools__switch')
      return b && !b.disabled
    }, { timeout: 5000 })
    assert.equal(await searchSwitch(fail.page).isEnabled(), true)
    assert.equal(await fetchSwitch(fail.page).isEnabled(), true)
  } finally {
    await fail.context.close()
  }

  capsFail = true
  const disabledSelection = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 },
    threadPreferences: { [sharedThread.id]: { webTools: { search: false, fetch: true } } } })
  try {
    await sendMessage(disabledSelection.page, 'Keep this draft')
    assert.equal(disabledSelection.writes.filter(entry => entry.path.endsWith('/submit')).length, 0)
    assert.equal(await disabledSelection.page.locator('.message-composer textarea:visible').inputValue(), 'Keep this draft')
    await fetchSwitch(disabledSelection.page).click()
    await disabledSelection.page.locator('.message-composer textarea:visible').press('Enter')
    await disabledSelection.page.waitForTimeout(250)
    assert.deepEqual(disabledSelection.writes.find(entry => entry.path.endsWith('/submit')).body.webTools, { search: false, fetch: false })
  } finally { capsFail = false; await disabledSelection.context.close() }

  // --- Antigravity is a supported engine (valid version).
  const ag = await newScenario({ width: 1280, thread: { ...antigravityThread, slot: 0 } })
  try {
    assert.equal(await searchSwitch(ag.page).isEnabled(), true)
    assert.equal(await fetchSwitch(ag.page).isEnabled(), true)
    assert.equal(await switchBtns(ag.page).count(), 2)
    await fetchSwitch(ag.page).click()
    await sendMessage(ag.page, 'Read the page')
    assert.deepEqual(ag.writes.find(entry => entry.path.endsWith('/submit')).body.webTools, { search: false, fetch: true })
  } finally {
    await ag.context.close()
  }

  // All DeepSeek presets use native tools, even with stale shared preferences
  // and an unavailable/unconfigured shared service.
  for (const width of [1280, 390]) {
    for (const preset of ['standard', 'minimal', 'cordis', 'ptc', 'legacy']) {
      const harness = await newScenario({ width,
        thread: { ...harnessThread, turns: sharedThread.turns, deepseekAgentPreset: preset, deepseekAgentPresetLocked: true, slot: 0 },
        secondThread: width === 1280 && preset === 'standard' ? { ...sharedThread, slot: 1 } : undefined,
        threadPreferences: {
          [harnessThread.id]: { webTools: { search: true, fetch: true } },
          [sharedThread.id]: { webTools: { search: false, fetch: true } },
        },
        provider: 'none', capabilitiesUnavailable: true,
      })
      try {
        assert.equal(await harness.page.locator('.composer-web-tools').count(), 0)
        await sendMessage(harness.page, `Native DeepSeek ${width} ${preset}`)
        const submits = harness.writes.filter(entry => entry.path.endsWith('/submit'))
        assert.equal(submits.length, 1)
        assert.deepEqual(submits[0].body.webTools, { search: false, fetch: false })
        assert.equal(await harness.page.locator('.message-composer textarea').inputValue(), '')
        const preferences = await harness.page.evaluate(() => JSON.parse(localStorage.getItem('devwisp.thread-composer-preferences')))
        assert.deepEqual(preferences[harnessThread.id].webTools, { search: true, fetch: true })
        assert.deepEqual(preferences[sharedThread.id].webTools, { search: false, fetch: true })
        if (width === 1280 && preset === 'standard') {
          harness.state.capsFail = false
          await harness.page.getByRole('tab', { name: 'Antigravity Shared QA' }).click()
          await fetchSwitch(harness.page).waitFor()
          assert.equal(await fetchSwitch(harness.page).getAttribute('aria-checked'), 'true')
          await harness.page.getByRole('tab', { name: 'Harness QA' }).click()
          await harness.page.locator('.composer-web-tools').waitFor({ state: 'detached' })
        }
        await harness.page.reload({ waitUntil: 'domcontentloaded' })
        await harness.page.locator('.message-composer textarea:visible').first().waitFor()
        assert.equal(await harness.page.locator('.composer-web-tools').count(), 0)
      } finally { await harness.context.close() }
    }
  }

  const codex = await newScenario({ width: 1280, thread: { ...codexThread, slot: 0 } })
  try {
    assert.equal(await codex.page.locator('.composer-web-tools').count(), 0)
    await sendMessage(codex.page, 'ordinary message')
    assert.equal('webTools' in codex.writes.find(entry => entry.path.endsWith('/submit')).body, false)
  } finally { await codex.context.close() }

  const noSearch = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 }, provider: 'none' })
  try {
    assert.match(await noteText(noSearch.page), /尚未配置/)
    assert.equal(await fetchSwitch(noSearch.page).isEnabled(), true)
    await searchSwitch(noSearch.page).click()
    await sendMessage(noSearch.page, 'Search for documentation')
    assert.equal(noSearch.writes.filter(entry => entry.path.endsWith('/submit')).length, 0)
    assert.equal(await noSearch.page.locator('.message-composer textarea').inputValue(), 'Search for documentation')
    await searchSwitch(noSearch.page).click()
    await fetchSwitch(noSearch.page).click()
    await noSearch.page.locator('.message-composer textarea').press('Enter')
    await noSearch.page.waitForTimeout(250)
    assert.deepEqual(noSearch.writes.find(entry => entry.path.endsWith('/submit')).body.webTools, { search: false, fetch: true })
  } finally { await noSearch.context.close() }

  const draft = await newScenario({ width: 1280, thread: { id: '', engine: 'antigravity', slot: 0 },
    defaultPreferences: { webTools: { search: true, fetch: true } } })
  try {
    assert.equal(await fetchSwitch(draft.page).getAttribute('aria-checked'), 'false')
    await fetchSwitch(draft.page).click()
    await draft.page.reload({ waitUntil: 'domcontentloaded' })
    await fetchSwitch(draft.page).waitFor()
    assert.equal(await fetchSwitch(draft.page).getAttribute('aria-checked'), 'true')
    await sendMessage(draft.page, 'Start from this draft')
    const request = draft.writes.find(entry => entry.path.endsWith('/submit'))
    assert.deepEqual(request.body.webTools, { search: false, fetch: true })
    const createdId = decodeURIComponent(request.path.split('/queue/')[1].split('/')[0])
    const prefs = await draft.page.evaluate(id => JSON.parse(localStorage.getItem('devwisp.thread-composer-preferences'))[id], createdId)
    assert.deepEqual(prefs.webTools, { search: false, fetch: true })
  } finally { await draft.context.close() }

  const freshThread = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 },
    threadPreferences: { [sharedThread.id]: { webTools: { search: false, fetch: true } } } })
  try {
    await freshThread.page.locator('.composer-new-thread-button:not(.composer-schedule-toggle):visible').click()
    await freshThread.page.waitForFunction(() => document.querySelector('.composer-web-tools__switch:nth-child(2)')?.getAttribute('aria-checked') === 'false')
    assert.equal(await fetchSwitch(freshThread.page).getAttribute('aria-checked'), 'false')
    await sendMessage(freshThread.page, 'New thread defaults off')
    assert.deepEqual(freshThread.writes.find(entry => entry.path.endsWith('/submit')).body.webTools, { search: false, fetch: false })
  } finally { await freshThread.context.close() }

  const translated = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 },
    secondThread: { ...antigravityThread, slot: 1 },
    threadPreferences: { [sharedThread.id]: { webTools: { search: false, fetch: true } } },
    translation: { enabled: true, showTranslated: false, provider: 'microsoft', profileIds: {}, style: 'natural' } })
  try {
    let release, started
    translated.state.translationGate = new Promise(resolve => { release = resolve })
    const requested = new Promise(resolve => { started = resolve })
    translated.state.translationStarted = started
    await translated.page.locator('.message-composer textarea').fill('翻译后发送原始策略')
    await translated.page.locator('.message-composer textarea').press('Enter')
    await requested
    await fetchSwitch(translated.page).click()
    release()
    await translated.page.waitForFunction(() => !document.querySelector('.message-composer--running'))
    await translated.page.waitForTimeout(300)
    let submits = translated.writes.filter(entry => entry.path.endsWith('/submit'))
    assert.equal(submits.length, 1)
    assert.deepEqual(submits[0].body.webTools, { search: false, fetch: true })
    assert.equal(await fetchSwitch(translated.page).getAttribute('aria-checked'), 'false')

    translated.state.translationGate = new Promise(resolve => { release = resolve })
    const requestedAgain = new Promise(resolve => { started = resolve })
    translated.state.translationStarted = started
    await translated.page.locator('.message-composer textarea').fill('切换后必须保留原草稿')
    await translated.page.locator('.message-composer textarea').press('Enter')
    await requestedAgain
    await translated.page.getByRole('tab', { name: 'Antigravity QA' }).click()
    await translated.page.locator('.message-composer textarea').fill('other pane draft')
    release()
    await translated.page.waitForTimeout(400)
    submits = translated.writes.filter(entry => entry.path.endsWith('/submit'))
    assert.equal(submits.length, 1, 'switching panes must not deliver the pending translation')
    assert.equal(await translated.page.locator('.message-composer textarea').inputValue(), 'other pane draft')
    assert.equal(await fetchSwitch(translated.page).getAttribute('aria-checked'), 'false')
    await translated.page.getByRole('tab', { name: 'Antigravity Shared QA' }).click()
    assert.equal(await translated.page.locator('.message-composer textarea').inputValue(), '切换后必须保留原草稿')
    assert.equal(await fetchSwitch(translated.page).getAttribute('aria-checked'), 'false')
  } finally { await translated.context.close() }

  const tabs = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 }, secondThread: { ...antigravityThread, slot: 1 } })
  try {
    const second = await tabs.context.newPage()
    second.on('pageerror', error => errors.push(error.stack || error.message))
    await second.goto(process.env.DEVWISP_BROWSER_URL || server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await fetchSwitch(second).waitFor()
    await fetchSwitch(tabs.page).click()
    await second.waitForFunction(() => document.querySelector('.composer-web-tools__switch:nth-child(2)')?.getAttribute('aria-checked') === 'true')
    await second.getByRole('tab', { name: 'Antigravity QA' }).click()
    await fetchSwitch(second).click()
    await fetchSwitch(tabs.page).click()
    assert.equal(await fetchSwitch(second).getAttribute('aria-checked'), 'true')
    const saved = await tabs.page.evaluate(() => JSON.parse(localStorage.getItem('devwisp.thread-composer-preferences')))
    assert.deepEqual(saved[sharedThread.id].webTools, { search: false, fetch: false })
    assert.deepEqual(saved[antigravityThread.id].webTools, { search: false, fetch: true })
    await tabs.page.reload({ waitUntil: 'domcontentloaded' })
    await second.reload({ waitUntil: 'domcontentloaded' })
    await fetchSwitch(tabs.page).waitFor()
    await fetchSwitch(second).waitFor()
    assert.equal(await fetchSwitch(tabs.page).getAttribute('aria-checked'), 'false')
    assert.equal(await fetchSwitch(second).getAttribute('aria-checked'), 'true')
  } finally { await tabs.context.close() }

  // An existing Claude queue entry retains its original policy after the
  // controls are removed, including text edits and manual delivery conflicts.
  const queued = await newScenario({ width: 1280, thread: { ...claudeNativeThread, slot: 0 },
    initialQueue: [{ id: 'legacy-queued-policy', text: 'Queued policy snapshot', images: [], documents: [],
      webTools: { search: false, fetch: true }, deliveryState: 'pending' }],
    threadPreferences: { [claudeNativeThread.id]: { webTools: { search: false, fetch: true } } } })
  try {
    startMockTurn(queued, 'queue-active', { search: false, fetch: true })
    await queued.page.waitForFunction(() => document.querySelector('.message-composer--running'))
    assert.equal(queued.state.queue.length, 1)
    assert.deepEqual(queued.state.queue[0].webTools, { search: false, fetch: true })
    const heading = queued.page.locator('.composer-queue__heading')
    if (await heading.getAttribute('aria-expanded') !== 'true') await heading.click()
    assert.match(await queued.page.locator('.composer-queue__item').innerText(), /网页读取/)
    await queued.page.locator('.composer-queue__edit').click()
    await queued.page.locator('.message-composer textarea').fill('Edited queue text')
    await queued.page.getByRole('button', { name: '确定编辑消息' }).click()
    await queued.page.waitForTimeout(250)
    const updates = queued.writes.filter(entry => entry.path.endsWith('/edit/update'))
    assert.equal(updates.length, 1)
    assert.equal(updates[0].body.text, 'Edited queue text')
    assert.deepEqual(updates[0].body.webTools, { search: false, fetch: true })
    queued.state.rejectQueueSteer = true
    await queued.page.locator('.composer-queue__send').click()
    await queued.page.waitForTimeout(250)
    assert.equal(queued.state.queue.length, 1, 'conflict must leave the queued message intact')
    assert.deepEqual(queued.state.queue[0].webTools, { search: false, fetch: true })
    queued.state.rejectQueueSteer = false
    await queued.page.locator('.composer-queue__send').click()
    await queued.page.waitForTimeout(250)
    assert.equal(queued.writes.filter(entry => entry.path.endsWith('/send-now')).length, 2)
    assert.equal(queued.state.queue.length, 0)
  } finally { await queued.context.close() }

  const mismatchedQueue = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 },
    threadPreferences: { [sharedThread.id]: { webTools: { search: false, fetch: true } } } })
  try {
    startMockTurn(mismatchedQueue, 'mismatch-active', { search: false, fetch: true })
    await mismatchedQueue.page.waitForFunction(() => document.querySelector('.message-composer--running'))
    mismatchedQueue.state.suppressQueueWebTools = true
    await sendMessage(mismatchedQueue.page, 'Policy must not disappear')
    assert.match(await mismatchedQueue.page.locator('.remote-error').innerText(), /没有保留.*共享工具策略/)
    assert.equal(mismatchedQueue.state.queue.length, 1)
    assert.equal(mismatchedQueue.writes.filter(entry => entry.path.endsWith('/submit')).length, 1)
  } finally { await mismatchedQueue.context.close() }

  const scheduled = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 },
    threadPreferences: { [sharedThread.id]: { webTools: { search: false, fetch: true } } } })
  try {
    await scheduled.page.locator('.message-composer textarea').fill('Scheduled message')
    await scheduled.page.getByRole('button', { name: '定时发送' }).click()
    await scheduled.page.getByRole('button', { name: '加入排队' }).click()
    await scheduled.page.waitForTimeout(250)
    const body = scheduled.writes.find(entry => entry.path.endsWith('/schedule')).body
    assert.deepEqual(body.webTools, { search: false, fetch: true })
    assert.ok(Date.parse(body.scheduledAt) > Date.now())
  } finally { await scheduled.context.close() }

  const fallback = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 },
    threadPreferences: { [sharedThread.id]: { webTools: { search: false, fetch: true } } },
    translation: { enabled: true, showTranslated: false, provider: 'microsoft', profileIds: {}, style: 'natural' } })
  try {
    fallback.state.translationQueue404 = true
    startMockTurn(fallback, 'fallback-active', { search: false, fetch: true })
    await fallback.page.waitForFunction(() => document.querySelector('.message-composer--running'))
    await sendMessage(fallback.page, '后台翻译并保留策略')
    await fallback.page.waitForTimeout(400)
    const before = fallback.writes.filter(entry => entry.path.endsWith('/enqueue-translating'))
    const after = fallback.writes.filter(entry => entry.path.endsWith('/submit'))
    assert.equal(before.length, 1)
    assert.equal(after.length, 1)
    assert.deepEqual(before[0].body.webTools, { search: false, fetch: true })
    assert.deepEqual(after[0].body.webTools, before[0].body.webTools)
    assert.equal(after[0].body.id, before[0].body.id)
  } finally { await fallback.context.close() }

  const failedTranslation = { id: 'translation-failed-1', text: '原始文本', requestText: '原始文本', images: [],
    createdAt: new Date().toISOString(), translation: { provider: 'microsoft', style: 'natural' },
    translationStatus: 'failed', translationError: 'temporary', webTools: { search: false, fetch: true } }
  const translationRetry = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 }, initialQueue: [failedTranslation] })
  try {
    const heading = translationRetry.page.locator('.composer-queue__heading')
    await heading.waitFor()
    if (await heading.getAttribute('aria-expanded') !== 'true') await heading.click()
    await translationRetry.page.getByRole('button', { name: '重试翻译' }).click()
    await translationRetry.page.waitForTimeout(250)
    assert.equal(translationRetry.writes.filter(entry => entry.path.endsWith('/translation/retry')).length, 1)
    assert.deepEqual(translationRetry.state.queue[0].webTools, { search: false, fetch: true })
  } finally { await translationRetry.context.close() }

  const interruptedThread = { ...sharedThread, slot: 0, continuationTurnId: 'interrupted-turn', turns: [
    ...sharedThread.turns, { id: 'interrupted-turn', status: 'interrupted', webTools: { search: false, fetch: true },
      items: [{ id: 'interrupted-user', type: 'userMessage', content: [{ type: 'text', text: 'interrupted' }] }] },
  ] }
  const continued = await newScenario({ width: 1280, thread: interruptedThread,
    threadPreferences: { [sharedThread.id]: { webTools: { search: false, fetch: false } } } })
  try {
    await continued.page.getByRole('button', { name: /继续刚才中断的任务/ }).waitFor()
    assert.match(await continued.page.locator('.composer-web-tools__accepted-label').innerText(), /中断轮/)
    assert.equal(await acceptedValue(continued.page), '网页读取')
    await continued.page.getByRole('button', { name: /继续刚才中断的任务/ }).click()
    await continued.page.waitForTimeout(250)
    const requests = continued.writes.filter(entry => entry.path.endsWith('/continue'))
    assert.equal(requests.length, 1)
    assert.equal(requests[0].body.interrupted_turn_id, 'interrupted-turn')
    assert.equal('webTools' in requests[0].body, false)
  } finally { await continued.context.close() }

  const retryNetwork = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 },
    threadPreferences: { [sharedThread.id]: { webTools: { search: false, fetch: true } } } })
  try {
    retryNetwork.state.abortSubmitCount = 1
    retryNetwork.state.receiptBeforeAbort = true
    await sendMessage(retryNetwork.page, 'Network retry')
    await retryNetwork.page.waitForTimeout(1400)
    const submits = retryNetwork.writes.filter(entry => entry.path.endsWith('/submit'))
    assert.equal(submits.length, 2)
    assert.equal(submits[0].body.id, submits[1].body.id)
    assert.deepEqual(submits[0].body.webTools, { search: false, fetch: true })
    assert.deepEqual(submits[1].body.webTools, submits[0].body.webTools)
  } finally { await retryNetwork.context.close() }

  const oldServer = await newScenario({ width: 1280, thread: { ...sharedThread, slot: 0 },
    threadPreferences: { [sharedThread.id]: { webTools: { search: false, fetch: true } } } })
  try {
    oldServer.state.submit404 = true
    await sendMessage(oldServer.page, 'Do not silently drop authorization')
    assert.equal(oldServer.writes.filter(entry => entry.path.endsWith('/submit')).length, 1)
    assert.equal(await oldServer.page.locator('.message-composer textarea').inputValue(), 'Do not silently drop authorization')
    assert.match(await oldServer.page.locator('body').innerText(), /尚未加载新的发送接口/)
  } finally { await oldServer.context.close() }

  for (const theme of ['dark', 'light', 'warm', 'custom', 'retro', 'pixel', 'chinese-retro']) {
    const mobile = await newScenario({ width: 390, theme, thread: { ...sharedThread, slot: 0 } })
    try {
      const search = searchSwitch(mobile.page), fetch = fetchSwitch(mobile.page)
      const searchBox = await search.boundingBox(), fetchBox = await fetch.boundingBox()
      assert.ok(searchBox && fetchBox && searchBox.x >= 0 && fetchBox.x >= 0
        && searchBox.x + searchBox.width <= 390 && fetchBox.x + fetchBox.width <= 390, `${theme}: switches fit mobile viewport`)
      await fetch.tap()
      assert.equal(await fetch.getAttribute('aria-checked'), 'true')
      await fetch.focus()
      await mobile.page.keyboard.press('Space')
      assert.equal(await fetch.getAttribute('aria-checked'), 'false')
    } finally { await mobile.context.close() }
  }

  }
  if (errors.length) throw new Error('collecting browser errors: ' + errors.join('; '))
  console.log(JSON.stringify({ passed: true, results: [{ name: process.env.DEVWISP_BROWSER_SCENARIO === 'workspace-preview' ? 'workspace-preview' : 'webToolsComposerApp' }], errors }))
} finally {
  if (browser) await browser.close()
  if (server) await server.close()
  await rm(qa, { recursive: true, force: true })
}
