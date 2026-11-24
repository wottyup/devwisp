import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { screenshotReply } from '../fixtures/groupReplySample.mjs'
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), qa = await mkdtemp(join(tmpdir(), 'devwisp-parity-browser-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa, errors = [], scenarios = []
const at = '2026-11-21T05:00:00Z'
const sample = (id) => ({ id, title: id + ' 群聊', kind: 'group', status: 'idle', goal: '', cwd: '/qa/' + id, phase: '', round: 1, maxRounds: 1, createdAt: at, updatedAt: at, run: null,
  members: { c: { name: 'Codex 1', engine: 'codex', model: '', threadId: 'native-' + id } }, activeMemberThreads: {},
  events: Array.from({ length: 75 }, (_, index) => ({ id: index + 1, role: index === 74 ? 'human' : 'c', text: index === 73 ? '代码示例\n```js\nconst group = "alpha"\n```\n\n| 操作 | 状态 |\n| --- | --- |\n| 复制 | 可用 |' : index === 74 ? '再试一次' : '历史消息 ' + (index + 1), createdAt: at })) })
let browser, server
try {
  await mkdir(reportDir, { recursive: true }); await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir'); await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  const component = join(qa, 'src/components/DevWispPage.tsx'); await writeFile(component, (await readFile(component, 'utf8')).replace(/^const MessageComposer = memo\(/m, 'export const MessageComposer = memo('))
  await cp(new URL('./groupParity.fixture.tsx', import.meta.url), join(qa, 'qa.tsx'))
  await cp(new URL('./groupParityApp.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await writeFile(join(qa, 'app.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await writeFile(join(qa, 'qa.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()], optimizeDeps: { include: ['js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] }, server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } }); await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const viewport of (process.env.DEVWISP_PARITY_APP_ONLY ? [] : [{ width: 1280, height: 900 }, { width: 355, height: 683 }])) {
    const page = await browser.newPage({ viewport }); page.setDefaultTimeout(8000); page.on('pageerror', (error) => errors.push(error.message))
    const tasks = { alpha: sample('alpha'), beta: sample('beta') }, submits = [], reads = []
    await page.addInitScript(() => { window.copied = []; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value) => { window.copied.push(value) } }, configurable: true }) })
    await page.route('**/api/**', async (route) => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (path.includes('/collaboration/tasks/')) return route.fulfill({ json: tasks[path.split('/tasks/')[1].split('/')[0]] })
      if (path.includes('/codex/threads/native-')) {
        reads.push(path); const id = path.split('/threads/')[1]
        return route.fulfill({ json: { id, cwd: '/qa/member-worktree', turns: [{ id: 'turn1', status: 'completed', items: [
          { id: 'tool1', type: 'commandExecution', command: 'pnpm test', status: 'completed', aggregatedOutput: 'passed' },
          { id: 'reply1', type: 'agentMessage', text: '成员原生回复' },
        ] }], devwispWorkspaceChanges: { turn1: [{ path: 'src/demo.ts', kind: 'edit', additions: 1, deletions: 0, diff: '--- a/src/demo.ts\n+++ b/src/demo.ts\n@@ -1 +1 @@\n-old\n+new' }] } } })
      }
      if (request.method() !== 'GET' && path.includes('/queue/')) { submits.push({ path, payload: request.postDataJSON() }); return route.fulfill({ json: { sent: true, queue: [] } }) }
      if (path.endsWith('/translation')) return route.fulfill({ json: { text: '中文译文：群聊已修复。' } })
      return route.fulfill({ json: path.includes('/queue/') ? { queue: [] } : path.includes('/usage/local') ? { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] } : {} })
    })
    await page.goto(server.resolvedUrls.local[0] + 'qa.html', { timeout: 60000 })
    const input = page.locator('textarea').first(), feed = page.locator('.collaboration-feed'), user = page.locator('[data-group-event-id="75"]'), code = page.locator('[data-group-event-id="74"]')
    await user.waitFor(); assert.equal(await page.locator('[data-group-event-id]').count(), 40); assert.equal(reads.length, 0)
    await input.fill('群草稿保持'); await page.waitForFunction(() => window.drafts.alpha === '群草稿保持')
    scenarios.push(viewport.width + ': group draft synchronized and native history stays unloaded')
    await code.scrollIntoViewIfNeeded(); assert.match(await code.locator('pre').innerText(), /const group/); assert.equal(await code.locator('table tbody td').count(), 2)
    await code.getByRole('button', { name: '复制表格' }).click(); assert.match(await page.evaluate(() => window.copied.at(-1)), /操作\t状态\n复制\t可用/)
    await code.locator('.chat-message__actions').last().getByRole('button', { name: '复制', exact: true }).click(); assert.match(await page.evaluate(() => window.copied.at(-1)), /```js/)
    scenarios.push(viewport.width + ': shared code, table and full-message copy')
    await user.getByRole('button', { name: '重新发送' }).click(); await page.waitForFunction(() => document.querySelector('textarea').value === '群草稿保持')
    assert.equal(submits.length, 1); assert.match(submits[0].path, /collaboration:alpha/); assert.equal(submits[0].payload.text, '再试一次'); assert.equal(submits[0].payload.collaborationSettings.codex.model, 'qa-model')
    assert.equal(await input.inputValue(), '群草稿保持'); scenarios.push(viewport.width + ': resend uses group queue and selected model without consuming draft')
    await page.evaluate(() => window.sendGroup({ prompt: '使用本机默认', images: [], model: undefined, effort: undefined }))
    assert.equal(submits.at(-1).payload.collaborationSettings.codex.model, undefined)
    assert.equal(submits.at(-1).payload.collaborationSettings.codex.effort, undefined)
    scenarios.push(viewport.width + ': explicit native defaults clear model overrides without affecting quick-reply defaults')
    const detail = page.locator('.group-member-details'); await detail.locator(':scope > summary').click(); assert.equal(reads.length, 0)
    await detail.locator('details > summary').click(); await detail.getByText('成员原生回复', { exact: true }).waitFor(); assert(reads.length > 0)
    await detail.locator('button[aria-label="预览文件 src/demo.ts"]:visible').click(); await page.waitForFunction(() => window.previews.length > 0)
    assert.equal((await page.evaluate(() => window.previews.at(-1)))[1], '/qa/member-worktree'); scenarios.push(viewport.width + ': lazy native operations and file preview use member cwd')
    await detail.locator(':scope > summary').click()
    await feed.evaluate((element) => { element.scrollTop = 0 }); await page.getByText('加载更早消息', { exact: true }).click(); assert.equal(await page.locator('[data-group-event-id]').count(), 75)
    await page.getByText('回到最新消息', { exact: true }).click(); assert(await feed.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight < 90))
    scenarios.push(viewport.width + ': bounded history can load older messages and return to latest')
    await page.evaluate(() => window.setActiveGroup('beta')); await page.getByRole('region', { name: 'beta 群聊' }).waitFor(); await input.fill('另一个群的草稿')
    await page.evaluate(() => window.setActiveGroup('alpha')); await user.waitFor(); assert.equal(await input.inputValue(), '群草稿保持')
    scenarios.push(viewport.width + ': group drafts and quick actions stay isolated')
    const refresh = async () => { await page.evaluate(() => window.refreshGroup()); await page.waitForTimeout(100) }
    tasks.alpha.events.push({ id: 76, role: 'c', text: '请选择处理方式？\n- 保留已有成果\n- 重新开始', createdAt: at }); await refresh()
    const choice = page.locator('[data-group-event-id="76"]'); await choice.scrollIntoViewIfNeeded()
    await choice.getByText('保留已有成果', { exact: true }).click()
    await choice.getByRole('button', { name: '发送并继续' }).click()
    await choice.getByText('答案已发送，AI 会继续回复', { exact: true }).waitFor()
    assert.match(submits.at(-1).payload.text, /@Codex 1.*[\s\S]*保留已有成果/); assert.equal(await input.inputValue(), '群草稿保持')
    scenarios.push(viewport.width + ': choice answers use confirmed queue delivery without consuming drafts')
    tasks.alpha.events.push({ id: 77, role: 'c', text: 'The group repair is complete.', createdAt: at }); await refresh()
    await page.evaluate(() => window.setTranslation({ enabled: true, showTranslated: true, provider: 'microsoft', profileIds: {}, style: 'natural' }))
    const translated = page.locator('[data-group-event-id="77"]'); await translated.scrollIntoViewIfNeeded()
    await translated.getByText('中文译文：群聊已修复。', { exact: true }).waitFor()
    await translated.getByText('查看英文原文', { exact: true }).click(); await translated.getByText('The group repair is complete.', { exact: true }).waitFor()
    scenarios.push(viewport.width + ': native reply translation and original text work inside groups')
    tasks.alpha.events.push({ id: 78, role: 'human', text: '后续要求', createdAt: at }); await refresh()
    await choice.getByText('该问题已有后续消息', { exact: true }).waitFor()
    assert.equal(await choice.getByRole('button', { name: '发送并继续' }).count(), 0)
    scenarios.push(viewport.width + ': historical choice answers are disabled after follow-up input')
    tasks.alpha.events.push({ id: 79, role: 'c', text: screenshotReply, createdAt: at }); await refresh()
    await page.evaluate(() => window.setTranslation({ enabled: false, showTranslated: false, provider: 'microsoft', profileIds: {}, style: 'natural' }))
    const longReply = page.locator('[data-group-event-id="79"]'); await longReply.scrollIntoViewIfNeeded()
    await longReply.getByText('查看完整回复', { exact: true }).click()
    await longReply.locator('.group-reply-details .chat-message__content').waitFor()
    assert.match(await longReply.locator('.group-reply-details').innerText(), /I have all the material/)
    await refresh(); assert.equal(await longReply.locator('.group-reply-details').getAttribute('open'), '')
    scenarios.push(viewport.width + ': native group messages preserve focused summaries and expanded originals through refresh')
    tasks.alpha.run = { stage: 'summarizing', plan: { tasks: [] }, jobs: { a: { status: 'merged', files: ['src/merged.ts'] }, b: { status: 'failed', files: ['src/unmerged.ts'] } } }; await refresh()
    const fileSummary = page.locator('.composer-file-change-summary'); await fileSummary.waitFor()
    const composerBefore = await input.boundingBox(), feedBefore = await feed.boundingBox()
    await fileSummary.locator('.composer-file-change-summary__toggle').click()
    const filePanel = page.locator('.composer-file-change-popover'); await filePanel.waitFor({ state: 'visible' })
    assert.match(await filePanel.innerText(), /merged.ts/); assert.doesNotMatch(await filePanel.innerText(), /unmerged.ts/)
    assert.deepEqual(await input.boundingBox(), composerBefore); assert.deepEqual(await feed.boundingBox(), feedBefore)
    await filePanel.getByRole('button', { name: '收起文件明细', exact: true }).click()
    scenarios.push(viewport.width + ': floating composer file details include confirmed merged changes without moving the composer or feed')
    await page.evaluate(() => window.setLanguage('en')); await page.getByText('Member replies, operations and files', { exact: true }).waitFor()
    scenarios.push(viewport.width + ': new controls follow UI language')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); await page.screenshot({ path: join(reportDir, viewport.width + '-verified.png') })
    await page.close()
  }
  const app = await browser.newPage({ viewport: { width: 1280, height: 900 } }); app.setDefaultTimeout(10000)
  app.on('pageerror', (error) => errors.push(error.message))
  const tasks = [sample('alpha'), sample('beta')], writes = []
  await app.addInitScript((tasks) => { window.qaTasks = tasks; window.localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true') }, tasks)
  await app.routeWebSocket('**', () => {})
  await app.route('**/api/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
    if (request.method() !== 'GET') writes.push({ path, payload: request.postDataJSON() })
    let response = {}
    if (path.includes('/collaboration/tasks/')) response = tasks.find((task) => path.endsWith('/' + task.id))
    else if (path.endsWith('/threads') || path.endsWith('/models')) response = []
    else if (path.endsWith('/pins') || path.endsWith('/pin')) response = { thread_ids: request.method() === 'POST' ? ['collaboration:alpha'] : [] }
    else if (path.includes('/queue/')) response = { queue: [] }
    else if (path.endsWith('/codex/status')) response = { workspace: '/qa', connected: true, ready: true, model: 'qa-model', approvalPolicy: 'on-request' }
    else if (path.endsWith('/workspace/tree')) response = { cwd: '/qa/alpha', path: '', entries: [], total: 0, hasMore: false }
    else if (path.endsWith('/usage/local')) response = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
    else if (path.includes('/claude/status')) response = { available: true }
    return route.fulfill({ json: response })
  })
  await app.goto(server.resolvedUrls.local[0] + 'app.html', { timeout: 60000 })
  const row = app.locator('.thread-row').filter({ hasText: 'alpha 群聊' })
  await row.waitFor(); await row.click(); await app.locator('[data-group-event-id="75"]').waitFor(); await row.click({ button: 'right' })
  await app.getByRole('menuitem', { name: /置顶/ }).click(); assert.equal(writes.at(-1).path, '/api/v1/codex/threads/collaboration:alpha/pin')
  await row.click({ button: 'right' }); const download = app.waitForEvent('download')
  await app.getByRole('menuitem', { name: /导出/ }).click(); const file = await download
  assert.match(await readFile(await file.path(), 'utf8'), /### 1\. Codex 1/)
  await row.click({ button: 'right' }); await app.getByRole('menuitem', { name: /引用/ }).click()
  await app.locator('.shared-chat-composer-content:not([hidden])').getByText('对话引用-alpha 群聊.md', { exact: true }).waitFor()
  scenarios.push('production DevWispPage: group sidebar pin, full-history export with member names, quote into the group composer')
  assert(writes.every((write) => write.path.endsWith('/pin')), 'No model, queue or approval mutations in full-app checks')
  await app.screenshot({ path: join(reportDir, 'full-app-verified.png') }); await app.close()
  assert.deepEqual(errors, []); await writeFile(join(reportDir, 'browser-report.json'), JSON.stringify({ passed: true, scenarios, errors }, null, 2)); console.log(JSON.stringify({ passed: true, scenarios: scenarios.length, reportDir }))
} finally { await browser?.close(); await server?.close(); await rm(qa, { recursive: true, force: true }) }
