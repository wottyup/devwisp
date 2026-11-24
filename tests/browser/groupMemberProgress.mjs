import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-member-progress-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const scenarios = [], errors = [], requests = []
let browser, server
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await cp(new URL('./groupMemberProgress.fixture.tsx', import.meta.url), join(qa, 'fixture.tsx'))
  // The fixture is copied beside src instead of its repository test location.
  const { readFile } = await import('node:fs/promises')
  await writeFile(join(qa, 'fixture.tsx'), (await readFile(join(qa, 'fixture.tsx'), 'utf8')).replaceAll('../../src/', './src/'))
  await writeFile(join(qa, 'index.html'), '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()], server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 355]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.clock.install()
    let phase = 'read', fail = false, turnId = 'job-turn'
    const longPath = 'devwisp/src/群聊/' + 'long-directory/'.repeat(12) + '协作状态.ts'
    const tool = (id, tool, status, path) => ({ id, type: 'dynamicToolCall', tool, status, arguments: { paths: [{ path }] } })
    await page.route('**/api/**', async (route) => {
      const req = route.request(), url = new URL(req.url())
      assert.equal(req.method(), 'GET', 'Progress observers must never send or resume a task')
      requests.push({ path: url.pathname, turnId: url.searchParams.get('turn_id') })
      if (fail) return route.fulfill({ status: 503, json: { detail: '临时读取失败' } })
      const items = turnId === 'new-turn' ? [] : [
        tool('read', 'read', phase === 'read' ? 'inProgress' : 'completed', 'src/read.ts'),
        ...(phase === 'read' ? [] : [tool('edit', 'edit', phase === 'edit' ? 'inProgress' : 'completed', longPath)]),
        ...(phase === 'command' ? [tool('bash', 'Bash', 'inProgress', '')] : []),
        { id: 'accounting', type: 'harnessTelemetry', status: phase },
      ]
      return route.fulfill({ json: { id: 'deepseek:worker', cwd: '/qa', turns: [{ id: turnId,
        status: phase === 'stopped' ? 'stopped' : 'inProgress', startedAt: Date.now() / 1000 - 30, items }] } })
    })
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    const panel = page.locator('.group-live-activity')
    await panel.getByText('正在读取文件 read.ts', { exact: true }).waitFor()
    await panel.getByText('已完成 0 次操作', { exact: true }).waitFor()
    assert.equal(await panel.locator('details[open]').count(), 0)
    phase = 'edit'; await page.clock.runFor(1600)
    await panel.getByText('已完成 1 次操作', { exact: true }).waitFor()
    await panel.getByText('正在编辑文件 协作状态.ts', { exact: true }).waitFor()
    assert.equal(await panel.getByText('已编辑 1 个文件', { exact: true }).count(), 0)
    phase = 'done'; await page.clock.runFor(1600)
    await panel.getByText('已完成 2 次操作', { exact: true }).waitFor()
    await panel.getByText('已编辑 1 个文件', { exact: true }).waitFor()
    assert.match(await panel.locator('.group-member-progress__action').innerText(), /最近操作 · 编辑文件/)
    assert.equal(await panel.locator('.group-member-progress__path').getAttribute('title'), longPath)
    assert.equal(await panel.locator('.group-member-progress__path').innerText(), '协作状态.ts')
    scenarios.push(`${width}: live DeepSeek reads and edits remain visible after tools finish, with honest successful counts`)

    await page.clock.fastForward(62_000)
    await panel.getByText('暂未收到新操作，可能仍在思考或等待模型响应。', { exact: true }).waitFor()
    assert.doesNotMatch(await panel.locator('.group-member-progress__age').innerText(), /^0秒/)
    phase = 'usage'; await page.clock.runFor(1600)
    assert.equal(await panel.locator('.group-member-progress__quiet').count(), 1)
    phase = 'command'; await page.clock.runFor(1600)
    await panel.getByText('正在执行命令', { exact: true }).waitFor()
    await panel.locator('.group-member-progress__quiet').waitFor({ state: 'detached' })
    scenarios.push(`${width}: identical polls and telemetry do not fake progress; real command activity clears the silence notice`)

    fail = true; await page.clock.runFor(1600)
    await panel.getByText('状态暂未刷新', { exact: true }).waitFor()
    assert.match(await panel.innerText(), /已完成 2 次操作/)
    fail = false; await page.clock.runFor(1600)
    await panel.getByText('状态暂未刷新', { exact: true }).waitFor({ state: 'detached' })
    await page.evaluate(() => window.progressStatus('waiting'))
    await panel.getByText('等待你的审批或回答', { exact: true }).waitFor()
    assert.equal(await panel.locator('.group-member-progress__quiet').count(), 0)
    scenarios.push(`${width}: refresh failures retain records and approvals override activity labels`)

    phase = 'done'; await page.clock.runFor(1600)
    await panel.locator('.group-member-progress__path').waitFor()
    for (const theme of ['dark', 'light', 'warm', 'pixel']) {
      await page.evaluate((theme) => window.progressTheme(theme), theme)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      assert(await panel.locator('.group-member-progress__path').isVisible())
      await page.screenshot({ path: join(reportDir, `${width}-${theme}.png`) })
    }
    await page.evaluate(async () => { const { setUiLanguage } = await import('/src/lib/uiLanguage.ts'); setUiLanguage('en') })
    await panel.getByText('Completed operations: 2', { exact: true }).waitFor()
    await panel.getByText('Files edited: 1', { exact: true }).waitFor()
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    scenarios.push(`${width}: themes, long CJK paths and English text stay inside the viewport`)

    turnId = 'new-turn'; await page.evaluate(() => window.progressTurn('new-turn'))
    await panel.getByText('No operation records received yet', { exact: true }).waitFor()
    assert.equal(await panel.locator('.group-member-progress__counts').count(), 0)
    assert.doesNotMatch(await panel.innerText(), /协作状态|files edited/)
    phase = 'stopped'; await page.clock.runFor(1600)
    await panel.locator('.running-indicator__row').waitFor({ state: 'detached' })
    scenarios.push(`${width}: new native turns cannot inherit old edits and stopped turns remove spinners`)
    await page.close()
  }
  assert(requests.every((request) => ['job-turn', 'new-turn'].includes(request.turnId)))
  assert.deepEqual(errors, [])
  await writeFile(join(reportDir, 'report.json'), JSON.stringify({ scenarios, errors, readOnlyRequests: requests.length }, null, 2))
  console.log(JSON.stringify({ scenarios, errors, readOnlyRequests: requests.length }, null, 2))
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
