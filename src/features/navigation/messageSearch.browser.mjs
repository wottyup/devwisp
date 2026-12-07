import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer as createTcpServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = fileURLToPath(new URL('../../../', import.meta.url))
const temp = await mkdtemp(join(tmpdir(), 'devwisp-s2-message-http-'))
const report = process.env.DEVWISP_BROWSER_REPORT_DIR || temp
let server, browser, backend, backendOutput = ''
const errors = [], replies = [], requests = []
const freePort = () => new Promise((resolve, reject) => {
  const probe = createTcpServer()
  probe.once('error', reject)
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close((error) => error ? reject(error) : resolve(port)) })
})

try {
  await mkdir(report, { recursive: true })
  const apiPort = await freePort()
  backend = spawn(process.env.DEVWISP_TEST_PYTHON || join(repo, '.venv/bin/python'), ['-m', 'uvicorn', 'browser_app:app', '--host', '127.0.0.1', '--port', String(apiPort), '--log-level', 'warning'], {
    cwd: repo, env: { ...process.env, PYTHONPATH: [join(repo, 'server'), join(repo, 'server/devwisp/features/navigation/tests')].join(':'), S2_FIXTURE_DB: join(temp, 'index.sqlite3') }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  backend.on('error', (error) => { backendOutput += error.message })
  backend.stdout.on('data', (data) => { backendOutput += data }); backend.stderr.on('data', (data) => { backendOutput += data })
  let ready = false
  for (let attempt = 0; attempt < 150; attempt++) {
    if (backend.exitCode !== null) throw new Error(`Fixture API exited: ${backendOutput}`)
    ready = await fetch(`http://127.0.0.1:${apiPort}/fixture/events`).then((response) => response.ok).catch(() => false)
    if (ready) break
    await delay(100)
  }
  assert.ok(ready, `Fixture API did not start: ${backendOutput}`)
  const port = await freePort()
  server = await createServer({ configFile: false, root: repo, cacheDir: join(temp, 'vite-cache'), plugins: [react()], server: {
    host: '127.0.0.1', port, strictPort: true, allowedHosts: ['devwisp-s2-lan.test'],
    proxy: { '/api/': `http://127.0.0.1:${apiPort}`, '/fixture/': `http://127.0.0.1:${apiPort}` },
  } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--no-proxy-server', '--host-resolver-rules=MAP devwisp-s2-lan.test 127.0.0.1'] })
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.url()) })
  page.on('response', (response) => {
    if (new URL(response.url()).pathname.endsWith('/messages/search') && response.ok()) {
      const reply = response.body().then((body) => ({ bytes: body.length, data: JSON.parse(body) })).catch(() => null)
      replies.push(reply)
    }
  })
  await page.goto(`http://devwisp-s2-lan.test:${port}/src/features/navigation/messageSearch.browser.fixture.html`)
  await page.waitForFunction(() => Boolean(window.s2MessageQa))
  assert.equal(await page.evaluate(() => isSecureContext), false, 'exercise a non-secure HTTP origin')
  assert.deepEqual(requests, [], 'startup must not fetch any history or search index')
  const palette = page.getByRole('dialog', { name: '快捷搜索', exact: true })
  const query = palette.getByRole('combobox', { name: '快捷搜索', exact: true })
  const scope = palette.getByLabel('消息项目范围')
  const options = palette.locator('[role="option"]')
  const open = async () => { await page.getByRole('button', { name: 'Open search fixture', exact: true }).click(); await palette.waitFor({ state: 'visible' }) }
  const close = async () => { await palette.getByRole('button', { name: '关闭快捷搜索', exact: true }).click(); await palette.waitFor({ state: 'hidden' }) }
  const waitCount = (count) => page.waitForFunction((count) => document.querySelectorAll('dialog[open] [role="option"]').length === count, count)
  const change = async (value) => { const result = await fetch(`http://127.0.0.1:${apiPort}/fixture/change/${value}`, { method: 'POST' }); assert.equal(result.status, 200) }
  const events = () => fetch(`http://127.0.0.1:${apiPort}/fixture/events`).then((result) => result.json())
  const reveals = () => page.evaluate(() => window.s2MessageQa.revealCount())

  await open(); await palette.getByRole('button', { name: '消息', exact: true }).click(); await query.fill('分页中文排查')
  await waitCount(20)
  assert.ok(await palette.locator('mark').filter({ hasText: '分页中文排查' }).count())
  const more = palette.getByRole('button', { name: '加载更多消息', exact: true })
  await more.click(); await waitCount(40)
  await more.click(); await waitCount(60)
  await more.click(); await waitCount(65)
  assert.equal(await more.count(), 0)
  const searchEvents = (await events()).filter((event) => event.path.endsWith('/search') && event.query.q === '分页中文排查')
  assert.equal(searchEvents.length, 4, 'one request per page')
  assert.equal(new Set(await options.evaluateAll((items) => items.map((item) => item.id))).size, 65)
  assert.equal(requests.some((url) => url.includes('/window')), false, 'search never loads history')

  await query.fill('exact phrase'); await waitCount(20)
  assert.ok(await palette.locator('mark').filter({ hasText: 'exact' }).count())
  await query.fill('src/history.ts'); await waitCount(20)
  await query.fill('长历史唯一命中'); await waitCount(1)
  const compactReplies = (await Promise.all(replies)).filter((reply) => reply?.data.hits.some((hit) => hit.messageId === 'long'))
  assert.ok(compactReplies.length)
  assert.ok(compactReplies.every((reply) => reply.bytes < 5000), '600,000-character body returns only a compact snippet')

  await query.fill('译文定位'); await waitCount(1)
  assert.match(await options.first().innerText(), /译文/)
  await options.first().click(); await palette.waitFor({ state: 'hidden' })
  let revealed = page.getByTestId('revealed')
  assert.equal(await revealed.getAttribute('data-message'), 'translated')
  assert.equal(await revealed.getAttribute('data-variant'), 'translation')
  assert.equal(await revealed.locator('[data-current="true"]').innerText(), '译文定位 translation-only')
  assert.ok(await revealed.locator('[data-message-id]').count() <= 5)
  assert.equal((await events()).filter((event) => event.path.endsWith('/locate')).length, 2)

  await open(); await query.fill('原文唯一'); await waitCount(1); await options.first().click(); await palette.waitFor({ state: 'hidden' })
  assert.equal(await revealed.getAttribute('data-message'), 'translated')
  assert.equal(await revealed.getAttribute('data-variant'), 'original')
  assert.equal(await revealed.locator('[data-current="true"]').innerText(), '原文唯一')

  await open(); await query.fill('跨项目唯一'); await palette.getByText('没有找到匹配项', { exact: true }).waitFor()
  await scope.selectOption('all'); await waitCount(1); await options.first().click(); await palette.waitFor({ state: 'hidden' })
  assert.equal(await revealed.getAttribute('data-thread'), 'other-project')
  await open(); await scope.selectOption('current'); await query.fill('归档全文'); await waitCount(1)
  assert.match(await options.first().innerText(), /只读归档/)
  await options.first().click(); await palette.waitFor({ state: 'hidden' })
  assert.equal(await revealed.getAttribute('data-source'), 'archive:fixture')

  await open(); await query.fill('old query'); await page.waitForTimeout(220); await query.fill('new query'); await waitCount(1)
  await page.waitForTimeout(900)
  assert.match(await options.first().innerText(), /new query/)
  assert.doesNotMatch(await options.first().innerText(), /old query/)
  await query.fill('old query'); await page.waitForTimeout(220)
  await page.evaluate(() => window.s2MessageQa.setMachine('machine-b')); await waitCount(1)
  await page.waitForTimeout(900)
  assert.match(await options.first().innerText(), /机器乙/)
  await options.first().click(); await palette.waitFor({ state: 'hidden' })
  assert.equal(await revealed.getAttribute('data-machine'), 'machine-b')
  assert.equal(await revealed.getAttribute('data-message'), 'message-64')
  await page.evaluate(() => window.s2MessageQa.setMachine('machine-a'))

  await open(); await query.fill('可变来源'); await waitCount(1); const count = await reveals()
  await change('revision'); await options.first().click(); await palette.getByRole('alert').filter({ hasText: 'source changed' }).waitFor()
  assert.equal(await reveals(), count)
  await query.fill('删除来源'); await waitCount(1); await change('delete'); await options.first().click()
  await palette.getByRole('alert').filter({ hasText: 'deleted' }).waitFor(); assert.equal(await reveals(), count)
  await change('stale'); await query.fill('归档全文'); await waitCount(1)
  assert.equal(await options.first().isDisabled(), true)

  await query.fill('分页中文排查'); await waitCount(20); await change('partial'); await more.click()
  await palette.getByText(/Search index or scope changed/).first().waitFor()
  assert.equal(await more.count(), 0); assert.equal(await options.first().isDisabled(), true)
  await query.fill('不存在的历史'); await palette.getByText(/索引覆盖不完整/).waitFor()
  await page.evaluate(() => window.s2MessageQa.setMachine('machine-empty'))
  await palette.getByText(/索引未配置/).waitFor()
  await page.evaluate(() => { window.s2MessageQa.setMachine('machine-a'); window.s2MessageQa.setAuthorized(false) })
  await query.fill('权限检查'); await palette.getByText(/Unauthorized/).waitFor()
  await page.evaluate(() => window.s2MessageQa.setAuthorized(true))
  await page.route('**/api/v1/navigation/messages/search?**', (route) => route.abort())
  await query.fill('断连检查'); await palette.getByText(/Failed to fetch/).waitFor()
  await page.unroute('**/api/v1/navigation/messages/search?**')
  await change('complete'); await query.fill('分页中文排查'); await waitCount(20)

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    for (const theme of ['dark', 'light', 'warm', 'retro', 'pixel', 'custom', 'chinese-retro']) {
      await page.evaluate((theme) => window.s2MessageQa.setTheme(theme), theme)
      await page.waitForFunction((theme) => document.querySelector(`.remote-shell--theme-${theme}`), theme)
      await waitCount(20)
      assert.equal(await palette.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), true, `${width}/${theme} palette overflow`)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${width}/${theme} document overflow`)
    }
    await page.screenshot({ path: join(report, `messages-${width}.png`) })
  }
  await close(); await page.evaluate(() => window.s2MessageQa.setUiLanguage('en'))
  await page.getByRole('button', { name: 'Open search fixture', exact: true }).click()
  await page.getByRole('dialog', { name: 'Quick search', exact: true }).getByRole('button', { name: 'Messages', exact: true }).waitFor()
  const allEvents = await events()
  assert.ok(allEvents.some((event) => event.status === 401))
  assert.ok(allEvents.filter((event) => event.path.includes('/api/')).every((event) => event.path.startsWith('/api/v1/navigation/messages/') || event.path === '/api/fixture/window'))
  assert.deepEqual(errors, [])
  console.log('S2 message browser checks passed: non-secure HTTP, actual router + SQLite, body/phrase/filename search, compact long-message snippets, pagination, scoped machines/projects, bounded source navigation, original/translation/archive identities, stale/deleted/revised sources, query/connection races, 401/disconnect, index coverage, 7 themes at 2 widths and English. Simulated history only; production App/CLI/Android are not exercised.')
} catch (error) {
  console.error(backendOutput)
  throw error
} finally {
  await browser?.close()
  await server?.close()
  if (backend && backend.exitCode === null) {
    const ended = new Promise((resolve) => backend.once('exit', resolve))
    backend.kill('SIGTERM')
    await Promise.race([ended, delay(5000)])
    if (backend.exitCode === null) { backend.kill('SIGKILL'); await ended }
  }
  await rm(temp, { recursive: true, force: true })
}
