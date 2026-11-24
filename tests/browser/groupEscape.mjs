import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-group-escape-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const baseline = process.env.DEVWISP_BROWSER_EXPECT_BASELINE === '1'
const scenarios = [], errors = [], controls = [], mutations = []
let browser, server, holdPause, releasePause, failPause = false, editing = false
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), JSON.stringify({ type: 'module' }))
  const component = join(qa, 'src/components/DevWispPage.tsx')
  await writeFile(component, (await readFile(component, 'utf8')).replace(/^const MessageComposer = memo\(/m, 'export const MessageComposer = memo('))
  await cp(new URL('./groupEscape.fixture.tsx', import.meta.url), join(qa, 'qa.tsx'))
  await writeFile(join(qa, 'qa.html'), '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()], server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (error) => errors.push(error.message))
  const taskStates = new Map()
  const makeTask = (id) => ({ id, kind: 'group', title: id, status: taskStates.get(id)?.status ?? 'running', cwd: '/qa',
    members: { a: { engine: 'codex', name: '甲', threadId: 'native-' + id } },
    activeMemberThreads: taskStates.get(id)?.membersActive ? { a: 'native-' + id } : {} })
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()), path = decodeURIComponent(url.pathname)
    const json = (data, status = 200) => route.fulfill({ json: data, status })
    if (path.includes('/control/')) {
      controls.push(path)
      if (holdPause) await holdPause
      if (failPause) { failPause = false; return json({ detail: '模拟暂停失败，请重试' }, 503) }
      const id = path.split('/tasks/')[1].split('/')[0]
      taskStates.set(id, { status: 'paused', membersActive: false })
      return json(makeTask(id))
    }
    if (path.includes('/collaboration/tasks/')) return json(makeTask(path.split('/tasks/')[1]))
    if (path.endsWith('/usage/local')) return json({ threadId: url.searchParams.get('thread_id'), enabledAt: 1, revision: 1,
      totals: { totalTokens: 120, inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0,
        turns: 1, reportedTurns: 1, missingTurns: 0, partialTurns: 0, activeTurns: 0 }, engines: [], models: [], daily: [], turns: [], modelOptions: [] })
    if (path.includes('/queue/')) {
      if (route.request().method() !== 'GET') mutations.push(path)
      if (path.endsWith('/edit/begin')) editing = true
      if (path.endsWith('/edit/end')) editing = false
      return json({ queue: [{ id: 'q1', text: '原排队消息', requestText: '原排队消息', images: [], documents: [], editing,
        createdAt: '2026-11-21T00:00:00Z', deliveryState: 'pending' }] })
    }
    return json({})
  })
  // Cold dependency transforms can take longer than individual UI assertions.
  await page.goto(server.resolvedUrls.local[0] + 'qa.html', { timeout: 60000 })
  const group = () => page.locator('.qa-group:not([hidden])')
  const input = () => group().locator('textarea')
  const stop = () => group().getByRole('button', { name: '停止群聊回复', exact: true })
  const configure = async (values = {}) => {
    const settings = { active: 'alpha', visible: true, status: 'running', membersActive: false, ...values }
    for (const id of ['alpha', 'beta']) taskStates.set(id, settings)
    await page.evaluate((values) => window.configure(values), settings)
    await stop().waitFor()
    await page.waitForFunction(() => !document.querySelector('.qa-group:not([hidden]) .send-button--interrupt')?.disabled)
  }
  const waitControls = async (count, settled = true) => {
    for (let attempt = 0; attempt < 100 && controls.length < count; attempt++) await page.waitForTimeout(20)
    assert.equal(controls.length, count)
    // Wait for the mocked task refresh too, so it cannot overwrite the next scenario.
    if (settled) await page.waitForFunction(() => !document.querySelector('.qa-group:not([hidden]) .send-button--interrupt'))
  }
  const unchanged = async (count) => { await page.waitForTimeout(100); assert.equal(controls.length, count) }
  await input().waitFor()
  await input().fill('草稿和附件必须保留')
  await page.evaluate(() => window.handles.alpha.current.addDocumentAttachment({ name: '草稿.md', content: '保留这个附件' }))
  await page.keyboard.press('Escape')
  if (baseline) {
    await unchanged(0)
    await stop().click()
    await waitControls(1)
    scenarios.push({ name: 'Escape missing while the existing group stop button works', reproduced: true })
  } else {
    await waitControls(1)
    assert(controls[0].endsWith('/tasks/alpha/control/pause'))
    assert.equal(await input().inputValue(), '草稿和附件必须保留')
    assert.match(await group().locator('.composer-documents').innerText(), /草稿.md/)
    assert.equal(mutations.length, 0)
    scenarios.push({ name: 'composer Escape pauses the current group, preserving draft, attachment and queue' })

    await configure()
    await group().locator('.qa-history').focus()
    await page.keyboard.press('Escape')
    await waitControls(2)
    scenarios.push({ name: 'Escape from message history pauses the active group' })

    await configure({ active: 'beta' })
    await input().focus()
    await page.keyboard.press('Escape')
    await waitControls(3)
    assert(controls[2].endsWith('/tasks/beta/control/pause'))
    scenarios.push({ name: 'two mounted groups route Escape only to the selected group' })

    await configure()
    await page.evaluate(() => window.configure({ visible: false }))
    await page.keyboard.press('Escape')
    await unchanged(3)
    await page.evaluate(() => window.configure({ visible: true, active: 'single' }))
    await page.keyboard.press('Escape')
    await unchanged(3)
    scenarios.push({ name: 'hidden or inactive groups never intercept Escape in another mode' })

    await configure({ status: 'waiting' })
    await input().focus()
    await page.keyboard.press('Escape')
    await waitControls(4)
    await configure({ status: 'paused', membersActive: true })
    await page.keyboard.press('Escape')
    await waitControls(5)
    scenarios.push({ name: 'waiting groups and paused groups with unfinished native replies can still stop' })

    await page.waitForFunction(() => !document.querySelector('.qa-group:not([hidden]) .send-button--interrupt'))
    for (const status of ['paused', 'idle', 'completed']) {
      await page.evaluate((status) => window.configure({ status }), status)
      await page.keyboard.press('Escape')
    }
    await unchanged(5)
    scenarios.push({ name: 'Escape never resumes or sends a completed, idle or fully paused group' })

    await configure()
    await input().focus()
    for (const options of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
      await input().evaluate((element, options) => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...options })), options)
    }
    await input().dispatchEvent('compositionstart', { data: '拼' })
    await page.keyboard.press('Escape')
    await input().dispatchEvent('compositionend', { data: '拼' })
    await unchanged(5)
    scenarios.push({ name: 'composition, key repeat and modified Escape do not stop the group' })

    await input().fill('@')
    await group().locator('.composer-mentions').waitFor()
    await page.keyboard.press('Escape')
    await group().locator('.composer-mentions').waitFor({ state: 'hidden' })
    await unchanged(5)
    await input().fill('草稿和附件必须保留')
    await group().locator('.composer-menu__trigger').first().click()
    await page.keyboard.press('Escape')
    await page.getByRole('listbox').waitFor({ state: 'hidden' })
    await unchanged(5)
    scenarios.push({ name: 'mention and composer menus consume Escape before task interruption' })

    await page.evaluate(() => {
      const element = document.createElement('div')
      element.setAttribute('role', 'dialog'); element.setAttribute('popover', 'auto')
      element.textContent = '按模型统计'; document.body.append(element); element.showPopover()
      const close = (event) => { if (event.key === 'Escape') { element.hidePopover(); element.remove(); document.removeEventListener('keydown', close, true) } }
      document.addEventListener('keydown', close, true)
    })
    await page.keyboard.press('Escape')
    await unchanged(5)
    await page.evaluate(() => { const dialog = document.createElement('dialog'); dialog.textContent = '待审批'; document.body.append(dialog); dialog.showModal() })
    await page.keyboard.press('Escape')
    await unchanged(5)
    await page.evaluate(() => { document.querySelector('dialog')?.remove(); const terminal = document.createElement('div'); terminal.className = 'terminal-dialog'; terminal.textContent = '终端'; document.body.append(terminal) })
    await page.keyboard.press('Escape')
    await unchanged(5)
    await page.evaluate(() => document.querySelector('.terminal-dialog').remove())
    scenarios.push({ name: 'closing a popover, approval dialog or terminal never also pauses a group' })

    await group().locator('.composer-queue__heading').click()
    await group().locator('.composer-queue__edit').click()
    await group().getByRole('button', { name: '取消修改排队消息' }).waitFor()
    await input().fill('不应保存的排队编辑')
    await page.keyboard.press('Escape')
    await group().locator('.composer-edit-bar').waitFor({ state: 'hidden' })
    await unchanged(5)
    assert.equal(await input().inputValue(), '草稿和附件必须保留')
    assert.equal(mutations.filter((path) => path.endsWith('/edit/update')).length, 0)
    scenarios.push({ name: 'Escape cancels queue editing and restores the original draft before stopping any reply' })

    holdPause = new Promise((resolve) => { releasePause = resolve })
    await input().focus()
    await input().evaluate((element) => {
      // Both events run before React can render its pending state.
      for (let index = 0; index < 2; index++) element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    await waitControls(6, false)
    await page.keyboard.down('Escape')
    await page.keyboard.down('Escape')
    await page.keyboard.up('Escape')
    await page.keyboard.press('Escape')
    await unchanged(6)
    releasePause(); holdPause = null
    await page.waitForFunction(() => !document.querySelector('.qa-group:not([hidden]) .send-button--interrupt'))
    scenarios.push({ name: 'same-frame, held or repeated Escape submits at most one in-flight group pause' })

    await configure()
    failPause = true
    await input().focus()
    await page.keyboard.press('Escape')
    await waitControls(7, false)
    await group().getByRole('status').filter({ hasText: '模拟暂停失败' }).waitFor()
    await page.keyboard.press('Escape')
    await waitControls(8)
    assert.equal(await input().inputValue(), '草稿和附件必须保留')
    scenarios.push({ name: 'pause failure retains input and permits an explicit Escape retry' })
    assert(controls.every((path) => path.endsWith('/control/pause')))
  }
  assert.deepEqual(errors, [])
  await writeFile(join(reportDir, baseline ? 'baseline-report.json' : 'browser-report.json'), JSON.stringify({ passed: true, scenarios, controls, mutations, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, scenarios: scenarios.length, reportDir }))
} finally {
  releasePause?.()
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
