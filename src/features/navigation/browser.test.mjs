import assert from 'node:assert/strict'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer as createTcpServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const report = process.env.DEVWISP_BROWSER_REPORT_DIR || await mkdtemp(join(tmpdir(), 'devwisp-s2-qa-'))
let server, browser
const errors = [], apiRequests = []
try {
  await mkdir(report, { recursive: true })
  const port = await new Promise((resolve, reject) => {
    const probe = createTcpServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => { const address = probe.address(); probe.close((error) => error ? reject(error) : resolve(address.port)) })
  })
  server = await createServer({ configFile: false, root: repo, cacheDir: join(repo, 'node_modules/.s2-browser-cache'), plugins: [react()], server: { host: '127.0.0.1', port, strictPort: false } })
  await server.listen()
  const address = server.httpServer.address()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/**', (route) => { apiRequests.push(route.request().url()); return route.abort() })
  await page.goto(`http://127.0.0.1:${address.port}/src/features/navigation/browser.fixture.html`)
  await page.waitForFunction(() => Boolean(window.s2Qa))
  const palette = page.getByRole('dialog', { name: '快捷搜索', exact: true })
  const query = palette.getByRole('combobox')
  const open = async () => { await page.keyboard.press('Control+k'); await palette.waitFor({ state: 'visible' }) }
  const close = async () => { await palette.getByRole('button', { name: '关闭快捷搜索', exact: true }).click(); await palette.waitFor({ state: 'hidden' }) }
  const events = () => page.evaluate(() => window.s2Qa.events)

  await open(); await query.fill('修复中文'); await palette.getByRole('option').first().waitFor()
  await query.dispatchEvent('compositionstart'); await query.press('Enter')
  assert.equal((await events()).length, 0, 'IME confirmation must not navigate')
  await query.dispatchEvent('compositionend'); await page.waitForTimeout(120); await query.press('Enter')
  await palette.waitFor({ state: 'hidden' })
  assert.equal((await events())[0].target.threadId, 'chinese')

  await page.keyboard.press('Meta+k'); await palette.waitFor({ state: 'visible' })
  await query.fill('设置'); await query.press('Enter'); await palette.waitFor({ state: 'hidden' })
  assert.equal((await events()).at(-1).kind, 'settings')

  await open(); await query.press('ArrowDown'); await query.press('Enter'); await palette.waitFor({ state: 'hidden' })
  assert.equal((await events()).at(-1).target.threadId, 'claude:other')
  await open(); await query.fill('none'); await palette.getByText('没有找到匹配项', { exact: true }).waitFor(); await close()

  await open(); await query.fill('old'); await page.waitForTimeout(220); await query.fill('new')
  await palette.getByRole('option', { name: /src\/new.ts/ }).waitFor(); await page.waitForTimeout(800)
  assert.equal(await palette.getByRole('option', { name: /src\/old.ts/ }).count(), 0)
  await palette.getByRole('option', { name: /src\/new.ts/ }).click(); await palette.waitFor({ state: 'hidden' })
  assert.deepEqual((await events()).at(-1).target, { kind: 'file', connectionId: 'machine-a', cwd: '/project', path: 'src/new.ts', line: 12, column: 3, revision: 'hash-1' })

  await open(); await query.fill('version'); await palette.getByRole('option', { name: /src\/version.ts/ }).waitFor()
  await page.evaluate(() => window.s2Qa.setRevision('hash-2'))
  await palette.getByRole('option', { name: /src\/version.ts/ }).click(); await palette.getByRole('alert').filter({ hasText: '文件版本已变化' }).waitFor()
  await close()

  await page.evaluate(() => window.s2Qa.setConnected(false)); await open(); await query.fill('新建 Codex')
  const disabled = palette.getByRole('option', { name: /新建 Codex/ })
  assert.equal(await disabled.isDisabled(), true)
  await close(); await page.evaluate(() => window.s2Qa.setConnected(true))

  await open(); await query.fill('old'); await page.waitForTimeout(210); await page.evaluate(() => window.s2Qa.setConnection('machine-b')); await query.fill('scope')
  await palette.getByRole('option', { name: /src\/scope.ts/ }).waitFor(); await page.waitForTimeout(720)
  assert.equal(await palette.getByRole('option', { name: /src\/old.ts/ }).count(), 0)
  await palette.getByRole('option', { name: /src\/scope.ts/ }).click(); await palette.waitFor({ state: 'hidden' })
  assert.equal((await events()).at(-1).target.connectionId, 'machine-b')

  await open(); await query.fill('denied'); await palette.getByText('workspace: Permission denied (fixture)', { exact: true }).waitFor()
  await query.press('Escape'); assert.equal(await query.inputValue(), '')
  await query.press('Escape'); await palette.waitFor({ state: 'hidden' })

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 820 })
    await page.getByRole('button', { name: '快捷搜索', exact: true }).click(); await palette.waitFor({ state: 'visible' })
    for (const theme of ['dark', 'light', 'warm', 'retro', 'pixel', 'custom', 'chinese-retro']) {
      await page.evaluate((theme) => window.s2Qa.setTheme(theme), theme)
      assert.equal(await palette.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), true, `${width}/${theme} palette overflow`)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    }
    await page.screenshot({ path: join(report, `palette-${width}.png`) })
    await close()
  }

  await page.evaluate(() => { window.s2Qa.setTheme('dark'); window.s2Qa.setUiLanguage('en') })
  await page.getByRole('button', { name: 'Quick search', exact: true }).click()
  await page.getByRole('dialog', { name: 'Quick search', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Close quick search', exact: true }).click()
  await page.evaluate(() => window.s2Qa.setUiLanguage('zh-CN'))
  await page.evaluate(() => window.s2Qa.setCollapsed(true))
  const trigger = page.getByRole('button', { name: '快捷搜索', exact: true })
  assert.equal(await trigger.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), true, 'collapsed trigger overflow')
  await trigger.click(); await palette.waitFor({ state: 'visible' }); await close()
  await page.evaluate(() => window.s2Qa.setCollapsed(false))

  await open(); await page.evaluate(() => window.s2Qa.showRequests())
  const pendingDialog = page.getByRole('dialog', { name: '审批与提问', exact: true })
  await pendingDialog.waitFor(); await page.keyboard.press('Escape'); await pendingDialog.waitFor({ state: 'hidden' })
  assert.equal(await palette.isVisible(), true, 'quick-search Escape handler must not take over native approvals')
  await page.evaluate(() => window.s2Qa.clearRequests()); await close()

  await page.evaluate(() => window.s2Qa.showRequests())
  const requests = page.getByRole('dialog', { name: '审批与提问', exact: true })
  await requests.waitFor()
  const question = requests.locator('[data-request-key="codex:number:1"]')
  await question.getByRole('textbox', { name: '保留我的答案' }).fill('我的回答')
  await requests.getByRole('combobox').selectOption('failed')
  await requests.getByText('此状态下没有请求', { exact: true }).waitFor()
  await requests.getByRole('combobox').selectOption('all')
  assert.equal(await question.getByRole('textbox', { name: '保留我的答案' }).inputValue(), '我的回答')
  await page.clock.install()
  await question.getByRole('button', { name: '发送并继续', exact: true }).click()
  await page.clock.fastForward(8100)
  assert.equal(await question.getAttribute('data-phase'), 'unknown')
  assert.equal(await question.getByRole('button', { name: '发送并继续', exact: true }).isDisabled(), true)
  const count = (await events()).filter((event) => event.kind === 'approval').length
  assert.equal(count, 1)
  await question.getByRole('button', { name: '核对后允许重试', exact: true }).click()
  assert.equal(await question.getByRole('textbox', { name: '保留我的答案' }).inputValue(), '我的回答')
  await question.getByRole('button', { name: '发送并继续', exact: true }).click()
  assert.equal((await events()).filter((event) => event.kind === 'approval').length, 2)
  await page.evaluate(() => window.s2Qa.resolve(1))
  await requests.locator('[data-request-key="codex:number:1"]').waitFor({ state: 'detached' })
  assert.equal(await requests.locator('[data-request-key="codex:string:1"]').count(), 1)
  await page.evaluate(() => { window.s2Qa.clearRequests(); window.s2Qa.showPermission(true) })
  await requests.getByRole('button', { name: '允许', exact: true }).click()
  await requests.locator('[data-request-key^="permission:"][data-phase="unknown"]').waitFor()
  await page.evaluate(() => window.s2Qa.clearRequests())

  assert.deepEqual(apiRequests, [], 'module fixtures must not contact production APIs')
  assert.deepEqual(errors, [])
  console.log(`S2 browser checks passed: shortcuts, IME, query/scope races, file revisions, failures, 7 themes at 2 widths, collapsed entry, English, native approval priority, retained answers, uncertain delivery and typed IDs. Screenshots: ${report}`)
} finally {
  await browser?.close()
  await server?.close()
}
