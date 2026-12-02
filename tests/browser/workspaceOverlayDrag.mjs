import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const source = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-overlay-drag-'))
const report = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const baseline = process.env.DEVWISP_BROWSER_EXPECT_BASELINE === '1'
const streaming = process.env.DEVWISP_BROWSER_DRAG_STREAMING !== '0'
const errors = [], results = [], lifecycle = []
const entries = Array.from({ length: 400 }, (_, i) => ({ name: `source-file-${i}.ts`, path: `source-file-${i}.ts`, kind: 'file', size: 1234 }))
const geometryKey = 'devwisp:chat-overlay-layout:workspace-explorer'
let browser, server, emitChunk, completeReply, latestChunk = ''

async function endTrace(session) {
  const complete = new Promise((resolve) => session.once('Tracing.tracingComplete', resolve))
  await session.send('Tracing.end')
  const { stream } = await complete
  let content = ''
  for (;;) {
    const chunk = await session.send('IO.read', { handle: stream })
    content += chunk.data
    if (chunk.eof) break
  }
  await session.send('IO.close', { handle: stream })
  return JSON.parse(content)
}

try {
  await mkdir(report, { recursive: true })
  await cp(join(source, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(source, 'public'), join(qa, 'public'), { recursive: true })
  let fixture = (await readFile(new URL('./groupParityApp.fixture.tsx', import.meta.url), 'utf8'))
    .replace('const [group, setGroup]', 'window.qaSetTheme = (theme) => setTheme((current) => ({ ...current, theme, customModuleTransparency: 45 })); const [group, setGroup]')
  if (!baseline) fixture += '\nimport { isOverlayInteracting, subscribeToOverlayInteraction } from "./src/lib/overlayInteraction"\nwindow.qaOverlayInteracting = isOverlayInteracting\nwindow.qaGestures = []\nsubscribeToOverlayInteraction(() => window.qaGestures.push({ active: isOverlayInteracting(), stack: new Error().stack }))\n'
  await writeFile(join(qa, 'app.tsx'), fixture)
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error.stack) })
  await page.addInitScript((key) => {
    window.qaTasks = []
    localStorage.setItem('devwisp.workspace-explorer-presentation.v1', 'floating')
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 1, rect: { x: 160, y: 100, width: 760, height: 650 }, maximized: false }))
  }, geometryKey)
  const sockets = new Set(), threadId = 'drag-workload'
  const paragraph = '这是一段用于拖动性能验证的回复，包含 **重点说明**、`src/example.ts` 和普通文本。\n\n'
  const history = { id: threadId, engine: 'codex', name: '拖动性能测试对话', cwd: '/qa', status: { type: 'idle' }, turns: Array.from({ length: 30 }, (_, i) => ({
    id: `history-${i}`, status: 'completed', items: [
      { id: `user-${i}`, type: 'userMessage', content: [{ type: 'text', text: `检查代码 ${i}` }] },
      { id: `assistant-${i}`, type: 'agentMessage', text: paragraph.repeat(15) },
    ],
  })) }
  await page.routeWebSocket('**', (socket) => socket.onMessage((raw) => {
    if (JSON.parse(String(raw)).type === 'codex.client.hello') {
      sockets.add(socket)
      socket.onClose(() => sockets.delete(socket))
      socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }
  }))
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    let json = {}
    if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries, nextOffset: null, truncated: false }
    else if (path.endsWith('/threads')) json = streaming ? [history] : []
    else if (path.endsWith('/translated-inputs')) json = { messages: [] }
    else if (path.includes('/queue')) json = { queue: [] }
    else if (path.includes(`/threads/${threadId}`)) json = history
    else if (path.endsWith('/models')) json = []
    else if (path.endsWith('/codex/status')) json = { available: true, connected: true, workspace: '/qa' }
    else if (path.endsWith('/pins')) json = { thread_ids: [] }
    else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
    else if (path.endsWith('/translation/config')) json = { providers: {} }
    else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
    return route.fulfill({ json })
  })
  await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
  const panel = page.getByRole('dialog', { name: '文件浏览器', exact: true })
  const explorer = page.locator('#workspace-explorer-panel')
  await explorer.getByRole('button', { name: 'source-file-0.ts', exact: true }).waitFor()
  if (streaming) {
    await page.locator('.thread-row').filter({ hasText: '拖动性能测试对话' }).click()
    await page.locator('.chat-message--assistant').first().waitFor()
    const notify = (method, params) => {
      for (const socket of sockets) socket.send(JSON.stringify({ type: 'notification', method, params: { threadId, turnId: 'live-turn', ...params } }))
    }
    const reply = { id: 'live-reply', type: 'agentMessage', text: paragraph.repeat(150) }
    const turn = { id: 'live-turn', status: 'inProgress', items: [reply] }
    history.status.type = 'active'
    history.turns.push(turn)
    notify('turn/started', { turn })
    notify('item/started', { item: reply })
    notify('item/agentMessage/delta', { itemId: reply.id, delta: reply.text })
    completeReply = () => {
      turn.status = 'completed'
      history.status.type = 'idle'
      notify('item/completed', { item: reply })
      notify('turn/completed', { turn })
    }
    let chunk = 0
    // Drive identical deltas in both runs. A wall-clock interval would grow the
    // slow baseline's text much more and invalidate the performance comparison.
    emitChunk = () => {
      latestChunk = `增量 ${++chunk}。`
      const delta = latestChunk + paragraph
      reply.text += delta
      notify('item/agentMessage/delta', { itemId: reply.id, delta })
    }
    // Wait for the live message to mount before grabbing. On slower hosts a
    // fixed delay can still point at the last historical reply.
    await page.waitForFunction(() => [...document.querySelectorAll('.chat-message--assistant .chat-message__content')].at(-1)?.querySelectorAll('p').length >= 150)
  }
  const session = await page.context().newCDPSession(page)
  await session.send('Performance.enable')
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))

  for (const theme of (process.env.DEVWISP_BROWSER_DRAG_CHECKS_ONLY === '1' ? [] : ['warm', 'custom'])) {
    await page.evaluate((theme) => window.qaSetTheme(theme), theme)
    for (const view of ['list', 'grid']) {
      await explorer.getByRole('button', { name: view === 'list' ? '列表布局' : '网格布局', exact: true }).click()
      await page.waitForTimeout(150)
      const initial = await panel.boundingBox()
      const grip = await panel.getByRole('button', { name: '移动浮窗', exact: true }).boundingBox()
      const origin = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }
      await page.mouse.move(origin.x, origin.y)
      const startMetrics = await metrics()
      await page.mouse.down()
      if (!baseline) assert.equal(await page.evaluate(() => window.qaOverlayInteracting()), true, 'pointerdown starts an interaction')
      await page.mouse.move(origin.x + 12, origin.y + 8)
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const startedMetrics = await metrics()
      const blur = await explorer.evaluate((element) => getComputedStyle(element).backdropFilter)
      const liveReply = page.locator('.chat-message--assistant').last().locator('.chat-message__content')
      const textAtGrab = streaming ? await liveReply.innerText() : ''
      const before = await metrics()
      await session.send('Tracing.start', { categories: 'devtools.timeline,cc', transferMode: 'ReturnAsStream' })
      await page.evaluate(() => {
        window.qaFrameTimes = []
        window.qaMeasuringDrag = true
        let previous
        const frame = (now) => {
          if (!window.qaMeasuringDrag) return
          if (previous !== undefined) window.qaFrameTimes.push(now - previous)
          previous = now
          requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      })
      for (let i = 1; i <= 36; i++) {
        const dx = 12 + Math.sin(i / 36 * Math.PI * 2) * 100
        const dy = 8 + Math.sin(i / 36 * Math.PI * 4) * 45
        emitChunk?.()
        await page.mouse.move(origin.x + dx, origin.y + dy)
      }
      const after = await metrics()
      const frames = await page.evaluate(() => { window.qaMeasuringDrag = false; return window.qaFrameTimes })
      const trace = await endTrace(session)
      const phases = {}
      for (const name of ['Layout', 'UpdateLayoutTree', 'Paint', 'PrePaint', 'RasterTask']) {
        const events = trace.traceEvents.filter((event) => event.name === name && event.ph === 'X')
        phases[name] = { count: events.length, ms: Math.round(events.reduce((sum, event) => sum + (event.dur || 0), 0) / 10) / 100 }
      }
      const sorted = frames.toSorted((a, b) => a - b)
      const result = { theme, view, files: 400, streaming, cpuThrottle: 4, blurDuringDrag: blur,
        startStyleMs: Math.round((startedMetrics.RecalcStyleDuration - startMetrics.RecalcStyleDuration) * 100000) / 100,
        startLayoutMs: Math.round((startedMetrics.LayoutDuration - startMetrics.LayoutDuration) * 100000) / 100,
        layouts: after.LayoutCount - before.LayoutCount,
        styles: after.RecalcStyleCount - before.RecalcStyleCount,
        layoutMs: Math.round((after.LayoutDuration - before.LayoutDuration) * 100000) / 100,
        frameP95: sorted[Math.floor(sorted.length * .95)], phases }
      results.push(result)
      console.log(JSON.stringify(result))
      await writeFile(join(report, `${theme}-${view}-trace.json`), JSON.stringify(trace))
      if (streaming) {
        const heldText = await liveReply.innerText()
        result.replyCharacters = { atGrab: textAtGrab.length, beforeRelease: heldText.length }
        if (!baseline) assert.equal(heldText, textAtGrab, 'the painted reply stays stable during the gesture')
      }
      await page.mouse.up()
      if (streaming) await page.waitForFunction((chunk) => [...document.querySelectorAll('.chat-message--assistant')].at(-1)?.textContent.includes(chunk), latestChunk)
      const final = await panel.boundingBox()
      assert(Math.abs(final.x - initial.x - 12) < 2 && Math.abs(final.y - initial.y - 8) < 2, 'release retains the last pointer position')
      const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), geometryKey)
      assert.equal(stored.rect.width, Math.round(initial.width))
      if (!baseline) assert.equal(blur, 'none', 'the file browser must not keep live backdrop blur while dragging')
      if (theme === 'custom') assert.notEqual(await explorer.evaluate((element) => getComputedStyle(element).backdropFilter), 'none', 'custom appearance returns after release')
    }
  }
  await session.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  if (!baseline && streaming) {
    for (const [index, ending] of ['cancel', 'lost-capture', 'hide', 'dock', 'bounds', 'blur', 'unmount'].entries()) {
      await page.evaluate((theme) => window.qaSetTheme(theme), ['dark', 'light', 'pixel', 'retro', 'chinese-retro', 'warm', 'custom'][index])
      const header = panel.locator('.chat-overlay-panel__header')
      await header.evaluate((element) => element.addEventListener('pointerdown', (event) => { window.qaPointerId = event.pointerId }, { once: true }))
      const grip = await panel.getByRole('button', { name: '移动浮窗', exact: true }).boundingBox()
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
      await page.mouse.down()
      await page.mouse.move(grip.x + grip.width / 2 + 6, grip.y + grip.height / 2 + 6)
      assert.equal(await page.evaluate(() => window.qaOverlayInteracting()), true)
      emitChunk()
      if (ending === 'cancel') await header.dispatchEvent('pointercancel', { pointerId: await page.evaluate(() => window.qaPointerId), isPrimary: true, pointerType: 'mouse' })
      if (ending === 'lost-capture') {
        await header.evaluate((element) => element.releasePointerCapture(window.qaPointerId))
        await page.mouse.move(grip.x + grip.width / 2 + 7, grip.y + grip.height / 2 + 6)
      }
      if (ending === 'hide') await page.keyboard.press('Escape')
      if (ending === 'dock') await explorer.getByRole('button', { name: '固定到右侧栏', exact: true }).evaluate((element) => element.click())
      if (ending === 'bounds') await page.setViewportSize({ width: 1500, height: 950 })
      if (ending === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      if (ending === 'unmount') await page.getByRole('link', { name: '设置', exact: true }).evaluate((element) => element.click())
      await page.waitForFunction(() => !window.qaOverlayInteracting())
      await page.mouse.up()
      await page.waitForFunction((chunk) => [...document.querySelectorAll('.chat-message--assistant')].at(-1)?.textContent.includes(chunk), latestChunk)
      if (ending === 'hide') await page.getByRole('button', { name: '打开文件浮窗', exact: true }).click()
      if (ending === 'dock') await explorer.getByRole('button', { name: '在浮窗中打开文件区', exact: true }).click()
      if (ending === 'bounds') await page.setViewportSize({ width: 1600, height: 1000 })
      if (ending === 'unmount') await page.locator('.theme-settings-panel').getByRole('button', { name: '返回对话', exact: true }).click()
      await panel.waitFor()
      lifecycle.push(ending)
    }
    // A completed reply must display its final content even if the mouse is
    // still held. Completion must not end the independent window gesture.
    const grip = await panel.getByRole('button', { name: '移动浮窗', exact: true }).boundingBox()
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    emitChunk()
    completeReply()
    await page.waitForFunction((chunk) => [...document.querySelectorAll('.chat-message--assistant')].at(-1)?.textContent.includes(chunk), latestChunk)
    assert.equal(await page.evaluate(() => window.qaOverlayInteracting()), true)
    await page.mouse.up()
    await page.waitForFunction(() => !window.qaOverlayInteracting())
    lifecycle.push('reply-completed-during-drag')
    // Reload in the same theme to compare geometry independently of theme borders.
    await page.evaluate(() => window.qaSetTheme('warm'))
  }
  const saved = await panel.boundingBox()
  await page.reload()
  await panel.waitFor()
  await explorer.getByRole('button', { name: 'source-file-0.ts', exact: true }).waitFor()
  const restored = await panel.boundingBox()
  assert(Math.abs(restored.x - saved.x) < 2 && Math.abs(restored.y - saved.y) < 2)
  assert.deepEqual(errors, [])
  await writeFile(join(report, 'drag-report.json'), JSON.stringify({ passed: true, results, lifecycle, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, profiles: results.length, lifecycle, restored: true, errors }))
} catch (error) {
  const page = browser?.contexts().flatMap((context) => context.pages())[0]
  if (page) {
    await writeFile(join(report, 'failure-gestures.json'), JSON.stringify(await page.evaluate(() => window.qaGestures ?? []), null, 2)).catch(() => {})
    await page.screenshot({ path: join(report, 'failure.png') }).catch(() => {})
    await writeFile(join(report, 'failure.txt'), await page.locator('body').innerText().catch(() => ''))
  }
  throw error
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
