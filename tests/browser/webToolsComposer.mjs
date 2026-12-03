import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-web-tools-composer-'))
const playwrightModule = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const chromium = playwrightModule.chromium ?? playwrightModule.default?.chromium
const errors = []

let browser, server
let capsFail = false
let provider = 'none'
const defaultCaps = {
  engines: { codex: { search: false, fetch: false }, 'claude-code': { search: true, fetch: true },
    'deepseek-harness': { search: true, fetch: true }, antigravity: { search: true, fetch: true } },
  group: { search: false, fetch: false },
}

try {
  await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
  await cp(new URL('./webToolsComposer.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })

  async function installMockApi(page) {
    await page.route('**/api/**', async (route) => {
      const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
      let json = {}
      if (path.endsWith('/web-tools/capabilities')) {
        if (capsFail) return route.fulfill({ status: 500, json: { detail: 'Temporarily unavailable' } })
        json = defaultCaps
      } else if (path.endsWith('/web-tools/settings')) {
        json = { provider, endpoint: '', allowPrivateNetwork: false, hasApiKey: false, configured: provider !== 'none' }
      } else if (path.endsWith('/threads') || path.endsWith('/models')) json = []
      else if (path.endsWith('/claude/status')) json = { available: true }
      else if (path.endsWith('/deepseek/status')) json = { available: true, models: [] }
      else if (path.endsWith('/antigravity/status')) json = { installed: true, available: false, authenticated: null, models: [], error: null }
      else if (path.endsWith('/codex/status')) json = { available: true, connected: true, workspace: '/qa' }
      else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [] }
      else json = { ok: true }
      return route.fulfill({ json })
    })
  }

  const switchBtns = (page) => page.locator('.composer-web-tools__switch')
  const searchSwitch = (page) => switchBtns(page).nth(0)
  const fetchSwitch = (page) => switchBtns(page).nth(1)
  const note = (page) => page.locator('.composer-web-tools__note')

  async function sendMessage(page, text) {
    const input = page.locator('.message-composer input[type="text"], .message-composer textarea').first()
    await input.fill(text)
    await input.press('Enter')
    await page.waitForTimeout(150)
  }

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.stack || error.message))
  await installMockApi(page)
  await page.goto(process.env.DEVWISP_BROWSER_URL || server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await switchBtns(page).first().waitFor({ state: 'attached' })
  await page.waitForTimeout(300)

  // Default all-off, Antigravity supported. Search unconfigured hint is visible.
  assert.equal(await searchSwitch(page).getAttribute('aria-checked'), 'false')
  assert.equal(await fetchSwitch(page).getAttribute('aria-checked'), 'false')
  assert.equal(await searchSwitch(page).isEnabled(), true)
  assert.equal(await fetchSwitch(page).isEnabled(), true)
  assert.match(await note(page).innerText(), /共享搜索尚未配置/)

  // Search is independently configured; fetch remains available without it.
  provider = 'searxng'
  await page.reload({ waitUntil: 'domcontentloaded' })
  await switchBtns(page).first().waitFor({ state: 'attached' })
  await page.waitForTimeout(300)

  // Enable search only; snapshot must reach onSend exactly as selected.
  await searchSwitch(page).click()
  assert.equal(await searchSwitch(page).getAttribute('aria-checked'), 'true')
  await sendMessage(page, '搜索一下')
  let sent = await page.evaluate(() => window.qaSentInputs())
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].webTools, { search: true, fetch: false })

  // Enable fetch too; both carried in the snapshot.
  await fetchSwitch(page).click()
  await sendMessage(page, '读取页面')
  sent = await page.evaluate(() => window.qaSentInputs())
  assert.deepEqual(sent[1].webTools, { search: true, fetch: true })

  // Turning both off preserves the explicit all-off intent.
  await searchSwitch(page).click()
  await fetchSwitch(page).click()
  await sendMessage(page, '普通消息')
  sent = await page.evaluate(() => window.qaSentInputs())
  assert.deepEqual(sent[2].webTools, { search: false, fetch: false })

  // Codex has no shared-tool controls; another engine's selection stays scoped.
  await fetchSwitch(page).click()
  await page.evaluate(() => window.qaSetEngine('codex'))
  await page.locator('.composer-web-tools').waitFor({ state: 'detached' })
  await sendMessage(page, 'Codex ordinary message')
  sent = await page.evaluate(() => window.qaSentInputs())
  assert.equal('webTools' in sent.at(-1), false)
  assert.deepEqual(await page.evaluate(() => window.qaGetWebTools()), { search: false, fetch: true })
  await page.evaluate(() => window.qaSetEngine('antigravity'))
  await fetchSwitch(page).waitFor()
  assert.equal(await fetchSwitch(page).getAttribute('aria-checked'), 'true')
  assert.equal(await fetchSwitch(page).isEnabled(), true)

  // Native-tool composers hide shared controls and ignore legacy selections.
  await searchSwitch(page).click()
  assert.deepEqual(await page.evaluate(() => window.qaGetWebTools()), { search: true, fetch: true })
  for (const engine of ['claude-code', 'deepseek-harness']) {
    await page.evaluate(engine => window.qaSetEngine(engine), engine)
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 })
      for (const preset of (engine === 'claude-code' ? ['standard'] : ['standard', 'minimal', 'cordis', 'ptc', 'legacy'])) {
        await page.evaluate(preset => window.qaSetPreset(preset), preset)
        await page.locator('.composer-web-tools').waitFor({ state: 'detached' })
        const count = (await page.evaluate(() => window.qaSentInputs())).length
        await sendMessage(page, `Native tools ${engine} ${width} ${preset}`)
        sent = await page.evaluate(() => window.qaSentInputs())
        assert.equal(sent.length, count + 1)
        assert.deepEqual(sent.at(-1).webTools, { search: false, fetch: false })
        assert.deepEqual(await page.evaluate(() => window.qaGetWebTools()), { search: true, fetch: true })
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.evaluate(() => window.qaSetEngine('antigravity'))
  await searchSwitch(page).waitFor()
  assert.equal(await searchSwitch(page).getAttribute('aria-checked'), 'true')
  assert.equal(await fetchSwitch(page).getAttribute('aria-checked'), 'true')

  // Capability failure shows a retry entry and never claims support.
  capsFail = true
  await page.reload({ waitUntil: 'domcontentloaded' })
  await installMockApi(page)
  await switchBtns(page).first().waitFor({ state: 'attached' })
  await page.waitForTimeout(300)
  assert.equal(await searchSwitch(page).isEnabled(), false)
  assert.match(await note(page).innerText(), /读取共享工具能力失败/)
  assert.equal(await page.locator('.composer-web-tools__retry').count(), 1)
  capsFail = false
  await page.locator('.composer-web-tools__retry').click()
  await page.waitForFunction(() => {
    const b = document.querySelector('.composer-web-tools__switch')
    return b && !b.disabled
  }, { timeout: 5000 })
  assert.equal(await searchSwitch(page).isEnabled(), true)
  assert.equal(await fetchSwitch(page).isEnabled(), true)

  if (errors.length) throw new Error('collecting browser errors: ' + errors.join('; '))
  console.log(JSON.stringify({ passed: true, results: [{}], errors }))
} finally {
  if (browser) await browser.close()
  if (server) await server.close()
  await rm(qa, { recursive: true, force: true })
}
