import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-start-browser-'))
let server, browser
try {
  await symlink(join(repo, 'src'), join(qa, 'src'), 'dir')
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'qa.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
  await writeFile(join(qa, 'qa.tsx'), `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CollaborationRoundStatus, CollaborationRoundResume } from './src/components/CollaborationRoundStatus'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'
const reason = '开发目录文件过多，请将群聊工作目录缩小到目标项目后重试。'
const initial = { id: 'alpha', title: '测试群', status: 'paused', workflowPhase: 'developing',
  members: { c: { name: 'Codex 1' } }, activeMemberThreads: {}, reason,
  run: { stage: 'developing', plan: { tasks: ['t1', 't2', 't3'].map(id => ({ id, member: 'c', goal: '分工 ' + id })) },
    jobs: {}, turns: {}, acceptance: { status: 'pending' } } }
window.resumes = 0
function App() {
  const [task, setTask] = useState(initial)
  window.configure = value => setTask({ ...initial, ...value })
  window.language = setUiLanguage
  return <main className="remote-shell remote-shell--light" style={{width:'100%',minWidth:0,padding:12}}>
    <div className="collaboration-main"><CollaborationRoundStatus task={task} />
      <CollaborationRoundResume task={task} busy={false} onResume={() => {
        window.resumes++; setTask({ ...task, status: 'running', reason: '' })
      }} />
    </div></main>
}
createRoot(document.getElementById('root')).render(<App />)
`)
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, repo, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  const errors = [], scenarios = []
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(server.resolvedUrls.local[0] + 'qa.html')
    const panel = page.locator('.collaboration-round-status')
    await panel.getByText('开发尚未启动', { exact: true }).waitFor()
    assert.match(await panel.innerText(), /已合入 0\/3 项分工，0 项待处理，3 项未开始/)
    assert.equal(await panel.getByText('开发目录文件过多，请将群聊工作目录缩小到目标项目后重试。', { exact: true }).count(), 1)
    assert.doesNotMatch(await panel.innerText(), /执行阶段已结束|等待继续核验/)
    await panel.getByText('查看分工进度', { exact: true }).click()
    assert.equal(await panel.locator('li').count(), 3)
    assert.equal(await panel.locator('li').getByText('未开始', { exact: true }).count(), 3)
    const resume = page.locator('.collaboration-resume button')
    assert.equal(await resume.innerText(), '重试启动开发')
    await resume.click()
    await panel.getByText('任务执行中', { exact: true }).waitFor()
    assert.equal(await resume.count(), 0)
    assert.equal(await page.evaluate(() => window.resumes), 1)
    scenarios.push(width + ': unstarted tasks and failure stay visible; retry resumes development')

    await page.evaluate(() => window.configure({}))
    await page.evaluate(() => window.language('en'))
    await panel.getByText('Development has not started', { exact: true }).waitFor()
    assert.equal(await resume.innerText(), 'Retry starting development')
    scenarios.push(width + ': English labels preserve the same recovery stage')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: true, scenarios }))
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
