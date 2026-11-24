import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..'), qa = await mkdtemp(join(tmpdir(), 'devwisp-round-browser-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa, scenarios = [], errors = [], controls = []
const reason = '成员尚未确认任务完成或验证通过，后续分工已暂停；处理后可继续。\n保留的开发目录：/tmp/qa-preserved/work'
const sample = (id = 'alpha') => ({ id, title: id + ' 群聊', kind: 'group', status: 'paused', goal: '测试群状态', cwd: '/qa', phase: 'developing', workflowPhase: 'developing',
  round: 1, maxRounds: 1, createdAt: '2026-11-21T05:00:00Z', updatedAt: '2026-11-21T05:00:00Z', reason, activeMemberThreads: {},
  members: { c: { name: 'Codex 1', engine: 'codex', model: '', threadId: 'qa-native-' + id }, d: { name: 'DeepSeek 1', engine: 'deepseek-harness', model: '', threadId: null } },
  events: [{ id: 1, role: 'c', text: '72 项测试通过，但端到端验收尚未完成。', createdAt: '2026-11-21T05:00:00Z' }, { id: 2, role: 'system', text: reason, createdAt: '2026-11-21T05:00:00Z' }],
  run: { version: 2, stage: 'developing', plan: { tasks: Array.from({ length: 6 }, (_, index) => ({ id: 'r' + (index + 1), member: 'c', goal: '测试分工 ' + (index + 1) })) },
    jobs: Object.fromEntries([1, 2, 3, 4, 6].map((id) => ['r' + id, { status: id === 6 ? 'blocked' : 'merged' }])), turns: { 'job:r6': { status: 'completed' } } } })
let browser, server
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), JSON.stringify({ type: 'module' }))
  const component = join(qa, 'src/components/DevWispPage.tsx')
  await writeFile(component, (await readFile(component, 'utf8')).replace(/^const MessageComposer = memo\(/m, 'export const MessageComposer = memo('))
  await cp(new URL('./groupRoundState.fixture.tsx', import.meta.url), join(qa, 'qa.tsx'))
  await writeFile(join(qa, 'qa.html'), '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()], server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const config of [{ name: 'desktop', width: 1280, height: 900 }, { name: 'phone', width: 355, height: 683, touch: true }]) {
    const page = await browser.newPage({ viewport: { width: config.width, height: config.height }, isMobile: Boolean(config.touch), hasTouch: Boolean(config.touch) })
    page.setDefaultTimeout(8000); page.on('pageerror', (error) => errors.push(error.message))
    const tasks = { alpha: sample(), beta: sample('beta') }, mutations = []
    await page.route('**/api/**', async (route) => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (path.includes('/collaboration/tasks/')) {
        const id = path.split('/tasks/')[1].split('/')[0]
        if (path.endsWith('/control/resume')) {
          controls.push({ path, id }); tasks[id] = { ...tasks[id], status: 'running', reason: '' }
        } else assert.equal(request.method(), 'GET')
        return route.fulfill({ json: tasks[id] })
      }
      if (request.method() !== 'GET') mutations.push(path)
      return route.fulfill({ json: path.includes('/queue/') ? { queue: [] } : path.includes('/usage/local') ? { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] } : {} })
    })
    await page.goto(server.resolvedUrls.local[0] + 'qa.html', { timeout: 60000 })
    const statusPanel = page.locator('.collaboration-round-status')
    const footer = page.locator('.collaboration-resume > button'), input = page.locator('textarea'), send = page.locator('.send-button')
    await statusPanel.getByText('任务尚未完成', { exact: true }).waitFor()
    assert.match(await statusPanel.innerText(), /已合入 4\/6 项分工，1 项待处理，1 项未开始/)
    assert.equal(await page.getByText(reason, { exact: true }).count(), 1)
    await statusPanel.getByText('查看分工进度', { exact: true }).click()
    assert.match(await statusPanel.locator('li').filter({ hasText: '（r5）' }).innerText(), /未开始/)
    assert.match(await statusPanel.locator('li').filter({ hasText: '（r6）' }).innerText(), /未完成，待处理/)
    await statusPanel.getByText('查看分工进度', { exact: true }).click()
    await input.fill('保留当前群草稿')
    await page.screenshot({ path: join(reportDir, config.name + '-blocked.png') })
    await input.fill('')
    await send.getAttribute('aria-label').then((value) => assert.equal(value, '重试未完成任务'))
    assert.match(await page.locator('.composer-hint').innerText(), /重试会再次派发未完成/)
    assert.equal(await footer.innerText(), '重试未完成任务')
    const before = controls.length; await footer.click()
    await statusPanel.getByText('任务执行中', { exact: true }).waitFor()
    assert.equal(controls.length, before + 1); assert.equal(controls.at(-1).id, 'alpha')
    assert.equal(await footer.count(), 0)
    await input.fill('保留当前群草稿')
    scenarios.push(config.name + ': blocked assignments are distinct from stopped replies; continuation targets the current group')

    const configure = async (value, title) => { tasks.alpha = value; await page.evaluate(() => window.refreshGroup()); await statusPanel.getByText(title, { exact: true }).waitFor() }
    for (const taskStatus of ['idle', 'completed', 'paused', 'failed']) {
      await configure({ ...sample(), status: taskStatus, run: null, reason: '', workflowPhase: '' }, '本轮流程已结束')
      assert.equal(await footer.count(), 0)
      assert.equal(await send.getAttribute('aria-label'), '发送消息')
      assert.equal(await input.inputValue(), '保留当前群草稿')
      await input.fill('')
      assert.equal(await page.locator('.send-button--continue').count(), 0)
      assert.equal(await send.getAttribute('aria-label'), '发送消息')
      await input.fill('保留当前群草稿')
    }
    scenarios.push(config.name + ': finished or empty rounds hide both continuation controls and retain the draft')
    await configure({ ...sample(), status: 'idle', run: null, reason: '', workflowPhase: '', lastRoundOutcome: 'completed', lastRoundTaskCount: 6, lastRoundCompletedTasks: 6 }, '任务已完成')
    assert.match(await statusPanel.innerText(), /已完成 6\/6 项分工/)
    assert.equal(await footer.count(), 0); assert.equal(await page.locator('.send-button--continue').count(), 0)
    await configure({ ...sample(), status: 'idle', run: null, reason: '', workflowPhase: '', lastRoundOutcome: 'discussed' }, '本轮讨论已结束')
    assert.equal(await footer.count(), 0)
    await configure({ ...sample(), status: 'idle', run: null, reason: '方案格式无效', workflowPhase: '', lastRoundOutcome: 'failed' }, '本轮未完成')
    assert.equal(await footer.count(), 0)
    scenarios.push(config.name + ': successful development, pure discussion and invalid rounds have distinct final labels without continuation buttons')
    await page.screenshot({ path: join(reportDir, config.name + '-ended.png') })

    const summary = sample(); summary.workflowPhase = 'summarizing';summary.run.stage = 'summarizing'
    for (const item of summary.run.plan.tasks) summary.run.jobs[item.id] = { status: 'merged' }
    await configure(summary, '汇总尚未完成')
    assert.equal(await footer.innerText(), '继续汇总')
    await input.fill(''); assert.equal(await send.getAttribute('aria-label'), '继续汇总')
    await send.click(); await statusPanel.getByText('正在核实并汇总', { exact: true }).waitFor()
    scenarios.push(config.name + ': all merged work only resumes its unfinished summary')

    await configure({ ...sample(), activeMemberThreads: { c: 'qa-native-alpha' } }, '正在停止成员回复')
    assert.equal(await footer.count(), 0); assert.equal(await send.getAttribute('aria-label'), '停止群聊回复')
    await configure({ ...sample(), status: 'waiting' }, '等待你的审批或回答')
    assert.equal(await footer.count(), 0)
    scenarios.push(config.name + ': waiting approvals and pending stops never look completed or resumable')

    const followup = sample();followup.run.followup = { status: 'completed', decision: 'discuss' }
    await configure(followup, '任务尚未完成')
    assert.match(await statusPanel.innerText(), /补充讨论已结束，原任务仍暂停/)
    assert.equal(await footer.innerText(), '根据补充要求继续')
    const legacy = sample();delete legacy.run; await configure(legacy, '本轮已暂停')
    assert.equal(await footer.innerText(), '继续当前任务')
    scenarios.push(config.name + ': completed follow-up discussions retain original unfinished work; older responses stay resumable')

    await page.evaluate(() => window.setActiveGroup('beta'))
    await page.locator('.collaboration-main').getByText('beta 群聊', { exact: true }).waitFor()
    await statusPanel.getByText('任务尚未完成', { exact: true }).waitFor()
    await footer.click();await statusPanel.getByText('任务执行中', { exact: true }).waitFor()
    assert.equal(controls.at(-1).id, 'beta');assert.deepEqual(mutations, [])
    await page.evaluate(() => window.setLanguage('en'))
    await statusPanel.getByText('Tasks in progress', { exact: true }).waitFor()
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    scenarios.push(config.name + ': another group owns its controls and English status labels render')
    await page.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(reportDir, 'browser-report.json'), JSON.stringify({ passed: true, scenarios, controls, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, scenarios: scenarios.length, reportDir }))
} finally {
  await browser?.close();await server?.close();await rm(qa, { recursive: true, force: true })
}
