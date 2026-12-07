import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// Uses the production entry in memory and native browser input; no running backend.
// Select existing Playwright/Chromium with DEVWISP_PLAYWRIGHT_MODULE and
// DEVWISP_CHROMIUM. DEVWISP_SETTINGS_PROFILE=1 adds repeatable A/B measurements;
// DEVWISP_SETTINGS_PROFILE_OUT optionally saves metrics beside viewport images.
// DEVWISP_SETTINGS_BUILD_DIR validates an existing production build instead.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const assets = new Map()
if (process.env.DEVWISP_SETTINGS_BUILD_DIR) {
  async function readAssets(folder, prefix = '') {
    for (const item of await readdir(folder, { withFileTypes: true })) {
      const file = join(folder, item.name), path = prefix + '/' + item.name
      if (item.isDirectory()) await readAssets(file, path)
      else assets.set(path, await readFile(file))
    }
  }
  await readAssets(resolve(process.env.DEVWISP_SETTINGS_BUILD_DIR))
} else {
  const bundle = await build({ root: repo, logLevel: 'error', build: { write: false } })
  const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
  for (const item of output) assets.set('/' + item.fileName, item.type === 'chunk' ? item.code : item.source)
}
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.html': 'text/html' }
const errors = [], reports = [], checks = []
let browser, page
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--enable-automation'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error' && message.text().includes('页面恢复边界')) errors.push(message.text()) })
  await page.addInitScript(() => {
    if (sessionStorage.getItem('qa:seeded')) return
    sessionStorage.setItem('qa:seeded', 'yes')
    localStorage.setItem('devwisp-token', 'qa-settings-token')
    localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    localStorage.setItem('devwisp.settings-active-section.v1', 'theme')
    const canvas = document.createElement('canvas')
    canvas.width = 1920; canvas.height = 1080
    const paint = canvas.getContext('2d'), gradient = paint.createLinearGradient(0, 0, 1920, 1080)
    gradient.addColorStop(0, '#37556d'); gradient.addColorStop(.5, '#a28065'); gradient.addColorStop(1, '#394a6a')
    paint.fillStyle = gradient; paint.fillRect(0, 0, 1920, 1080)
    for (let i = 0; i < 300; i++) {
      paint.fillStyle = `hsla(${i * 31 % 360}, 50%, 60%, .25)`
      paint.beginPath(); paint.arc(i * 137 % 1920, i * 83 % 1080, 10 + i % 40, 0, Math.PI * 2); paint.fill()
    }
    localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme: 'custom', customBackgroundImage: canvas.toDataURL('image/webp', .8), customModuleTransparency: 62, customBackgroundZoom: 125 }))
    sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0], selectedPaneIndex: 0,
      threadIdsByPane: { 0: 'settings-thread' }, enginesByPane: { 0: 'codex' }, panes: [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0' }))
  })
  await page.routeWebSocket('**', socket => socket.onMessage(raw => {
    const { type } = JSON.parse(String(raw))
    if (type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    if (type === 'terminal.connect') socket.send(JSON.stringify({ type: 'ready', cwd: '/qa', shell: 'qa-shell' }))
  }))
  await page.route('http://settings-scroll.localhost/**', async route => {
    const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
    if (path.startsWith('/api/')) {
      let json = {}
      const thread = { id: 'settings-thread', engine: 'codex', name: 'Settings QA', cwd: '/qa', status: { type: 'idle' }, turns: [] }
      if (path.endsWith('/workbench/context')) json = { ownerId: 'settings-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa', label: 'QA' }
      else if (path.endsWith('/workbench/target')) {
        const body = request.postDataJSON()
        json = { connectionId: 'qa-connection', machineId: 'qa-machine', workspaceId: 'qa-workspace', cwd: body.cwd,
          targetVersion: body.threadId + ':' + body.windowId, threadId: body.threadId, windowId: body.windowId }
      }
      else if (path.endsWith('/threads')) json = [thread]
      else if (path.endsWith('/threads/settings-thread')) json = thread
      else if (path.endsWith('/models')) json = []
      else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/antigravity/status')) json = { installed: true, available: true, authenticated: false, models: [] }
      else if (path.endsWith('/claude/status') || path.endsWith('/deepseek/status')) json = { available: false }
      else if (path.endsWith('/pins')) json = { thread_ids: [] }
      else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
      else if (path.endsWith('/translated-inputs')) json = { messages: [] }
      else if (path.endsWith('/translation/config')) json = { providers: {} }
      else if (path.includes('/queue/')) json = { queue: [] }
      else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json })
    }
    const file = path === '/' || path === '/settings' ? '/index.html' : path
    const body = assets.get(file) ?? await readFile(join(repo, 'public', file)).catch(() => null)
    return route.fulfill(body === null ? { status: 404, body: 'Not found' } : { body, contentType: mime[extname(file)] || 'application/octet-stream' })
  })
  await page.goto('http://settings-scroll.localhost/?panel=settings')
  const content = page.locator('.theme-settings-panel__content')
  await page.getByRole('slider', { name: '自定义模块透明度', exact: true }).waitFor()
  const cdp = await context.newCDPSession(page)
  let layers = [], layerPaints = []
  cdp.on('LayerTree.layerTreeDidChange', event => { if (event.layers?.length) layers = event.layers })
  cdp.on('LayerTree.layerPainted', event => layerPaints.push(event))
  await cdp.send('LayerTree.enable')
  await cdp.send('DOM.enable')
  await cdp.send('Performance.enable')
  await cdp.send('DOM.getDocument')
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(image => image.decode().catch(() => {}))) })

  async function layerSummary() {
    const found = []
    for (const layer of layers) {
      if (!layer.backendNodeId) continue
      const node = await cdp.send('DOM.describeNode', { backendNodeId: layer.backendNodeId }).catch(() => null)
      const attributes = node?.node.attributes ?? [], name = attributes[attributes.indexOf('class') + 1] ?? node?.node.nodeName
      if (!String(name).includes('theme-settings') && node?.node.nodeName !== '::before') continue
      const reasons = await cdp.send('LayerTree.compositingReasons', { layerId: layer.layerId }).catch(() => ({}))
      found.push({ name, width: layer.width, height: layer.height, reasons: reasons.compositingReasons })
    }
    return found
  }
  let cpuRate = 1
  async function measure(name) {
    await content.evaluate(element => { element.scrollTop = 0 })
    await page.waitForTimeout(300)
    await page.bringToFront()
    await page.screenshot(process.env.DEVWISP_SETTINGS_PROFILE_OUT ? { path: join(dirname(process.env.DEVWISP_SETTINGS_PROFILE_OUT), name + '.png') } : {})
    const box = await content.boundingBox()
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2)
    await page.mouse.move(x, y)
    const currentLayers = await layerSummary()
    const metrics = () => cdp.send('Performance.getMetrics').then(result => Object.fromEntries(result.metrics.map(metric => [metric.name, metric.value])))
    const before = await metrics()
    const events = []
    const collect = event => events.push(...event.value)
    cdp.on('Tracing.dataCollected', collect)
    await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline.frame', transferMode: 'ReportEvents' })
    layerPaints = []
    await page.evaluate(() => {
      window.qaFrames = []; window.qaMeasuring = true
      const frame = time => { if (!window.qaMeasuring) return; window.qaFrames.push(time); requestAnimationFrame(frame) }
      requestAnimationFrame(frame)
    })
    await cdp.send('Input.synthesizeScrollGesture', { x, y, yDistance: -650, speed: 700, gestureSourceType: 'mouse' })
    const reached = await content.evaluate(element => element.scrollTop)
    await cdp.send('Input.synthesizeScrollGesture', { x, y, yDistance: 650, speed: 700, gestureSourceType: 'mouse' })
    const frames = await page.evaluate(() => { window.qaMeasuring = false; return window.qaFrames })
    const after = await metrics()
    const complete = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve))
    await cdp.send('Tracing.end'); await complete
    cdp.off('Tracing.dataCollected', collect)
    assert(reached > 100, 'Native scrolling reaches the lower settings controls')
    const paints = events.filter(event => event.name === 'Paint' && event.ph === 'X')
    const intervals = frames.slice(1).map((time, i) => time - frames[i]).sort((a, b) => a - b)
    const result = { name, cpuRate, reached, paints: paints.length, paintMs: paints.reduce((sum, event) => sum + (event.dur || 0) / 1000, 0),
      paintedPixels: layerPaints.reduce((sum, event) => sum + event.clip.width * event.clip.height, 0),
      scriptMs: (after.ScriptDuration - before.ScriptDuration) * 1000, taskMs: (after.TaskDuration - before.TaskDuration) * 1000,
      layouts: after.LayoutCount - before.LayoutCount, styles: after.RecalcStyleCount - before.RecalcStyleCount,
      frameP95: intervals[Math.floor(intervals.length * .95)], longFrames: intervals.filter(interval => interval > 34).length,
      timelineCounts: Object.fromEntries(['Paint', 'FunctionCall', 'EventDispatch', 'Layout', 'UpdateLayoutTree'].map(name => [name, events.filter(event => event.name === name).length])),
      layerCount: layers.length, layers: currentLayers }
    reports.push(result); console.log(JSON.stringify(result))
    return result
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  cpuRate = 4
  const current = await measure('custom-wallpaper')
  const accelerated = result => result.layers.some(layer => layer.name === 'theme-settings-panel__content'
    && layer.reasons?.some(reason => /scrollable overflow.*accelerated scrolling/i.test(reason)))
  assert(accelerated(current), 'The settings viewport scrolls on the compositor, independently of the wallpaper')
  checks.push('custom wallpaper uses an accelerated settings viewport')
  if (process.env.DEVWISP_SETTINGS_PROFILE) {
    // An opt-in A/B probe; timing is reported, never asserted against machine-dependent limits.
    const style = await page.addStyleTag({ content: '.theme-settings-panel--navigation .theme-settings-panel__content { will-change: auto; }' })
    await measure('without-scroll-isolation')
    await style.evaluate(element => element.remove())
    await measure('with-scroll-isolation')
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  cpuRate = 1
  const savedPreferences = () => page.evaluate(() => JSON.parse(localStorage.getItem('devwisp.theme-preferences')))
  const chooseSection = async id => {
    await page.locator(`[aria-controls="settings-section-${id}"]`).click()
    await page.locator(`#settings-section-${id}`).waitFor()
  }
  const scrollViewport = async (source = 'mouse') => {
    await content.evaluate(element => { element.scrollTop = 0 })
    const initial = JSON.stringify(await savedPreferences())
    const box = await content.boundingBox()
    const x = Math.round(box.x + (source === 'touch' ? box.width / 2 : box.width - 12))
    const y = Math.round(source === 'touch' ? box.y + box.height - 40 : box.y + Math.min(70, box.height / 2))
    const distance = source === 'touch' ? Math.min(550, box.height - 100) : 550
    await page.mouse.move(x, y)
    const gesture = async (startY, delta) => {
      if (source === 'mouse') {
        await cdp.send('Input.synthesizeScrollGesture', { x, y: startY, yDistance: delta, speed: 1100, gestureSourceType: 'mouse' })
        return
      }
      // dispatchTouchEvent exercises a real touch sequence; Chromium's synthetic
      // touch-scroll gesture does not move overflow viewports in all headless builds.
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: startY, id: 1 }] })
      for (let step = 1; step <= 20; step++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: startY + delta * step / 20, id: 1 }] })
        await page.waitForTimeout(16)
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await page.waitForTimeout(100)
    }
    await gesture(y, -distance)
    const geometry = await content.evaluate(element => ({ top: element.scrollTop, width: element.clientWidth,
      scrollWidth: element.scrollWidth, max: element.scrollHeight - element.clientHeight,
      outerTop: element.closest('.theme-settings-panel').scrollTop, documentTop: document.scrollingElement.scrollTop }))
    if (geometry.max > 100) assert(geometry.top > 100, 'The native gesture moves the right-hand settings viewport: ' + JSON.stringify({ source, ...geometry }))
    assert(geometry.scrollWidth <= geometry.width + 1, 'No horizontal overflow')
    assert.equal(geometry.outerTop, 0, 'The header stays outside the scrolling content')
    assert.equal(geometry.documentTop, 0, 'The document does not scroll behind settings')
    assert.equal(JSON.stringify(await savedPreferences()), initial, 'Scrolling never changes theme settings')
    await gesture(source === 'touch' ? Math.round(box.y + 40) : y, distance)
  }
  const wheelAcrossContent = async () => {
    const panelBox = await page.locator('.theme-settings-panel').boundingBox()
    const layoutBox = await page.locator('.theme-settings-panel__layout').boundingBox()
    const navBox = await page.locator('.theme-settings-panel__nav').boundingBox()
    const box = await content.boundingBox()
    const y = Math.round(box.y + box.height / 2)
    const positions = [navBox.x + navBox.width + 12, box.x + box.width / 2, layoutBox.x + layoutBox.width - 12]
    const initial = JSON.stringify(await savedPreferences())
    for (const x of positions) {
      const hit = await page.evaluate(({ x, y }) => {
        const element = document.elementFromPoint(x, y)
        return { inside: Boolean(element?.closest('.theme-settings-panel__content')), target: element?.className }
      }, { x, y })
      assert(hit.inside, 'The entire right-hand area, including both gutters, belongs to the native viewport: '
        + JSON.stringify({ x, y, hit, panelBox, navBox, box, theme: (await savedPreferences()).theme }))
      await content.evaluate(element => { element.scrollTop = 120 })
      await page.mouse.move(x, y)
      await page.mouse.wheel(0, 120)
      await page.waitForFunction(() => document.querySelector('.theme-settings-panel__content').scrollTop > 200)
      await page.mouse.wheel(0, -120)
      await page.waitForFunction(() => Math.abs(document.querySelector('.theme-settings-panel__content').scrollTop - 120) < 2)
      assert.equal(await content.evaluate(element => element.closest('.theme-settings-panel').scrollTop), 0)
    }
    assert.equal(JSON.stringify(await savedPreferences()), initial, 'Wheel input across the content does not change settings')
  }
  await scrollViewport()
  await wheelAcrossContent()
  checks.push('single wheel steps and reversal work in the content and both side gutters')
  const transparency = page.getByRole('slider', { name: '自定义模块透明度', exact: true })
  await transparency.press('ArrowLeft')
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('devwisp.theme-preferences')).customModuleTransparency === 61)
  await transparency.press('ArrowRight')
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('devwisp.theme-preferences')).customModuleTransparency === 62)
  const crop = page.getByRole('button', { name: '拖动图片调整背景位置', exact: true })
  await crop.focus(); await crop.press('ArrowRight')
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('devwisp.theme-preferences')).customBackgroundPositionX === 48)
  await crop.scrollIntoViewIfNeeded()
  const cropBox = await crop.boundingBox()
  await page.mouse.move(cropBox.x + cropBox.width / 2, cropBox.y + cropBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(cropBox.x + cropBox.width / 2 + 30, cropBox.y + cropBox.height / 2 + 15, { steps: 5 })
  await page.mouse.up()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('devwisp.theme-preferences')).customBackgroundPositionX < 48)
  const zoom = page.getByRole('slider', { name: '背景图片缩放', exact: true })
  await zoom.press('ArrowRight')
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('devwisp.theme-preferences')).customBackgroundZoom === 126)
  checks.push('wheel scrolling leaves settings unchanged; transparency, crop dragging, keyboard crop and zoom still save')

  await chooseSection('chat-shortcuts')
  await scrollViewport()
  await page.setViewportSize({ width: 1920, height: 900 })
  await wheelAcrossContent()
  await page.setViewportSize({ width: 1440, height: 900 })
  checks.push('wide-screen right-hand whitespace accepts native wheel input')
  const shortcuts = await measure('custom-shortcuts')
  assert(accelerated(shortcuts), 'Other settings pages share accelerated scrolling')
  checks.push('the long shortcuts page scrolls independently')
  await chooseSection('translation')
  const expression = page.getByRole('button', { name: /英文表达.*自然美式英语/ })
  await expression.click()
  const menu = page.locator('.translation-select__menu:popover-open')
  const menuBox = await menu.boundingBox()
  assert(menuBox.x >= 0 && menuBox.y >= 0 && menuBox.x + menuBox.width <= 1440 && menuBox.y + menuBox.height <= 900)
  assert(await menu.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }), 'The fixed popover is not clipped or covered by the scrolling layer')
  await menu.getByRole('option', { name: '正式美式英语', exact: true }).click()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('devwisp.translation-preferences')).style === 'formal')
  await scrollViewport()
  checks.push('translation popovers remain visible and selectable above the scrolling layer')
  for (const section of ['display', 'cpa-manager', 'mcp-approvals']) {
    await chooseSection(section)
    await scrollViewport()
  }
  checks.push('display, usage and approvals pages retain scrolling and viewport boundaries')

  // A transformed scroller also establishes a containing block. Compare the
  // real inline login terminal against its original (unpromoted) placement.
  await chooseSection('antigravity-config')
  const unpromoted = await page.addStyleTag({ content: '.theme-settings-panel--navigation .theme-settings-panel__content { will-change: auto; }' })
  await page.getByRole('button', { name: '打开登录终端', exact: true }).click()
  const terminal = page.getByRole('dialog', { name: '本机终端', exact: true })
  await terminal.waitFor()
  await terminal.locator('.xterm-screen').waitFor()
  const overlayGeometry = () => terminal.evaluate(element => {
    const backdrop = element.closest('.chat-overlay-backdrop')
    const host = backdrop.offsetParent
    const bounds = backdrop.getBoundingClientRect()
    return { host: host.className, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
  })
  const originalOverlay = await overlayGeometry()
  await terminal.getByRole('button', { name: '关闭本机终端', exact: true }).click()
  await unpromoted.evaluate(element => element.remove())
  await page.getByRole('button', { name: '显示登录终端', exact: true }).click()
  await terminal.waitFor()
  assert.deepEqual(await overlayGeometry(), originalOverlay, 'Scroll isolation preserves the inline terminal containing block and bounds')
  const terminalHeader = terminal.locator('.chat-overlay-panel__header')
  assert(await terminalHeader.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }), 'The login terminal header remains visible and reachable')
  await terminal.getByRole('button', { name: '关闭本机终端', exact: true }).click()
  await chooseSection('chat-shortcuts')
  await page.screenshot()
  assert(accelerated({ layers: await layerSummary() }), 'Compositor scrolling resumes after closing an inline overlay')
  checks.push('the inline login terminal retains its bounds and controls; acceleration resumes after closing')

  const savedCrop = await savedPreferences()
  for (const label of ['白色', '黑色', '暖色', '旧网页', '像素风', '中国复古', '自定义主题']) {
    await chooseSection('theme')
    await page.getByRole('radio', { name: new RegExp('^' + label) }).click()
    await page.evaluate(() => document.fonts.ready)
    await chooseSection('chat-shortcuts')
    await scrollViewport()
    await wheelAcrossContent()
  }
  const restored = await savedPreferences()
  assert.equal(restored.customBackgroundImage, savedCrop.customBackgroundImage)
  assert.equal(restored.customBackgroundPositionX, savedCrop.customBackgroundPositionX)
  assert.equal(restored.customBackgroundZoom, savedCrop.customBackgroundZoom)
  checks.push('all seven themes keep vertical scrolling, stored wallpaper and crop settings')

  await page.setViewportSize({ width: 390, height: 844 })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  await page.screenshot()
  await scrollViewport('touch')
  await chooseSection('theme')
  await scrollViewport('touch')
  checks.push('390px layout supports native vertical touch scrolling on theme and shortcuts pages')
  assert.deepEqual(errors, [])
  const executable = (await cdp.send('Browser.getBrowserCommandLine')).arguments[0]
  const result = { passed: true, browser: browser.version(), executable, reports, checks }
  if (process.env.DEVWISP_SETTINGS_PROFILE_OUT) await writeFile(process.env.DEVWISP_SETTINGS_PROFILE_OUT, JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ passed: true, browser: result.browser, checks }))
} catch (error) {
  console.error(JSON.stringify({ errors, body: page && !page.isClosed() ? (await page.locator('body').innerText()).slice(0, 2000) : null }))
  throw error
} finally {
  await browser?.close()
}
