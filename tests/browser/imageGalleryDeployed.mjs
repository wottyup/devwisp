import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const dist = resolve(process.env.DEVWISP_BROWSER_DIST_ROOT || join(repo, 'dist'))
const reportDir = resolve(process.env.DEVWISP_BROWSER_REPORT_DIR || join(repo, 'artifacts/image-gallery-keyboard-20261201'))
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' }
const server = createServer(async (request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
  const path = pathname === '/' ? '/index.html' : pathname
  if (path.includes('..')) { response.writeHead(400); response.end(); return }
  for (const base of [dist, join(repo, 'dist')]) {
    try { const bytes = await readFile(join(base, path)); response.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); response.end(bytes); return } catch {}
  }
  response.writeHead(404); response.end()
})
let browser, activePage
const errors = [], results = []
try {
  await mkdir(reportDir, { recursive: true })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = process.env.DEVWISP_BROWSER_URL || `http://127.0.0.1:${server.address().port}/`
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 700, isMobile: width < 700 })
    activePage = page
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.message))
    const sources = await page.evaluate(() => ['#ef4444', '#22c55e', '#3b82f6'].map(color => {
      const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 240
      const context = canvas.getContext('2d'); context.fillStyle = color; context.fillRect(0, 0, 400, 240)
      return canvas.toDataURL('image/png')
    }))
    const images = sources.map((url, index) => ({ type: 'image', name: `image-${index}.png`, image_url: url }))
    const attachments = sources.map((url, index) => ({ name: `image-${index}.png`, mediaType: 'image/png', data: url.split(',')[1] }))
    const threads = [
      { id: 'qa-gallery-codex', engine: 'codex', name: 'Gallery Codex' },
      { id: 'claude:qa-gallery', engine: 'claude-code', name: 'Gallery Claude' },
      { id: 'deepseek:qa-gallery', engine: 'deepseek-harness', name: 'Gallery DeepSeek' },
      { id: 'antigravity:qa-gallery', engine: 'antigravity', name: 'Gallery Antigravity' },
    ].map(thread => ({ ...thread, cwd: '/qa', status: { type: 'idle' }, turns: [{ id: 'turn-' + thread.id, status: 'completed', items: [
      { id: 'user-' + thread.id, type: 'userMessage', content: [{ type: 'text', text: 'Gallery images' }, ...images] },
      { id: 'reply-' + thread.id, type: 'agentMessage', text: 'Gallery reply with **formatting**.' },
    ] }] }))
    const writes = []
    await page.addInitScript(({ threads, width }) => {
      localStorage.setItem('devwisp-token', 'qa-gallery')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      const slots = width > 700 ? [0, 1] : [0]
      const layout = { openPaneIndexes: slots, selectedPaneIndex: 0, threadIdsByPane: Object.fromEntries(slots.map(slot => [slot, threads[slot].id])),
        enginesByPane: Object.fromEntries(slots.map(slot => [slot, threads[slot].engine])), panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: 'chat:0' }
      for (const storage of [sessionStorage, localStorage]) storage.setItem('devwisp.pane-layout', JSON.stringify(layout))
    }, { threads, width })
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      const message = JSON.parse(String(raw))
      if (message.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
    }))
    await page.route('**/api/**', route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (request.method() !== 'GET') writes.push(path)
      if (path === '/api/v1/workbench/context') return route.fulfill({ status: 404, json: { detail: 'Legacy fixture backend' } })
      let body = {}
      if (path.endsWith('/threads')) body = threads
      else if (/\/threads\/[^/]+$/.test(path)) body = threads.find(thread => path.endsWith('/' + thread.id)) ?? {}
      else if (path.endsWith('/models')) body = []
      else if (path.endsWith('/codex/status')) body = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/claude/status')) body = { available: true }
      else if (path.endsWith('/deepseek/status')) body = { available: true, hasApiKey: true, model: 'fixture', models: [] }
      else if (path.endsWith('/antigravity/status')) body = { available: true, authenticated: true, models: [] }
      else if (path.endsWith('/pins')) body = { thread_ids: [] }
      else if (path.endsWith('/translated-inputs')) body = { messages: [] }
      else if (path.includes('/queue/')) body = { queue: [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) body = { requests: [] }
      else if (path.endsWith('/mcp/approvals')) body = { approvals: [] }
      else if (path.endsWith('/workspace/tree')) body = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) body = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json: body })
    })
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' })
    const dialog = page.locator('.image-preview-drawer[role="dialog"]:not([data-closed])')
    const verify = async () => {
      await page.waitForFunction(() => {
        const panel = document.querySelector('.image-preview-drawer:not([data-closed])')?.getBoundingClientRect()
        return panel && Math.abs(panel.x + panel.width / 2 - innerWidth / 2) < 1 && Math.abs(panel.y + panel.height / 2 - innerHeight / 2) < 1 && Math.abs(panel.height - Math.min(innerHeight * .84, 840)) < 1
      })
      assert(await dialog.getByRole('button', { name: '关闭图片预览' }).evaluate(element => {
        const bounds = element.getBoundingClientRect()
        return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))
      }), 'close control remains reachable outside message containment')
      await dialog.getByRole('button', { name: '铺满窗口' }).click()
      await page.waitForFunction(() => {
        const panel = document.querySelector('.image-preview-drawer:not([data-closed])')?.getBoundingClientRect()
        return panel && Math.abs(panel.x - 8) < 1 && Math.abs(panel.width - (innerWidth - 16)) < 1 && Math.abs(panel.y - 8) < 1 && Math.abs(panel.height - (innerHeight - 16)) < 1
      })
      await dialog.getByRole('button', { name: '还原浮窗' }).click()
      await page.waitForFunction(() => {
        const panel = document.querySelector('.image-preview-drawer:not([data-closed])')?.getBoundingClientRect()
        return panel && Math.abs(panel.x + panel.width / 2 - innerWidth / 2) < 1 && Math.abs(panel.y + panel.height / 2 - innerHeight / 2) < 1 && Math.abs(panel.height - Math.min(innerHeight * .84, 840)) < 1
      })
      assert.equal(await dialog.locator('[role="status"]').innerText(), '2 / 3')
      assert.equal(await dialog.locator('.image-preview-drawer__body img').getAttribute('src'), sources[1])
      await page.keyboard.press('ArrowRight')
      await page.waitForFunction(() => document.querySelector('.image-preview-drawer:not([data-closed]) [role="status"]')?.textContent === '3 / 3')
      assert.equal(await dialog.locator('.image-preview-drawer__body img').getAttribute('src'), sources[2])
      await page.keyboard.press('ArrowRight'); assert.equal(await dialog.locator('[role="status"]').innerText(), '3 / 3')
      await page.keyboard.press('ArrowLeft'); assert.equal(await dialog.locator('[role="status"]').innerText(), '2 / 3')
      await page.keyboard.press('Control+ArrowRight'); assert.equal(await dialog.locator('[role="status"]').innerText(), '2 / 3')
      await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' })
    }
    // The real application renders history in concurrent panes using the actual deployed modules.
    for (const index of width > 700 ? [0, 1] : [0]) {
      const pane = page.locator(`[data-pane-index="${index}"]`)
      await pane.locator('.chat-message--user .image-preview-button').nth(1).click()
      const selected = await page.evaluate(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')).selectedPaneIndex)
      await verify()
      assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')).selectedPaneIndex), selected)
      results.push({ width, engine: threads[index].engine, nativeHistory: true, arrowNavigation: true, noPaneSwitch: true })
    }
    // Pick the remaining engines from the existing sidebar, without sending messages.
    for (const index of [2, 3]) {
      if (width < 700) await page.getByRole('button', { name: '打开对话列表', exact: true }).first().click()
      await page.locator('.thread-row').filter({ hasText: threads[index].name }).click()
      const pane = page.locator('.conversation-pane--selected')
      await pane.locator('.chat-message--user .image-preview-button').nth(1).click()
      await verify()
      results.push({ width, engine: threads[index].engine, nativeHistory: true, arrowNavigation: true })
    }
    assert.deepEqual(writes, [], 'Viewing images never modifies messages, approvals or server state')
    assert.deepEqual(errors, [])
    await page.screenshot({ path: join(reportDir, `deployed-${width}.png`) })
    await page.close()
  }
  await writeFile(join(reportDir, 'deployed-browser.json'), JSON.stringify({ results, errors, dist, realBackendMutations: false }, null, 2))
  console.log(JSON.stringify({ passed: results.length, dist }))
} catch (error) { console.error(JSON.stringify({ pageErrors: errors, page: await activePage?.locator("body").innerText().catch(() => ""), images: await activePage?.locator(".image-preview-button").count() })); throw error } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
