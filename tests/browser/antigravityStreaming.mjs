import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-stream-layout-'))
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const errors = [], results = []
let server, browser
try {
  await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
  await cp(new URL('./groupParityApp.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.setDefaultTimeout(12000)
    page.on('pageerror', error => errors.push(error.message))
    const threadId = 'antigravity:00000000-0000-0000-0000-000000000001', turnId = 'stream-turn'
    const history = { id: threadId, engine: 'antigravity', cwd: '/qa', status: { type: 'idle' }, turns: [] }
    const sockets = new Set()
    let created = false
    const model = { model: 'native-test', displayName: 'Native model', supportedReasoningEfforts: [], inputModalities: ['text'] }
    const emit = (method, params = {}) => {
      for (const socket of sockets) socket.send(JSON.stringify({ type: 'notification', method, params: { threadId, turnId, ...params } }))
    }
    const reply = { id: 'assistant-stream-turn', type: 'agentMessage', text: '', status: 'inProgress' }
    const append = delta => { reply.text += delta; emit('item/agentMessage/delta', { itemId: reply.id, delta }) }
    await page.addInitScript(() => { window.qaTasks = [] })
    await page.routeWebSocket('**', socket => {
      socket.onMessage(message => {
        if (JSON.parse(String(message)).type !== 'codex.client.hello') return
        sockets.add(socket); socket.onClose(() => sockets.delete(socket))
        socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
      })
    })
    await page.route('**/api/**', route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      let data = {}
      if (path.endsWith('/threads') && request.method() === 'POST') { created = true; data = history }
      else if (path.endsWith('/threads')) data = created ? [history] : []
      else if (/\/threads\/antigravity:[^/]+$/.test(path)) data = history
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
    await page.exposeFunction('appendStream', append)
    await page.exposeFunction('streamTool', status => emit(status === 'inProgress' ? 'item/started' : 'item/completed', {
      item: { id: 'stream-tool', type: 'commandExecution', command: 'echo streaming', status },
    }))
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    await page.getByRole('button', { name: '切换到 Antigravity 聊天', exact: true }).click()
    await page.locator('.remote-chat--antigravity').waitFor()
    await page.waitForTimeout(800)
    assert(sockets.size > 0, `the native conversation socket is connected: ${errors.join('; ')}`)
    history.status.type = 'active'
    history.turns = [{ id: turnId, status: 'inProgress', items: [reply], startedAt: new Date().toISOString() }]
    emit('turn/started', { turn: history.turns[0] })
    append('这是已经显示的第一段。\n\n' + '已收到的正文用于检查后续流式输出时的滚动稳定性。\n\n'.repeat(32))
    await page.getByText('这是已经显示的第一段。', { exact: true }).waitFor()
    await page.waitForTimeout(1000)
    await page.waitForFunction(() => {
      const el = document.querySelector('.remote-chat--antigravity .message-stream')
      return el && el.scrollHeight > el.clientHeight && el.scrollHeight - el.clientHeight - el.scrollTop <= 1
    })
    await page.evaluate(() => {
      const container = document.querySelector('.remote-chat--antigravity .message-stream')
      const content = container.querySelector('.message-stream__content')
      window.streamSamples = []
      window.streamObserver = new ResizeObserver(() => {
        window.streamSamples.push({ height: content.getBoundingClientRect().height,
          gap: container.scrollHeight - container.clientHeight - container.scrollTop,
          tail: content.innerText.slice(-75) })
      })
      window.streamObserver.observe(content)
    })
    await page.evaluate(async () => {
      for (let i = 0; i < 64; i++) {
        await window.appendStream('连续出字保持原有位置，')
        if (i === 30) await window.streamTool('inProgress')
        if (i === 34) await window.streamTool('completed')
        await new Promise(resolve => setTimeout(resolve, 30))
      }
      await window.appendStream('\n\n这是一次较大的流式文本块，用于检查平滑逐字显示过程中由子组件产生的高度变化。'.repeat(10))
      await new Promise(resolve => setTimeout(resolve, 650))
      for (const delta of ['\n\n### ', '生成结果\n\n', '- 第一项包含 **', '重点内容', '**。\n', '  - 子项保持层级。\n\n', '```text\n', '代码块保留原样。\n', '``', '`\n']) {
        await window.appendStream(delta)
        await new Promise(resolve => setTimeout(resolve, 60))
      }
      await new Promise(resolve => setTimeout(resolve, 300))
    })
    const samples = await page.evaluate(() => { window.streamObserver.disconnect(); return window.streamSamples })
    const missed = samples.filter(sample => sample.gap > 2)
    const result = { width, samples: samples.length, missedFrames: missed.length, maximumGap: Math.max(...samples.map(sample => sample.gap)), examples: missed.slice(0, 3) }
    results.push(result)
    console.log(JSON.stringify(result))
    if (process.env.DEVWISP_BROWSER_REPORT_DIR) {
      await mkdir(process.env.DEVWISP_BROWSER_REPORT_DIR, { recursive: true })
      await writeFile(join(process.env.DEVWISP_BROWSER_REPORT_DIR, `stream-${width}.json`), JSON.stringify({ result, samples }, null, 2))
      await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, `stream-${width}.png`) })
    }
    assert(samples.length > 12, 'exercise repeated streamed line growth')
    assert.equal(missed.length, 0, 'following replies must reach the bottom before the resized content is painted')
    // Deliberate upward scrolling must retain the reader's position.
    await page.locator('.message-stream').hover()
    await page.mouse.wheel(0, -400)
    await page.getByRole('button', { name: '回到底部', exact: true }).waitFor()
    const paused = await page.locator('.message-stream').evaluate(el => el.scrollTop)
    append('\n\n阅读较早消息期间继续输出。'.repeat(15))
    await page.waitForTimeout(650)
    assert(Math.abs(await page.locator('.message-stream').evaluate(el => el.scrollTop) - paused) <= 1, 'output cannot pull a reader back down')
    const command = { id: 'tool', type: 'commandExecution', command: 'echo test', status: 'inProgress' }
    emit('item/started', { item: command }); emit('item/completed', { item: { ...command, status: 'completed' } })
    await page.getByRole('button', { name: '回到底部', exact: true }).click()
    reply.status = 'completed'; history.turns[0].status = 'completed'; history.status.type = 'idle'
    emit('item/completed', { item: reply }); emit('turn/completed', { turn: history.turns[0] })
    await page.waitForTimeout(500)
    assert.equal(await page.locator('.chat-message--assistant').count(), 1)
    assert.match(await page.locator('.chat-message--assistant').innerText(), /阅读较早消息期间继续输出/)
    await page.getByRole('heading', { name: '生成结果', exact: true }).waitFor()
    assert.equal(await page.locator('.chat-message__code').count(), 1, 'code formatting is preserved')
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
