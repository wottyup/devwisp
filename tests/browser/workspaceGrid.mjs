import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-workspace-grid-'))
const errors = [], reads = []
const roots = [{ name: 'docs', path: 'docs', kind: 'directory' }, ...Array.from({ length: 32 }, (_, i) => ({ name: i ? `example-file-${i}.ts` : 'very-long-file-name-that-must-wrap-without-widening-the-window.md', path: i ? `example-file-${i}.ts` : 'long.md', kind: 'file', size: 1234 }))]
let browser, server
try {
  await cp(join(repo, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(repo, 'public'), join(qa, 'public'), { recursive: true })
  await writeFile(join(qa, 'app.tsx'), (await readFile(new URL('./groupParityApp.fixture.tsx', import.meta.url), 'utf8')).replace('const [group, setGroup]', 'window.qaSetTheme = (name) => setTheme((current) => ({ ...current, theme: name })); const [group, setGroup]'))
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  async function open(width) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 701 })
    page.setDefaultTimeout(12000)
    page.on('pageerror', (error) => { errors.push(error.message); console.log(error.stack) })
    await page.addInitScript((mobile) => {
      window.qaTasks = []
      if (mobile) {
        localStorage.setItem('devwisp.workspace-explorer-view.v1', 'grid')
        localStorage.setItem('devwisp.workspace-explorer-presentation.v1', 'floating')
      }
    }, width < 701)
    await page.routeWebSocket('**', (socket) => socket.onMessage((message) => {
      const data = JSON.parse(String(message))
      if (data.type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('**/api/**', async (route) => {
      const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
      let json = {}
      if (path.endsWith('/workspace/tree')) {
        const directory = url.searchParams.get('path') || ''; reads.push(directory)
        json = { cwd: '/qa', path: directory, entries: directory === 'docs' ? [{ name: 'readme.md', path: 'docs/readme.md', kind: 'file', size: 12 }] : roots, nextOffset: null, truncated: false }
      } else if (path.endsWith('/workspace/file')) json = { path: url.searchParams.get('path'), content: '# Test file\n', size: 12, revision: 'qa-1' }
      else if (path.endsWith('/workspace/search')) json = { files: [], fileCount: 0, matchCount: 0, truncated: false }
      else if (path.endsWith('/threads') || path.endsWith('/models')) json = []
      else if (path.endsWith('/claude/status')) json = { available: true }
      else if (path.endsWith('/deepseek/status')) json = { available: true, models: [] }
      else if (path.endsWith('/antigravity/status')) json = { installed: true, available: false, authenticated: null, models: [], error: null }
      else if (path.endsWith('/codex/status')) json = { available: true, connected: true, workspace: '/qa' }
      else if (path.endsWith('/pins')) json = { thread_ids: [] }
      else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
      else if (path.endsWith('/translation/config')) json = { providers: {} }
      else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json })
    })
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    return page
  }

  const page = await open(1440)
  const explorer = page.locator('#workspace-explorer-panel')
  await explorer.getByRole('button', { name: 'docs', exact: true }).waitFor()
  assert.equal(await page.getByRole('dialog', { name: '文件浏览器', exact: true }).count(), 0)
  const initialWidth = (await page.locator('.remote-workspace').boundingBox()).width
  await explorer.getByRole('button', { name: '网格布局', exact: true }).click()
  const grid = explorer.locator('.workspace-explorer__grid')
  assert.equal(await grid.locator('.workspace-explorer__entry').count(), 33)
  await explorer.getByRole('button', { name: 'docs', exact: true }).click()
  await grid.getByRole('button', { name: 'readme.md', exact: true }).waitFor()
  assert(reads.includes('docs'))
  await explorer.getByRole('button', { name: '新建或管理文件', exact: true }).click()
  assert.equal(await page.locator('.workspace-file-context-menu__name').innerText(), 'docs')
  await page.keyboard.press('Escape')
  await explorer.getByRole('button', { name: '上级', exact: true }).click()
  await grid.getByRole('button', { name: 'docs', exact: true }).waitFor()
  await grid.getByRole('button', { name: 'example-file-1.ts', exact: true }).click({ modifiers: ['Control'] })
  await grid.getByRole('button', { name: 'example-file-2.ts', exact: true }).click({ modifiers: ['Control'] })
  assert.equal(await grid.locator('.workspace-explorer__entry--selected').count(), 2)
  await grid.getByRole('button', { name: 'example-file-2.ts', exact: true }).click({ button: 'right' })
  assert.match(await page.locator('.workspace-file-context-menu__name').innerText(), /已选 2 项/)
  await page.keyboard.press('Escape')
  await explorer.getByRole('button', { name: '在浮窗中打开文件区', exact: true }).click()
  const window = page.getByRole('dialog', { name: '文件浏览器', exact: true })
  await window.waitFor()
  assert((await page.locator('.remote-workspace').boundingBox()).width > initialWidth + 250)
  await page.waitForFunction(() => document.querySelector('.workspace-browser-panel').clientWidth > 320)
  const columns = () => grid.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length)
  const wideColumns = await columns()
  const corner = window.getByRole('button', { name: '从右下角调整浮窗大小', exact: true })
  await corner.focus()
  for (let i = 0; i < 7; i++) await corner.press('Shift+ArrowLeft')
  assert(await columns() < wideColumns, 'column count follows window width')
  for (let i = 0; i < 7; i++) await corner.press('Shift+ArrowRight')
  assert(await columns() >= wideColumns - 1)
  const pointerStart = await window.boundingBox()
  const dragHandle = await window.getByRole('button', { name: '移动浮窗', exact: true }).boundingBox()
  await page.mouse.move(dragHandle.x + dragHandle.width / 2, dragHandle.y + dragHandle.height / 2)
  await page.mouse.down(); await page.mouse.move(dragHandle.x + dragHandle.width / 2 + 30, dragHandle.y + dragHandle.height / 2 + 12, { steps: 8 }); await page.mouse.up()
  assert((await window.boundingBox()).x > pointerStart.x + 20, 'pointer dragging moves the window')
  const resizeStart = await window.boundingBox()
  const grip = await corner.boundingBox()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down(); await page.mouse.move(grip.x + grip.width / 2 - 40, grip.y + grip.height / 2 - 40, { steps: 8 }); await page.mouse.up()
  assert((await window.boundingBox()).width < resizeStart.width - 30, 'pointer resizing changes window width')
  assert((await window.boundingBox()).height < resizeStart.height - 30, 'pointer resizing changes window height')
  const beforeMove = await window.boundingBox()
  const move = window.getByRole('button', { name: '移动浮窗', exact: true })
  await move.focus(); await move.press('ArrowRight'); await move.press('ArrowDown')
  assert((await window.boundingBox()).x > beforeMove.x)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('devwisp:chat-overlay-layout:workspace-explorer')))
  assert(saved.rect.width > 320)
  await explorer.getByRole('button', { name: '在目录中查找', exact: true }).click()
  await explorer.getByRole('textbox', { name: '目录查找内容', exact: true }).fill('retained search')
  await explorer.getByRole('button', { name: '固定到右侧栏', exact: true }).click()
  assert.equal(await explorer.getByRole('textbox', { name: '目录查找内容', exact: true }).inputValue(), 'retained search')
  await explorer.getByRole('button', { name: '在浮窗中打开文件区', exact: true }).click()
  await explorer.getByRole('button', { name: '关闭目录查找', exact: true }).click()
  await grid.getByRole('button', { name: 'example-file-3.ts', exact: true }).click()
  const editor = page.getByRole('textbox', { name: '编辑文件 example-file-3.ts', exact: true })
  await editor.fill('unsaved draft')
  // Move the editor aside so its foreground window does not cover the browser controls.
  const preview = page.getByRole('dialog', { name: '工作区文件预览', exact: true })
  const previewMove = preview.getByRole('button', { name: '移动浮窗', exact: true })
  await previewMove.focus()
  for (let i = 0; i < 8; i++) await previewMove.press('Shift+ArrowDown')
  await window.getByRole('button', { name: '移动浮窗', exact: true }).focus()
  await window.getByRole('button', { name: '移动浮窗', exact: true }).click()
  await explorer.getByRole('button', { name: '固定到右侧栏', exact: true }).click()
  assert.equal(await editor.inputValue(), 'unsaved draft')
  await explorer.getByRole('button', { name: '在浮窗中打开文件区', exact: true }).click()
  assert.equal(await editor.inputValue(), 'unsaved draft')
  await window.getByRole('button', { name: '关闭文件浏览器', exact: true }).click()
  assert.equal(await editor.inputValue(), 'unsaved draft')
  await page.getByRole('button', { name: '打开文件浮窗', exact: true }).click()
  page.on('dialog', (dialog) => dialog.accept())
  await editor.focus() // Keyboard focus raises the editor above the file browser.
  await page.getByRole('button', { name: '关闭工作区文件预览', exact: true }).click()
  await page.reload(); await window.waitFor(); await grid.getByRole('button', { name: 'docs', exact: true }).waitFor()
  const restored = await window.boundingBox()
  assert(Math.abs(restored.width - saved.rect.width) < 2)
  assert(Math.abs(restored.x - (saved.rect.x + (await page.locator('.remote-sidebar').boundingBox()).width)) < 2)
  assert.equal(await explorer.getByRole('button', { name: '网格布局', exact: true }).getAttribute('aria-pressed'), 'true')
  for (const theme of ['warm', 'light', 'dark', 'pixel', 'retro', 'chinese-retro', 'custom']) {
    await page.evaluate((theme) => window.qaSetTheme(theme), theme)
    await page.locator(`.remote-shell--theme-${theme}`).waitFor()
    assert(await explorer.getByRole('button', { name: '网格布局', exact: true }).isVisible())
    assert(await grid.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
  }
  await page.evaluate(() => window.qaSetTheme('warm'))
  await page.locator('.remote-shell--theme-warm').waitFor()
  if (process.env.DEVWISP_QA_OUTPUT) { await mkdir(process.env.DEVWISP_QA_OUTPUT, { recursive: true }); await page.screenshot({ path: join(process.env.DEVWISP_QA_OUTPUT, 'desktop.png') }) }
  await page.close()
  console.log('Desktop grid, responsive columns, docking, search/editor preservation and geometry restoration passed')

  const mobile = await open(390)
  await mobile.getByRole('button', { name: '打开文件树', exact: true }).click()
  const drawer = mobile.locator('#workspace-explorer-panel')
  await drawer.getByRole('button', { name: 'docs', exact: true }).waitFor()
  assert.equal(await mobile.getByRole('dialog', { name: '文件浏览器', exact: true }).count(), 0)
  assert.equal(await drawer.getByRole('button', { name: '固定到右侧栏', exact: true }).count(), 0)
  assert(await drawer.locator('.workspace-explorer__grid').evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
  await drawer.getByRole('button', { name: 'docs', exact: true }).click()
  await drawer.getByRole('button', { name: 'readme.md', exact: true }).waitFor()
  await drawer.getByRole('button', { name: '列表布局', exact: true }).click()
  await drawer.getByRole('button', { name: '网格布局', exact: true }).click()
  if (process.env.DEVWISP_QA_OUTPUT) await mobile.screenshot({ path: join(process.env.DEVWISP_QA_OUTPUT, 'mobile.png') })
  await drawer.getByRole('button', { name: '关闭文件窗口', exact: true }).click()
  await mobile.close()
  assert.deepEqual(errors, [])
  console.log('Mobile drawer and grid navigation passed with a saved desktop floating preference')
} catch (error) {
  if (process.env.DEVWISP_QA_OUTPUT && browser) {
    await mkdir(process.env.DEVWISP_QA_OUTPUT, { recursive: true })
    for (const [index, page] of browser.contexts().flatMap((context) => context.pages()).entries()) {
      await page.screenshot({ path: join(process.env.DEVWISP_QA_OUTPUT, `failure-${index}.png`) }).catch(() => {})
    }
  }
  throw error
} finally {
  await browser?.close(); await server?.close(); await rm(qa, { recursive: true, force: true })
}
