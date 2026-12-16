import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-workgroup-progress-'))
const group = { id: 'qa-group', name: '进度验证群', revision: 1, leaderId: 'qa-lead', members: [
  { threadId: 'qa-lead', name: '负责人', engine: 'codex', cwd: '/qa' },
  { threadId: 'qa-worker-a', name: '成员甲', engine: 'codex', cwd: '/qa' },
  { threadId: 'qa-worker-b', name: '成员乙', engine: 'claude-code', cwd: '/qa' },
  { threadId: 'qa-worker-c', name: '成员丙', engine: 'deepseek-harness', cwd: '/qa' },
] }
const job = (id, stage, member, status, extra = {}) => ({ id, stage, member, status, attempt: 1, title: '', feedback: '', ...extra })
const round = (id, status, jobs, extra = {}) => ({
  id, groupId: group.id, revision: 1, mode: 'develop', text: `用户目标 ${id}`,
  createdAt: new Date().toISOString(), members: group.members, leader: 1, target: 0, status, jobs, ...extra,
})
const oldRounds = Array.from({ length: 22 }, (_, index) => ({
  id: `qa-history-${index}`, groupId: group.id, revision: 1, mode: 'chat',
  text: `旧消息 ${index}。${'保留可阅读的历史内容。'.repeat(8)}`, createdAt: new Date().toISOString(),
  members: group.members, leader: 1, target: 2, status: 'complete',
  jobs: [job(`qa-history-job-${index}`, 'chat', 2, 'done', { brief: `旧回复 ${index}` })],
}))
const planning = round('qa-active', 'active', [job('qa-plan', 'plan', 1, 'running', { phase: 'reasoning', progress: '正在汇总成员能力' })])
const waitingChat = { ...round('qa-waiting-chat', 'active', [job('qa-chat-waiting', 'chat', 2, 'running', { phase: 'reasoning', startedAt: new Date(Date.now() - 5000).toISOString() })]), mode: 'chat' }
const repliedChat = { ...round('qa-replied-chat', 'active', [job('qa-chat-replied', 'chat', 2, 'running', { phase: 'reasoning', brief: '已经开始的实际回复' })]), mode: 'chat' }
const stoppedChat = { ...round('qa-stopped-chat', 'stopped', [
  job('qa-chat-finished', 'chat', 2, 'done', { brief: '已完成的回复', startedAt: '2026-01-01T00:00:00Z', finishedAt: '2026-01-01T00:00:09Z' }),
  job('qa-chat-stopped', 'chat', 3, 'stopped'),
]), mode: 'chat' }
const secondGroup = { ...group, id: 'qa-group-two', name: '第二验证群' }
const secondGroupRound = { ...planning, id: 'qa-group-two-round', groupId: secondGroup.id, text: '第二群独立任务' }
const historicalDevelop = round('qa-history-develop', 'complete', [
  job('qa-history-plan', 'plan', 1, 'done'),
  job('qa-history-work', 'work', 2, 'done', { brief: '历史分支已交付' }),
  job('qa-history-review', 'review', 1, 'done', { verdict: 'accept', brief: '历史需求验收通过' }),
])
const queued = [
  round('qa-queued-a', 'queued', [job('qa-queued-plan-a', 'plan', 1, 'pending')]),
  round('qa-queued-b', 'queued', [job('qa-queued-plan-b', 'plan', 1, 'pending')]),
]
let rounds = [...oldRounds, waitingChat, repliedChat, stoppedChat, historicalDevelop, planning, ...queued]
const initialRounds = rounds
let overviewRequirements = [planning, historicalDevelop]
let failedDetailId = ''
let vite, browser, activePage
const errors = [], uiFailures = []

function setActive(jobs, status = 'active', extra = {}) {
  rounds = [...oldRounds, round('qa-active', status, jobs, extra), ...queued]
}

try {
  const app = join(temp, 'app.tsx')
  await writeFile(app, `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { setUiLanguage } from '${join(repo, 'src/lib/uiLanguage')}'
    import '${join(repo, 'src/styles.css')}'
    import '${join(repo, 'src/features/workgroups/workgroups.css')}'
    import { GroupChat } from '${join(repo, 'src/features/workgroups/GroupChat')}'
    const group = ${JSON.stringify(group)}
    const members = group.members
    const models = { codex: [{ value: 'qa', label: 'QA' }], 'claude-code': [{ value: 'qa', label: 'QA' }], 'deepseek-harness': [{ value: 'qa', label: 'QA' }], antigravity: [{ value: 'qa', label: 'QA' }] }
    const reasoning = Object.fromEntries(Object.keys(models).map(engine => [engine, { defaultModel: 'qa', models: { qa: { options: [{ value: 'high', label: 'High' }], defaultEffort: 'high' } } }]))
    const settings = () => ({ model: 'qa', effort: 'high', claudeModel: 'qa', claudeEffort: 'high' })
    function App() {
      const [groupId, setGroupId] = React.useState(group.id)
      window.qaSwitchGroup = setGroupId
      return <div className="app-root"><div className="remote-shell remote-shell--sidebar-collapsed"><aside className="remote-sidebar" /><GroupChat key={groupId} token="qa-token" groupId={groupId} settings={settings} models={models} reasoning={reasoning} onOpenMember={() => {}} onEdit={() => {}} onSidebar={() => {}} onClose={() => {}} /></div></div>
    }
    createRoot(document.getElementById('root')).render(<App />)
    window.qaSetUiLanguage = setUiLanguage
  `)
  await cp(join(repo, 'public'), join(temp, 'public'), { recursive: true })
  await writeFile(join(temp, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await writeFile(join(temp, 'package.json'), '{"type":"module"}')
  await symlink(join(repo, 'node_modules'), join(temp, 'node_modules'), 'dir')
  vite = await createServer({ root: temp, configFile: false, cacheDir: join(temp, '.vite'), plugins: [react(), tailwindcss()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', '@animate-ui/react/primitives/base-ui/drawer'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [temp, repo, '/mnt/data/code/node_modules'] } },
  })
  await vite.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })

  for (const width of [1440, 768, 390]) {
    rounds = [...initialRounds]
    overviewRequirements = [planning, historicalDevelop]
    failedDetailId = ''
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width < 701, isMobile: width < 701 })
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.message))
    await page.exposeFunction('qaPublishRounds', value => { rounds = value })
    await page.exposeFunction('qaSetOverviewRequirements', value => { overviewRequirements = value })
    await page.exposeFunction('qaFailDetail', value => { failedDetailId = value })
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path === `/api/v1/workgroups/${secondGroup.id}/overview`) return route.fulfill({ json: {
        group: secondGroup, requirements: [secondGroupRound], teams: [],
        totalReview: { coordinator: secondGroup.leaderId, status: 'idle', pending: 0, accepted: 0 },
        resources: { concurrency: 3, running: 1, memberCount: secondGroup.members.length },
      } })
      if (path === `/api/v1/workgroups/${secondGroup.id}`) return route.fulfill({ json: { group: secondGroup, rounds: [secondGroupRound], before: null } })
      if (path === `/api/v1/workgroups/${group.id}/overview`) {
        const current = rounds.find(item => item.id === 'qa-active') ?? planning
        const requirements = overviewRequirements.length ? [...overviewRequirements.map(item => item.id === 'qa-active' ? current : item), ...rounds.filter(item => item.status === 'queued')] : []
        return route.fulfill({ json: {
          group, requirements, teams: [], totalReview: { coordinator: group.leaderId, status: 'idle', pending: 0, accepted: 0 },
          resources: { concurrency: 3, running: 0, memberCount: group.members.length },
        } })
      }
      if (path === `/api/v1/workgroups/${group.id}`) return route.fulfill({ json: { group, rounds, before: null } })
      if (path.includes('/jobs/')) {
        if (failedDetailId && path.endsWith(`/jobs/${failedDetailId}`)) return route.fulfill({ status: 503, json: { detail: '详情暂不可用' } })
        return route.fulfill({ json: { job: { scope: [], instruction: '', reason: '' }, thread: null } })
      }
      if (path.startsWith('/api/')) return route.fulfill({ json: {} })
      return route.continue()
    })
    const address = vite.httpServer.address()
    assert(address && typeof address !== 'string')
    await page.goto(`http://127.0.0.1:${address.port}/`)
    const stream = page.locator('.wg-stream')
    const active = page.locator('.wg-stream .wg-round[data-round-id="qa-active"]')
    const summary = active.locator('.wg-progress-summary')
    const input = page.getByRole('textbox', { name: '群消息', exact: true })
    await input.waitFor()
    const waiting = page.locator('.wg-round[data-round-id="qa-waiting-chat"] .wg-answer')
    assert.equal(await waiting.locator('p').count(), 0, 'waiting status must not be duplicated in the message body')
    assert.equal((await waiting.innerText()).split('正在思考').length - 1, 1, 'waiting status appears once')
    await waiting.locator('.wg-job-elapsed').getByText(/^已用 /).waitFor()
    await page.locator('.wg-round[data-round-id="qa-replied-chat"] .wg-answer p').getByText('已经开始的实际回复').waitFor()
    const stoppedAnswers = page.locator('.wg-round[data-round-id="qa-stopped-chat"] .wg-answer')
    assert.match(await stoppedAnswers.nth(0).locator(':scope > div > small').innerText(), /^已完成\s+用时 9秒$/, 'a completed member retains its status and fixed duration when the round stops')
    await stoppedAnswers.nth(0).locator('.wg-job-elapsed').getByText('用时 9秒', { exact: true }).waitFor()
    assert.equal((await stoppedAnswers.nth(1).locator(':scope > div > small').innerText()).trim(), '已停止', 'the stopped member retains the stopped status')
    assert.equal(await active.evaluate(el => Boolean(el.querySelector('.wg-answer')?.compareDocumentPosition(el.querySelector('.wg-progress-summary')) & Node.DOCUMENT_POSITION_FOLLOWING)), true, 'task summary follows the leader reply and member results')
    await summary.getByText('负责人正在分工', { exact: true }).waitFor()
    await summary.getByText('正在汇总成员能力', { exact: true }).waitFor()
    await assertNoHorizontalOverflow(page, width)
    for (const id of ['qa-queued-a', 'qa-queued-b']) {
      await page.locator(`.wg-compose-box .wg-queue [data-round-id="${id}"]`).waitFor()
    }
    assert.equal(await page.locator('.wg-progress').count(), 0, 'progress is visible before opening its detail panel')

    const overviewLauncher = page.locator('.wg-workflow-launcher')
    await overviewLauncher.click()
    const unifiedProgress = page.locator('.wg-progress')
    await unifiedProgress.waitFor()
    await unifiedProgress.locator('.wg-overview-demand[data-round-id="qa-active"]').waitFor()
    assert.equal(await page.locator('.wg-progress').count(), 1, 'the all tasks overview opens inside one task progress panel')
    assert.equal(await page.locator('.wg-overview-floating').count(), 0, 'there is no second overview overlay')
    assert.equal(await unifiedProgress.locator('.wg-overview-header__close').count(), 0, 'the embedded overview uses the panel close control')
    assert.equal(await unifiedProgress.locator('.wg-overview-demand[data-round-id]').count(), 4, 'the overview includes current, older and queued tasks')

    const switches = unifiedProgress.locator('.wg-modes')
    assert.equal(await switches.locator('button').count(), 3, 'all views remain available without a selected task')
    await switches.getByRole('button', { name: '工作流', exact: true }).click()
    await unifiedProgress.locator('.wg-canvas .wg-graph-group[data-round-id="qa-active"]').waitFor()
    const another = round('qa-beyond-page', 'stopping', [job('other-plan', 'plan', 1, 'done'),
      job('other-a', 'work', 2, 'running', { brief: '第二任务甲' }), job('other-b', 'work', 3, 'running', { brief: '第二任务乙' })])
    const third = round('qa-third', 'blocked', [job('third-plan', 'plan', 1, 'done'), job('third-work', 'work', 4, 'blocked', { brief: '第三任务阻塞' })])
    const discussion = { ...round('qa-discussion', 'active', [job('chat-a', 'chat', 2, 'running', { brief: '讨论甲' }),
      job('chat-b', 'chat', 3, 'running', { brief: '讨论乙' })]), mode: 'chat' }
    await page.evaluate(async value => {
      await window.qaSetOverviewRequirements(value)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, [planning, another, third, discussion])
    await unifiedProgress.locator('.wg-graph-group[data-round-id="qa-beyond-page"]').waitFor()
    assert.equal(await unifiedProgress.locator('.wg-canvas:visible').count(), 1, 'all development rounds share one canvas')
    assert.equal(await unifiedProgress.locator('.wg-zoom:visible').count(), 1, 'one set of zoom controls')
    const firstCanvas = unifiedProgress.locator('.wg-canvas')
    const firstTransform = await firstCanvas.locator('.wg-world').evaluate(node => node.style.transform)
    await firstCanvas.getByRole('button', { name: '放大画布' }).click()
    await page.waitForFunction(previous => document.querySelector('.wg-canvas .wg-world')?.style.transform !== previous, firstTransform)
    const zoomedTransform = await firstCanvas.locator('.wg-world').evaluate(node => node.style.transform)
    assert.equal(await firstCanvas.locator('.wg-world .wg-graph-group').count(), 5, 'active, blocked and queued tasks share the transformed world')
    assert(await firstCanvas.locator('.wg-graph-group').evaluateAll(groups => groups.every(group => {
      const columns = new Map()
      for (const node of group.querySelectorAll('.wg-graph-node')) {
        const x = parseFloat(node.style.left), stage = node.dataset.stage
        if (columns.has(stage) && columns.get(stage) !== x) return false
        columns.set(stage, x)
      }
      const positions = [...columns.values()]
      return positions.every((x, index) => index === 0 || x > positions[index - 1])
    })), `${width}px multi-task stages retain left-to-right columns`)
    assert.equal(await firstCanvas.locator('.wg-graph-group[data-round-id="qa-queued-a"]').count(), 1, 'queued tasks from the overview remain in the shared canvas')
    assert.equal(await firstCanvas.locator('.wg-graph-group[data-round-id="qa-third"] [data-job-id="third-work"][data-tone="blocked"]').count(), 1)
    assert.equal(await firstCanvas.locator('.wg-graph-group[data-round-id="qa-beyond-page"] [data-job-id="third-work"]').count(), 0, 'jobs remain in their own task group')
    assert(await firstCanvas.locator('.wg-graph-group[data-round-id="qa-third"] .wg-wire[data-from="third-plan"][data-to="third-work"]').count(), 'the third task retains its own links')
    await firstCanvas.getByRole('button', { name: '适应画布' }).click()
    await page.waitForFunction(previous => document.querySelector('.wg-canvas .wg-world')?.style.transform !== previous, zoomedTransform)
    const fitResult = await firstCanvas.locator('.wg-surface').evaluate(surface => {
      const outer = surface.getBoundingClientRect()
      return [...surface.querySelectorAll('.wg-graph-group')].map(group => {
        const rect = group.getBoundingClientRect()
        return rect.left >= outer.left - 1 && rect.right <= outer.right + 1 && rect.top >= outer.top - 1 && rect.bottom <= outer.bottom + 1
      })
    })
    assert(fitResult.every(Boolean), `fit shows every task group: ${fitResult}`)
    const fittedTransform = await firstCanvas.locator('.wg-world').evaluate(node => node.style.transform)
    await firstCanvas.locator('.wg-surface').focus()
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(previous => document.querySelector('.wg-canvas .wg-world')?.style.transform !== previous, fittedTransform)
    await firstCanvas.getByRole('button', { name: '适应画布' }).click()
    await page.waitForFunction(previous => document.querySelector('.wg-canvas .wg-world')?.style.transform === previous, fittedTransform)
    await firstCanvas.locator('.wg-graph-group[data-round-id="qa-third"] [data-job-id="third-work"]').click()
    await unifiedProgress.locator('.wg-progress-round[data-round-id="qa-third"] .wg-record').getByText('第三任务阻塞', { exact: true }).waitFor()
    await unifiedProgress.locator('.wg-progress-round[data-round-id="qa-third"] .wg-node[data-job-id="third-work"][aria-current="step"]').waitFor()
    assert(await unifiedProgress.locator('.wg-progress-rounds').evaluate(el => el.scrollHeight > el.clientHeight && el.scrollTop > 0), 'multiple full-height task records remain independently reachable by scrolling')
    await page.waitForFunction(() => {
      const header = document.querySelector('.wg-progress-round[data-round-id="qa-third"] .wg-progress-round__header')?.getBoundingClientRect()
      const container = document.querySelector('.wg-progress-rounds')?.getBoundingClientRect()
      return header && container && header.top >= container.top - 1 && header.bottom <= container.bottom + 1
    }, null, { timeout: 3000 })
    await switches.getByRole('button', { name: '工作流', exact: true }).click()
    assert.equal(await firstCanvas.locator('.wg-world').evaluate(node => node.style.transform), fittedTransform, 'returning from a task record retains the viewport')
    for (const [roundId, jobId] of [['qa-active', 'qa-plan'], ['qa-beyond-page', 'other-b']]) {
      await firstCanvas.locator(`.wg-graph-group[data-round-id="${roundId}"] [data-job-id="${jobId}"]`).click()
      const target = unifiedProgress.locator(`.wg-progress-round[data-round-id="${roundId}"]`)
      await target.locator(`.wg-node[data-job-id="${jobId}"][aria-current="step"]`).waitFor()
      await page.waitForFunction(id => {
        const header = document.querySelector(`.wg-progress-round[data-round-id="${id}"] .wg-progress-round__header`)?.getBoundingClientRect()
        const container = document.querySelector('.wg-progress-rounds')?.getBoundingClientRect()
        return header && container && header.top >= container.top - 1 && header.bottom <= container.bottom + 1
      }, roundId, { timeout: 3000 })
      await switches.getByRole('button', { name: '工作流', exact: true }).click()
      assert.equal(await firstCanvas.locator('.wg-world').evaluate(node => node.style.transform), fittedTransform)
    }
    await switches.getByRole('button', { name: '操作记录', exact: true }).click()
    const secondRecord = unifiedProgress.locator('.wg-progress-round[data-round-id="qa-beyond-page"]')
    const discussionRecord = unifiedProgress.locator('.wg-progress-round[data-round-id="qa-discussion"]')
    await secondRecord.locator('.wg-node').filter({ hasText: '成员乙' }).click()
    await discussionRecord.locator('.wg-node').filter({ hasText: '成员乙' }).click()
    await secondRecord.locator('.wg-record').getByText('第二任务乙', { exact: true }).waitFor()
    await discussionRecord.locator('.wg-record').getByText('讨论乙', { exact: true }).waitFor()
    await secondRecord.locator('.wg-node').filter({ hasText: '成员甲' }).click()
    await secondRecord.locator('.wg-record').getByText('第二任务甲', { exact: true }).waitFor()
    await discussionRecord.locator('.wg-record').getByText('讨论乙', { exact: true }).waitFor()
    await page.evaluate(() => window.qaFailDetail('chat-b'))
    await discussionRecord.locator('.wg-node').filter({ hasText: '成员甲' }).click()
    await discussionRecord.locator('.wg-node').filter({ hasText: '成员乙' }).click()
    await discussionRecord.locator('.wg-record [role="alert"]').waitFor()
    await secondRecord.locator('.wg-record').getByText('第二任务甲', { exact: true }).waitFor()
    await page.evaluate(async () => { await window.qaFailDetail(''); window.dispatchEvent(new Event('devwisp:workgroups.detail:chat-b')) })
    await discussionRecord.locator('.wg-record [role="alert"]').waitFor({ state: 'detached' })
    await switches.getByRole('button', { name: '工作流', exact: true }).click()
    assert.equal(await firstCanvas.locator('.wg-world').evaluate(node => node.style.transform), fittedTransform, 'switching views preserves the shared workflow position')
    await switches.getByRole('button', { name: '操作记录', exact: true }).click()
    await secondRecord.locator('.wg-record').getByText('第二任务甲', { exact: true }).waitFor()
    const blockedAnother = { ...another, status: 'blocked', jobs: another.jobs.map(item => item.id === 'other-b' ? { ...item, status: 'blocked' } : item) }
    await page.evaluate(async value => {
      await window.qaSetOverviewRequirements(value)
      window.dispatchEvent(new Event('devwisp:resume'))
    }, [planning, blockedAnother, discussion])
    await secondRecord.locator('.wg-node').filter({ hasText: '成员乙' }).getByText('执行任务 · 阻塞', { exact: true }).waitFor()
    await switches.getByRole('button', { name: '工作流', exact: true }).click()
    await firstCanvas.locator('.wg-graph-group[data-round-id="qa-beyond-page"] [data-job-id="other-b"][data-tone="blocked"]').waitFor()
    assert(await firstCanvas.locator('.wg-graph-group[data-round-id="qa-beyond-page"] .wg-wire[data-from="other-plan"][data-to="other-b"]').count(), 'refreshed task retains its own link')
    await switches.getByRole('button', { name: '操作记录', exact: true }).click()
    const reworkingAnother = { ...another, jobs: another.jobs.map(item => item.id === 'other-b' ? { ...item, feedback: '修改边界', attempt: 2 } : item) }
    await page.evaluate(async value => {
      await window.qaSetOverviewRequirements(value)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, [planning, reworkingAnother, discussion])
    await secondRecord.locator('.wg-node').filter({ hasText: '成员乙' }).getByText('第 1 次返工 · 进行中', { exact: true }).waitFor()
    await page.evaluate(async value => {
      await window.qaSetOverviewRequirements(value)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, [planning, { ...another, status: 'complete' }, discussion])
    await secondRecord.waitFor({ state: 'detached' })
    await discussionRecord.locator('.wg-record').getByText('讨论乙', { exact: true }).waitFor()
    await switches.getByRole('button', { name: '查看全部任务', exact: true }).click()
    await page.evaluate(async value => {
      await window.qaSetOverviewRequirements(value)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, [planning, historicalDevelop])
    await unifiedProgress.locator('.wg-overview-demand[data-round-id="qa-history-develop"]').waitFor()

    const historicalCard = unifiedProgress.locator('.wg-overview-demand[data-round-id="qa-history-develop"]')
    await historicalCard.locator('.wg-overview-open').click()
    await unifiedProgress.locator('.wg-modes button[aria-pressed="true"]').getByText('工作流', { exact: true }).waitFor()
    await unifiedProgress.locator('.wg-graph-group[data-round-id="qa-history-develop"]').waitFor()
    assert.equal(await unifiedProgress.locator('.wg-graph-group[data-round-id="qa-history-develop"]').count(), 1, 'selected historical task appears exactly once')
    assert.equal(await page.locator('.wg-progress').count(), 1, 'opening an older task keeps the same panel mounted')
    await unifiedProgress.locator('.wg-modes').getByRole('button', { name: '查看全部任务', exact: true }).click()
    await historicalCard.locator('.wg-overview-expand').click()
    await historicalCard.locator('.wg-overview-person--action').filter({ hasText: '历史分支已交付' }).click()
    await unifiedProgress.locator('.wg-modes button[aria-pressed="true"]').getByText('操作记录', { exact: true }).waitFor()
    await unifiedProgress.locator('.wg-record').getByText('历史分支已交付', { exact: true }).waitFor()
    await unifiedProgress.locator('.wg-modes').getByRole('button', { name: '查看全部任务', exact: true }).click()

    await page.evaluate(async () => {
      await window.qaSetOverviewRequirements([])
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    })
    await unifiedProgress.getByText('当前没有活动需求', { exact: true }).waitFor()
    await switches.getByRole('button', { name: '工作流', exact: true }).click()
    await unifiedProgress.getByText('当前没有活动需求', { exact: true }).waitFor()
    await switches.getByRole('button', { name: '操作记录', exact: true }).click()
    await unifiedProgress.getByText('当前没有活动需求', { exact: true }).waitFor()
    assert.equal(await switches.locator('button').count(), 3, 'all switches remain present for empty views')
    await switches.getByRole('button', { name: '查看全部任务', exact: true }).click()
    await page.evaluate(async value => {
      await window.qaSetOverviewRequirements(value)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, [planning, historicalDevelop])
    await unifiedProgress.locator('.wg-overview-demand[data-round-id="qa-active"]').waitFor()

    const closeUnified = unifiedProgress.locator('.wg-progress-pane-header button, button[aria-label="关闭任务进展"]')
    assert.equal(await closeUnified.count(), 1, 'the overview and task detail share one close control')
    await closeUnified.click()
    await page.locator('.wg-progress').waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('wg-workflow-launcher')), true,
      'closing the unified panel restores focus to its launcher')

    await summary.click()
    const inlineProgress = page.locator('.wg-progress--inline')
    const progressDrawer = page.getByRole('dialog', { name: '任务进展', exact: true })
    if (width >= 701) {
      try {
        await inlineProgress.waitFor({ timeout: 2500 })
        await assertNoHorizontalOverflow(page, width)
      } catch {
        await progressDrawer.waitFor()
      }
    } else {
      await progressDrawer.waitFor()
      await progressDrawer.getByRole('button', { name: '关闭任务进展', exact: true }).click()
      await summary.click()
      await progressDrawer.waitFor()
    }

    setActive([
      job('qa-plan', 'plan', 1, 'done'),
      job('qa-work-a', 'work', 2, 'done'),
      job('qa-work-b', 'work', 3, 'done'),
      job('qa-work-c', 'work', 4, 'done'),
    ])
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('等待前置审核', { exact: true }).waitFor()
    await summary.getByText('等待审核任务启动', { exact: true }).waitFor()
    await page.waitForFunction(() => document.querySelector('.wg-graph-node[data-stage="review"] .wg-node-state strong')?.textContent === '等待前置审核')

    await page.evaluate(() => window.qaSetUiLanguage('en'))
    await summary.getByText('Waiting for prerequisite review', { exact: true }).waitFor()
    await summary.getByText('Waiting for the review task to start', { exact: true }).waitFor()
    await page.waitForFunction(() => document.querySelector('.wg-graph-node[data-stage="review"] .wg-node-state strong')?.textContent === 'Waiting for prerequisite review')
    assert.equal(await active.getAttribute('data-round-id'), 'qa-active', 'language changes preserve the selected review phase')

    await page.evaluate(() => window.qaSetUiLanguage('zh-CN'))
    await summary.getByText('等待前置审核', { exact: true }).waitFor()
    await summary.getByText('等待审核任务启动', { exact: true }).waitFor()
    await page.waitForFunction(() => document.querySelector('.wg-graph-node[data-stage="review"] .wg-node-state strong')?.textContent === '等待前置审核')

    const timingStart = new Date(Date.now() - 5000).toISOString()
    const parallel = [
      job('qa-plan', 'plan', 1, 'done', { brief: '分三路并行' }),
      job('qa-work-a', 'work', 2, 'done', { brief: '成员甲已交付', startedAt: timingStart, finishedAt: new Date(Date.parse(timingStart) + 9000).toISOString() }),
      job('qa-work-b', 'work', 3, 'running', { phase: 'reasoning', startedAt: timingStart }),
      job('qa-work-c', 'work', 4, 'sending'),
    ]
    setActive(parallel)
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('成员执行中', { exact: true }).waitFor()
    assert((await summary.innerText()).includes('1 / 3 已交付'))
    assert((await summary.innerText()).includes('成员乙'))
    const finishedTime = active.locator('.wg-branches button').filter({ hasText: '成员甲' }).locator('.wg-job-elapsed')
    const runningTime = active.locator('.wg-branches button').filter({ hasText: '成员乙' }).locator('.wg-job-elapsed')
    await finishedTime.getByText('用时 9秒', { exact: true }).waitFor()
    await runningTime.getByText(/^已用 /).waitFor()
    assert.equal(await active.locator('.wg-branches button').filter({ hasText: '成员丙' }).locator('.wg-job-elapsed').count(), 0, 'missing timestamps never produce an invented duration')
    const previousRunning = await runningTime.innerText()
    await page.waitForFunction(previous => [...document.querySelectorAll('.wg-branches .wg-job-elapsed')].some(node => node.textContent?.startsWith('已用 ') && node.textContent !== previous), previousRunning)
    assert.equal(await finishedTime.innerText(), '用时 9秒', 'finished duration remains fixed as the running duration changes')
    if (process.env.DEVWISP_QA_SCREENSHOTS && width === 1440) {
      const evidenceDir = join(repo, 'src/features/workgroups/qa-evidence')
      await mkdir(evidenceDir, { recursive: true })
      await active.screenshot({ path: join(evidenceDir, 'elapsed-fixture.png') })
    }
    if (width >= 701) {
      assert.equal(await page.locator('.wg-progress').count(), 1, 'the summary updates while task details stay open')
      const close = (await inlineProgress.count())
        ? page.locator('.wg-progress-pane-header').getByRole('button', { name: '关闭', exact: true })
        : progressDrawer.getByRole('button', { name: '关闭任务进展', exact: true })
      try {
        await close.click({ timeout: 1500 })
      } catch {
        uiFailures.push(`The task progress close button is not pointer-accessible at ${width}px`)
        await close.dispatchEvent('click')
      }
      await page.locator('.wg-progress').waitFor({ state: 'detached' })
    }

    setActive([job('qa-plan', 'plan', 1, 'running', { phase: 'approval' })])
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('负责人等待确认', { exact: true }).waitFor()
    await summary.getByText('等待负责人确认', { exact: true }).waitFor()

    await stream.evaluate(element => { element.scrollTop = 0 })
    await page.waitForFunction(() => document.querySelector('.wg-stream')?.scrollTop === 0)
    await page.locator('[data-round-id="qa-history-0"]').waitFor()
    await input.fill('草稿在进度刷新时保留')
    input.focus()
    const scrollBefore = await stream.evaluate(element => element.scrollTop)
    const ordinaryRetry = [
      job('qa-plan', 'plan', 1, 'done'),
      job('qa-work-retry', 'work', 2, 'running', { attempt: 2 }),
      job('qa-work-b', 'work', 3, 'done'),
      job('qa-work-c', 'work', 4, 'done'),
    ]
    setActive(ordinaryRetry)
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('成员执行中', { exact: true }).waitFor()
    assert(!(await summary.innerText()).includes('返工'))

    setActive([
      job('qa-plan', 'plan', 1, 'done'),
      job('qa-work-approval', 'work', 2, 'running', { phase: 'approval', attempt: 2 }),
      job('qa-work-b', 'work', 3, 'running', { phase: 'reasoning' }),
      job('qa-work-c', 'work', 4, 'pending'),
    ])
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('成员等待确认', { exact: true }).waitFor()
    assert((await summary.innerText()).includes('等待确认成员：成员甲'))

    const waitingReview = [
      job('qa-plan', 'plan', 1, 'done', { next: '等负责人验收' }),
      job('qa-work-a', 'work', 2, 'done'),
      job('qa-work-b', 'work', 3, 'done'),
      job('qa-work-c', 'work', 4, 'done'),
      job('qa-review', 'review', 1, 'pending'),
    ]
    setActive(waitingReview)
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('等待总负责人终审', { exact: true }).waitFor()
    assert((await summary.innerText()).includes('3 / 3 已交付'))
    assert((await summary.innerText()).includes('下一步 · 等负责人验收'))
    assert.equal(await input.inputValue(), '草稿在进度刷新时保留')
    assert.equal(await input.evaluate(element => document.activeElement === element), true, 'a refresh does not steal composer focus')
    assert.equal(await stream.evaluate(element => element.scrollTop), scrollBefore, 'a refresh does not jump away from history')

    setActive([...waitingReview.slice(0, -1), job('qa-review', 'review', 1, 'running', { phase: 'reasoning' })])
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('总负责人终审中', { exact: true }).waitFor()

    setActive([...waitingReview.slice(0, -1), job('qa-review', 'review', 1, 'running', { phase: 'approval' })])
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('负责人等待确认', { exact: true }).waitFor()

    const reworkPending = [
      job('qa-plan', 'plan', 1, 'done'),
      job('qa-work-a-old', 'work', 2, 'done', { attempt: 1 }),
      job('qa-work-a-rework', 'work', 2, 'pending', { attempt: 5, reworkCount: 1, feedback: '核对边界' }),
      job('qa-work-b', 'work', 3, 'done'),
      job('qa-work-c', 'work', 4, 'done'),
      job('qa-review', 'review', 1, 'done', { verdict: 'rework', brief: '一处需补充' }),
    ]
    setActive(reworkPending)
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('等待返工', { exact: true }).waitFor()
    assert.equal(await summary.getAttribute('data-tone'), 'rework')
    assert((await summary.innerText()).includes('2 / 3 已交付'), 'delivery count uses the newest branch per member')

    const reworkRunning = reworkPending.map(item => item.id === 'qa-work-a-rework' ? { ...item, status: 'running' } : item)
    setActive(reworkRunning)
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('返工中 · 第 1 次', { exact: true }).waitFor()

    setActive(reworkRunning.map(item => item.id === 'qa-work-a-rework'
      ? { ...item, status: 'blocked', brief: '成员执行被阻塞' }
      : item), 'blocked')
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('阻塞', { exact: true }).waitFor()
    assert.equal(await summary.getAttribute('data-tone'), 'blocked')
    assert((await summary.innerText()).includes('成员执行被阻塞'))

    setActive(reworkRunning, 'stopping')
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('正在停止', { exact: true }).waitFor()
    setActive(reworkRunning.map(item => ({ ...item, status: 'stopped' })), 'stopped')
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('已停止', { exact: true }).waitFor()

    const accepted = [
      job('qa-plan', 'plan', 1, 'done'),
      job('qa-work-a-old', 'work', 2, 'done', { attempt: 1 }),
      job('qa-work-a-rework', 'work', 2, 'done', { attempt: 2 }),
      job('qa-work-b', 'work', 3, 'done'),
      job('qa-work-c', 'work', 4, 'done'),
      job('qa-review', 'review', 1, 'done', { verdict: 'accept', brief: '全部分支通过' }),
    ]
    setActive(accepted, 'complete')
    await page.evaluate(async next => {
      await window.qaPublishRounds(next)
      window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
    }, rounds)
    await summary.getByText('验收通过', { exact: true }).waitFor()
    assert.equal(await summary.getAttribute('data-tone'), 'accepted')
    assert((await summary.innerText()).includes('3 / 3 已交付'))
    const branchStatus = active.locator('.wg-branches button').filter({ hasText: '成员甲' }).locator('small')
    const branchBase = [job('qa-plan', 'plan', 1, 'done'), job('qa-work', 'work', 2, 'done')]
    for (const [review, label, tone] of [
      [undefined, '已交付', null],
      [job('qa-self', 'branchReview', 2, 'done', { selfCheck: true, selfCheckVerdict: 'accept' }), '自检通过（非独立审核）', null],
      [job('qa-invalid', 'branchReview', 2, 'superseded', { verdict: 'accept', invalidated: true }), '审核结论已失效', null],
      [job('qa-independent', 'branchReview', 2, 'done', { verdict: 'accept' }), '已通过', 'accepted'],
      [job('qa-return', 'branchReview', 2, 'done', { verdict: 'rework' }), '返工中', 'rework'],
      [job('qa-blocked-review', 'branchReview', 2, 'blocked'), '阻塞', 'blocked'],
      [job('qa-unknown-review', 'branchReview', 2, 'unknown'), '结果待核对', null],
    ]) {
      setActive(review ? [...branchBase, review] : branchBase)
      await page.evaluate(async next => {
        await window.qaPublishRounds(next)
        window.dispatchEvent(new Event('devwisp:workgroups.progress:qa-group'))
      }, rounds)
      await branchStatus.getByText(label, { exact: true }).waitFor()
      assert.equal(await branchStatus.getAttribute('data-tone'), tone, `${label} uses its own valid state at ${width}px`)
    }
    assert.equal(await input.inputValue(), '草稿在进度刷新时保留')
    await page.evaluate(() => window.qaSwitchGroup('qa-group-two'))
    await page.getByText('第二验证群', { exact: true }).waitFor()
    await page.locator('.wg-workflow-launcher').click()
    const otherProgress = page.locator('.wg-progress')
    await otherProgress.locator('.wg-modes').getByRole('button', { name: '工作流', exact: true }).click()
    await otherProgress.locator('.wg-graph-group[data-round-id="qa-group-two-round"]').waitFor()
    assert.equal(await otherProgress.locator('.wg-graph-group[data-round-id="qa-active"]').count(), 0, 'switching groups clears the previous group task state')
    console.log(`Group task summary passed at ${width}px: queued, delegation, parallel work, review, rework, blocked, stop and completion`)
    console.log(`No horizontal overflow passed at ${width}px`)
    await context.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(uiFailures, [], uiFailures.join('\n'))
} catch (error) {
  if (activePage) console.error({ pageErrors: errors, body: await activePage.locator('body').innerText().catch(() => '') })
  throw error
} finally {
  await browser?.close()
  await vite?.close()
  await rm(temp, { recursive: true, force: true })
}

async function assertNoHorizontalOverflow(page, width) {
  const dimensions = await page.locator('.wg-chat').evaluate(chat => {
    const stream = chat.querySelector('.wg-stream')
    const summary = chat.querySelector('.wg-progress-summary')
    return {
      chat: { scroll: chat.scrollWidth, client: chat.clientWidth },
      stream: stream && { scroll: stream.scrollWidth, client: stream.clientWidth, right: stream.getBoundingClientRect().right },
      summaryRight: summary?.getBoundingClientRect().right,
    }
  })
  assert(dimensions.chat.scroll <= dimensions.chat.client + 1, `${width}px chat overflows horizontally: ${JSON.stringify(dimensions)}`)
  assert(dimensions.stream && dimensions.stream.scroll <= dimensions.stream.client + 1,
    `${width}px stream overflows horizontally: ${JSON.stringify(dimensions)}`)
  assert(dimensions.summaryRight !== undefined && dimensions.summaryRight <= dimensions.stream.right + 1,
    `${width}px progress summary crosses the chat column: ${JSON.stringify(dimensions)}`)
}

// This fixture is also available as workgroupMessageImages.mjs for independent review.
// Verify message images, split resizing and operation-log width in a separate fixture.
{

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const temp = await mkdtemp(join(tmpdir(), 'wg-images-'))
const group = { id: 'images-group', name: '图片群', revision: 1, leaderId: 'lead', members: [
  { threadId: 'lead', name: '负责人', engine: 'codex', cwd: '/qa' },
  { threadId: 'worker', name: '成员', engine: 'codex', cwd: '/qa' },
] }
const job = { id: 'job', stage: 'work', member: 2, status: 'running', title: '开发', feedback: '', attempt: 1, turnId: 'turn' }
const makeRound = (id, status, text, attachments) => ({ id, groupId: group.id, revision: 1, mode: 'develop', text,
  createdAt: new Date().toISOString(), leader: 1, target: 0, members: group.members, status, jobs: [job], attachments })
const image = name => ({ kind: 'image', name, mediaType: 'image/png' })
const active = makeRound('mixed', 'active', '图文消息', [image('same.png'), image('same.png'), { kind: 'document', name: 'note.md' }])
const pure = makeRound('pure', 'active', '', [image('only.png')])
const queued = makeRound('queued', 'queued', '排队图片', [image('pending.png')])
const old = makeRound('old', 'complete', '历史图片', [image('old.png')])
let rounds = [active, pure, queued]
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a2sAAAAASUVORK5CYII='
let fail = true, browser, vite
const errors = [], reads = []
try {
  await writeFile(join(temp, 'app.tsx'), `
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import '${join(repo, 'src/styles.css')}'
    import '${join(repo, 'src/features/workgroups/workgroups.css')}'
    import {GroupChat} from '${join(repo, 'src/features/workgroups/GroupChat')}'
    const models = Object.fromEntries(['codex','claude-code','deepseek-harness','antigravity'].map(x=>[x,[]]))
    const reasoning = Object.fromEntries(Object.keys(models).map(x=>[x,{models:{}}]))
    createRoot(document.getElementById('root')).render(<div className="app-root"><div className="remote-shell remote-shell--sidebar-collapsed"><aside className="remote-sidebar"/><GroupChat token="test-token" groupId="images-group" workflowFloating={location.search.includes('floating')} settings={()=>({})} models={models} reasoning={reasoning} onOpenMember={()=>{}} onEdit={()=>{}} onSidebar={()=>{}} onClose={()=>{}} /></div></div>)
  `)
  await cp(join(repo, 'public'), join(temp, 'public'), { recursive: true })
  await writeFile(join(temp, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await writeFile(join(temp, 'package.json'), '{"type":"module"}')
  await symlink(join(repo, 'node_modules'), join(temp, 'node_modules'), 'dir')
  vite = await createServer({ root: temp, configFile: false, cacheDir: join(temp, '.vite'), plugins: [react(), tailwindcss()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', '@animate-ui/react/primitives/base-ui/drawer'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [temp, repo, '/mnt/data/code/node_modules'] } } })
  await vite.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  await page.exposeFunction('promoteQueued', () => { rounds = rounds.map(item => item.id === 'queued' ? { ...item, status: 'active' } : item) })
  const apiHandler = async route => {
    const url = new URL(route.request().url()), path = url.pathname
    if (path === `/api/v1/workgroups/${group.id}/overview`) return route.fulfill({ json: { group, requirements: rounds, teams: [], totalReview: { coordinator: 'lead', status: 'idle', pending: 0, accepted: 0 }, resources: { concurrency: 3, running: 1, memberCount: 2 } } })
    if (path === `/api/v1/workgroups/${group.id}`) return route.fulfill({ json: url.search ? { group, rounds: [old], before: null } : { group, rounds, before: 1 } })
    const match = path.match(/\/rounds\/([^/]+)\/images\/(\d+)$/)
    if (match) {
      assert.equal(route.request().headers().authorization, 'Bearer test-token')
      reads.push(`${match[1]}:${match[2]}`)
      if (match[1] === 'mixed' && match[2] === '1' && fail) { fail = false; return route.fulfill({ status: 503, json: { detail: 'failed' } }) }
      return route.fulfill({ json: { name: 'test.png', mediaType: 'image/png', data: png } })
    }
    if (path.includes('/jobs/')) return route.fulfill({ json: { job: { ...job, scope: [], instruction: '', reason: '' },
      thread: { id: 'worker', turns: [{ id: 'turn', items: [{ id: 'command', type: 'commandExecution', status: 'completed', command: `echo ${'long-path/'.repeat(30)}end` }] }] } } })
    return route.fulfill({ json: {} })
  }
  await page.route('**/api/**', apiHandler)
  const address = vite.httpServer.address()
  await page.goto(`http://127.0.0.1:${address.port}/`)
  const mixed = page.locator('.wg-stream .wg-round[data-round-id="mixed"]')
  await mixed.getByText('图文消息', { exact: true }).waitFor()
  await mixed.getByText('note.md', { exact: true }).waitFor()
  await mixed.getByText('图片加载失败', { exact: false }).waitFor()
  await mixed.getByRole('button', { name: '重试' }).click()
  await page.waitForFunction(() => [...document.querySelectorAll('.wg-stream .wg-round[data-round-id="mixed"] .wg-round-image img')].length === 2 && [...document.querySelectorAll('.wg-stream .wg-round[data-round-id="mixed"] .wg-round-image img')].every(image => image.complete && image.naturalWidth > 0))
  assert(reads.includes('mixed:0') && reads.filter(item => item === 'mixed:1').length === 2, 'same-name images use independent indexes and retry')
  await page.locator('.wg-stream .wg-round[data-round-id="pure"] .wg-round-image img').waitFor()
  assert.equal(await page.locator('.wg-stream .wg-round[data-round-id="pure"] .wg-round-image img').evaluate(image => image.naturalWidth > 0), true)
  await mixed.getByRole('button', { name: '查看图片：same.png' }).first().click()
  await page.getByRole('dialog', { name: '图片预览：same.png' }).waitFor()
  await page.getByRole('button', { name: '关闭图片预览' }).click()
  await page.getByRole('button', { name: '加载更早的消息' }).click()
  await page.locator('.wg-stream .wg-round[data-round-id="old"] .wg-round-image img').waitFor()
  assert.equal(await page.locator('.wg-stream .wg-round[data-round-id="old"] .wg-round-image img').evaluate(image => image.naturalWidth > 0), true)
  assert.equal(await page.locator('.wg-stream .wg-round[data-round-id="queued"]').count(), 0)
  await page.evaluate(async () => { await window.promoteQueued(); window.dispatchEvent(new Event('devwisp:workgroups.progress:images-group')) })
  await page.locator('.wg-stream .wg-round[data-round-id="queued"] .wg-round-image img').waitFor()
  assert.equal(await page.locator('.wg-stream .wg-round[data-round-id="queued"] .wg-round-image img').evaluate(image => image.naturalWidth > 0), true)
  await page.reload()
  await page.locator('.wg-stream .wg-round[data-round-id="mixed"] .wg-round-image img').first().waitFor()
  assert.equal(await page.locator('.wg-stream .wg-round[data-round-id="mixed"] .wg-round-image img').first().evaluate(image => image.naturalWidth > 0), true)
  await page.setViewportSize({ width: 1920, height: 900 })
  await page.locator('.wg-stream .wg-round[data-round-id="mixed"] .wg-progress-summary').click()
  const splitter = page.getByRole('separator', { name: '调整聊天和任务面板宽度' })
  await splitter.waitFor()
  const canvas = page.locator('.wg-canvas .wg-surface')
  const world = canvas.locator('.wg-world')
  await world.waitFor()
  const canvasTransform = await world.evaluate(node => node.style.transform)
  const canvasBox = await canvas.boundingBox()
  await page.mouse.move(canvasBox.x + canvasBox.width - 20, canvasBox.y + canvasBox.height - 20)
  await page.mouse.down()
  await page.mouse.move(canvasBox.x + canvasBox.width - 70, canvasBox.y + canvasBox.height - 60, { steps: 4 })
  await page.mouse.up()
  await page.waitForFunction(previous => document.querySelector('.wg-canvas .wg-world')?.style.transform !== previous, canvasTransform)
  const before = Number(await splitter.getAttribute('aria-valuenow'))
  const grip = await splitter.boundingBox()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + grip.width / 2 + 80, grip.y + grip.height / 2, { steps: 4 })
  await page.mouse.up()
  assert(Number(await splitter.getAttribute('aria-valuenow')) > before + 50, 'pointer drag changes the split')
  await splitter.press('ArrowLeft')
  await splitter.press('Home')
  const minimum = Number(await splitter.getAttribute('aria-valuenow'))
  assert.equal(minimum, Number(await splitter.getAttribute('aria-valuemin')), 'keyboard respects the chat minimum')
  await page.locator('.wg-progress--inline .wg-modes').getByRole('button', { name: '操作记录', exact: true }).click()
  const record = page.locator('.wg-progress-round[data-round-id="mixed"] .wg-record')
  const log = record.locator('.operation-log')
  await log.waitFor()
  const wide = await log.boundingBox()
  const recordWide = await record.boundingBox()
  assert(wide.width > 840 && Math.abs(wide.width - recordWide.width + 44) < 3, `operation log follows wide record (${wide.width}/${recordWide.width})`)
  await splitter.press('End')
  const narrow = await log.boundingBox()
  assert(narrow.width < wide.width && narrow.width > 0, 'operation log follows the narrower panel')
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.waitForFunction(() => {
    const node = document.querySelector('.wg-splitter')
    return node && Number(node.getAttribute('aria-valuemax')) < 1000
  })
  assert(Number(await splitter.getAttribute('aria-valuenow')) <= Number(await splitter.getAttribute('aria-valuemax')),
    'container resize constrains the saved split')
  await page.setViewportSize({ width: 1920, height: 900 })
  await page.waitForFunction(() => Number(document.querySelector('.wg-splitter')?.getAttribute('aria-valuemax')) > 1000)
  await page.locator('.wg-progress-pane-header button').click()
  await page.locator('.wg-stream .wg-round[data-round-id="mixed"] .wg-progress-summary').click()
  await splitter.waitFor()
  assert.equal(Number(await splitter.getAttribute('aria-valuenow')), Number(await splitter.getAttribute('aria-valuemax')), 'closing and reopening preserves the split')
  await page.setViewportSize({ width: 390, height: 844 })
  await splitter.waitFor({ state: 'detached' })
  await page.getByRole('dialog', { name: '任务进展' }).waitFor()
  await page.setViewportSize({ width: 1920, height: 900 })
  await page.goto(`http://127.0.0.1:${address.port}/?floating=1`)
  await page.locator('.wg-stream .wg-round[data-round-id="mixed"] .wg-progress-summary').click()
  const floating = page.getByRole('dialog', { name: '任务进展' })
  await floating.waitFor()
  assert.equal(await page.getByRole('separator', { name: '调整聊天和任务面板宽度' }).count(), 0, 'floating mode does not expose the docked splitter')
  await floating.locator('.wg-modes').getByRole('button', { name: '操作记录', exact: true }).click()
  const floatingRecord = floating.locator('.wg-progress-round[data-round-id="mixed"] .wg-record')
  const floatingLog = floatingRecord.locator('.operation-log')
  await floatingLog.waitFor()
  const floatingBefore = (await floatingLog.boundingBox()).width
  await floating.getByRole('button', { name: '铺满窗口' }).click()
  await page.waitForFunction(previous => document.querySelector('.wg-progress-round[data-round-id="mixed"] .operation-log')?.getBoundingClientRect().width > previous + 100, floatingBefore)
  const floatingWide = await floatingLog.boundingBox()
  const floatingRecordWide = await floatingRecord.boundingBox()
  assert(floatingWide.width > 840 && Math.abs(floatingWide.width - floatingRecordWide.width + 44) < 3, 'maximized operation log follows the drawer width')
  await floatingLog.locator('summary').click()
  const command = floatingLog.locator('.operation-log__content code').first()
  await command.waitFor()
  assert.equal(await command.evaluate(node => getComputedStyle(node).whiteSpace), 'pre-wrap', 'long command text wraps in the task record')
  await floating.getByRole('button', { name: '还原浮窗' }).click()
  await page.waitForFunction(previous => document.querySelector('.wg-progress-round[data-round-id="mixed"] .operation-log')?.getBoundingClientRect().width < previous - 100, floatingWide.width)
  const touchContext = await browser.newContext({ viewport: { width: 1200, height: 1400 }, hasTouch: true })
  const touchPage = await touchContext.newPage()
  await touchPage.addInitScript(() => Object.defineProperty(screen, 'orientation', { configurable: true, value: { type: 'portrait-primary' } }))
  await touchPage.route('**/api/**', apiHandler)
  await touchPage.goto(`http://127.0.0.1:${address.port}/`)
  await touchPage.locator('.wg-stream .wg-round[data-round-id="mixed"] .wg-progress-summary').click()
  const touchSplitter = touchPage.getByRole('separator', { name: '调整聊天和任务面板宽度' })
  await touchSplitter.waitFor()
  await touchSplitter.press('Home')
  const touchBefore = Number(await touchSplitter.getAttribute('aria-valuenow'))
  const touchBox = await touchSplitter.boundingBox()
  const touchX = touchBox.x + touchBox.width / 2, touchY = touchBox.y + touchBox.height / 2
  const cdp = await touchContext.newCDPSession(touchPage)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchX, y: touchY, id: 1 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touchX + 90, y: touchY, id: 1 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  assert(Number(await touchSplitter.getAttribute('aria-valuenow')) > touchBefore + 50, 'touch drag changes the split')
  await touchContext.close()
  assert.deepEqual(errors, [])
  console.log('PASS: image thumbnails, retry, preview, pagination, queue transition, reload, split resizing and responsive record width')
} finally {
  await browser?.close()
  await vite?.close()
  await rm(temp, { recursive: true, force: true })
}
}
