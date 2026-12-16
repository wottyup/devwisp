import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-workgroup-overview-'))
const groupId = 'overview-qa'
const members = [
  { threadId: 'lead', name: '总负责人', engine: 'codex', cwd: '/qa', model: 'codex-latest' },
  { threadId: 'team-lead-a', name: '需求负责人甲', engine: 'claude-code', cwd: '/qa', model: 'sonnet' },
  { threadId: 'developer-a', name: '开发成员甲', engine: 'codex', cwd: '/qa', model: 'codex-latest' },
  { threadId: 'team-lead-b', name: '需求负责人乙', engine: 'deepseek-harness', cwd: '/qa', model: 'deepseek-chat' },
  { threadId: 'developer-b', name: '开发成员乙', engine: 'codex', cwd: '/qa', model: 'codex-latest' },
]
const group = { id: groupId, name: '总览验收群', revision: 1, members, leaderId: 'lead', executionConcurrency: 3 }
const job = (id, stage, member, status, extra = {}) => ({ id, stage, member, status, title: `${id} 标题`, feedback: '', attempt: 1, ...extra })
const team = (id, roundId, title, leader, teamMembers, status, extra = {}) => ({ id, requirementId: roundId, roundId, title, leader, members: teamMembers, status, ...extra })
const round = (id, title, status, teams, jobs, extra = {}) => ({
  id, groupId, revision: 1, mode: 'develop', text: title, createdAt: new Date().toISOString(), members,
  leader: 1, target: 0, status, jobs, requirement: { id: `requirement-${id}`, title, coordinator: 1, status }, teams, ...extra,
})
const initialRounds = [
  round('qa-active', '并行开发：群任务总览', 'active', [
    team('qa-team-a', 'qa-active', '前端总览', 2, [2, 3], 'reviewing'),
    team('qa-team-b', 'qa-active', '连接器校验', 4, [4, 5], 'working'),
  ], [
    job('qa-plan', 'plan', 1, 'done', { brief: '拆成前端与连接器两条分支' }),
    job('qa-work-a', 'work', 3, 'running', { teamId: 'qa-team-a', phase: 'fileChange', progress: '完成布局' }),
    job('qa-work-b', 'work', 5, 'running', { teamId: 'qa-team-b', phase: 'approval' }),
    job('qa-review-a', 'teamReview', 2, 'pending', { teamId: 'qa-team-a' }),
    job('qa-total-review', 'review', 1, 'pending'),
  ], { mergeCheck: { status: 'pending' } }),
  round('qa-rework', '返工：审批分支', 'active', [
    team('qa-team-rework', 'qa-rework', '审批流程', 2, [2, 3], 'working', { reviewId: 'qa-team-review' }),
  ], [
    job('qa-rework-plan', 'plan', 1, 'done'),
    job('qa-rework-old', 'work', 3, 'done', { teamId: 'qa-team-rework' }),
    job('qa-team-review', 'teamReview', 2, 'done', { teamId: 'qa-team-rework', verdict: 'rework', feedback: '补上恢复状态' }),
    job('qa-rework-new', 'work', 3, 'pending', { teamId: 'qa-team-rework', attempt: 2, feedback: '补上恢复状态', parentReviewId: 'qa-team-review' }),
  ]),
  round('qa-accepted', '验收通过：移动适配', 'complete', [
    team('qa-team-done', 'qa-accepted', '窄屏适配', 4, [4, 5], 'accepted', { reviewId: 'qa-team-done-review' }),
  ], [
    job('qa-done-work', 'work', 5, 'done', { teamId: 'qa-team-done', verdict: 'accept' }),
    job('qa-team-done-review', 'teamReview', 4, 'done', { teamId: 'qa-team-done', verdict: 'accept' }),
    job('qa-done-total', 'review', 1, 'done', { verdict: 'accept' }),
  ], { mergeCheck: { status: 'merged', evidence: '两个分支均已合并。' } }),
]
const queuedRounds = Array.from({ length: 33 }, (_, index) => round(
  `qa-queued-${index + 1}`, `排队需求 ${String(index + 1).padStart(2, '0')}`, 'queued', [],
  [job(`qa-queued-plan-${index + 1}`, 'plan', 1, 'pending')],
))
queuedRounds[0].status = 'active'
queuedRounds[0].requirement.status = 'active'
queuedRounds[0].jobs = [job('qa-plan-active', 'plan', 1, 'running', { phase: 'reasoning', progress: '整理多需求分工' })]
queuedRounds[1].status = 'blocked'
queuedRounds[1].requirement.status = 'blocked'
queuedRounds[1].teams = [team('qa-team-blocked', queuedRounds[1].id, '文件范围检查', 2, [2, 3], 'blocked')]
queuedRounds[1].jobs = [job('qa-blocked-task', 'work', 3, 'blocked', { teamId: 'qa-team-blocked', brief: '发现合并冲突' })]
queuedRounds[1].mergeCheck = { status: 'conflict', evidence: '两个分支修改了同一文件。' }
const teams = [...initialRounds, ...queuedRounds].flatMap(item => item.teams.map(value => ({ ...value, roundId: item.id })))
let response = {
  group, requirements: [...initialRounds, ...queuedRounds], teams,
  totalReview: { coordinator: 'lead', status: 'blocked', pending: 35, accepted: 1 },
  resources: { concurrency: 3, running: 3, memberCount: members.length },
}
const initialOverview = structuredClone(response)
let overviewRequests = 0
let vite, browser
const errors = []

try {
  const app = join(temp, 'app.tsx')
  await writeFile(app, `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import '${join(repo, 'src/styles.css')}'
    import '${join(repo, 'src/features/workgroups/workgroups.css')}'
    import { GroupTaskOverview } from '${join(repo, 'src/features/workgroups/GroupTaskOverview')}'
    createRoot(document.getElementById('root')).render(
      <div className="app-root remote-shell" style={{width:'100vw',height:'100vh',display:'flex'}}>
        <GroupTaskOverview token="qa-token" groupId="${groupId}"
          onInspect={(roundId, jobId) => { window.__qaInspect = {roundId, jobId} }}
          onClose={() => { window.__qaClosed = true }} />
      </div>
    )
  `)
  await writeFile(join(temp, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await writeFile(join(temp, 'package.json'), '{"type":"module"}')
  await symlink(join(repo, 'node_modules'), join(temp, 'node_modules'), 'dir')
  vite = await createServer({ root: temp, configFile: false, cacheDir: join(temp, '.vite'), plugins: [react(), tailwindcss()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [temp, repo, '/mnt/data/code/node_modules'] } },
  })
  await vite.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })

  const address = vite.httpServer.address()
  assert(address && typeof address !== 'string')
  for (const width of [1440, 768, 390]) {
    response = structuredClone(initialOverview)
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce', hasTouch: width < 701, isMobile: width < 701 })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.message))
    await page.exposeFunction('qaSetOverview', value => { response = value })
    await page.route('**/api/v1/workgroups/**', async route => {
      if (new URL(route.request().url()).pathname === `/api/v1/workgroups/${groupId}/overview`) {
        overviewRequests++
        return route.fulfill({ json: response })
      }
      return route.fulfill({ status: 404, json: { detail: 'not found' } })
    })
    await page.goto(`http://127.0.0.1:${address.port}/`)
    await page.getByText('工作流总览', { exact: true }).waitFor()
    await page.locator('[data-round-id="qa-active"]').waitFor()
    assert.equal(await page.locator('.wg-overview-demand[data-round-id]').count(), 36, 'the canvas includes every active requirement, including a long queue')
    await page.locator('.wg-overview-root__copy strong').getByText('总负责人', { exact: true }).waitFor()
    assert.match(await page.locator('[data-round-id="qa-active"] .wg-overview-demand__title small').innerText(), /执行与审核并行/)
    assert.match(await page.locator('[data-round-id="qa-queued-1"] .wg-overview-demand__title small').innerText(), /执行中/)
    assert.match(await page.locator('[data-round-id="qa-rework"] .wg-overview-demand__title small').innerText(), /返工中/)
    assert.match(await page.locator('[data-round-id="qa-accepted"] .wg-overview-demand__title small').innerText(), /验收通过/)
    assert.match(await page.locator('[data-round-id="qa-queued-2"] .wg-overview-demand__title small').innerText(), /阻塞/)
    assert.match(await page.locator('.wg-overview-root__copy small').innerText(), /阻塞/)
    assert.equal(await page.locator('.wg-overview-resources').innerText(), '3 / 3 执行中')
    assert.equal(await page.locator('.wg-overview-spinner').first().evaluate(node => getComputedStyle(node).animationName), 'none', 'reduced motion keeps activity indicators static')
    assert.equal(await page.locator('.wg-pulse path').first().evaluate(node => getComputedStyle(node).animationName), 'none', 'reduced motion disables the reused workflow light pulse')

    const parallelCard = page.locator('[data-round-id="qa-active"]')
    await parallelCard.locator('.wg-overview-expand').click()
    await parallelCard.getByText('开发成员甲', { exact: true }).waitFor()
    await parallelCard.getByText('开发成员乙', { exact: true }).waitFor()
    await parallelCard.locator('.wg-overview-team').filter({ hasText: '连接器校验' }).getByText('等待确认', { exact: true }).waitFor()
    await parallelCard.locator('.wg-overview-merge-check').getByText('等待合并检查', { exact: true }).waitFor()
    await parallelCard.locator('.wg-overview-person--action').filter({ hasText: '完成布局' }).click()
    assert.deepEqual(await page.evaluate(() => window.__qaInspect), { roundId: 'qa-active', jobId: 'qa-work-a' }, 'simultaneous branches remain individually inspectable')

    const reworkCard = page.locator('[data-round-id="qa-rework"]')
    await reworkCard.locator('.wg-overview-expand').click()
    await reworkCard.getByText('任务负责人验收 · 需求负责人甲', { exact: true }).waitFor()
    const reworkBranch = reworkCard.locator('.wg-overview-person--action').filter({ hasText: 'qa-rework-new 标题' })
    await reworkBranch.click()
    assert.deepEqual(await page.evaluate(() => window.__qaInspect), { roundId: 'qa-rework', jobId: 'qa-rework-new' }, 'a returned branch opens its specific operation record')

    await page.getByRole('button', { name: '适应画布' }).click()
    const blockedCard = page.locator('[data-round-id="qa-queued-2"]')
    await blockedCard.locator('.wg-overview-expand').click()
    await blockedCard.locator('.wg-overview-merge-check').getByText('合并冲突', { exact: true }).waitFor()
    const acceptedCard = page.locator('[data-round-id="qa-accepted"]')
    await acceptedCard.locator('.wg-overview-expand').click()
    await acceptedCard.getByText('已合并', { exact: true }).waitFor()
    await acceptedCard.getByRole('button', { name: '查看工作流和操作记录' }).click()
    assert.deepEqual(await page.evaluate(() => window.__qaInspect), { roundId: 'qa-accepted', jobId: undefined }, 'the requirement opens its existing workflow and records')

    const surface = page.locator('.wg-surface')
    await surface.waitFor()
    await page.getByRole('button', { name: '放大画布' }).click()
    const zoomed = await page.locator('.wg-world').evaluate(node => node.style.transform)
    assert(zoomed.includes('scale('), 'overview uses the shared canvas zoom controls')
    const box = await surface.boundingBox()
    assert(box)
    await page.mouse.move(box.x + box.width - 22, box.y + box.height - 24)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 74, box.y + box.height - 75, { steps: 4 })
    await page.mouse.up()
    assert.notEqual(await page.locator('.wg-world').evaluate(node => node.style.transform), zoomed, 'overview keeps the shared drag-to-pan interaction')

    const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth)
    assert(noOverflow, `overview avoids page-level horizontal overflow at ${width}px`)
    const columnCount = await page.locator('.wg-overview-demand-slot').evaluateAll(nodes => new Set(nodes.map(node => Math.round(node.getBoundingClientRect().left))).size)
    if (width >= 900) assert.equal(columnCount, 2, 'large desktop overview lays requirements out in two columns')
    else assert.equal(columnCount, 1, 'narrow layouts switch to one readable column')

    const recovered = structuredClone(response)
    recovered.requirements[0].requirement.title = '恢复后的需求阶段'
    await page.evaluate(async value => {
      await window.qaSetOverview(value)
      window.dispatchEvent(new Event('devwisp:resume'))
    }, recovered)
    await page.getByText('恢复后的需求阶段', { exact: true }).waitFor()
    assert(overviewRequests >= 2, 'resume/reconnect triggers a fresh overview read')
    const reviewOnly = structuredClone(recovered)
    reviewOnly.requirements = reviewOnly.requirements.filter(item => item.id !== 'qa-queued-2')
    reviewOnly.teams = reviewOnly.teams.filter(item => item.roundId !== 'qa-queued-2')
    reviewOnly.totalReview.status = 'active'
    const reviewRound = reviewOnly.requirements.find(item => item.id === 'qa-active')
    reviewRound.jobs = reviewRound.jobs.map(item => item.stage === 'review' ? { ...item, status: 'running', phase: 'reasoning' }
      : ['work', 'teamReview'].includes(item.stage) ? { ...item, status: 'done', verdict: item.stage === 'teamReview' ? 'accept' : undefined }
        : item)
    reviewOnly.teams.filter(item => item.roundId === 'qa-active').forEach(item => { item.status = 'accepted' })
    reviewOnly.resources.running = 1
    await page.evaluate(async value => {
      await window.qaSetOverview(value)
      window.dispatchEvent(new Event('devwisp:resume'))
    }, reviewOnly)
    await page.locator('[data-round-id="qa-active"] .wg-overview-demand__title small')
      .getByText('总负责人正在终审', { exact: false }).waitFor()
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    assert.equal(await page.evaluate(() => window.__qaClosed), true, 'close is handed back to the owning drawer')
    await context.close()
  }
  assert.deepEqual(errors, [], 'the canvas has no browser runtime errors')
  console.log('workgroup task overview browser checks passed')
} finally {
  if (browser) await browser.close()
  if (vite) await vite.close()
  await rm(temp, { recursive: true, force: true })
}
