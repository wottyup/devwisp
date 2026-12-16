import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { startAnnotationApiMock } from '../features/composer/annotationApiMock.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const root = resolve(import.meta.dirname, '../..')
const baseUiRequire = createRequire(createRequire(import.meta.url).resolve('@base-ui/react'))
const temp = await mkdtemp(join(tmpdir(), 'devwisp-workspace-drawer-'))
const entries = [{ name: 'docs', path: 'docs', kind: 'directory' }, ...Array.from({ length: 80 }, (_, i) => ({ name: `example-${i}.ts`, path: `example-${i}.ts`, kind: 'file', size: 25 }))]
const errors = [], results = []
let api, service, server, browser, output = ''
const running = child => child && child.exitCode === null && child.signalCode === null
async function until(fn, label) {
  const deadline = Date.now() + 30000
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await delay(30) }
  throw new Error('Timeout: ' + label + '\n' + output)
}
async function alignedButtons(page, label) {
  let boxes
  await until(async () => {
    boxes = await page.evaluate(() => {
      const rect = selector => {
        const node = document.querySelector(selector)
        if (!node) return null
        const { x, y, width, height } = node.getBoundingClientRect()
        return { x, y, width, height }
      }
      return { open: rect('.workspace-panel-toggle'), close: rect('.app-drawer__close') }
    })
    return boxes.open && boxes.close && ['x', 'y', 'width', 'height'].every(key => Math.abs(boxes.open[key] - boxes.close[key]) < .75)
  }, label + ': opener and close button have the same rectangle')
  return boxes.open
}
async function gridLayout(page, label) {
  const grid = page.locator('.workspace-explorer__grid')
  await grid.locator('.workspace-explorer__grid-group[data-measured]').first().waitFor()
  await until(() => grid.evaluate(element => {
    const group = element.firstElementChild
    return getComputedStyle(group).gridTemplateColumns.split(/\s+/).length
      === getComputedStyle(element).gridTemplateColumns.split(/\s+/).length
  }), label + ': file groups adopt the current grid columns')
  const layout = await grid.evaluate(element => {
    const group = element.firstElementChild
    const rect = node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      return { x, y, width, height }
    }
    return {
      width: element.clientWidth, overflow: element.scrollWidth > element.clientWidth + 1,
      columns: getComputedStyle(element).gridTemplateColumns,
      groupColumns: getComputedStyle(group).gridTemplateColumns,
      first: rect(group.children[0]), second: rect(group.children[1]),
    }
  })
  assert(!layout.overflow && Math.abs(layout.first.y - layout.second.y) < 1
    && layout.second.x >= layout.first.x + layout.first.width - 1,
  label + ': file tiles share a row without overflow: ' + JSON.stringify(layout))
  return layout.columns.split(/\s+/).length
}
try {
  const project = join(temp, 'project'); await mkdir(project)
  api = await startAnnotationApiMock()
  for (const thread of api.state.threads) thread.cwd = project
  await writeFile(join(temp, 'threads.json'), JSON.stringify(api.state.threads))
  service = spawn(process.env.DEVWISP_PYTHON || 'python3', [join(root, 'tests/features/workbench/server_fixture.py'), temp], {
    env: { ...process.env, PYTHONPATH: join(root, 'server'), PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  service.stdout.on('data', chunk => output += chunk); service.stderr.on('data', chunk => output += chunk)
  const endpoints = await until(() => { try { return JSON.parse(output.split('\n').find(line => line.startsWith('{"api"'))) } catch { return false } }, 'fixture startup')
  await until(async () => { try { return (await fetch(endpoints.api + '/api/v1/workbench/context', { headers: { Authorization: 'Bearer s0-test' } })).ok } catch { return false } }, 'fixture ready')
  const build = process.env.DEVWISP_BROWSER_BUILD_DIR
  server = await createServer({ root: build || root, configFile: false, cacheDir: join(temp, 'vite'), plugins: build ? [] : [react(), tailwindcss()],
    resolve: { alias: { 'use-sync-external-store': dirname(baseUiRequire.resolve('use-sync-external-store/package.json')) } },
    server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [root, ...(build ? [build] : []), '/mnt/data/code/node_modules'] }, proxy: { '/api/v1/execution': endpoints.api, '/api/v1/workbench': endpoints.api, '/api': api.origin } },
    optimizeDeps: { noDiscovery: true, include: build ? [] : ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'qrcode', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base', '@animate-ui/react/primitives/base-ui/drawer', 'use-sync-external-store/shim', 'use-sync-external-store/shim/with-selector'] },
  })
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server'] })
  async function open({ width = 1440, theme = 'dark', floating = false, reducedMotion = 'no-preference', concurrent = false } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width < 701, isMobile: width < 701, reducedMotion })
    await context.addInitScript(({ theme, floating, concurrent }) => {
      if (window.top !== window) return
      localStorage.setItem('devwisp-token', 's0-test')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'false')
      localStorage.setItem('devwisp.workspace-explorer-presentation.v1', floating ? 'floating' : 'sidebar')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      if (!sessionStorage.getItem('drawer-seeded')) {
        sessionStorage.setItem('drawer-seeded', '1')
        sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: concurrent ? [0, 1] : [0], selectedPaneIndex: 0, threadIdsByPane: { 0: 'annotation-alpha', ...(concurrent ? { 1: 'annotation-beta' } : {}) }, enginesByPane: { 0: 'codex', 1: 'codex' }, panes: [{ kind: 'chat', index: 0 }, ...(concurrent ? [{ kind: 'chat', index: 1 }] : [])], selectedWorkspacePane: 'chat:0' }))
      }
    }, { theme, floating, concurrent })
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: project, threadSubscriptions: true }))
    }))
    const page = await context.newPage(); page.setDefaultTimeout(15000); page.setDefaultNavigationTimeout(60000); page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/v1/watchdog', route => route.fulfill({ json: {
      settings: { enabled: false, until: null }, running: false, events: [],
    } }))
    await page.route('**/api/v1/workgroups', route => route.fulfill({ json: [] }))
    await page.route('**/api/v1/codex/workspace/**', async route => {
      const url = new URL(route.request().url()), path = url.searchParams.get('path') || ''
      if (url.pathname.endsWith('/tree')) return route.fulfill({ json: { cwd: project, path, entries: path === 'docs' ? [{ name: 'readme.md', path: 'docs/readme.md', kind: 'file', size: 10 }] : entries, nextOffset: null, truncated: false } })
      if (url.pathname.endsWith('/file')) return route.fulfill({ json: { path, content: 'const original = true\n', size: 22, revision: 'drawer-1' } })
      if (url.pathname.endsWith('/search')) return route.fulfill({ json: { files: [], fileCount: 0, matchCount: 0, truncated: false } })
      return route.abort()
    })
    await page.goto(server.resolvedUrls.local[0] + (build ? '' : 'tests/features/workbench/app.html'))
    await page.locator('.message-composer textarea:visible').waitFor().catch(async error => {
      console.error('Workspace drawer startup:', JSON.stringify({ errors, body: (await page.locator('body').innerText()).slice(0, 2000), output }))
      throw error
    })
    return { page, context }
  }
  const { page, context } = await open()
  const explorer = page.locator('#workspace-explorer-panel'), drawer = page.getByRole('dialog', { name: '文件浏览器', exact: true })
  const trigger = page.getByRole('button', { name: '打开文件浮窗', exact: true })
  await explorer.getByRole('button', { name: 'docs', exact: true }).waitFor().catch(async error => {
    console.error('Workspace sidebar:', JSON.stringify({ errors, body: (await page.locator('body').innerText()).slice(0, 3000) }))
    throw error
  })
  assert.equal(await drawer.count(), 0, 'docked sidebar is not a dialog')
  assert.equal(await page.getByRole('button', { name: '开发工具', exact: true }).count(), 0)
  assert.equal(await page.locator('#workbench-tools-dialog').count(), 0)
  results.push('Single chat: removed development tools entry stays absent')
  const chatWidth = (await page.locator('.remote-workspace').boundingBox()).width
  await explorer.getByRole('button', { name: '网格布局', exact: true }).click()
  await explorer.getByRole('button', { name: 'example-1.ts', exact: true }).click({ modifiers: ['Control'] })
  await explorer.getByRole('button', { name: '在浮窗中打开文件区', exact: true }).click()
  await drawer.waitFor()
  assert.equal(await explorer.getByRole('button', { name: '固定到右侧栏', exact: true }).count(), 0)
  assert.equal(await explorer.getByRole('button', { name: '在浮窗中打开文件区', exact: true }).count(), 0)
  await until(async () => Math.abs(1440 - (await drawer.boundingBox()).x - (await drawer.boundingBox()).width - 8) < 1, 'drawer entered from right')
  assert((await page.locator('.remote-workspace').boundingBox()).width > chatWidth, 'floating drawer frees sidebar width')
  assert.equal(await explorer.locator('.workspace-explorer__entry--selected').count(), 1)
  assert.equal(await explorer.getByRole('button', { name: '网格布局', exact: true }).getAttribute('aria-pressed'), 'true')
  const initialColumns = await gridLayout(page, 'Floating grid')
  const resize = drawer.getByRole('separator', { name: '调整文件浏览器宽度', exact: true })
  const initialWidth = (await drawer.boundingBox()).width
  const edge = await resize.boundingBox()
  await page.mouse.move(edge.x + 4, edge.y + 100); await page.mouse.down()
  await page.mouse.move(edge.x - 136, edge.y + 100, { steps: 12 }); await page.mouse.up()
  assert(Math.abs((await drawer.boundingBox()).width - initialWidth - 140) < 2, 'dragging the left edge expands the drawer')
  assert(await drawer.isVisible(), 'resizing must not swipe-dismiss the drawer')
  await resize.press('ArrowRight')
  const savedWidth = (await drawer.boundingBox()).width
  assert(Math.abs(savedWidth - initialWidth - 116) < 2, 'keyboard adjusts width')
  assert.equal(await page.evaluate(() => Number(localStorage.getItem('devwisp.workspace-drawer-width.v1'))), savedWidth)
  await page.reload(); await explorer.getByRole('button', { name: 'docs', exact: true }).waitFor()
  await explorer.getByRole('button', { name: '在浮窗中打开文件区', exact: true }).click(); await drawer.waitFor()
  assert(Math.abs((await drawer.boundingBox()).width - savedWidth) < 2, 'saved width survives reload')
  await resize.press('Home'); assert.equal(Math.round((await drawer.boundingBox()).width), 320)
  const narrowColumns = await gridLayout(page, 'Minimum-width grid')
  await resize.press('End'); assert.equal(Math.round((await drawer.boundingBox()).width), 1100)
  assert(await gridLayout(page, 'Maximum-width grid') > narrowColumns, 'widening the drawer adds grid columns')
  await page.setViewportSize({ width: 900, height: 1000 })
  await until(async () => (await drawer.boundingBox()).width <= 884, 'viewport width clamp')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await until(async () => Math.abs((await drawer.boundingBox()).width - 1100) < 2, 'preferred width returns on a larger viewport')
  await resize.dblclick(); assert.equal(Math.round((await drawer.boundingBox()).width), 560)
  assert.equal(await gridLayout(page, 'Reset-width grid'), initialColumns)
  assert.equal(await page.evaluate(() => localStorage.getItem('devwisp.workspace-drawer-width.v1')), null)
  assert.equal(await drawer.getAttribute('data-resizing'), null)
  await alignedButtons(page, 'After pointer, keyboard and viewport resizing')
  results.push('Width: pointer and keyboard resizing, no swipe conflict, persistence, viewport limits and double-click reset')
  const firstTree = await explorer.locator('.workspace-explorer__tree').elementHandle()
  await explorer.getByRole('button', { name: '在目录中查找', exact: true }).click()
  const search = explorer.getByRole('textbox', { name: '目录查找内容', exact: true })
  await search.fill('keep search')
  await drawer.getByRole('button', { name: '关闭文件浏览器', exact: true }).click()
  await drawer.waitFor({ state: 'hidden' })
  await trigger.click(); await drawer.waitFor()
  assert.equal(await search.inputValue(), 'keep search')
  assert(await firstTree.evaluate(element => element === document.querySelector('.workspace-explorer__tree')), 'reopening preserves DOM and component state')
  await page.keyboard.press('Escape')
  await search.waitFor({ state: 'hidden' }); assert(await drawer.isVisible(), 'Escape closes search first')
  await explorer.getByRole('button', { name: 'example-1.ts', exact: true }).click({ button: 'right' })
  await page.getByRole('menu').waitFor(); await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'hidden' }); assert(await drawer.isVisible(), 'Escape closes the menu first')
  await explorer.locator('.workspace-explorer__tree').evaluate(element => { element.scrollTop = 200 })
  await drawer.getByRole('button', { name: '关闭文件浏览器', exact: true }).click()
  await drawer.waitFor({ state: 'hidden' })
  await trigger.click(); await drawer.waitFor()
  assert.equal(await explorer.locator('.workspace-explorer__tree').evaluate(element => element.scrollTop), 200)
  await drawer.getByRole('button', { name: '关闭文件浏览器', exact: true }).click()
  await drawer.waitFor({ state: 'hidden' }); await until(() => trigger.evaluate(element => element === document.activeElement), 'focus returns to trigger')
  await trigger.click(); await drawer.waitFor()
  await explorer.getByRole('button', { name: 'example-2.ts', exact: true }).scrollIntoViewIfNeeded()
  await explorer.getByRole('button', { name: 'example-2.ts', exact: true }).click()
  const editor = page.getByRole('textbox', { name: '编辑文件 example-2.ts', exact: true })
  await editor.fill('unsaved contents')
  // The editor is in front; use the toolbar toggle to preserve its unsaved draft.
  await page.getByRole('button', { name: '收起文件浮窗', exact: true }).evaluate(button => button.click())
  await drawer.waitFor({ state: 'hidden' })
  assert.equal(await editor.inputValue(), 'unsaved contents')
  await trigger.evaluate(button => button.click()); await drawer.waitFor()
  assert.equal(await editor.inputValue(), 'unsaved contents')
  page.on('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '关闭工作区文件预览', exact: true }).click()
  assert(await drawer.isVisible(), 'closing an editor keeps its browser open')
  await page.mouse.click(300, 800); await drawer.waitFor({ state: 'hidden' })
  await trigger.click(); await drawer.waitFor()
  await until(async () => (await drawer.boundingBox()).x < 880, 'entrance settled')
  const header = await drawer.locator('.app-drawer__title').boundingBox()
  await page.mouse.move(header.x + 30, header.y + 10); await page.mouse.down()
  await page.mouse.move(header.x + 350, header.y + 10, { steps: 12 }); await page.mouse.up()
  await drawer.waitFor({ state: 'hidden' })
  results.push('Desktop: no pin control, state/DOM preservation on reopen, layered Escape, focus return, unsaved preview, backdrop and swipe dismissal')
  await context.close()
  for (const theme of ['light', 'dark', 'warm', 'pixel', 'retro', 'chinese-retro', 'custom']) {
    const { page, context } = await open({ theme, floating: true })
    const drawer = page.getByRole('dialog', { name: '文件浏览器', exact: true })
    await drawer.waitFor(); await page.locator('#workspace-explorer-panel').getByRole('button', { name: 'docs', exact: true }).waitFor()
    assert.equal(await drawer.getByRole('button', { name: '固定到右侧栏', exact: true }).count(), 0, theme + ' has no pin control')
    await drawer.getByRole('button', { name: '网格布局', exact: true }).click()
    await gridLayout(page, theme + ' grid')
    assert(await drawer.evaluate(element => element.scrollWidth <= element.clientWidth + 1), theme + ' overflow')
    assert(await page.locator('.workspace-explorer__tree').evaluate(element => element.clientHeight > 200), theme + ' tree height')
    if (process.env.DEVWISP_QA_OUTPUT && ['dark', 'light'].includes(theme)) {
      await mkdir(process.env.DEVWISP_QA_OUTPUT, { recursive: true }); await page.screenshot({ path: join(process.env.DEVWISP_QA_OUTPUT, 'drawer-' + theme + '.png') })
    }
    const target = await alignedButtons(page, theme)
    const x = target.x + target.width / 2, y = target.y + target.height / 2
    await page.mouse.click(x, y); await drawer.waitFor({ state: 'hidden' })
    await page.mouse.click(x, y); await drawer.waitFor()
    await alignedButtons(page, theme + ' reopened at the same click position')
    await page.setViewportSize({ width: 1000, height: 900 })
    await alignedButtons(page, theme + ' narrower viewport')
    await gridLayout(page, theme + ' narrower grid')
    await page.locator('.workspace-panel-toggle').evaluate(button => { button.style.width = '37px'; button.style.height = '37px' })
    await alignedButtons(page, theme + ' changed header button size')
    await page.keyboard.press('Escape'); await drawer.waitFor({ state: 'hidden' })
    results.push(theme + ': layout, aligned open/close targets, same-position clicks, viewport and button size changes, Escape'); await context.close()
  }
  {
    const { page, context } = await open({ floating: true, concurrent: true })
    const drawer = page.getByRole('dialog', { name: '文件浏览器', exact: true })
    await drawer.waitFor()
    await page.locator('.workspace-pane-toolbar .workspace-panel-toggle').waitFor()
    await drawer.getByRole('button', { name: '网格布局', exact: true }).click()
    await gridLayout(page, 'Concurrent grid')
    await alignedButtons(page, 'Concurrent workspace toolbar')
    await drawer.getByRole('separator', { name: '调整文件浏览器宽度', exact: true }).press('Home')
    await gridLayout(page, 'Concurrent minimum-width grid')
    await alignedButtons(page, 'Concurrent minimum drawer width')
    results.push('Concurrent: toolbar opener and close button remain aligned at minimum width')
    await context.close()
  }
  {
    const { page, context } = await open({ floating: true, reducedMotion: 'reduce' })
    const drawer = page.getByRole('dialog', { name: '文件浏览器', exact: true }); await drawer.waitFor()
    const timing = await drawer.evaluate(element => getComputedStyle(element).transitionDuration)
    assert(timing.split(',').every(value => parseFloat(value) <= .001))
    await drawer.getByRole('button', { name: '关闭文件浏览器', exact: true }).click(); await drawer.waitFor({ state: 'hidden' })
    results.push('Reduced motion'); await context.close()
  }
  {
    const { page, context } = await open({ width: 390, floating: true })
    assert.equal(await page.getByRole('button', { name: '开发工具', exact: true }).count(), 0)
    await page.getByRole('button', { name: '打开文件树', exact: true }).click()
    const explorer = page.locator('#workspace-explorer-panel'); await explorer.getByRole('button', { name: 'docs', exact: true }).waitFor()
    assert.equal(await page.getByRole('dialog', { name: '文件浏览器', exact: true }).count(), 0)
    await explorer.getByRole('button', { name: '网格布局', exact: true }).click()
    await gridLayout(page, 'Mobile grid')
    await explorer.getByRole('button', { name: 'docs', exact: true }).click()
    await explorer.getByRole('button', { name: 'readme.md', exact: true }).waitFor()
    await explorer.getByRole('button', { name: '关闭文件窗口', exact: true }).click()
    results.push('Mobile: removed tools entry stays absent; file button and folder navigation work'); await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: results, pageErrors: errors }, null, 2))
} finally {
  await browser?.close(); await server?.close(); await api?.close()
  if (running(service)) { service.kill('SIGTERM'); await until(() => !running(service), 'fixture exit').catch(async () => { service.kill('SIGKILL'); await until(() => !running(service), 'fixture kill') }) }
  await rm(temp, { recursive: true, force: true })
}
