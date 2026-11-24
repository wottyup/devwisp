import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-sidebar-browser-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const scenarios = [], errors = [], writes = [], opened = []
const at = new Date().toISOString()
const historyName = (name) => `你是协同群聊成员 ${name}。群内成员：Codex 1, Claude 3, DeepSeek 2。`
const group = { id: 'alpha', kind: 'group', title: '开发群', goal: 'Implement', cwd: '/qa', status: 'paused',
  phase: 'discussion', round: 1, maxRounds: 1, createdAt: at, updatedAt: at, run: null, events: [],
  members: { main: { name: 'Codex 1', engine: 'codex', model: '', threadId: 'owned-main' } },
  workerMembers: Object.fromEntries(Array.from({ length: 15 }, (_, index) => ['job-' + index,
    { name: 'Worker ' + index, engine: index % 2 ? 'deepseek-harness' : 'codex', model: '', threadId: 'owned-' + index }])) }
const threads = [
  { id: 'ordinary', engine: 'codex', name: '我的日常聊天', updatedAt: at },
  ...[...Object.values(group.members), ...Object.values(group.workerMembers)].map((member) =>
    ({ id: member.threadId, engine: member.engine, name: historyName(member.name), updatedAt: at })),
  ...['Codex 2', 'Claude 3', 'DeepSeek 2'].map((name, index) =>
    ({ id: ['', 'claude:', 'deepseek:'][index] + 'history-' + index, engine: ['codex', 'claude-code', 'deepseek-harness'][index], name: historyName(name), updatedAt: at })),
  { id: 'pinned-history', engine: 'claude-code', name: historyName('Claude 4'), updatedAt: at },
  { id: 'running-history', engine: 'codex', name: historyName('Codex 5'), updatedAt: at, status: { type: 'active' } },
]
let browser, server
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await cp(new URL('./groupParityApp.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { include: ['react', 'react-dom/client', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => errors.push(error.stack || error.message))
    await page.addInitScript((task) => { window.qaTasks = [task] }, group)
    await page.routeWebSocket('**', () => {})
    await page.route('**/api/**', async (route) => {
      const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
      if (request.method() !== 'GET') writes.push({ path, method: request.method() })
      let response = {}
      if (path.endsWith('/threads')) response = threads
      else if (path.endsWith('/models')) response = []
      else if (path.endsWith('/translated-inputs')) response = { messages: [] }
      else if (path.endsWith('/pins')) response = { thread_ids: ['pinned-history'] }
      else if (path.includes('/collaboration/tasks/')) response = group
      else if (/\/threads\/[^/]+$/.test(path)) {
        const id = path.split('/threads/')[1]; opened.push(id)
        response = { ...threads.find((thread) => thread.id === id), cwd: '/qa', turns: [] }
      } else if (path.includes('/queue/')) response = { queue: [] }
      else if (path.endsWith('/codex/status')) response = { workspace: '/qa', connected: true, ready: true, approvalPolicy: 'on-request' }
      else if (path.endsWith('/workspace/tree')) response = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) response = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      else if (path.endsWith('/claude/status')) response = { available: true }
      return route.fulfill({ json: response })
    })
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    const sidebar = page.locator('.remote-sidebar'), rows = sidebar.locator('.thread-row')
    await rows.filter({ hasText: '开发群' }).waitFor({ state: 'attached' })
    if (width < 768) await page.getByRole('button', { name: '打开对话列表', exact: true }).click()
    const historyToggle = sidebar.getByRole('button', { name: /群聊成员记录/ })
    await historyToggle.waitFor()
    assert.equal(await historyToggle.getAttribute('aria-expanded'), 'false')
    assert.match(await historyToggle.innerText(), /3/)
    assert.equal(await rows.count(), 4)
    assert.equal(await rows.filter({ hasText: 'Worker' }).count(), 0)
    scenarios.push(width + ': 15 workers and the main member share one group entry; old histories start folded')
    await historyToggle.click()
    assert.equal(await rows.count(), 7)
    await historyToggle.click()
    assert.equal(await rows.count(), 4)
    scenarios.push(width + ': history expands and collapses; pinned and running native chats remain visible')
    await sidebar.getByRole('button', { name: '选择', exact: true }).click()
    await sidebar.getByRole('button', { name: '全选', exact: true }).click()
    assert.match(await sidebar.locator('.sidebar-selection-bar__summary').innerText(), /已选 3 个聊天/)
    await sidebar.getByRole('button', { name: '取消', exact: true }).click()
    scenarios.push(width + ': bulk selection only includes visible native rows')
    const search = sidebar.getByRole('textbox', { name: '搜索聊天记录' })
    await search.fill('成员 Claude 3。')
    await rows.filter({ hasText: 'Claude 3。群内成员' }).waitFor()
    assert.equal(await historyToggle.getAttribute('aria-expanded'), 'true')
    assert.equal(await rows.count(), 1)
    await search.fill('')
    assert.equal(await rows.count(), 4)
    scenarios.push(width + ': search reveals matching old histories and clearing it restores the fold')
    await page.screenshot({ path: join(reportDir, width + '-sidebar.png') })
    await historyToggle.click()
    await rows.filter({ hasText: 'Claude 3。群内成员' }).click()
    await page.waitForFunction(() => document.querySelector('.thread-row[aria-current="page"]')?.textContent.includes('Claude 3。群内成员'))
    assert(opened.includes('claude:history-1'))
    scenarios.push(width + ': opening history keeps its native ID and does not start a model turn')
    await page.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(writes, [])
  await writeFile(join(reportDir, 'browser-report.json'), JSON.stringify({ passed: true, scenarios, errors, writes }, null, 2))
  console.log(JSON.stringify({ passed: true, scenarios: scenarios.length, reportDir }))
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
