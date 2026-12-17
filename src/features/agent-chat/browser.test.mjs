import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const folder = await mkdtemp(join(repo, 'src/features/agent-chat/.browser-'))
const artifacts = process.env.DEVWISP_TEST_ARTIFACTS || '/mnt/data/artifacts/devwisp-agent-single-chat'
await mkdir(artifacts, { recursive: true })
await mkdir(join(folder, 'node_modules/@base-ui'), { recursive: true })
for (const name of ['react', 'react-dom', 'lucide-react', 'qrcode', '@base-ui/react']) {
  await symlink(join(repo, 'node_modules', name), join(folder, 'node_modules', name), 'dir')
}
await symlink(join(repo, 'node_modules/.pnpm/use-sync-external-store@1.7.0_react@19.2.3/node_modules/use-sync-external-store'), join(folder, 'node_modules/use-sync-external-store'), 'dir')
await writeFile(join(folder, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
await writeFile(join(folder, 'app.tsx'), 'import ' + JSON.stringify(join(repo, 'src/main.tsx')))
const vite = await createServer({ root: folder, publicDir: join(repo, 'public'), cacheDir: join(folder, '.vite'), configFile: false, logLevel: 'error',
  plugins: [react(), tailwindcss()], resolve: { dedupe: ['react', 'react-dom'] },
  optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'qrcode', '@base-ui/react', 'use-sync-external-store/shim', 'use-sync-external-store/shim/with-selector'] },
  server: { host: '127.0.0.1', port: 0, fs: { allow: [folder, repo, '/mnt/data/code/node_modules'] } } })
await vite.listen()
const base = 'http://127.0.0.1:' + vite.httpServer.address().port + '/'
let browser
const checks = []
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 950 }, isMobile: width < 700, hasTouch: width < 700 })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = [], chats = new Map(), tasks = new Map(), sent = []
    let sequence = 0, groupWrites = 0, loseReceipt = false, failCreation = width === 1440
    const provider = { providerId: '11111111-1111-4111-8111-111111111111', name: 'Sevencn 本机管理 Agent', endpoint: 'http://fixture.test/agent/v1', enabled: true,
      probe: { status: 'ready' }, allowedCapabilities: ['content.read', 'container.inspect'], manifest: { capabilities: ['content.read', 'container.inspect'] } }
    const native = { id: 'qa-native', name: '原有单聊', engine: 'codex', cwd: '/qa', status: { type: 'idle' }, turns: [] }
    function view(chat) {
      for (const item of chat.messages) {
        const task = tasks.get(item.messageId)
        if (!task.hold && !['succeeded', 'cancelled'].includes(task.snapshot.state) && ++task.reads >= 2) {
          task.snapshot.state = 'succeeded';task.snapshot.revision = 3
          task.snapshot.result = { summary: item.text.includes('继续') ? '已根据同一单聊继续检查，容器仍然健康。' : '已读取 **sevencn** 容器，运行与健康状态正常。', actions: [],
            artifacts: [{ artifactId: 'fixture-log', name: 'container.log', bytes: 16 }] }
        }
      }
      return { chat, available: true, previousCursor: null, messages: chat.messages.map(item => ({ ...item, task: tasks.get(item.messageId) })) }
    }
    page.on('pageerror', error => { errors.push(error.message);console.error('Browser page error: ' + error.message) })
    page.on('console', event => { if (event.type() === 'error' && !event.text().startsWith('Failed to load resource:')) errors.push(event.text()) })
    await page.addInitScript(() => {
      localStorage.setItem('devwisp-token', 'fixture-token')
      if (sessionStorage.getItem('qa:agent-seeded')) return
      sessionStorage.setItem('qa:agent-seeded', 'yes')
      const layout = { openPaneIndexes: [0], selectedPaneIndex: 0, threadIdsByPane: { 0: 'qa-native' }, enginesByPane: { 0: 'codex' },
        panes: [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0' }
      for (const store of [sessionStorage, localStorage]) store.setItem('devwisp.pane-layout', JSON.stringify(layout))
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    })
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('**/api/**', async route => {
      const req = route.request(), url = new URL(req.url()), path = url.pathname, method = req.method()
      let value = {}, match
      if (path.startsWith('/api/v1/agent-chats')) {
        if (path === '/api/v1/agent-chats') value = [...chats.values()]
        else if ((match = /^\/api\/v1\/agent-chats\/([^/]+)\/messages\/([^/]+)$/.exec(path))) {
          const body = req.postDataJSON(), chat = chats.get(match[1]), id = match[2]
          sent.push(id)
          if (!tasks.has(id)) {
            chat.messages.push({ messageId: id, sequence: ++sequence, text: body.text })
            chat.title = chat.messages[0].text
            tasks.set(id, { taskId: id, observation: 'connected', reads: 0, hold: body.text.includes('持续'),
              snapshot: { revision: 1, state: 'running', pendingDecisions: [], result: null } })
          }
          if (loseReceipt) { loseReceipt = false;return route.abort('failed') }
          value = view(chat)
        } else if ((match = /^\/api\/v1\/agent-chats\/([^/]+)$/.exec(path))) {
          if (method === 'PUT' && failCreation) { failCreation = false;return route.fulfill({ status: 503, json: { detail: 'fixture temporary failure' } }) }
          if (method === 'PUT' && !chats.has(match[1])) chats.set(match[1], { chatId: match[1], providerId: provider.providerId, providerName: provider.name,
            title: provider.name, updatedAt: new Date().toISOString(), messages: [] })
          value = method === 'PUT' ? chats.get(match[1]) : view(chats.get(match[1]))
        }
      } else if (path === '/api/v1/agent-providers') value = [provider]
      else if ((match = /^\/api\/v1\/agent-tasks\/([^/]+)(?:\/(.*))?$/.exec(path))) {
        const task = tasks.get(match[1])
        if (match[2] === 'cancel') { task.snapshot.state = 'cancelled';task.snapshot.revision += 1;value = task }
        else if (match[2] === 'artifacts/fixture-log') return route.fulfill({ contentType: 'text/plain', body: 'container ready\n' })
        else if (match[2] === 'events') value = { taskId: match[1], events: [], nextSequence: 0, hasMore: false }
        else value = task
      } else if (path === '/api/v1/workgroups') { if (method !== 'GET') groupWrites++;value = [] }
      else if (path === '/api/v1/watchdog') value = { revision: 1,
        settings: { instanceId: null, paused: false, until: null, timezone: 'UTC', briefingTime: '08:00', targets: [] },
        lastCheckAt: Math.floor(Date.now() / 1000), nextCheckAt: null, lastSuccessAt: null, stale: false,
        attention: 0, error: null, observations: [], briefings: [], events: [], before: null }
      else if (path.endsWith('/workbench/context')) return route.fulfill({ status: 404, json: { detail: 'legacy fixture' } })
      else if (path.endsWith('/threads')) value = [native]
      else if (path.endsWith('/threads/qa-native')) value = native
      else if (path.endsWith('/translation/config')) value = { providers: {} }
      else if (path.endsWith('/translated-inputs')) value = { messages: [] }
      else if (path.includes('/queue/')) value = { queue: [], thread_ids: [] }
      else if (path.endsWith('/models')) value = [{ id: 'fixture-model', model: 'fixture-model', displayName: 'Fixture model', isDefault: true, supportedReasoningEfforts: [] }]
      else if (path.endsWith('/codex/status')) value = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/claude/status')) value = { available: true }
      else if (path.endsWith('/deepseek/status') || path.endsWith('/antigravity/status')) value = { available: false, models: [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) value = { requests: [] }
      else if (path.endsWith('/pins')) value = { thread_ids: [] }
      else if (path.endsWith('/mcp/approvals')) value = { approvals: [] }
      else if (path.endsWith('/workspace/tree')) value = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) value = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json: value })
    })
    await page.goto(base)
    const openSidebar = async () => {
      const button = page.getByRole('button', { name: '打开对话列表', exact: true })
      if (width < 700) await button.click()
    }
    await openSidebar()
    await page.locator('.agent-direct-sidebar').getByRole('button', { name: '新建 Agent 单聊' }).click().catch(async error => {
      console.error(JSON.stringify({ errors, body: (await page.locator('body').innerText()).slice(0, 12000) }))
      await page.screenshot({ path: join(artifacts, 'failure-' + width + '.png') });throw error
    })
    await page.locator('.agent-direct-workspace').getByRole('button', { name: '开始对话' }).click()
    if (width === 1440) await page.locator('.agent-direct-error').getByRole('button', { name: '重试', exact: true }).click()
    const input = page.getByRole('textbox', { name: '消息', exact: true })
    await input.waitFor()
    await input.fill('检查容器状态')
    await page.locator('.agent-direct-send').click()
    await page.getByText('已读取', { exact: false }).filter({ has: page.locator('strong') }).first().waitFor()
    assert.equal(chats.size, 1);assert.equal(groupWrites, 0)
    const downloaded = page.waitForEvent('download')
    await page.locator('.agent-direct-artifact').first().click()
    const file = await downloaded
    assert.equal(file.suggestedFilename(), 'container.log')
    assert.equal(await readFile(await file.path(), 'utf8'), 'container ready\n')
    await input.fill('继续检查它')
    await input.press('Enter')
    await page.getByText('已根据同一单聊继续检查，容器仍然健康。').waitFor()
    assert.equal(chats.size, 1)
    await page.reload()
    await page.getByText('已根据同一单聊继续检查，容器仍然健康。').waitFor()
    const before = tasks.size
    loseReceipt = true
    await input.fill('丢失回执检查')
    await input.press('Enter')
    await page.locator('.agent-direct-error').waitFor()
    await page.reload()
    await input.waitFor()
    await page.waitForFunction(() => document.querySelector('#agent-direct-message')?.value === '')
    assert.equal(tasks.size, before + 1)
    await input.fill('持续读取任务')
    await input.press('Enter')
    await page.getByRole('button', { name: '停止', exact: true }).waitFor()
    await page.getByRole('button', { name: '停止', exact: true }).click()
    await page.getByRole('status').filter({ hasText: '已停止' }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.screenshot({ path: join(artifacts, 'single-chat-' + width + '.png') })
    await page.getByRole('button', { name: '返回原对话' }).click()
    assert.equal(await page.locator('.agent-direct-workspace').count(), 0)
    await openSidebar()
    await page.locator('.sidebar-new-button').click()
    await page.locator('#sidebar-new-chat-engine-options').getByRole('button', { name: '新建 Agent 单聊' }).waitFor()
    assert.deepEqual(errors, [])
    checks.push({ width, singleChat: true, persistentHistory: true, lostReceiptNoReplay: true, stop: true, noGroupCreated: groupWrites === 0,
      nativeEntryRetained: true, artifactDownload: true, creationRetry: width === 1440, consoleErrors: errors, taskCount: tasks.size, submissions: sent.length })
    await context.close()
  }
  await writeFile(join(artifacts, 'checks.json'), JSON.stringify(checks, null, 2))
  console.log(JSON.stringify({ passed: checks.length, checks, artifacts }, null, 2))
} finally {
  await browser?.close()
  await vite.close()
  await rm(folder, { recursive: true, force: true })
}
