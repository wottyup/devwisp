import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-sidebar-multiselect-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const scenarios = [], errors = []
const at = new Date().toISOString()
const group = { id: 'group', kind: 'group', title: '保留的群聊', goal: '', cwd: '/qa', status: 'paused',
  phase: 'discussion', round: 1, maxRounds: 1, createdAt: at, updatedAt: at, run: null, events: [], members: {} }
const initialThreads = [
  { id: 'codex-a', engine: 'codex', name: 'Codex 聊天', updatedAt: at },
  { id: 'claude:a', engine: 'claude-code', name: 'Claude 聊天', updatedAt: at },
  { id: 'deepseek:a', engine: 'deepseek-harness', name: 'DeepSeek 聊天', updatedAt: at },
  { id: 'retry-b', engine: 'codex', name: '保留及重试聊天', updatedAt: at },
  { id: 'partial-c', engine: 'codex', name: '部分删除成功聊天', updatedAt: at },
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
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 850 } })
    const page = await context.newPage()
    let threads = [...initialThreads], failDelete = false
    const writes = [], deletes = [], opened = []
    page.setDefaultTimeout(15000)
    page.on('pageerror', (error) => errors.push(error.stack || error.message))
    await page.addInitScript((task) => { window.qaTasks = [task] }, group)
    await page.routeWebSocket('**', () => {})
    await page.route('**/api/**', async (route) => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (request.method() !== 'GET') writes.push({ path, method: request.method() })
      let response = {}
      if (request.method() === 'DELETE' && /\/threads\/[^/]+$/.test(path)) {
        const id = path.split('/threads/')[1]
        deletes.push(id)
        if (failDelete && id === 'retry-b') return route.fulfill({ status: 409, json: { detail: 'Mock: busy conversation' } })
        threads = threads.filter((thread) => thread.id !== id)
        response = { thread_ids: [] }
      } else if (path.endsWith('/threads')) response = threads
      else if (path.endsWith('/models')) response = []
      else if (path.endsWith('/translated-inputs')) response = { messages: [] }
      else if (path.endsWith('/pins')) response = { thread_ids: [] }
      else if (path.includes('/collaboration/tasks/')) response = group
      else if (/\/threads\/[^/]+$/.test(path)) {
        const id = path.split('/threads/')[1]
        opened.push(id)
        response = { ...threads.find((thread) => thread.id === id), cwd: '/qa', turns: [] }
      } else if (path.includes('/queue/')) response = { queue: [] }
      else if (path.endsWith('/codex/status')) response = { workspace: '/qa', connected: true, ready: true, approvalPolicy: 'on-request' }
      else if (path.endsWith('/workspace/tree')) response = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) response = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      else if (path.endsWith('/claude/status')) response = { available: true }
      return route.fulfill({ json: response })
    })
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    const sidebar = page.locator('.remote-sidebar'), row = (name) => sidebar.locator('.thread-row').filter({ hasText: name })
    const select = sidebar.getByRole('button', { name: '选择', exact: true })
    const summary = sidebar.locator('.sidebar-selection-bar__summary')
    const dialog = page.getByRole('dialog', { name: '批量删除聊天', exact: true })
    const selected = async (count) => {
      await page.waitForFunction((expected) => document.querySelector('.sidebar-selection-bar__summary')?.textContent.includes(`已选 ${expected} 个聊天`), count)
      assert.match(await summary.innerText(), new RegExp(`已选 ${count} 个聊天`))
    }
    await row('Codex 聊天').waitFor({ state: 'attached' })
    if (width < 768) await page.getByRole('button', { name: '打开对话列表', exact: true }).click()
    if (width >= 768) {
      await Promise.all([
        page.waitForResponse((response) => response.url().endsWith('/threads/codex-a') && response.request().method() === 'GET'),
        row('Codex 聊天').click(),
      ])
      await page.waitForFunction(() => document.querySelector('.thread-row[aria-current="page"]')?.textContent.includes('Codex 聊天'))
      const openCount = opened.length
      await row('Claude 聊天').click({ modifiers: ['Control'] })
      await selected(1)
      assert.equal(await row('Codex 聊天').getAttribute('aria-pressed'), 'false')
      await row('DeepSeek 聊天').click({ modifiers: ['Control'] })
      await selected(2)
      await row('保留及重试聊天').click({ modifiers: ['Meta'] })
      await selected(3)
      await row('保留及重试聊天').click({ modifiers: ['Meta'] })
      await selected(2)
      await row('Codex 聊天').click()
      await selected(3)
      assert.equal(opened.length, openCount)
      assert.equal(await row('保留的群聊').isDisabled(), true)
      scenarios.push('Ctrl/Command clicks toggle native chats across engines without navigating or selecting the open chat implicitly')

      const search = sidebar.getByRole('textbox', { name: '搜索聊天记录' })
      await search.fill('测试搜索')
      await search.press('ControlOrMeta+A')
      await search.press('Delete')
      assert.equal(await search.inputValue(), '')
      assert.equal(await dialog.count(), 0)
      const composer = page.locator('textarea[data-chat-composer]:visible').first()
      await composer.fill('保留草稿')
      await composer.press('ControlOrMeta+A')
      await composer.press('Delete')
      assert.equal(await composer.inputValue(), '')
      assert.equal(await dialog.count(), 0)
      await row('Codex 聊天').focus()
      await page.keyboard.press('Shift+Delete')
      assert.equal(await dialog.count(), 0)
      await row('Codex 聊天').dispatchEvent('keydown', { key: 'Delete', code: 'Delete', isComposing: true, bubbles: true })
      assert.equal(await dialog.count(), 0)
      scenarios.push('Delete edits search/composer text normally; modified Delete and IME events cannot delete chats')

      await row('Codex 聊天').press('Delete')
      await dialog.waitFor()
      assert.match(await dialog.innerText(), /删除选中的 3 个聊天/)
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      assert.deepEqual(deletes, [])
      await selected(3)
      await row('Codex 聊天').press('Escape')
      await select.waitFor()
      assert.equal(await sidebar.locator('.sidebar-selection-bar').count(), 0)
      assert.deepEqual(writes, [])
      scenarios.push('Delete opens confirmation; cancelling preserves chats and Escape exits selection without sending writes or interrupts')
    }

    await select.click()
    await sidebar.getByRole('button', { name: '全选', exact: true }).click()
    await selected(5)
    await sidebar.getByRole('button', { name: '清空', exact: true }).click()
    await selected(0)
    await row('Codex 聊天').click()
    await row('Claude 聊天').click()
    await row('DeepSeek 聊天').click()
    await selected(3)
    await sidebar.locator('.sidebar-selection-bar__delete').click()
    await dialog.waitFor()
    await dialog.getByRole('button', { name: '确认删除', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(deletes, ['codex-a', 'claude:a', 'deepseek:a'])
    assert.equal(await sidebar.locator('.thread-row').count(), 3)
    assert.equal(await row('保留及重试聊天').count(), 1)
    assert.equal(await row('保留的群聊').count(), 1)
    scenarios.push(width + ': manual selection, select-all and clear still work; confirmation deletes only selected chats across all engines')

    failDelete = true
    if (width >= 768) await row('保留及重试聊天').click({ modifiers: ['Control'] })
    else { await select.click(); await row('保留及重试聊天').click() }
    await row('部分删除成功聊天').click()
    await selected(2)
    await sidebar.locator('.sidebar-selection-bar__delete').click()
    await dialog.getByRole('button', { name: '确认删除', exact: true }).click()
    await dialog.getByRole('button', { name: '重试删除', exact: true }).waitFor()
    await selected(1)
    assert.equal(await row('保留及重试聊天').getAttribute('aria-pressed'), 'true')
    assert.equal(await row('部分删除成功聊天').count(), 0)
    failDelete = false
    await dialog.getByRole('button', { name: '重试删除', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(deletes, ['codex-a', 'claude:a', 'deepseek:a', 'retry-b', 'partial-c', 'retry-b'])
    assert.equal(await sidebar.locator('.thread-row').count(), 1)
    assert(writes.every((request) => request.method === 'DELETE' && request.path.includes('/threads/')))
    scenarios.push(width + ': partial deletion retains only failed chats for retry; groups survive all native chat deletions')
    await page.screenshot({ path: join(reportDir, width + '-sidebar.png') })
    await context.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(reportDir, 'browser-report.json'), JSON.stringify({ passed: true, scenarios, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, scenarios: scenarios.length, reportDir }))
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
