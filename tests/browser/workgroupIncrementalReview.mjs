import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-workgroup-incremental-review-'))
const groupId = 'qa-incremental-review'
const members = [
  { threadId: 'qa-overall', name: '总负责人', engine: 'codex', cwd: '/qa', model: 'codex-latest' },
  { threadId: 'qa-lead-a', name: '任务负责人甲', engine: 'claude-code', cwd: '/qa', model: 'sonnet' },
  { threadId: 'qa-worker-a', name: '开发成员甲', engine: 'deepseek-harness', cwd: '/qa', model: 'deepseek-chat' },
  { threadId: 'qa-lead-b', name: '任务负责人乙', engine: 'antigravity', cwd: '/qa', model: 'gemini' },
  { threadId: 'qa-worker-b', name: '开发成员乙', engine: 'codex', cwd: '/qa', model: 'codex-latest' },
]
const group = { id: groupId, name: '逐支验收验证群', revision: 1, members, leaderId: 'qa-overall', executionConcurrency: 3 }
const roundId = 'qa-requirement'
const job = (id, stage, member, status, extra = {}) => ({ id, stage, member, status, title: id, feedback: '', attempt: 1, ...extra })
const plan = job('qa-plan', 'plan', 1, 'done')
const workA = (attempt = 1, status = 'done', extra = {}) => job(`qa-work-a-${attempt}`, 'work', 3, status,
  { teamId: 'qa-team-a', attempt, deliveryVersion: `delivery-a-${attempt}`, ...extra })
const workB = (status = 'running', extra = {}) => job('qa-work-b-1', 'work', 5, status,
  { teamId: 'qa-team-b', deliveryVersion: 'delivery-b-1', ...extra })
const reviewA = (id, status, extra = {}) => job(id, 'branchReview', 2, status,
  { teamId: 'qa-team-a', brief: '审核成员甲交付', ...extra })
const reviewB = (id, status, extra = {}) => job(id, 'branchReview', 4, status,
  { teamId: 'qa-team-b', brief: '审核成员乙交付', ...extra })
const requirementReview = (status, extra = {}) => job('qa-requirement-review', 'requirementReview', 2, status, extra)
const finalReview = (status, extra = {}) => job('qa-final-review', 'review', 1, status, extra)

function overview(jobs, { title = '并行任务按级验收', teamAStatus = 'reviewing', teamBStatus = 'working', running = 2 } = {}) {
  const round = {
    id: roundId, groupId, revision: 1, workflowVersion: 3, mode: 'develop', text: title,
    createdAt: new Date().toISOString(), members, leader: 1, target: 0, status: 'active', jobs,
    requirement: { id: 'qa-requirement-record', title, coordinator: 2, status: 'active' },
    reviewProgress: { total: 2, delivered: 1, approved: 0, inReview: 1, awaitingReview: 0, blocked: 0, reworking: 0 },
  }
  return {
    group,
    requirements: [round],
    teams: [
      { id: 'qa-team-a', roundId, title: '模块 A', leader: 2, members: [2, 3], status: teamAStatus },
      { id: 'qa-team-b', roundId, title: '模块 B', leader: 4, members: [4, 5], status: teamBStatus },
    ],
    totalReview: { coordinator: 'qa-overall', status: 'active', pending: 1, accepted: 0 },
    resources: { concurrency: 3, running, memberCount: members.length },
  }
}

const initialResponse = overview([
  plan,
  workA(1, 'done', { brief: '成员甲已交付' }),
  workB('running', { phase: 'reasoning', progress: '成员乙继续开发' }),
  reviewA('qa-review-a-1', 'running', { phase: 'reasoning' }),
])
let response = structuredClone(initialResponse)
let vite, browser
const errors = [], uiFailures = []

try {
  const app = join(temp, 'app.tsx')
  await writeFile(app, `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import '${join(repo, 'src/styles.css')}'
    import '${join(repo, 'src/features/workgroups/workgroups.css')}'
    import { GroupTaskOverview } from '${join(repo, 'src/features/workgroups/GroupTaskOverview')}'
    import { WorkflowCanvas } from '${join(repo, 'src/features/workgroups/WorkflowCanvas')}'
    createRoot(document.getElementById('root')).render(window.__qaCanvasRound ?
      <div className="wg-chat" style={{width:'100vw',height:'90vh',display:'flex',flexDirection:'column'}}>
        <React.Profiler id="canvas" onRender={() => { window.__qaCanvasCommits = (window.__qaCanvasCommits || 0) + 1 }}>
          <WorkflowCanvas round={window.__qaCanvasRound} hidden={false} onInspect={() => {}} />
        </React.Profiler>
      </div> :
      <div className="app-root remote-shell" style={{width:'100vw',height:'100vh',display:'flex'}}>
        <GroupTaskOverview token="qa-token" groupId="${groupId}"
          onInspect={(roundId, jobId) => { window.__qaInspect = {roundId, jobId} }} onClose={() => {}} />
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

  for (const width of [1280, 390]) {
    response = structuredClone(initialResponse)
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'no-preference', hasTouch: width < 701, isMobile: width < 701 })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.message))
    await page.exposeFunction('qaSetOverview', value => { response = value })
    await page.route('**/api/v1/workgroups/**', async route => {
      if (new URL(route.request().url()).pathname === `/api/v1/workgroups/${groupId}/overview`) {
        return route.fulfill({ json: response })
      }
      return route.fulfill({ status: 404, json: { detail: 'not found' } })
    })
    await page.goto(`http://127.0.0.1:${address.port}/`)
    await page.getByText('工作流总览', { exact: true }).waitFor()
    const card = page.locator(`[data-round-id="${roundId}"]`)
    await card.waitFor()
    await card.locator('.wg-overview-expand').click()
    await card.locator('.wg-overview-team').filter({ hasText: '模块 A' }).getByText('任务负责人逐支审核', { exact: false }).waitFor()
    await card.locator('.wg-overview-demand__title small').getByText('执行与审核并行', { exact: true }).waitFor()
    assert.match(await card.innerText(), /成员甲已交付/)
    assert.match(await card.innerText(), /成员乙继续开发/)
    assert.equal(await card.locator('.wg-overview-total-checkpoint').count(), 0,
      'an individual branch review appears while another branch is running, before either higher review')

    const branchReview = card.locator('.wg-overview-team').filter({ hasText: '模块 A' })
      .locator('.wg-overview-person--action').filter({ hasText: '审核成员甲交付' })
    await branchReview.click()
    assert.deepEqual(await page.evaluate(() => window.__qaInspect), { roundId, jobId: 'qa-review-a-1' },
      'the branch review opens its own operation record')

    const connectors = page.locator('.wg-overview-connectors')
    assert.equal(await connectors.locator('marker').count(), 0, 'the overview graph uses no detached arrow markers')
    assert(await connectors.locator('.wg-wire circle').count() >= 2, 'connections retain their endpoint dots')
    assert.equal(await connectors.locator('.wg-pulse path').first().evaluate(node => getComputedStyle(node).animationName), 'wg-travel',
      'active branches retain the moving light pulse')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      `the overview avoids page overflow at ${width}px`)

    let updated = overview([
      plan,
      workA(1, 'done', { brief: '成员甲已交付' }),
      workA(2, 'running', { reason: '按意见补充边界', feedback: '按意见补充边界' }),
      workB('running', { phase: 'reasoning', progress: '成员乙继续开发' }),
      reviewA('qa-review-a-1', 'superseded', { verdict: 'accept', invalidated: true }),
      requirementReview('superseded', { verdict: 'accept', invalidated: true }),
      finalReview('superseded', { verdict: 'accept', invalidated: true }),
    ], { title: 'A 返工时 B 继续', teamAStatus: 'working', teamBStatus: 'working', running: 2 })
    await page.evaluate(async value => {
      await window.qaSetOverview(value)
      window.dispatchEvent(new Event('devwisp:resume'))
    }, updated)
    await card.locator('.wg-overview-demand__title strong').getByText('A 返工时 B 继续', { exact: true }).waitFor()
    assert.match(await card.innerText(), /成员乙继续开发/)
    const staleReviewStatuses = await card.locator('.wg-overview-total-checkpoint .wg-overview-status').allTextContents()
    if (staleReviewStatuses.length !== 2 || staleReviewStatuses.some(status => status !== '审核结论已失效')) {
      uiFailures.push(`Superseded review results are not clearly invalidated at ${width}px: ${staleReviewStatuses.join(', ')}`)
    }

    updated = overview([
      plan,
      workA(1, 'done'), workA(2, 'done', { brief: '成员甲返工已交付' }), workB('done', { brief: '成员乙已交付' }),
      reviewA('qa-review-a-1', 'superseded', { verdict: 'accept', invalidated: true }),
      reviewA('qa-review-a-2', 'done', { verdict: 'accept', brief: 'A 新交付通过' }),
      reviewB('qa-review-b-1', 'done', { verdict: 'accept', brief: 'B 交付通过' }),
      requirementReview('running', { phase: 'reasoning', brief: '需求负责人复审中' }),
    ], { title: '需求负责人复审阶段', teamAStatus: 'accepted', teamBStatus: 'accepted', running: 1 })
    await page.evaluate(async value => {
      await window.qaSetOverview(value)
      window.dispatchEvent(new Event('devwisp:resume'))
    }, updated)
    await card.locator('.wg-overview-demand__title small').getByText('需求负责人正在复审', { exact: true }).waitFor()
    await card.getByText('需求负责人复审', { exact: true }).waitFor()
    assert.equal(await card.locator('.wg-overview-total-checkpoint').count(), 1,
      'request review is visible before the final overall review exists')

    updated = overview([
      plan,
      workA(1, 'done'), workA(2, 'done'), workB('done'),
      reviewA('qa-review-a-1', 'superseded', { verdict: 'accept', invalidated: true }),
      reviewA('qa-review-a-2', 'done', { verdict: 'accept' }), reviewB('qa-review-b-1', 'done', { verdict: 'accept' }),
      requirementReview('done', { verdict: 'accept', evidence: '需求复审已通过' }),
      finalReview('running', { phase: 'reasoning', brief: '总负责人正在终审' }),
    ], { title: '等待总负责人终审', teamAStatus: 'accepted', teamBStatus: 'accepted', running: 1 })
    await page.evaluate(async value => {
      await window.qaSetOverview(value)
      window.dispatchEvent(new Event('devwisp:resume'))
    }, updated)
    await card.locator('.wg-overview-demand__title small').getByText('总负责人正在终审', { exact: true }).waitFor()
    await card.getByText('总负责人终审', { exact: true }).waitFor()
    await card.locator('.wg-overview-total-checkpoint').last().locator('.wg-overview-person--action').click()
    assert.deepEqual(await page.evaluate(() => window.__qaInspect), { roundId, jobId: 'qa-final-review' },
      'the final review also opens its own operation record')
    assert.deepEqual(errors, [], 'review states render without browser runtime errors')
    await context.close()
  }
  const canvasPage = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  let canvasRound = overview([
    plan, workA(), workB('done'),
    reviewA('self-check-a', 'done', { member: 3, selfCheck: true, selfCheckVerdict: 'accept', brief: '成员自检' }),
    reviewB('self-check-b', 'done', { member: 5, selfCheck: true, selfCheckVerdict: 'accept', brief: '成员自检' }),
    requirementReview('done', { member: 3, selfCheck: true, selfCheckVerdict: 'accept' }),
    finalReview('done', { verdict: 'accept' }),
  ]).requirements[0]
  canvasRound.status = 'complete'
  if (process.env.DEVWISP_REVIEW_ROLE_FIXTURE) {
    const projection = spawnSync(join(repo, '.venv/bin/python'), ['-c', `
import json, sys
from devwisp.features.workgroups.store import public_run
rounds = json.load(open(sys.argv[1]))['rounds']
run = next(round for round in rounds if round['seq'] == 17)
run.setdefault('text', '')
run.setdefault('settings', {})
for job in run['jobs']:
    job.setdefault('instruction', '')
    job.setdefault('reason', '')
    job.setdefault('scope', [])
print(json.dumps(public_run(run), ensure_ascii=False))
`, process.env.DEVWISP_REVIEW_ROLE_FIXTURE], { cwd: repo, env: { ...process.env, PYTHONPATH: join(repo, 'server') }, encoding: 'utf8' })
    assert.equal(projection.status, 0, projection.stderr)
    canvasRound = JSON.parse(projection.stdout)
  }
  await canvasPage.addInitScript(value => { window.__qaCanvasRound = value }, canvasRound)
  await canvasPage.goto(`http://127.0.0.1:${address.port}/`)
  await canvasPage.locator('.wg-graph-node').first().waitFor()
  assert.equal(await canvasPage.getByRole('button', { name: '原始大小', exact: true }).innerText(), '100%', 'workflow text opens at its native size')
  await canvasPage.getByRole('button', { name: '放大画布', exact: true }).click()
  await canvasPage.getByRole('button', { name: '放大画布', exact: true }).click()
  await canvasPage.waitForTimeout(40)
  assert(await canvasPage.locator('.wg-world').evaluate(world => {
    const style = getComputedStyle(world), matrix = new DOMMatrixReadOnly(style.transform)
    return style.willChange === 'auto' && matrix.is2D && Math.abs(matrix.a - 1.44) < .001
      && Math.abs(matrix.e * devicePixelRatio - Math.round(matrix.e * devicePixelRatio)) < .001
  }), 'zoomed text is rerasterized at the current scale with aligned translation')
  const selfChecks = canvasPage.locator('.wg-graph-node').filter({ hasText: '执行者自检' })
  assert((await selfChecks.count()) >= 3)
  for (const node of await selfChecks.all()) {
    assert.match(await node.innerText(), /自检(通过|发现问题)（非独立审核）/)
    assert.equal(await node.getByText('已通过', { exact: true }).count(), 0)
  }
  const finalNode = canvasPage.locator('.wg-graph-node[data-stage="review"]')
  assert.match(await finalNode.innerText(), /总负责人终审/)
  assert.match(await finalNode.innerText(), /已通过/)
  await canvasPage.getByRole('button', { name: '适应画布' }).click()
  await canvasPage.waitForTimeout(50)
  assert(await canvasPage.locator('.wg-surface').evaluate(surface => {
    const bounds = surface.getBoundingClientRect()
    return [...surface.querySelectorAll('.wg-graph-node')].every(node => {
      const box = node.getBoundingClientRect()
      return box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom - 40
    })
  }), 'fitting the graph includes every stage, including the final acceptance column')
  const readView = () => canvasPage.locator('.wg-world').evaluate(world => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(world).transform)
    return { x: matrix.e, y: matrix.f, scale: matrix.a }
  })
  const originalView = await readView()
  await canvasPage.evaluate(() => { window.__qaCanvasCommits = 0 })
  const surfaceBounds = await canvasPage.locator('.wg-surface').boundingBox()
  await canvasPage.mouse.move(surfaceBounds.x + 40, surfaceBounds.y + 20)
  await canvasPage.mouse.down()
  await canvasPage.mouse.move(surfaceBounds.x + 140, surfaceBounds.y + 50, { steps: 20 })
  assert.equal(await canvasPage.locator('.wg-world').evaluate(world => getComputedStyle(world).willChange), 'transform', 'panning temporarily uses a composited layer')
  await canvasPage.mouse.up()
  await canvasPage.waitForTimeout(40)
  const draggedView = await readView()
  assert.equal(await canvasPage.locator('.wg-world').evaluate(world => getComputedStyle(world).willChange), 'auto', 'panning releases the cached layer for sharp text')
  assert.equal(await canvasPage.evaluate(() => window.__qaCanvasCommits), 0, 'panning does not re-render the React graph')
  assert(Math.abs(draggedView.x - originalView.x - 100) < 1, 'native pointer capture preserves the full drag distance')
  assert.equal(draggedView.scale, originalView.scale)
  await canvasPage.setViewportSize({ width: 1280, height: 900 })
  await canvasPage.waitForTimeout(80)
  const resizedView = await readView()
  assert.equal(resizedView.scale, draggedView.scale, 'resizing preserves the chosen zoom')
  assert(Math.abs(resizedView.x - draggedView.x + 80) < 1, 'resizing preserves the graph center instead of remounting it')
  await canvasPage.close()
  assert.deepEqual(uiFailures, [], uiFailures.join('\n'))
  console.log('PASS: incremental branch review, request and overall review gates, invalidated conclusions, reconnect, no arrows, live pulse and review details')
} finally {
  if (browser) await browser.close()
  if (vite) await vite.close()
  await rm(temp, { recursive: true, force: true })
}
