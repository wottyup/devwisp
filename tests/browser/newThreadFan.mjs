import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { historyThread, startAnnotationApiMock } from '../features/composer/annotationApiMock.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(import.meta.dirname, '../..'), temp = await mkdtemp(join(tmpdir(), 'devwisp-new-thread-rail-browser-'))
const engines = ['codex', 'claude-code', 'deepseek-harness', 'antigravity']
const labels = { codex: 'Codex', 'claude-code': 'Claude Code', 'deepseek-harness': 'DeepSeek Harness', antigravity: 'Antigravity' }
let api, server, browser
const results = []
try {
  api = await startAnnotationApiMock()
  const production = process.env.DEVWISP_NEW_THREAD_BUILD_DIR
  if (!production) {
    await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(temp, 'src'), { recursive: true })
    await cp(join(repo, 'public'), join(temp, 'public'), { recursive: true })
    await cp(join(repo, 'package.json'), join(temp, 'package.json'))
    await symlink(join(repo, 'node_modules'), join(temp, 'node_modules'), 'dir')
    await writeFile(join(temp, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
    await writeFile(join(temp, 'qa.tsx'), "import { createRoot } from 'react-dom/client'; import App from './src/App'; import './src/styles.css'; createRoot(document.getElementById('root')!).render(<App />)")
  }
  server = await createServer({ root: production || temp, configFile: false, cacheDir: join(temp, 'vite'), plugins: production ? [] : [react()],
    resolve: { alias: { '@': join(temp, 'src') } },
    optimizeDeps: { noDiscovery: true, include: production ? [] : ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base', '@animate-ui/react/icons', 'motion/react', '@animate-ui/react/primitives/base-ui/drawer'] },
    server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [temp, repo, await realpath(join(repo, 'node_modules')), ...(production ? [production] : [])] }, proxy: { '/api': api.origin } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server'] })

  async function scenario(name, run, { width = 1440, height = 1000, theme = 'dark', reducedMotion = 'no-preference', panes = 1 } = {}) {
    if (process.env.DEVWISP_NEW_THREAD_SCENARIO && !name.includes(process.env.DEVWISP_NEW_THREAD_SCENARIO)) return
    api.reset()
    api.state.threads = engines.map((engine, index) => ({ ...historyThread('alpha'), engine, id: `rail-source-${index}`, name: `Rail source ${index}` }))
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 701, reducedMotion })
    const creations = [], errors = []
    let serial = 0
    await context.addInitScript(({ theme, panes }) => {
      localStorage.setItem('devwisp-token', 'rail-fixture')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      const indexes = Array.from({ length: panes }, (_, i) => i)
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: indexes, selectedPaneIndex: 0, concurrentEnabled: panes > 1,
        threadIdsByPane: Object.fromEntries(indexes.map(i => [i, `rail-source-${i}`])), enginesByPane: Object.fromEntries(indexes.map(i => [i, ['codex', 'claude-code', 'deepseek-harness', 'antigravity'][i]])),
        panes: indexes.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: 'chat:0' }))
    }, { theme, panes })
    await context.route('**/api/v1/workbench/context', route => route.fulfill({ json: { ownerId: 'rail-fixture', machineId: 'fixture', connectionId: 'local', workspace: '/qa' } }))
    await context.route('**/api/v1/workbench/target', route => route.fulfill({ json: { ...route.request().postDataJSON(), machineId: 'fixture', connectionId: 'local', targetVersion: 'v1' } }))
    for (const resource of ['agent-chats', 'agent-providers', 'workgroups']) {
      await context.route(`**/api/v1/${resource}`, route => route.fulfill({ json: [] }))
    }
    await context.route('**/api/v1/watchdog', route => route.fulfill({ json: { revision: 1,
      settings: { instanceId: null, paused: false, until: null, timezone: 'UTC', briefingTime: '08:00', targets: [] },
      lastCheckAt: Math.floor(Date.now() / 1000), nextCheckAt: null, lastSuccessAt: null, stale: false,
      attention: 0, error: null, observations: [], briefings: [], events: [], before: null } }))
    await context.route('**/api/v1/codex/models', route => route.fulfill({ json: [{ id: 'codex-model', model: 'codex-model', displayName: 'Codex Model', isDefault: true, supportedReasoningEfforts: [], inputModalities: ['text'] }] }))
    await context.route('**/api/v1/claude/models', route => route.fulfill({ json: [{ value: 'default', label: 'Claude Default' }] }))
    await context.route('**/api/v1/deepseek/status', route => route.fulfill({ json: { available: true, hasApiKey: true, model: 'harness-model', models: [{ model: 'harness-model', displayName: 'Harness Model' }] } }))
    await context.route('**/api/v1/antigravity/status', route => route.fulfill({ json: { installed: true, available: true, authenticated: true, models: [{ id: 'ag-model', model: 'ag-model', displayName: 'AG Model', isDefault: true, supportedReasoningEfforts: [], inputModalities: ['text'] }] } }))
    await context.route('**/api/v1/codex/threads', route => {
      if (route.request().method() !== 'POST') return route.fallback()
      const body = route.request().postDataJSON(); creations.push(body)
      const thread = { id: `rail-created-${++serial}`, engine: body.engine, name: `Created ${serial}`, cwd: '/qa', status: { type: 'idle' }, turns: [] }
      api.state.threads.push(thread)
      return route.fulfill({ json: thread })
    })
    const sockets = []
    api.state.emit = event => sockets.forEach(socket => socket.send(JSON.stringify(event)))
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => {
      sockets.push(socket)
      socket.onMessage(raw => {
        if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
      })
    })
    const page = await context.newPage(); page.setDefaultTimeout(15_000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error' && message.text().includes('页面恢复边界捕获 React 异常')) errors.push(message.text()) })
    const trigger = () => page.locator('.composer-new-thread-trigger')
    const option = engine => page.getByRole('menuitem', { name: `新建 ${labels[engine]}对话`, exact: true })
    const open = async () => {
      await trigger().click()
      await option('codex').waitFor()
      await page.waitForFunction(() => [...document.querySelectorAll('.composer-new-thread-rail__item')].every(button => !button.disabled))
    }
    const select = async engine => {
      const before = creations.length
      await open(); await option(engine).click()
      await page.waitForFunction(expected => document.querySelector('.remote-chat__title strong')?.textContent === `Created ${expected}`, before + 1)
      assert.equal(creations.length, before + 1)
      assert.equal(creations.at(-1).engine, engine)
      assert.ok(creations.at(-1).request_id)
      assert.equal(await page.locator('.message-composer textarea').inputValue(), '')
    }
    try {
      await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await page.locator('article[data-message-id="alpha-reply"]').first().waitFor({ timeout: 60_000 })
      await run({ page, context, trigger, option, open, select, creations, emit: api.state.emit })
      assert.deepEqual(errors, [])
      results.push(name); console.log('PASS ' + name)
    } catch (error) {
      console.error({ scenario: name, error: error.message, errors, creations,
        input: await page.locator('.message-composer textarea').inputValue().catch(() => 'unavailable'),
        alerts: await page.getByRole('alert').allTextContents(), body: (await page.locator('body').innerText()).slice(-1200) })
      throw error
    } finally { await context.close() }
  }

  await scenario('all 16 source and destination engine combinations create the selected engine and preserve source drafts', async ({ page, select, creations }) => {
    for (const [index, source] of engines.entries()) for (const destination of engines) {
      await page.locator('.thread-row').filter({ hasText: `Rail source ${index}` }).click()
      await page.waitForFunction(title => document.querySelector('.remote-chat__title strong')?.textContent === title, `Rail source ${index}`)
      const input = page.locator('.message-composer textarea')
      await page.waitForFunction(label => document.querySelector('.message-composer textarea')?.getAttribute('aria-label')?.includes(label), labels[source])
      if (destination === engines[0]) {
        await page.waitForFunction(() => document.querySelector('.message-composer textarea')?.value === '')
        await input.fill(`Keep ${source} draft`)
      }
      await select(destination)
      await page.locator('.thread-row').filter({ hasText: `Rail source ${index}` }).click()
      await page.waitForFunction(text => document.querySelector('.message-composer textarea')?.value === text, `Keep ${source} draft`)
    }
    assert.equal(creations.length, 16)
  })

  await scenario('keyboard navigation, escape, outside click and tab dismiss the rail without creating conversations', async ({ page, trigger, option, open, creations }) => {
    await trigger().focus(); await trigger().press('ArrowDown')
    await option('codex').waitFor(); await page.waitForFunction(() => document.activeElement?.getAttribute('data-engine') === 'codex')
    await page.keyboard.press('ArrowDown'); assert.equal(await option('claude-code').evaluate(button => button === document.activeElement), true)
    await page.keyboard.press('End'); assert.equal(await option('antigravity').evaluate(button => button === document.activeElement), true)
    await page.keyboard.press('Escape'); assert.equal(await trigger().getAttribute('aria-expanded'), 'false')
    assert.equal(await trigger().evaluate(button => button === document.activeElement), true)
    await open(); await page.locator('.message-composer textarea').click(); assert.equal(await trigger().getAttribute('aria-expanded'), 'false')
    await trigger().press('ArrowDown'); await option('codex').waitFor(); await page.keyboard.press('Tab')
    assert.equal(await trigger().getAttribute('aria-expanded'), 'false')
    assert.equal(creations.length, 0)
  })

  await scenario('escape closes the rail without interrupting an active reply', async ({ page, open, trigger, emit, creations }) => {
    emit({ type: 'notification', method: 'turn/started', params: { threadId: 'rail-source-0', turn: { id: 'rail-running-turn', status: 'inProgress' } } })
    await page.locator('.send-button--interrupt').waitFor()
    await open(); await page.keyboard.press('Escape')
    assert.equal(await trigger().getAttribute('aria-expanded'), 'false')
    assert.equal(await page.locator('.send-button--interrupt').count(), 1)
    assert.equal(api.state.writes.filter(write => /\/(?:interrupt|stop)$/.test(write.path)).length, 0)
    assert.equal(creations.length, 0)
  })

  await scenario('unavailable engines stay visible and cannot create a different engine', async ({ page, context, trigger, option, creations }) => {
    await context.route('**/api/v1/claude/status', route => route.fulfill({ json: { available: false } }))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await trigger().click(); await option('claude-code').waitFor()
    await page.waitForFunction(() => document.querySelector('[data-engine="claude-code"]').disabled)
    assert.match(await option('claude-code').getAttribute('aria-description'), /不可用/)
    await option('codex').click()
    await page.waitForFunction(() => document.querySelector('.remote-chat__title strong')?.textContent === 'Created 1')
    assert.equal(creations.length, 1); assert.equal(creations[0].engine, 'codex')
  })

  await scenario('unconfigured DeepSeek and signed-out Antigravity are individually disabled', async ({ page, context, trigger, option, creations }) => {
    await context.route('**/api/v1/deepseek/status', route => route.fulfill({ json: { available: true, hasApiKey: false, models: [] } }))
    await context.route('**/api/v1/antigravity/status', route => route.fulfill({ json: { available: true, authenticated: false, models: [] } }))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await trigger().click(); await option('deepseek-harness').waitFor()
    await page.waitForFunction(() => document.querySelector('[data-engine="deepseek-harness"]').disabled && document.querySelector('[data-engine="antigravity"]').disabled)
    assert.match(await option('deepseek-harness').getAttribute('aria-description'), /API/)
    assert.match(await option('antigravity').getAttribute('aria-description'), /登录/)
    assert.equal(await option('codex').isDisabled(), false)
    assert.equal(creations.length, 0)
  })

  await scenario('failed creation keeps the source conversation and its draft, then allows retry', async ({ page, context, open, option, select, creations }) => {
    const reject = route => route.request().method() === 'POST'
      ? route.fulfill({ status: 400, json: { detail: 'Local creation rejected' } }) : route.fallback()
    await page.locator('.message-composer textarea').fill('Keep this draft after failure')
    await context.route('**/api/v1/codex/threads', reject)
    await open(); await option('claude-code').click()
    await page.locator('.remote-error').getByText('Local creation rejected', { exact: true }).waitFor()
    assert.equal(await page.locator('.remote-chat__title strong').textContent(), 'Rail source 0')
    assert.equal(await page.locator('.message-composer textarea').inputValue(), 'Keep this draft after failure')
    assert.equal(creations.length, 0)
    await context.unroute('**/api/v1/codex/threads', reject)
    await select('claude-code')
    await page.locator('.thread-row').filter({ hasText: 'Rail source 0' }).click()
    await page.waitForFunction(() => document.querySelector('.message-composer textarea')?.value === 'Keep this draft after failure')
  })

  await scenario('pending creation disables repeated activation and produces one request', async ({ page, context, open, option, trigger, creations }) => {
    let release
    const ready = new Promise(resolve => { release = resolve })
    const hold = async route => {
      if (route.request().method() !== 'POST') return route.fallback()
      await ready
      return route.fallback()
    }
    await context.route('**/api/v1/codex/threads', hold)
    try {
      await open()
      const request = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/codex/threads'))
      await option('antigravity').click(); await request
      assert.equal(await trigger().isDisabled(), true)
      await page.keyboard.press('Enter')
      assert.equal(await trigger().getAttribute('aria-expanded'), 'false')
      release()
      await page.waitForFunction(() => document.querySelector('.remote-chat__title strong')?.textContent === 'Created 1')
      assert.equal(creations.length, 1); assert.equal(creations[0].engine, 'antigravity')
    } finally { release() }
  })

  for (const [width, height, theme, reducedMotion] of [[390, 844, 'dark', 'no-preference'], [355, 720, 'light', 'reduce'], [940, 430, 'warm', 'no-preference'], [1440, 1000, 'dark', 'no-preference'], [1440, 1000, 'pixel', 'reduce'], [390, 844, 'retro', 'reduce']]) {
    await scenario(`${width}px ${theme} ${reducedMotion}: rail stays on screen and creates by touch or pointer`, async ({ page, open, option, trigger, creations }) => {
      const collapsed = await page.locator('.message-composer').boundingBox()
      await open()
      await trigger().click()
      await page.locator('.composer-new-thread-rail').waitFor({ state: 'detached' })
      const restored = await page.locator('.message-composer').boundingBox()
      assert.ok(Math.abs(restored.x - collapsed.x) < 1 && Math.abs(restored.width - collapsed.width) < 1, 'collapsing keeps the input position and width')
      await open()
      const boxes = []
      for (const engine of engines) {
        const button = option(engine)
        await button.evaluate(button => Promise.all(button.getAnimations().map(animation => animation.finished)))
        const box = await button.boundingBox(); boxes.push(box)
        assert.ok(box.x >= 0 && box.x + box.width <= width && box.height >= 24, `${engine}: ${JSON.stringify(box)}`)
        if (reducedMotion === 'reduce') assert.equal(await button.evaluate(button => getComputedStyle(button).animationName), 'none')
      }
      const composer = await page.locator('.message-composer').boundingBox()
      const rail = await page.locator('.composer-new-thread-rail').boundingBox()
      assert.ok(Math.abs(composer.x - collapsed.x) < 1 && Math.abs(composer.width - collapsed.width) < 1, 'opening does not move or narrow the input')
      assert.ok(Math.abs(rail.y - composer.y) < 1 && Math.abs(rail.height - composer.height) < 1, 'menu matches the input height and top edge')
      assert.ok(rail.x <= composer.x && rail.x >= 0 && rail.y >= 0 && rail.y + rail.height <= height, 'menu floats at the left edge within the viewport')
      assert.ok(Math.max(...boxes.map(box => box.x)) - Math.min(...boxes.map(box => box.x)) < 1, 'choices share one vertical column')
      assert.ok(boxes.every((box, index) => !index || box.y >= boxes[index - 1].y + boxes[index - 1].height), 'choices stack without overlap')
      assert.equal(await page.locator('.composer-new-thread-rail').getAttribute('aria-orientation'), 'vertical')
      if ((width === 390 || width === 1440) && theme === 'dark') {
        const resize = page.getByRole('button', { name: '调整输入框高度', exact: true })
        const dragHeight = async delta => {
          const handle = await resize.boundingBox()
          await page.mouse.move(handle.x + handle.width - 2, handle.y + handle.height / 2)
          await page.mouse.down()
          await page.mouse.move(handle.x + handle.width - 2, handle.y + handle.height / 2 - delta, { steps: 6 })
          await page.mouse.up()
          await page.waitForFunction(() => {
            const input = document.querySelector('.message-composer').getBoundingClientRect()
            const menu = document.querySelector('.composer-new-thread-rail')?.getBoundingClientRect()
            return menu && Math.abs(input.y - menu.y) < 1 && Math.abs(input.height - menu.height) < 1
          })
          assert.equal(await trigger().getAttribute('aria-expanded'), 'true', 'resizing keeps the menu open')
          const input = await page.locator('.message-composer').boundingBox()
          assert.ok(Math.abs(input.x - collapsed.x) < 1 && Math.abs(input.width - collapsed.width) < 1, 'resizing preserves the input width')
          return input.height
        }
        assert.ok(await dragHeight(90) > composer.height + 60, 'menu follows an increased input height')
        assert.ok(Math.abs(await dragHeight(-90) - composer.height) < 1, 'menu follows the input height back down')
      }
      if (process.env.DEVWISP_NEW_THREAD_SCREENSHOTS) {
        await mkdir(process.env.DEVWISP_NEW_THREAD_SCREENSHOTS, { recursive: true })
        await page.screenshot({ path: join(process.env.DEVWISP_NEW_THREAD_SCREENSHOTS, `rail-${width}-${theme}.png`) })
      }
      if (width < 701) await option('deepseek-harness').tap()
      else await option('deepseek-harness').click()
      await page.waitForFunction(() => document.querySelector('.remote-chat__title strong')?.textContent === 'Created 1')
      assert.equal(creations.length, 1); assert.equal(creations[0].engine, 'deepseek-harness')
    }, { width, height, theme, reducedMotion })
  }

  await scenario('switching a concurrent pane closes its rail and keeps both drafts isolated', async ({ page, open, trigger, creations }) => {
    await page.locator('.message-composer textarea').fill('First pane draft')
    await open()
    await page.getByRole('tab', { name: 'Rail source 1', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.message-composer textarea')?.getAttribute('aria-label')?.includes('Claude Code'))
    assert.equal(await trigger().getAttribute('aria-expanded'), 'false')
    assert.equal(await page.locator('.message-composer textarea').inputValue(), '')
    assert.equal(creations.length, 0)
    await page.getByRole('tab', { name: 'Rail source 0', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.message-composer textarea')?.value === 'First pane draft')
  }, { panes: 2 })
  console.log(JSON.stringify({ scenarios: results.length, passed: results }))
} finally {
  await browser?.close(); await server?.close(); await api?.close()
  await rm(temp, { recursive: true, force: true })
}
