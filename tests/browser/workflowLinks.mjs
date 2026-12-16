import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-workflow-links-'))
const members = ['负责人', 'Codex 2', 'Codex', 'Codex 3', 'Codex 4'].map((name, index) => ({
  name, threadId: `native-${index}`, engine: 'codex', cwd: '/qa', model: 'gpt-test',
}))
const job = (id, stage, member, status, extra = {}) => ({ id, stage, member, status, attempt: 1, title: id, feedback: '', ...extra })
const plan = job('plan', 'plan', 1, 'done')
const a = job('a', 'work', 2, 'done', { teamId: 'team-a', deliveryVersion: 'a1' })
const b = job('b', 'work', 4, 'running', { teamId: 'team-a', phase: 'reasoning' })
const c = job('c', 'work', 5, 'done', { teamId: 'team-c', deliveryVersion: 'c1' })
const ref = work => ({ jobId: work.id, member: work.member, attempt: work.attempt, version: work.deliveryVersion })
const ra = job('ra', 'branchReview', 3, 'running', { teamId: a.teamId, deliveryRefs: [ref(a)], parentReviewId: a.id })
const rc = job('rc', 'branchReview', 3, 'pending', { teamId: c.teamId, deliveryRefs: [ref(c)], parentReviewId: c.id })
const round = jobs => ({ id: 'qa-round', groupId: 'qa-group', workflowVersion: 3, status: 'active', members,
  mode: 'develop', leader: 1, target: 0, createdAt: new Date().toISOString(), text: '按实际交付审核', jobs })
const initial = round([plan, a, b, c, ra, rc])
const errors = [], checks = []
let browser, vite
try {
  await writeFile(join(temp, 'app.tsx'), `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import '${join(repo, 'src/styles.css')}'
    import '${join(repo, 'src/features/workgroups/workgroups.css')}'
    import { WorkflowCanvas } from '${join(repo, 'src/features/workgroups/WorkflowCanvas')}'
    function App() {
      const [round, setRound] = React.useState(window.qaInitialRound)
      window.qaSetRound = setRound
      return <div className="remote-shell remote-shell--theme-light" style={{width:'100vw',height:'100vh',minHeight:0,display:'flex'}}>
        <div className="wg-chat" style={{width:'100%',height:'100%',display:'flex',flexDirection:'column'}}>
        <WorkflowCanvas round={round} hidden={false} onInspect={job => { window.qaInspected = job.id }} />
        </div></div>
    }
    createRoot(document.getElementById('root')).render(<App />)
  `)
  await writeFile(join(temp, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await writeFile(join(temp, 'package.json'), '{"type":"module"}')
  await symlink(join(repo, 'node_modules'), join(temp, 'node_modules'), 'dir')
  vite = await createServer({ root: temp, configFile: false, cacheDir: join(temp, '.vite'), plugins: [react(), tailwindcss()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [temp, repo, '/mnt/data/code/node_modules'] } },
  })
  await vite.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  const address = vite.httpServer.address()
  for (const width of [1440, 640, 390]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } })
    page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(value => { window.qaInitialRound = value }, initial)
    await page.goto(`http://127.0.0.1:${address.port}/`)
    await page.locator('.wg-graph-node[data-job-id="ra"]').waitFor()
    const wire = (from, to) => page.locator(`.wg-wire[data-from="${from}"][data-to="${to}"]`)
    const positions = await page.locator('.wg-graph-node').evaluateAll(nodes => Object.fromEntries(nodes.map(node => [node.dataset.jobId || 'final', { x:parseFloat(node.style.left), y:parseFloat(node.style.top), width:parseFloat(node.style.width), height:parseFloat(node.style.height) }])))
    assert(positions.plan.x < positions.a.x && positions.a.x < positions.ra.x && positions.ra.x < positions.final.x,
      `${width}px stages progress left to right: ${JSON.stringify(positions)}`)
    assert(positions.a.x === positions.b.x && positions.b.x === positions.c.x && positions.a.y < positions.b.y && positions.b.y < positions.c.y, 'parallel members stack within one stage')
    const assertEndpoints = async (source, target, backwards = false) => {
      const data = await wire(source, target).evaluate(edge => {
        const group = edge.closest('.wg-graph-group')
        const node = id => [...group.querySelectorAll('.wg-graph-node')].find(n => n.dataset.jobId === id || id === 'review:pending' && n.dataset.stage === 'review' && !n.dataset.jobId)
        const from = node(edge.dataset.from), to = node(edge.dataset.to)
        return { from:{x:parseFloat(from.style.left),y:parseFloat(from.style.top)},to:{x:parseFloat(to.style.left),y:parseFloat(to.style.top)}, path:edge.querySelector('path').getAttribute('d') }
      })
      const values = data.path.match(/-?[\d.]+/g).map(Number)
      assert(backwards ? data.from.x > data.to.x : data.from.x < data.to.x, 'the path follows the intended stage direction')
      assert.deepEqual(values.slice(0,2), [data.from.x + (backwards ? 0 : 224), data.from.y + 60], 'path starts at the correct source side')
      assert.deepEqual(values.slice(-2), [data.to.x + (backwards ? 224 : 0), data.to.y + 60], 'path ends at the correct destination side')
    }
    await assertEndpoints('plan','a')
    await assertEndpoints('a','ra')
    await assertEndpoints('rc','review:pending')
    const setRound = async value => {
      await page.evaluate(value => window.qaSetRound(value), value)
      await page.waitForTimeout(40)
    }
    assert.match(await page.locator('.wg-graph-node[data-job-id="ra"]').innerText(), /独立审核 · Codex 2/)
    assert.match(await page.locator('.wg-graph-node[data-job-id="ra"]').getAttribute('title'), /审核人：Codex；审核对象：Codex 2/)
    assert.equal(await wire('b', 'ra').count(), 0, 'An unsubmitted sibling is not connected to the same-team review')
    assert.equal(await wire('a', 'ra').getAttribute('data-tone'), 'live')
    assert.equal(await wire('c', 'rc').getAttribute('data-tone'), 'idle')
    assert.equal(await page.locator('.wg-wire[data-to="review:pending"] .wg-pulse').count(), 0)

    const rejectA = { ...ra, status: 'done', verdict: 'rework' }
    const rejectC = { ...rc, status: 'done', verdict: 'rework' }
    const a2 = { ...a, id: 'a2', status: 'running', attempt: 2, feedback: '只返工 A', parentReviewId: ra.id, deliveryVersion: 'a2' }
    const c2 = { ...c, id: 'c2', status: 'running', attempt: 2, feedback: '只返工 C', parentReviewId: rc.id, deliveryVersion: 'c2' }
    await setRound(round([plan, a, b, c, rejectA, rejectC, a2, c2]))
    assert.equal(await page.locator('.wg-wire[data-tone="rework"]').count(), 2)
    for (const [source, target] of [['ra', 'a2'], ['rc', 'c2']]) {
      assert.equal(await wire(source, target).getAttribute('data-reverse'), 'true')
      assert.equal(await wire(source, target).locator('.wg-pulse').count(), 1)
      await assertEndpoints(source, target, true)
    }
    assert.equal(await page.locator('.wg-wire[data-kind="assignment"][data-tone="rework"]').count(), 0)
    assert.equal(await page.locator('.wg-wire[data-to="review:pending"]').count(), 0, 'Rejected inputs never activate a final placeholder')
    assert.equal(await wire('b', 'ra').count(), 0)
    await page.getByRole('button', { name: '适应画布', exact: true }).click()
    if (process.env.DEVWISP_WORKFLOW_LINKS_EVIDENCE && width === 1440) {
      await page.screenshot({ path: join(process.env.DEVWISP_WORKFLOW_LINKS_EVIDENCE, 'rework.png') })
    }

    const submittedC = { ...c2, status: 'done' }
    const nextReview = { ...rc, id: 'rc2', status: 'running', deliveryRefs: [ref(submittedC)], parentReviewId: submittedC.id }
    await setRound(round([plan, a, b, c, rejectA, rejectC, a2, submittedC, nextReview]))
    assert.equal(await page.locator('.wg-graph-node[data-job-id="rc"]').count(), 0, 'The current review replaces the historical rejected node')
    assert.equal(await wire('rc', 'c2').count(), 0, 'A returned branch stops showing its old return when it is submitted again')
    assert.equal(await wire('c2', 'rc2').getAttribute('data-tone'), 'live')
    assert.equal(await wire('rc2', 'review:pending').getAttribute('data-tone'), 'idle')
    assert.equal(await wire('rc2', 'review:pending').locator('.wg-pulse').count(), 0)

    const deliveredB = { ...b, status: 'done', deliveryVersion: 'b1' }
    const boundReview = { ...ra, id: 'bound-review' }
    await setRound(round([plan, a, deliveredB, c, boundReview]))
    const countBefore = await page.locator('.wg-wire').count()
    const pathBefore = await wire('a', 'bound-review').locator('.wg-wire-track').getAttribute('d')
    await setRound(round([plan, a, deliveredB, c, { ...boundReview, parentReviewId: deliveredB.id, deliveryRefs: [ref(deliveredB)] }]))
    assert.equal(await page.locator('.wg-wire').count(), countBefore)
    assert.equal(await wire('a', 'bound-review').count(), 0)
    assert.notEqual(await wire('b', 'bound-review').locator('.wg-wire-track').getAttribute('d'), pathBefore,
      'Changing a bound branch updates the path even when the edge count stays equal')

    const aliases = members.map((member, index) => index === 2 ? { ...member, threadId: members[1].threadId } : member)
    await setRound({ ...round([plan, a, { ...ra, status: 'done', verdict: 'accept' }]), members: aliases })
    const self = page.locator('.wg-graph-node[data-job-id="ra"]')
    assert.equal(await self.getAttribute('data-independent-review'), 'false')
    assert.match(await self.innerText(), /自检通过（非独立审核）/)
    assert.equal(await wire('a', 'ra').getAttribute('data-tone'), 'idle')

    const owned = { ...round([plan, a, c, ra, rc]), workflowVersion: 4 }
    await setRound(owned)
    assert.equal(await page.locator('.wg-graph-node').count(), 4)
    await page.getByText('等待总负责人终审', { exact: true }).waitFor()
    assert.equal(await page.locator('.wg-wire[data-to="review:pending"][data-tone="idle"]').count(), 2)
    const final = job('owner-review', 'review', 1, 'running', { deliveryRefs: [ref(a), ref(c)] })
    await setRound({ ...owned, jobs: [...owned.jobs, final] })
    const owner = page.locator('.wg-graph-node[data-job-id="owner-review"]')
    assert.match(await owner.innerText(), /负责人/)
    assert.equal(await owner.getAttribute('data-independent-review'), 'true')
    assert.equal(await page.locator('.wg-wire[data-to="owner-review"][data-tone="live"]').count(), 2)
    assert.equal(await page.locator('.wg-graph-node').count(), 4)

    if (width === 1440 && process.env.DEVWISP_WORKFLOW_LINKS_LIVE_FIXTURE) {
      const pages = JSON.parse(await readFile(process.env.DEVWISP_WORKFLOW_LINKS_LIVE_FIXTURE, 'utf8'))
      const actual = pages.flatMap(page => page.rounds).find(round => round.status === 'blocked' && round.jobs.some(job => job.verdict === 'rework'))
      assert(actual)
      await setRound(actual)
      assert.equal(await page.locator('.wg-graph-node[data-independent-review="false"]').count(), 0)
      assert.equal(await page.locator('.wg-wire[data-to="review:pending"]:not([data-tone="idle"])').count(), 0)
      assert.equal(await page.locator('.wg-wire[data-kind="assignment"][data-tone="rework"]').count(), 0)
      await page.getByRole('button', { name: '适应画布', exact: true }).click()
      if (process.env.DEVWISP_WORKFLOW_LINKS_EVIDENCE) await page.screenshot({ path: join(process.env.DEVWISP_WORKFLOW_LINKS_EVIDENCE, 'actual-round.png') })
    }
    checks.push({ width, stageX: [positions.plan.x,positions.a.x,positions.ra.x,positions.final.x], horizontalEndpoints: true, independentReviewer: true, siblingIsolation: true, explicitReturns: true, pendingFinal: true, resubmission: true, changedBinding: true, selfCheckGuard: true })
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ checks, errors }))
} finally {
  await browser?.close()
  await vite?.close()
  await rm(temp, { recursive: true, force: true })
}
