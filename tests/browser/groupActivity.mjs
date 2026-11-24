import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-group-activity-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa, scenarios = [], errors = []
const at = new Date().toISOString()
const sample = (id) => {
  const members = Object.fromEntries(['c', 'd'].map((role) => [role, {
    name: role === 'c' ? 'Codex 1' : 'Claude 1', engine: role === 'c' ? 'codex' : 'claude-code', model: '', threadId: `${id}-${role}`, cwd: `/qa/${id}-${role}`,
  }]))
  return { id, kind: 'group', title: `${id} 群聊`, cwd: `/qa/${id}`, status: 'running', phase: '', workflowPhase: 'developing', goal: '', round: 1, maxRounds: 1, createdAt: at, updatedAt: at,
    members, activeMemberThreads: { c: `${id}-c`, d: `${id}-d` }, events: [{ id: 1, role: 'human', text: '修复现有功能', createdAt: at },
      { id: 2, role: 'c', text: '方案已经明确，是否开始开发？\n- 开始开发（推荐）\n- 先讨论', createdAt: at },
      { id: 3, role: 'd', text: '你希望使用哪种背景？\n- 浅色背景\n- 深色背景', createdAt: at }],
    run: { version: 2, generation: `${id}-round`, stage: 'developing', jobs: {}, plan: { tasks: [] }, turns: Object.fromEntries(Object.entries(members).map(([role, member]) => [`job:${role}`, { role, member: { ...member, groupCwd: member.cwd }, id: `${id}-${role}-turn`, status: 'running' }])) } }
}
let browser, server
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await cp(new URL('./groupParityApp.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()], optimizeDeps: { include: ['js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] }, server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1515, 1280, 355]) {
    const page = await browser.newPage({ viewport: { width, height: width === 355 ? 750 : 900 } })
    page.setDefaultTimeout(12000); page.on('pageerror', (error) => errors.push(error.message))
    const tasks = { alpha: sample('alpha'), beta: sample('beta') }, reads = [], writes = [], previews = []
    let stage = 'thinking', fail = false, inFlight = 0, maxInFlight = 0
    await page.addInitScript((tasks) => { window.qaTasks = tasks; localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true') }, Object.values(tasks))
    await page.routeWebSocket('**', () => {})
    await page.route('**/api/**', async (route) => {
      const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
      if (request.method() !== 'GET') writes.push(path)
      let response = {}
      if (path.includes('/collaboration/tasks/')) response = tasks[path.split('/tasks/')[1].split('/')[0]]
      else if (/\/threads\/(alpha|beta)-[cd]$/.test(path)) {
        assert.equal(request.method(), 'GET'); assert.equal(url.searchParams.get('activity_only'), 'true')
        const id = path.split('/threads/')[1], role = id.at(-1), turnId = `${id}-turn`
        reads.push({ id, turnId: url.searchParams.get('turn_id') }); maxInFlight = Math.max(maxInFlight, ++inFlight)
        await new Promise((done) => setTimeout(done, 30)); --inFlight
        if (fail && id === 'alpha-c') return route.fulfill({ status: 503, json: { detail: '临时读取失败' } })
        const items = stage === 'tool-editing' ? [
          { id: 'read', type: 'dynamicToolCall', tool: 'read', status: 'completed', arguments: { paths: [{ path: 'src/read.ts' }] } },
          { id: 'edit', type: 'dynamicToolCall', tool: 'edit', status: 'completed', arguments: { paths: [{ path: role === 'c' ? 'src/a.ts' : 'src/b.ts' }] } },
          { id: 'failed-edit', type: 'dynamicToolCall', tool: 'edit', status: 'failed', arguments: { paths: [{ path: 'src/failed.ts' }] } },
        ] : role === 'c' && stage === 'thinking' ? [{ id: 'reason', type: 'reasoning' }] : [
          { id: 'read', type: 'commandExecution', command: 'cat src/read.ts', commandActions: [{ type: 'read', path: 'src/read.ts' }], status: 'completed' },
          { id: 'test', type: 'commandExecution', command: 'pnpm test', status: stage === 'finished' ? 'completed' : 'inProgress' },
          ...(stage === 'thinking' ? [] : [{ id: 'edit', type: 'fileChange', status: stage === 'finished' ? 'completed' : 'inProgress', changes: [{ path: role === 'c' ? 'src/a.ts' : 'src/b.ts', additions: 2, deletions: 1, diff: '--- a/file\n+++ b/file\n@@ -1 +1,2 @@\n-old\n+new\n+next' }] }]),
        ]
        response = { id, cwd: `/qa/${id}`, turns: [{ id: turnId, status: stage === 'finished' ? 'completed' : 'inProgress', startedAt: at, items }] }
      } else if (path.endsWith('/workspace/file')) { previews.push(Object.fromEntries(url.searchParams)); response = { path: url.searchParams.get('path'), content: 'preview', size: 7, language: 'typescript', editable: true } }
      else if (path.endsWith('/threads') || path.endsWith('/models')) response = []
      else if (path.endsWith('/pins')) response = { thread_ids: [] }
      else if (path.includes('/queue/')) response = { queue: [] }
      else if (path.endsWith('/codex/status')) response = { workspace: '/qa', connected: true, ready: true, model: 'qa-model', approvalPolicy: 'on-request' }
      else if (path.endsWith('/workspace/tree')) response = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) response = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      else if (path.endsWith('/claude/status')) response = { available: true }
      await route.fulfill({ json: response })
    })
    const select = async (id) => {
      const row = page.locator('.thread-row').filter({ hasText: `${id} 群聊` })
      await row.waitFor({ state: 'attached' })
      if (width < 600 && (await row.boundingBox())?.x < 0) await page.getByRole('button', { name: '打开对话列表', exact: true }).last().click()
      await page.locator('.thread-row').filter({ hasText: `${id} 群聊` }).click()
      await page.getByRole('region', { name: `${id} 群聊`, exact: true }).waitFor()
    }
    try {
      await page.goto(server.resolvedUrls.local[0], { timeout: 60000 }); await select('alpha')
      const panel = page.locator('.collaboration-main:not([hidden]) .group-live-activity')
      await panel.getByText('正在思考', { exact: true }).first().waitFor()
      assert.match(await panel.innerText(), /Codex 1/); assert.match(await panel.innerText(), /Claude 1/)
      await panel.locator('.running-indicator__elapsed').first().waitFor()
      assert.equal(await page.locator('[data-group-event-id="2"] .message-choices').count(), 0)
      assert.equal(await page.locator('[data-group-event-id="3"] .message-choices').count(), 1)
      scenarios.push(`${width}: automatic workflow gates have no quick-action buttons while real requirement choices remain available`)
      const input = page.locator('.shared-chat-composer-content:not([hidden]) textarea')
      await input.fill('不能丢失的群草稿')
      const checkAlignment = async () => {
        const geometry = await page.evaluate(() => {
          const rect = (selector) => {
            const node = document.querySelector(selector)
            if (!node) throw new Error('Missing alignment target: ' + selector)
            const bounds = node.getBoundingClientRect()
            return { left: bounds.left, right: bounds.right, width: bounds.width }
          }
          const prefix = '.collaboration-main:not([hidden]) '
          return { column: rect(prefix + '.collaboration-feed__content'), composer: rect('.shared-chat-composer-content:not([hidden]) .composer-dock'),
            sections: ['.group-live-activity', '.group-member-details', '.collaboration-round-status'].map((selector) => ({ selector, ...rect(prefix + selector) })),
            viewport: innerWidth, document: document.documentElement.scrollWidth }
        })
        assert(Math.abs(geometry.column.left - geometry.composer.left) <= 1, JSON.stringify(geometry))
        assert(Math.abs(geometry.column.right - geometry.composer.right) <= 1, JSON.stringify(geometry))
        for (const section of geometry.sections) {
          assert(Math.abs(section.left - geometry.column.left) <= 1, JSON.stringify(geometry))
          assert(section.right <= geometry.column.right + 1, JSON.stringify(geometry))
        }
        assert(geometry.document <= geometry.viewport + 1, JSON.stringify(geometry))
      }
      const originalClasses = await page.locator('.remote-shell').getAttribute('class')
      for (const theme of ['dark', 'light', 'warm', 'custom', 'retro', 'pixel', 'chinese-retro']) {
        await page.locator('.remote-shell').evaluate((node, theme) => { node.className = node.className.replace(/remote-shell--theme-\S+/, 'remote-shell--theme-' + theme) }, theme)
        await checkAlignment()
      }
      await page.locator('.remote-shell').evaluate((node, classes) => { node.className = classes }, originalClasses)
      if (width > 700) {
        await page.getByRole('button', { name: '收窄对话栏', exact: true }).click(); await checkAlignment()
        await page.getByRole('button', { name: '展开对话栏', exact: true }).click(); await checkAlignment()
      }
      scenarios.push(`${width}: member activity, member details and round status share the centered composer column across seven themes and sidebar states`)
      scenarios.push(`${width}: simultaneous member names, thinking, commands and elapsed time in the real group page`)

      const summary = page.locator('.shared-chat-composer-content:not([hidden]) .composer-file-change-summary')
      stage = 'tool-editing'
      await page.waitForFunction(() => [...document.querySelectorAll('.composer-file-change-summary')].some((node) => node.getAttribute('aria-label') === '2 个文件已编辑，2 个文件增删行数待统计'))
      assert.match(await summary.innerText(), /行数待统计/)
      assert.equal(await summary.locator('.composer-file-change-summary__stats').count(), 0)
      assert.doesNotMatch(await summary.innerText(), /failed\.ts/)
      scenarios.push(`${width}: successful live tool edits update the composer before final diffs; failures are excluded and unavailable line totals are explicit`)
      stage = 'editing'
      await page.waitForFunction(() => [...document.querySelectorAll('.composer-file-change-summary')].some((node) => node.getAttribute('aria-label') === '2 个文件已更改，新增 4 行，删除 2 行'))
      assert.equal(await summary.getAttribute('aria-label'), '2 个文件已更改，新增 4 行，删除 2 行')
      assert.doesNotMatch(await summary.innerText(), /行数待统计/)
      assert.match(await panel.innerText(), /正在修改文件|正在编辑文件|正在运行/)
      await page.screenshot({ path: join(reportDir, `${width}-running.png`), fullPage: true })
      const log = panel.locator('.operation-log').first(); await log.locator('summary').click()
      await log.getByRole('button').filter({ hasText: 'read.ts' }).first().click()
      await page.getByRole('dialog', { name: '工作区文件预览', exact: true }).waitFor()
      assert(previews.some((preview) => preview.cwd === '/qa/alpha-c' && preview.path === 'src/read.ts'), JSON.stringify(previews))
      // File preview may replace the mobile pane; close it before switching chats.
      await page.getByRole('dialog', { name: '工作区文件预览', exact: true }).getByRole('button', { name: /^关闭/ }).click()
      scenarios.push(`${width}: live file totals and native worker cwd for previews; no manual member-history expansion`)

      fail = true
      await panel.getByRole('button', { name: '重试', exact: true }).waitFor()
      assert.equal(await input.inputValue(), '不能丢失的群草稿')
      fail = false; await panel.getByRole('button', { name: '重试', exact: true }).click()
      await panel.getByRole('button', { name: '重试', exact: true }).waitFor({ state: 'detached' })
      scenarios.push(`${width}: transient read failures preserve records and draft; retry recovers locally`)

      await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')) })
      await page.waitForTimeout(100); const hiddenReads = reads.length
      await page.waitForTimeout(1800); assert.equal(reads.length, hiddenReads)
      await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')) })
      await panel.getByText(/正在修改文件|正在编辑文件|正在运行/).first().waitFor()
      scenarios.push(`${width}: hidden pages stop native polling and resume on return`)

      await select('beta'); assert.equal(await input.inputValue(), ''); await input.fill('另一个群的草稿')
      await select('alpha'); assert.equal(await input.inputValue(), '不能丢失的群草稿')
      assert.doesNotMatch(await panel.innerText(), /beta/)
      scenarios.push(`${width}: groups retain independent drafts and current native activity`)

      tasks.alpha.status = 'paused'; tasks.alpha.activeMemberThreads = {}
      await panel.locator('.running-indicator__row').first().waitFor({ state: 'detached' })
      await panel.getByText(/项停止/).first().waitFor()
      scenarios.push(`${width}: confirmed pauses remove live spinners and retain stopped operations`)

      stage = 'finished'; tasks.alpha.status = 'idle'; tasks.alpha.run = null; tasks.alpha.lastRoundId = 'alpha-round'; tasks.alpha.lastRoundFiles = ['src/a.ts', 'src/b.ts']
      tasks.alpha.lastRoundOutcome = 'completed'; tasks.alpha.lastRoundTaskCount = 2; tasks.alpha.lastRoundCompletedTasks = 2
      tasks.alpha.events.push(...['c', 'd'].map((role, index) => ({ id: 4 + index, role, text: `${role} 修改已完成。`, createdAt: at, native: { threadId: `alpha-${role}`, turnId: `alpha-${role}-turn`, cwd: `/qa/alpha-${role}`, roundId: 'alpha-round' } })))
      const reply = page.locator('.collaboration-main:not([hidden]) [data-group-event-id="4"]')
      await reply.locator('.operation-log').waitFor(); await reply.locator('.file-change-card').waitFor()
      await reply.getByText('3 项完成', { exact: true }).waitFor()
      await page.locator('.collaboration-round-status').getByText('任务已完成', { exact: true }).waitFor()
      assert.match(await page.locator('.collaboration-round-status').innerText(), /已完成 2\/2 项分工/)
      assert.equal(await page.locator('.message-choices, .collaboration-resume, .send-button--continue').count(), 0)
      assert.equal(await input.inputValue(), '不能丢失的群草稿')
      await checkAlignment()
      const details = page.locator('.collaboration-main:not([hidden]) .group-member-details')
      await details.locator(':scope > summary').click(); await checkAlignment()
      await details.locator(':scope > summary').click()
      scenarios.push(`${width}: completed round and member disclosures keep the same horizontal bounds when expanded`)
      scenarios.push(`${width}: verified completion has a definite completed label, no continuation or old choice controls, and preserves files and drafts`)
      assert.match(await reply.locator('.file-change-card').innerText(), /本次已编辑 1 个文件/)
      assert.equal(await summary.getAttribute('aria-label'), '2 个文件已更改，新增 4 行，删除 2 行')
      await page.waitForTimeout(200); const completedReads = reads.length; await page.waitForTimeout(1800); assert.equal(reads.length, completedReads)
      assert(reads.some((read) => read.id === 'alpha-c' && read.turnId === 'alpha-c-turn'))
      assert(maxInFlight <= 3); assert.deepEqual(writes, []); assert.deepEqual(errors, [])
      await page.evaluate(async () => { const { setUiLanguage } = await import('/src/lib/uiLanguage.ts'); setUiLanguage('en') })
      await page.waitForFunction(() => Boolean(document.querySelector('[aria-label="Live member activity"]')))
      await page.evaluate(async () => { const { setUiLanguage } = await import('/src/lib/uiLanguage.ts'); setUiLanguage('zh-CN') })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await page.screenshot({ path: join(reportDir, `${width}-completed.png`), fullPage: true })
      scenarios.push(`${width}: completed replies own operation logs and changed-file cards; snapshots stop polling and remain read-only`)
      scenarios.push(`${width}: shared activity controls follow the selected UI language`)
    } catch (error) {
      await page.screenshot({ path: join(reportDir, `${width}-failure.png`), fullPage: true })
      await writeFile(join(reportDir, `${width}-failure.txt`), await page.locator('body').innerText()); throw error
    } finally { await page.close() }
  }
  await writeFile(join(reportDir, 'browser-report.json'), JSON.stringify({ passed: true, scenarios, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, scenarios: scenarios.length, reportDir }))
} finally { await browser?.close(); await server?.close(); await rm(qa, { recursive: true, force: true }) }
