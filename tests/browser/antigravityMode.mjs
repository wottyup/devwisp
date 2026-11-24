import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-antigravity-browser-'))
const nativeModel = { id: 'gemini-test', model: 'gemini-test', displayName: 'Native Gemini', supportedReasoningEfforts: [{ reasoningEffort: 'high', description: 'High' }], inputModalities: ['text', 'image'] }
const status = { installed: true, available: true, authenticated: false, version: '1.5.16', models: [], loginCommand: 'agy acp --login', error: 'Antigravity 尚未登录' }
const errors = []
let browser, server
try {
  await cp(join(repo, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(repo, 'public'), join(qa, 'public'), { recursive: true })
  await cp(new URL('./groupParityApp.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.setDefaultTimeout(15000)
    page.on('pageerror', (error) => { errors.push(error.message); console.log('Page error:', error.stack) })
    let loggedIn = false, cpuError = false, failQuota = false, refreshed = false
    const quotaRequests = []
    const quotaData = () => ({ status: failQuota ? "error" : "ok", source: "official-api", plan: "Google AI Pro", updatedAt: 1795516800000, checkedAt: Date.now(), stale: failQuota, error: failQuota ? "额度查询超时，请稍后重试。" : null, groups: [{ id: "gemini", name: "Gemini Models", buckets: [{ id: "gemini-weekly", name: "Weekly", window: "weekly", remainingPercent: refreshed ? 20 : 75, usedPercent: refreshed ? 80 : 25, resetAt: "2026-12-01T08:05:57Z" }, { id: "gemini-5h", name: "5 hours", window: "5h", remainingPercent: 0, usedPercent: 100, resetAt: null }, { id: "new-group-window", name: "Future bucket", window: "future", remainingPercent: null, usedPercent: null, resetAt: null }] }] })
    const inputs = [], created = []
    await page.addInitScript(() => { window.qaTasks = []; localStorage.setItem('devwisp.settings-active-section.v1', 'antigravity-config') })
    await page.routeWebSocket('**', (socket) => {
      socket.onMessage((message) => {
        const data = JSON.parse(String(message))
        if (data.type === 'terminal.connect') socket.send(JSON.stringify({ type: 'ready', shell: '/bin/bash', cwd: '/qa', persistent: false, handoffAvailable: false }))
        if (data.type === 'input') inputs.push(data.data)
        if (data.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
      })
    })
    await page.route('**/api/**', async (route) => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      let response = {}
      if (path.includes('/antigravity/quota')) { quotaRequests.push({ path, method: request.method() }); response = quotaData() }
      else if (path.includes('/antigravity/')) response = cpuError ? { ...status, available: false, error: '当前虚拟 CPU 缺少 pclmul 指令' }
        : { ...status, authenticated: loggedIn, models: loggedIn ? [nativeModel] : [], error: loggedIn ? null : status.error }
      else if (path.endsWith('/threads') && request.method() === 'POST') {
        const payload = request.postDataJSON(); created.push(payload)
        response = { id: 'antigravity:00000000-0000-0000-0000-000000000001', engine: payload.engine, cwd: '/qa', status: { type: 'idle' } }
      } else if (path.endsWith('/threads') || path.endsWith('/models')) response = []
      else if (path.endsWith('/translated-inputs')) response = { messages: [] }
      else if (path.includes('/queue/')) response = { queue: [] }
      else if (/\/threads\/antigravity:/.test(path)) response = { id: 'antigravity:00000000-0000-0000-0000-000000000001', engine: 'antigravity', cwd: '/qa', status: { type: 'idle' }, turns: [] }
      else if (path.endsWith('/claude/status')) response = { available: true }
      else if (path.endsWith('/deepseek/status')) response = { available: true, hasApiKey: true, model: 'deepseek-test', models: [{ model: 'deepseek-test' }] }
      else if (path.endsWith('/codex/status')) response = { available: true, connected: true, workspace: '/qa' }
      else if (path.endsWith('/mcp/approvals')) response = { approvals: [] }
      else if (path.endsWith('/translation/config')) response = { providers: {} }
      else if (path.endsWith('/pins')) response = { thread_ids: [] }
      else if (path.endsWith('/workspace/tree')) response = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) response = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json: response })
    })
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    await page.getByRole('group', { name: '聊天模式', exact: true }).waitFor()
    assert.equal(await page.getByRole('group', { name: '聊天模式', exact: true }).getByRole('button').count(), 4)
    if (width < 768) await page.getByRole('button', { name: '打开对话列表', exact: true }).click()
    await page.getByRole('link', { name: '设置', exact: true }).click()
    await page.locator('.theme-settings-panel__nav').getByRole('button', { name: 'Antigravity', exact: true }).click()
    const settings = page.locator('#settings-section-antigravity-config')
    await settings.getByText('尚未登录', { exact: true }).waitFor()
    await settings.getByRole('button', { name: '打开登录终端', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.terminal-dialog') !== null)
    await page.waitForTimeout(300)
    assert.deepEqual(inputs, ['agy acp --login\r'])
    await page.getByRole('dialog', { name: '本机终端', exact: true }).getByRole('button', { name: '关闭本机终端', exact: true }).click()
    await settings.getByRole('button', { name: '显示登录终端', exact: true }).click()
    await page.waitForTimeout(200)
    assert.deepEqual(inputs, ['agy acp --login\r'], 'showing the live terminal must not send another login command')
    await page.getByRole('dialog', { name: '本机终端', exact: true }).getByRole('button', { name: '关闭本机终端', exact: true }).click()
    loggedIn = true
    await settings.getByRole('button', { name: '检查连接', exact: true }).click()
    await settings.getByText('已登录', { exact: true }).waitFor()
    assert.match(await settings.innerText(), /Native Gemini/)
    assert.equal(quotaRequests.length, 0, 'login checks do not query quota')
    await settings.getByRole('button', { name: '查看额度', exact: true }).click()
    const quota = settings.getByRole('region', { name: '账户额度', exact: true })
    await quota.getByText('剩余 75%', { exact: true }).waitFor()
    assert.equal(await quota.getByText('剩余 0%', { exact: true }).count(), 1)
    assert.equal(await quota.getByText('剩余 —', { exact: true }).count(), 1)
    assert.equal(await quota.getByRole('progressbar').count(), 2)
    assert.match(await quota.innerText(), /Google AI Pro/)
    assert.match(await quota.innerText(), /重置时间未提供/)
    assert(await quota.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), 'quota does not overflow at this viewport')
    refreshed = true
    await quota.getByRole('button', { name: '刷新额度', exact: true }).click()
    await quota.getByText('剩余 20%', { exact: true }).waitFor()
    assert.equal(quotaRequests.at(-1).method, 'POST')
    if (process.env.DEVWISP_QA_OUTPUT) {
      await mkdir(process.env.DEVWISP_QA_OUTPUT, { recursive: true })
      await quota.scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(process.env.DEVWISP_QA_OUTPUT, `quota-${width}.png`) })
    }
    failQuota = true
    await quota.getByRole('button', { name: '刷新额度', exact: true }).click()
    await quota.getByRole('alert').waitFor()
    await quota.getByText('当前显示上次成功查询的额度，尚未刷新。', { exact: true }).waitFor()
    assert.equal(await quota.getByText('剩余 20%', { exact: true }).count(), 1)
    await settings.getByRole('button', { name: '收起额度', exact: true }).click()
    assert.equal(await settings.getByRole('region', { name: '账户额度', exact: true }).count(), 0)
    await page.getByRole('button', { name: '返回对话', exact: true }).click()
    await page.getByRole('button', { name: '切换到 Antigravity 聊天', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.remote-chat--antigravity') !== null)
    assert.equal(created.at(-1)?.engine, 'antigravity')
    if (width < 768) await page.getByRole('button', { name: '打开对话设置', exact: true }).click()
    await page.getByRole('button', { name: /^模型，当前值：/ }).click()
    await page.getByRole('listbox', { name: '模型', exact: true }).getByText('Native Gemini', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    if (width < 768) await page.getByRole('button', { name: '打开对话列表', exact: true }).click()
    await page.getByRole('link', { name: '设置', exact: true }).click()
    cpuError = true
    await settings.getByRole('button', { name: '检查连接', exact: true }).click()
    await settings.getByText('无法启动', { exact: true }).waitFor()
    assert.equal(await settings.getByRole('button', { name: '打开登录终端', exact: true }).isDisabled(), true)
    console.log(`Antigravity mode and login UI passed at ${width}px`)
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
