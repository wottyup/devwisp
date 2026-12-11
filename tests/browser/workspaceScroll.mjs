import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// Exercise the production entry without a backend, browser fallback or on-disk build.
// DEVWISP_CHROMIUM can pin the browser used by CI/local verification.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const buildDirectory = process.env.DEVWISP_BROWSER_BUILD_DIR
let assets = new Map()
if (!buildDirectory) {
  const bundle = await build({ root: repo, logLevel: 'error', build: { write: false } })
  const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
  assets = new Map(output.map(item => ['/' + item.fileName, item.type === 'chunk' ? item.code : item.source]))
}
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.html': 'text/html' }
const threads = Array.from({ length: 10 }, (_, index) => ({
  id: `scroll-thread-${index}`, engine: 'codex', name: `Window ${index + 1}`, cwd: `/qa/work-${index}`, status: { type: index === 0 ? 'active' : 'idle' },
  turns: [{ id: `turn-${index}`, status: index === 0 ? 'inProgress' : 'completed',
    items: [{ id: `reply-${index}`, type: 'agentMessage', text: `History for window ${index + 1}` }] }],
}))
const errors = [], checks = [], reports = []
let browser
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  const open = async (slots, width = 1600, selectedPane = slots[0], theme = 'dark') => {
    const currentThreads = structuredClone(threads)
    const context = await browser.newContext({ viewport: { width, height: 950 } })
    const page = await context.newPage()
    // Count actual file-browser renders independently of machine-dependent FPS.
    // Locate its fiber by public props, so production minification is harmless.
    await page.addInitScript(() => {
      window.qaExplorerRenders = 0
      window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
        supportsFiber: true, inject: () => 1, onCommitFiberUnmount() {},
        onCommitFiberRoot(_id, root) {
          function find(node) {
            for (; node; node = node.sibling) {
              if (node.memoizedProps?.onBindDirectory && node.memoizedProps?.onRunInTerminal) return node
              const found = node.child && find(node.child)
              if (found) return found
            }
          }
          const explorer = find(root.current)
          if (explorer?.alternate && explorer.memoizedProps !== explorer.alternate.memoizedProps) window.qaExplorerRenders++
        },
      }
    })
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    page.on('console', message => {
      if (message.type() === 'error' && message.text().includes('页面恢复边界')) errors.push(message.text())
    })
    await page.addInitScript(({ slots, theme, selectedPane }) => {
      if (sessionStorage.getItem('qa:seeded')) return
      sessionStorage.setItem('qa:seeded', 'yes')
      localStorage.setItem('devwisp-token', 'qa-token')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'false')
      localStorage.setItem('devwisp.workspace-explorer-presentation.v1', 'floating')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      const layout = { openPaneIndexes: slots, selectedPaneIndex: selectedPane,
        panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: `chat:${selectedPane}`,
        threadIdsByPane: Object.fromEntries(slots.map(index => [index, `scroll-thread-${index}`])),
        enginesByPane: Object.fromEntries(slots.map(index => [index, 'codex'])) }
      for (const storage of [sessionStorage, localStorage]) storage.setItem('devwisp.pane-layout', JSON.stringify(layout))
      localStorage.setItem('devwisp.thread-composer-preferences', JSON.stringify(Object.fromEntries(slots.map(index => [`scroll-thread-${index}`, { model: index === selectedPane ? 'source-model' : 'other-model', effort: 'high' }]))))
    }, { slots, theme, selectedPane })
    const sockets = [], terminalMessages = [], bindings = []
    await page.routeWebSocket('**', socket => {
      sockets.push(socket)
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw))
        if (message.type === 'terminal.connect') { terminalMessages.push(message); socket.send(JSON.stringify({ type: 'ready', cwd: message.cwd, shell: 'bash' })) }
        if (message.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
      })
    })
    await page.route('http://workspace-scroll.test/**', async route => {
      const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
      if (path.startsWith('/api/')) {
        let json = {}
if (path.endsWith('/workbench/context')) json = { ownerId: 'qa-scroll-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa', label: 'QA' }
        else if (path.endsWith('/workbench/target')) {
          const body = request.postDataJSON()
          json = { connectionId: 'qa-connection', machineId: 'qa-machine', workspaceId: 'qa-workspace', cwd: body.cwd,
            targetVersion: body.threadId + ':' + body.windowId, threadId: body.threadId, windowId: body.windowId }
        }
        else if (path.endsWith('/threads')) json = currentThreads
        else if (/\/threads\/(scroll-thread-\d+|created-\d+)$/.test(path)) json = currentThreads.find(thread => path.endsWith('/' + thread.id))
        else if (path.endsWith('/models')) json = ['source-model', 'other-model'].map(model => ({ model, displayName: model, isDefault: model === 'source-model', defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }))
        else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
        else if (path.endsWith('/claude/status')) json = { available: true }
        else if (path.endsWith('/deepseek/status')) json = { available: false }
        else if (path.endsWith('/antigravity/status')) json = { available: false, authenticated: false, models: [] }
        else if (path.endsWith('/pins')) json = { thread_ids: [] }
        else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
        else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
        else if (path.endsWith('/translated-inputs')) json = { messages: [] }
        else if (path.includes('/queue/')) json = { queue: [] }
        else if (/\/threads\/scroll-thread-\d+\/workspace$/.test(path)) {
          const threadId = path.split('/').at(-2), body = request.postDataJSON()
          bindings.push({ threadId, cwd: body.cwd }); json = { thread_id: threadId, cwd: body.cwd }
          currentThreads.find(thread => thread.id === threadId).cwd = body.cwd
        }
        else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa/work-0', path: url.searchParams.get('path') || '', entries: [{ name: 'docs', path: 'docs', kind: 'directory' }, ...Array.from({ length: 1200 }, (_, index) => ({ name: `workspace-file-${String(index).padStart(4, '0')}.ts`, path: `workspace-file-${String(index).padStart(4, '0')}.ts`, kind: 'file', size: 24 }))], nextOffset: null, truncated: false }
        else if (path.endsWith('/workspace/file')) json = { path: url.searchParams.get('path'), content: 'export const value = 1\n', size: 23, revision: 'qa-1' }
        else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
        return route.fulfill({ json })
      }
      const file = path === '/' ? '/index.html' : path
      const body = assets.get(file) ?? (buildDirectory ? await readFile(join(buildDirectory, file)).catch(() => null) : null) ?? await readFile(join(repo, 'public', file)).catch(() => null)
      if (body === null) return route.fulfill({ status: 404, body: 'Not found' })
      const extension = file.slice(file.lastIndexOf('.'))
      return route.fulfill({ body, contentType: mime[extension] || 'application/octet-stream' })
    })
    await page.goto('http://workspace-scroll.test/', { waitUntil: 'domcontentloaded' })
    try {
      for (const slot of width < 701 ? [selectedPane] : slots) await pane(page, slot).getByText(`History for window ${slot + 1}`, { exact: true }).waitFor()
    } catch (error) {
      console.error(JSON.stringify({ errors, body: (await page.locator('body').innerText()).slice(0, 3000), layout: await layout(page) }))
      throw error
    }
    return { context, page, sockets, terminalMessages, bindings, currentThreads }
  }
  const pane = (page, slot) => page.locator(`.remote-pane-grid > [data-pane-index="${slot}"]`)
  const layout = page => page.evaluate(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout')))
  const { page, context, sockets, currentThreads } = await open([0])
  const drawer = page.getByRole('dialog', { name: '文件浏览器', exact: true })
  const tree = drawer.locator('.workspace-explorer__tree')
  await tree.getByRole('button', { name: 'docs', exact: true }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(1500)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(item => [item.name, item.value]))
  async function measureHover(name) {
    await tree.evaluate(element => { element.scrollTop = 0 })
    await page.waitForTimeout(300)
    const box = await tree.boundingBox()
    const names = await tree.evaluate(element => {
      const bounds = element.getBoundingClientRect(), names = []
      for (const entry of element.querySelectorAll('.workspace-explorer__entry')) {
        const rect = entry.getBoundingClientRect()
        if (rect.top > bounds.top + 150 && rect.bottom < bounds.bottom - 40) names.push(entry.getAttribute('aria-label'))
        if (names.length === 6 || rect.top > bounds.bottom) break
      }
      return [...names, ...names.slice(0, -1).reverse()]
    })
    await page.mouse.move(box.x - 5, box.y + 30)
    await page.evaluate(() => {
      window.qaHoverSamples = []
      window.qaHoverMove = event => {
        const entry = event.target.closest?.('.workspace-explorer__entry')
        if (!entry) return
        const started = performance.now()
        requestAnimationFrame(() => {
          const underPointer = document.elementFromPoint(event.clientX, event.clientY)?.closest('.workspace-explorer__entry')
          if (!underPointer) return
          const background = getComputedStyle(underPointer).backgroundColor
          window.qaHoverSamples.push({ latency: performance.now() - started,
            highlighted: background !== 'rgba(0, 0, 0, 0)' && background !== 'transparent' })
        })
      }
      document.addEventListener('pointermove', window.qaHoverMove)
    })
    for (const nameOfEntry of names) {
      if (name.includes('scroll')) await page.mouse.wheel(0, 12)
      const rect = await tree.getByRole('button', { name: nameOfEntry, exact: true }).boundingBox()
      await page.mouse.move(Math.round(rect.x + rect.width * .6), Math.round(rect.y + rect.height / 2))
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
    }
    const samples = await page.evaluate(() => {
      document.removeEventListener('pointermove', window.qaHoverMove)
      return window.qaHoverSamples
    })
    assert(names.length > 0 && samples.length >= names.length - 1, 'pointer sweep reaches visible file entries')
    const latencies = samples.map(sample => sample.latency).sort((a, b) => a - b)
    const result = { name, samples: samples.length, highlighted: samples.filter(sample => sample.highlighted).length,
      latencyP95: latencies[Math.floor(latencies.length * .95)] }
    reports.push(result); console.log(JSON.stringify(result))
    if (process.env.DEVWISP_WORKSPACE_HOVER_REPORT_ONLY !== '1') {
      assert.equal(result.highlighted, result.samples, 'each file under a moving pointer highlights on the next frame, including during scrolling')
    }
    await page.waitForTimeout(300)
    assert(await page.evaluate(() => {
      const hovered = document.querySelector('.workspace-explorer__entry:hover')
      return hovered && getComputedStyle(hovered).backgroundColor !== 'rgba(0, 0, 0, 0)'
    }), 'hover remains visible once scrolling stops')
    if (process.env.DEVWISP_WORKSPACE_HOVER_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.DEVWISP_WORKSPACE_HOVER_SCREENSHOT_DIR, `${name}.png`) })
    }
  }
  await measureHover('list-hover')
  await measureHover('list-scroll-hover')
  async function measure(name) {
    await tree.evaluate(element => { element.scrollTop = 0 })
    await page.waitForTimeout(300)
    const box = await tree.boundingBox()
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2)
    await page.mouse.move(x, y)
    const events = [], collect = data => events.push(...data.value)
    cdp.on('Tracing.dataCollected', collect)
    await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline.frame', transferMode: 'ReportEvents' })
    if (process.env.DEVWISP_WORKSPACE_CPU_OUT) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.start') }
    const before = await metrics()
    await page.evaluate(() => {
      window.qaExplorerRenders = 0; window.qaScrollFrames = []; window.qaScrollMeasuring = true; window.qaTreeMutations = 0; window.qaTreeWrites = 0; window.qaRedundantScrollWrites = 0; window.qaScrollAnimationChecks = []
      window.qaTreeObserver = new MutationObserver(records => {
        records.forEach((record, index) => {
          if (record.attributeName !== 'data-scrolling') { window.qaTreeWrites++; return }
          window.qaTreeMutations++
          const next = records.slice(index + 1).find(item => item.target === record.target && item.attributeName === record.attributeName)
          const value = next ? next.oldValue : record.target.getAttribute(record.attributeName)
          if (record.oldValue === value) window.qaRedundantScrollWrites++
          if (record.oldValue === null && value !== null) {
            const bars = [...document.querySelectorAll('.app-level-bars__bar')]
            window.qaScrollAnimationChecks.push(bars.length > 0 && bars.every(bar => getComputedStyle(bar).animationPlayState === 'paused'))
          }
        })
      })
      window.qaTreeObserver.observe(document.querySelector('.workspace-explorer__tree'), { attributes: true, attributeOldValue: true, subtree: true, childList: true })
      const frame = time => { if (window.qaScrollMeasuring) { window.qaScrollFrames.push(time); requestAnimationFrame(frame) } }
      requestAnimationFrame(frame)
    })
    await cdp.send('Input.synthesizeScrollGesture', { x, y, yDistance: -1800, speed: 1400, gestureSourceType: 'mouse' })
    const reached = await tree.evaluate(element => element.scrollTop)
    await cdp.send('Input.synthesizeScrollGesture', { x, y, yDistance: 1800, speed: 1400, gestureSourceType: 'mouse' })
    const sample = await page.evaluate(() => { window.qaScrollMeasuring = false; window.qaTreeObserver.disconnect(); return { frames: window.qaScrollFrames, mutations: window.qaTreeMutations, redundantScrollWrites: window.qaRedundantScrollWrites, animationChecks: window.qaScrollAnimationChecks, treeWrites: window.qaTreeWrites, explorerRenders: window.qaExplorerRenders } })
    const after = await metrics()
    if (process.env.DEVWISP_WORKSPACE_CPU_OUT) {
      const { profile } = await cdp.send('Profiler.stop')
      await writeFile(`${process.env.DEVWISP_WORKSPACE_CPU_OUT}.${name}.json`, JSON.stringify(profile))
    }
    const complete = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve))
    await cdp.send('Tracing.end'); await complete; cdp.off('Tracing.dataCollected', collect)
    assert(reached > 800, 'native wheel input scrolls the file list')
    if (process.env.DEVWISP_WORKSPACE_EXPECT_BASELINE !== '1') assert(sample.animationChecks.length > 0 && sample.animationChecks.every(Boolean), 'loading animations yield to native file scrolling')
    await page.waitForFunction(() => !document.querySelector('.workspace-explorer__tree[data-scrolling]')
      && [...document.querySelectorAll('.app-level-bars__bar')].every(bar => getComputedStyle(bar).animationPlayState === 'running'))
    const durations = sample.frames.slice(1).map((value, index) => value - sample.frames[index]).sort((a, b) => a - b)
    const eventsOf = name => events.filter(event => event.name === name && event.ph === 'X')
    const result = { name, reached, explorerRenders: sample.explorerRenders, mutations: sample.mutations, redundantScrollWrites: sample.redundantScrollWrites, treeWrites: sample.treeWrites, frameP95: durations[Math.floor(durations.length * .95)], longFrames: durations.filter(value => value > 34).length,
      scriptMs: (after.ScriptDuration - before.ScriptDuration) * 1000, taskMs: (after.TaskDuration - before.TaskDuration) * 1000,
      styleMs: (after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000, layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000,
      paints: eventsOf('Paint').length, paintMs: eventsOf('Paint').reduce((sum, event) => sum + (event.dur || 0) / 1000, 0),
      counts: Object.fromEntries(['UpdateLayoutTree', 'Layout', 'EventDispatch', 'FunctionCall', 'PrePaint'].map(name => [name, eventsOf(name).length])) }
    if (process.env.DEVWISP_WORKSPACE_PROFILE_OUT) await writeFile(process.env.DEVWISP_WORKSPACE_PROFILE_OUT + '.' + name.replaceAll(' ', '-') + '.trace.json', JSON.stringify(events))
    reports.push(result); console.log(JSON.stringify(result))
  }
  await measure('idle')
  const stream = setInterval(() => {
    for (const socket of sockets) socket.send(JSON.stringify({ type: 'notification', method: 'item/agentMessage/delta', params: { threadId: 'scroll-thread-0', turnId: 'turn-0', itemId: 'reply-0', delta: ' live' } }))
  }, 150)
  try {
    await measure('streaming')
    await measureHover('list-streaming-hover')
    await measureHover('list-streaming-scroll-hover')
  } finally { clearInterval(stream) }
  await pane(page, 0).getByText(/live live/).waitFor()

  assert(reports.find(report => report.name === 'streaming').explorerRenders <= 2, 'streaming must not repeatedly rebuild an unchanged file browser')
  await drawer.getByRole('button', { name: '网格布局', exact: true }).click()
  await tree.locator('.workspace-explorer__grid').waitFor()
  const checkGridRows = async () => {
    await page.waitForFunction(() => {
      const grid = document.querySelector('.workspace-explorer__grid')
      const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
      return grid.querySelector('.workspace-explorer__grid-group')?.children.length === columns * 4
    })
    return tree.locator('.workspace-explorer__grid').evaluate(grid => {
      const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
      const groups = grid.querySelectorAll('.workspace-explorer__grid-group')
      const first = groups[0].firstElementChild.getBoundingClientRect()
      const last = groups[0].lastElementChild.getBoundingClientRect()
      const next = groups[1].firstElementChild.getBoundingClientRect()
      return { columns, sameColumn: Math.abs(first.x - next.x) < 1, gap: next.y - last.bottom, overflow: grid.scrollWidth > grid.clientWidth + 1 }
    })
  }
  if (process.env.DEVWISP_WORKSPACE_EXPECT_BASELINE !== '1') {
    const wide = await checkGridRows()
    assert(wide.sameColumn && Math.abs(wide.gap - 8) < 1 && !wide.overflow, 'grid groups retain the original row spacing and column alignment')
    const handle = await drawer.locator('.app-drawer__resize').boundingBox()
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down(); await page.mouse.move(handle.x + 190, handle.y + handle.height / 2, { steps: 6 }); await page.mouse.up()
    const narrow = await checkGridRows()
    assert(narrow.columns < wide.columns && narrow.sameColumn && Math.abs(narrow.gap - 8) < 1 && !narrow.overflow, 'grid groups adapt to drawer width without gaps or overflow')
    await drawer.locator('.app-drawer__resize').dblclick()
    assert.equal((await checkGridRows()).columns, wide.columns, 'restoring drawer width restores its columns')
  }
  await measureHover('grid-hover')
  await measureHover('grid-scroll-hover')
  await measure('grid')
  await drawer.getByRole('button', { name: '列表布局', exact: true }).click()
  if (process.env.DEVWISP_WORKSPACE_EXPECT_BASELINE !== '1') {
    assert(reports.filter(report => 'redundantScrollWrites' in report).every(report => report.redundantScrollWrites === 0), 'scrolling must not rewrite the same hover state every frame')
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  const wheel = async () => {
    await tree.evaluate(element => { element.scrollTop = 300 })
    const box = await tree.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, 120)
    await page.waitForFunction(() => document.querySelector('.workspace-explorer__tree').scrollTop > 310)
    const down = await tree.evaluate(element => element.scrollTop)
    await page.mouse.wheel(0, -120)
    await page.waitForFunction(down => document.querySelector('.workspace-explorer__tree').scrollTop < down - 10, down)
  }
  await wheel()
  // Closing in the middle of a gesture must release held text immediately.
  await tree.evaluate(element => { element.scrollTop = 600; element.dispatchEvent(new Event('scroll')) })
  await page.waitForFunction(() => document.querySelector('.workspace-explorer__tree[data-scrolling]'))
  await drawer.getByRole('button', { name: '关闭文件浏览器', exact: true }).evaluate(button => button.click())
  await drawer.waitFor({ state: 'hidden' })
  for (const socket of sockets) socket.send(JSON.stringify({ type: 'notification', method: 'item/agentMessage/delta', params: { threadId: 'scroll-thread-0', turnId: 'turn-0', itemId: 'reply-0', delta: ' resumed-after-file-scroll' } }))
  await pane(page, 0).getByText(/resumed-after-file-scroll/).waitFor()
  await page.waitForFunction(() => !document.querySelector('.workspace-explorer__tree[data-scrolling]'))
  await page.getByRole('button', { name: '打开文件浮窗', exact: true }).click()
  await drawer.waitFor()
  checks.push('scrolling releases its presentation hold when it settles or the file drawer closes; incoming reply text catches up')
  await drawer.getByRole('button', { name: '网格布局', exact: true }).click()
  await tree.locator('.workspace-explorer__grid').waitFor()
  await wheel()
  await tree.getByRole('button', { name: 'workspace-file-0000.ts', exact: true }).click({ modifiers: ['Control'] })
  assert.equal(await tree.locator('.workspace-explorer__entry--selected').count(), 1)
  await tree.getByRole('button', { name: 'workspace-file-0000.ts', exact: true }).click()
  const editor = page.locator('.workspace-file-preview__editor')
  await editor.waitFor(); assert.equal(await editor.inputValue(), 'export const value = 1\n')
  await page.getByRole('button', { name: '关闭工作区文件预览', exact: true }).click()
  checks.push('native wheel steps reverse immediately in list and grid; file selection and preview still work')
  // A turn ending during scrolling must finalize immediately rather than wait
  // for a deferred fragment, and must not recreate an old streaming bubble.
  await tree.evaluate(element => {
    element.dispatchEvent(new Event('scroll'))
    window.qaKeepScrolling = setInterval(() => element.dispatchEvent(new Event('scroll')), 50)
  })
  try {
    const text = 'completed-during-file-scroll'
    currentThreads[0].status = { type: 'idle' }
    currentThreads[0].turns[0] = { id: 'turn-0', status: 'completed', items: [{ id: 'reply-0', type: 'agentMessage', text }] }
    for (const socket of sockets) {
      socket.send(JSON.stringify({ type: 'notification', method: 'item/completed', params: { threadId: 'scroll-thread-0', turnId: 'turn-0', item: { id: 'reply-0', type: 'agentMessage', text } } }))
      socket.send(JSON.stringify({ type: 'notification', method: 'turn/completed', params: { threadId: 'scroll-thread-0', turn: { id: 'turn-0', status: 'completed' } } }))
    }
    await pane(page, 0).getByText(text, { exact: true }).waitFor()
    assert(await tree.evaluate(element => element.hasAttribute('data-scrolling')), 'turn completion is shown while scrolling remains active')
  } finally { await page.evaluate(() => clearInterval(window.qaKeepScrolling)) }
  await page.waitForFunction(() => !document.querySelector('.workspace-explorer__tree[data-scrolling]'))
  assert.equal(await pane(page, 0).getByText('completed-during-file-scroll', { exact: true }).count(), 1)
  checks.push('turn completion bypasses the scroll hold and leaves one completed reply')

  // Reproduce the report with every turn finished, so streaming cannot mask
  // work caused by moving across the file list itself.
  await drawer.getByRole('button', { name: '列表布局', exact: true }).click()
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await measureHover('idle-list-hover')
  await tree.evaluate(element => { element.scrollTop = 0 })
  await page.waitForTimeout(300)
  const points = await tree.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    return [...element.querySelectorAll('.workspace-explorer__entry')]
      .map(entry => entry.getBoundingClientRect())
      .filter(rect => rect.top > bounds.top + 15 && rect.bottom < bounds.bottom - 15)
      .flatMap(rect => [18, 38, 80, rect.width * .6].map(x => [rect.x + x, rect.y + rect.height * .5]))
  })
  assert(points.length > 3, 'idle sweep reaches multiple visible files')
  await page.evaluate(() => { window.qaExplorerRenders = 0 })
  const idleBefore = await metrics()
  for (let loop = 0; loop < 2; loop++) {
    for (const [x, y] of loop % 2 ? [...points].reverse() : points) await page.mouse.move(x, y)
  }
  const idleAfter = await metrics()
  const idleReport = { name: 'idle-pointer-sweep', moves: points.length * 2,
    scriptMs: (idleAfter.ScriptDuration - idleBefore.ScriptDuration) * 1000,
    styleMs: (idleAfter.RecalcStyleDuration - idleBefore.RecalcStyleDuration) * 1000,
    layoutMs: (idleAfter.LayoutDuration - idleBefore.LayoutDuration) * 1000,
    taskMs: (idleAfter.TaskDuration - idleBefore.TaskDuration) * 1000 }
  reports.push(idleReport); console.log(JSON.stringify(idleReport))
  assert.equal(await page.evaluate(() => window.qaExplorerRenders), 0, 'pointer sweeps must not rebuild the file list')
  assert(await page.evaluate(points => points.every(([x, y]) => document.elementFromPoint(x, y)?.matches('.workspace-explorer__entry')), points), 'decorative file content keeps the whole row as one pointer target')
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  const hintEntry = tree.getByRole('button', { name: 'workspace-file-0000.ts', exact: true })
  await hintEntry.hover()
  await page.getByRole('tooltip').filter({ hasText: 'workspace-file-0000.ts' }).waitFor()
  const treeBox = await tree.boundingBox()
  await page.mouse.move(treeBox.x - 8, treeBox.y + 20)
  await page.getByRole('tooltip').waitFor({ state: 'hidden' })
  checks.push('fully idle pointer sweeps keep one target per file and avoid file-list renders; file path hints remain available')
  await context.close()
  {
    const { page, context, terminalMessages, bindings } = await open([0, 1])
    await page.getByRole('dialog', { name: '文件浏览器', exact: true }).getByRole('button', { name: '关闭文件浏览器', exact: true }).click()
    await page.locator('.workspace-pane-tabs [data-pane-index="1"] [role="tab"]').click()
    await page.getByRole('button', { name: '打开文件浮窗', exact: true }).click()
    const tree = page.locator('.workspace-explorer__tree')
    await page.waitForFunction(() => document.querySelector('.workspace-explorer__root-form input').value === '/qa/work-1')
    await tree.getByRole('button', { name: 'workspace-file-0000.ts', exact: true }).click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem').filter({ hasText: '加入输入框' }).click()
    assert((await page.locator('.message-composer textarea:visible').inputValue()).includes('/qa/work-1/workspace-file-0000.ts'))
    await tree.getByRole('button', { name: 'docs', exact: true }).click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem').filter({ hasText: '添加到终端' }).click()
    const deadline = Date.now() + 15000
    while (!terminalMessages.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 30))
    assert(terminalMessages.length, 'terminal connection starts')
    assert.equal(terminalMessages[0].threadId, 'scroll-thread-1')
    await page.getByRole('dialog', { name: '本机终端', exact: true }).getByRole('button', { name: '关闭本机终端', exact: true }).click()
    await tree.getByRole('button', { name: 'docs', exact: true }).click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem').filter({ hasText: '绑定当前聊天到此目录' }).click()
    await page.waitForFunction(() => document.querySelector('.workspace-explorer__root-form input').value === '/qa/work-1/docs')
    assert.deepEqual(bindings, [{ threadId: 'scroll-thread-1', cwd: '/qa/work-1/docs' }])
    checks.push('after changing the active window, inserting paths, opening its terminal and binding a directory use the current conversation')
    await context.close()
  }
  if (process.env.DEVWISP_WORKSPACE_HOVER_REPORT_ONLY !== '1') {
    for (const theme of ['light', 'warm', 'custom', 'retro', 'pixel', 'chinese-retro']) {
      const { page, context } = await open([0], 1600, 0, theme)
      try {
        const drawer = page.getByRole('dialog', { name: '文件浏览器', exact: true })
        const tree = drawer.locator('.workspace-explorer__tree')
        for (const view of ['列表布局', '网格布局']) {
          await drawer.getByRole('button', { name: view, exact: true }).click()
          const entry = tree.getByRole('button', { name: 'workspace-file-0000.ts', exact: true })
          await entry.scrollIntoViewIfNeeded()
          const box = await entry.boundingBox()
          await page.mouse.move(box.x - 10, box.y)
          const normal = await entry.evaluate(element => getComputedStyle(element).backgroundColor)
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
          await page.mouse.wheel(0, 12)
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
          const hovered = tree.locator('.workspace-explorer__entry:hover')
          assert.equal(await hovered.count(), 1, `${theme} ${view} has one hovered file`)
          assert.notEqual(await hovered.evaluate(element => getComputedStyle(element).backgroundColor), normal, `${theme} ${view} keeps hover visible during scrolling`)
        }
      } finally { await context.close() }
    }
    checks.push('moving-pointer hover stays immediate in list and grid, including during scrolling and streaming; all seven themes retain their hover colors')
  }
  assert.deepEqual(errors, [])
  checks.push('real production drawer scrolls 1200 entries down and up under 4x CPU slowdown without page errors')
  if (process.env.DEVWISP_WORKSPACE_PROFILE_OUT) await writeFile(process.env.DEVWISP_WORKSPACE_PROFILE_OUT, JSON.stringify({ checks, reports }, null, 2))
  console.log(JSON.stringify({ checks, pageErrors: errors }, null, 2))
} finally { await browser?.close() }
