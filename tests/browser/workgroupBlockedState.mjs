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
const temp = await mkdtemp(join(tmpdir(), 'devwisp-workgroup-blocked-'))
const members = ['负责人', 'Codex 2', 'Codex', 'Codex 3', 'Codex 4', 'Codex 5'].map((name, index) => ({
  threadId: `member-${index}`, name, engine: 'codex', cwd: '/qa', model: 'qa-model',
}))
const job = (id, stage, member, status, extra = {}) => ({ id, stage, member, status, attempt: 1, title: id, feedback: '', ...extra })
// Existing rounds can have five assigned branches and no team records.
const round = {
  id: 'legacy-round', groupId: 'legacy-group', revision: 1, mode: 'develop', status: 'blocked',
  text: '旧版五路开发任务', createdAt: new Date().toISOString(), members, leader: 1, target: 0, teams: [],
  jobs: [
    job('plan', 'plan', 1, 'done'),
    job('worker-1', 'work', 2, 'done'),
    job('worker-2', 'work', 3, 'done'),
    job('worker-3-old', 'work', 4, 'superseded', { brief: '旧阻塞信息' }),
    job('worker-3', 'work', 4, 'blocked', { attempt: 2, brief: '已提交审核层级展示', next: '复核浏览器测试与当前界面' }),
    job('worker-4', 'work', 5, 'done'),
    job('worker-5', 'work', 6, 'blocked', { brief: '已提交验收记录', next: '修复已确认的验收缺陷' }),
  ],
}
const overview = {
  group: { id: round.groupId, name: '旧任务状态验证', revision: 1, members, leaderId: members[0].threadId },
  requirements: [round], teams: [], totalReview: { coordinator: members[0].threadId, status: 'blocked', pending: 1, accepted: 0 },
  resources: { concurrency: 4, running: 0, memberCount: members.length },
}
let vite, browser
const errors = [], checks = []
try {
  await writeFile(join(temp, 'index.html'), '<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/app.tsx"></script></html>')
  await writeFile(join(temp, 'package.json'), '{"type":"module"}')
  await symlink(join(repo, 'node_modules'), join(temp, 'node_modules'), 'dir')
  await writeFile(join(temp, 'app.tsx'), `
    import React, { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import '${join(repo, 'src/styles.css')}'
    import '${join(repo, 'src/features/workgroups/workgroups.css')}'
    import { GroupTaskOverview } from '${join(repo, 'src/features/workgroups/GroupTaskOverview')}'
    import { WorkflowCanvas } from '${join(repo, 'src/features/workgroups/WorkflowCanvas')}'
    const round = ${JSON.stringify(round)}
    function App() {
      const [graph, setGraph] = useState(false)
      window.qaShowGraph = () => setGraph(true)
      return <div className="app-root remote-shell" style={{width:'100vw',height:'100vh',display:'flex'}}>
        {graph ? <div style={{flex:1,display:'flex',minWidth:0}}><WorkflowCanvas round={round} hidden={false}
          onInspect={job => { window.qaInspected = job.id }} /></div>
          : <GroupTaskOverview token="qa" groupId="legacy-group" onClose={() => {}}
            onInspect={(roundId, jobId) => { window.qaInspected = jobId }} />}
      </div>
    }
    createRoot(document.getElementById('root')).render(<App />)
  `)
  vite = await createServer({ root: temp, configFile: false, cacheDir: join(temp, '.vite'), plugins: [react(), tailwindcss()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [temp, repo, '/mnt/data/code/node_modules'] } } })
  await vite.listen()
  const address = vite.httpServer.address()
  assert(address && typeof address !== 'string')
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  for (const width of [1280, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/v1/workgroups/legacy-group/overview', route => route.fulfill({ json: overview }))
    await page.goto(`http://127.0.0.1:${address.port}/`)
    const card = page.locator('[data-round-id="legacy-round"]')
    await card.waitFor()
    assert.equal(await card.getByText('等待负责人分工', { exact: true }).count(), 0)
    assert.equal(await card.getByText('3 / 5 已交付', { exact: true }).count(), 1, 'Only the current attempt counts toward branch progress')
    assert.equal(await card.locator('.wg-overview-count').innerText(), '5 位成员')
    await card.locator('.wg-overview-expand').click()
    const branch = card.locator('.wg-overview-person--action').filter({ hasText: '复核浏览器测试与当前界面' })
    await branch.waitFor()
    assert.equal(await branch.locator('.wg-overview-status').innerText(), '阻塞')
    await branch.click()
    assert.equal(await page.evaluate(() => window.qaInspected), 'worker-3')
    await page.evaluate(() => window.qaShowGraph())
    const node = page.locator('.wg-graph-node').filter({ hasText: 'Codex 3' })
    await node.waitFor()
    assert.equal(await node.locator('.wg-node-state strong').innerText(), '阻塞')
    assert.equal(await node.locator('.wg-node-summary').innerText(), '复核浏览器测试与当前界面')
    assert.equal(await page.getByText('需要处理', { exact: true }).count(), 0)
    checks.push({ width, legacyBranchCount: true, nextStepVisible: true, originalBranchLinked: true })
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ checks, pageErrors: errors }))
} finally {
  await browser?.close()
  await vite?.close()
  await rm(temp, { recursive: true, force: true })
}
