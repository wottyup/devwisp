import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const directory = await mkdtemp(join(tmpdir(), 'devwisp-watchdog-ui-'))
const stamp = Date.now() / 1000
const target = { key: 'group:qa', name: '夜间开发群', level: 'observe', paused: false, progressMinutes: 10, diagnoseMinutes: 20, waitMinutes: 5 }
const initial = {
  revision: 1, settings: { instanceId: 'qa-instance', paused: false, until: null, timezone: 'Asia/Shanghai', briefingTime: '08:00', targets: [target] },
  lastCheckAt: stamp, nextCheckAt: stamp + 30, lastSuccessAt: stamp, stale: false, attention: 1, error: null,
  observations: [], events: [], before: null,
  briefings: [{ date: '2026-12-13', targets: 2, accepted: 1, attention: 1, running: 1, unknown: 0, gaps: 1, diagnoses: 0, retries: 0 }],
}
const event = { seq: 2, id: 'event-approval', target: 'group:qa', category: 'approval', status: 'attention', opened: stamp, updated: stamp, closed: null,
  data: { title: '等待审批或回答', label: 'Codex 2', source: { groupId: 'qa', roundId: 'round-a', jobId: 'branch-a', threadId: 'worker' } } }
let browser, vite
try {
  await writeFile(join(directory, 'package.json'), '{"type":"module"}')
  await symlink(join(repo, 'node_modules'), join(directory, 'node_modules'), 'dir')
  await writeFile(join(directory, 'index.html'), '<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await writeFile(join(directory, 'app.tsx'), `
    import React, { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { WatchdogPanel } from '${join(repo, 'src/features/watchdog/WatchdogPanel.tsx')}'
    import { GroupChat } from '${join(repo, 'src/features/workgroups/GroupChat.tsx')}'
    import './fixture.css'
    function App() {
      const [focus, setFocus] = useState(null)
      return <div className="remote-shell"><WatchdogPanel token="qa-token" threads={[{id:'worker',name:'开发会话'}]} onLocate={source => {window.__located=source;setFocus({...source,requestId:Date.now()})}} />
        {focus && <GroupChat token="qa-token" groupId="qa" focusRequest={focus} settings={() => ({approvalPolicy:'on-request'})} models={{codex:[], 'claude-code':[], 'deepseek-harness':[],antigravity:[]}} reasoning={{}} onOpenMember={() => {}} onEdit={() => {}} onSidebar={() => {}} onClose={() => setFocus(null)} />}
      </div>
    }
    createRoot(document.getElementById('root')).render(<App />)
  `)
  await writeFile(join(directory, 'fixture.css'), '*{box-sizing:border-box}body{margin:0;font:14px sans-serif}.remote-shell{--panel:#f5f5f5;--panel-raised:#ececec;--line:#ddd;--muted:#666;--accent:#384979;--thread-row-hover-surface:#ddd;color:#202020;min-height:100vh}')
  vite = await createServer({ root: directory, configFile: false, plugins: [react()], cacheDir: join(directory, '.vite'), server: { host: '127.0.0.1', port: 0, fs: { allow: [directory, repo, '/mnt/data/code/node_modules'] } }, optimizeDeps: { include: ['react', 'react-dom/client', 'react-dom', 'lucide-react'] } })
  await vite.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', reason => errors.push(reason.message))
    let status = structuredClone(initial)
    let saves = 0
    let conflict = false
    const member = { threadId: 'worker', name: 'Codex 2', cwd: '/workspace', engine: 'codex' }
    const group = { id: 'qa', name: '夜间开发群', revision: 1, members: [member], leaderId: 'worker' }
    const job = { id: 'branch-a', member: 1, stage: 'work', status: 'blocked', attempt: 1, title: '复核调用方参数', instruction: '复核调用方参数', scope: [], reason: '调用方参数缺失', feedback: '调用方参数缺失' }
    const round = { id: 'round-a', groupId: 'qa', revision: 2, mode: 'develop', text: '夜间需求', createdAt: new Date().toISOString(), members: [member], leader: 1, target: 0, status: 'blocked', jobs: [job], reworks: 0 }
    await page.route('**/api/v1/workgroups/**', async route => {
      const path = new URL(route.request().url()).pathname
      const value = path.endsWith('/jobs/branch-a') ? { job, thread: null }
        : path.endsWith('/rounds/round-a') ? round
        : path.endsWith('/overview') ? { group, requirements: [round], teams: [], totalReview: { coordinator: 'worker', status: 'blocked', pending: 1, accepted: 0 }, resources: { concurrency: 1, running: 0, memberCount: 1 } }
        : { group, rounds: [], before: null }
      await route.fulfill({ json: value })
    })
    await page.route('**/api/v1/watchdog**', async route => {
      const url = new URL(route.request().url())
      assert.equal(route.request().headers().authorization, 'Bearer qa-token')
      let value
      if (url.pathname.endsWith('/catalog')) value = { instanceId: 'qa-instance', supported: true, targets: [{ key: target.key, name: target.name, kind: '群' }] }
      else if (url.pathname.endsWith('/settings')) {
        saves++
        if (conflict) { await route.fulfill({ status: 409, json: { detail: '设置已变化，请重新核对。' } }); return }
        const body = route.request().postDataJSON()
        assert.equal(body.expectedRevision, status.revision)
        status = { ...status, settings: body.settings, revision: status.revision + 1 }
        value = status
      } else if (url.pathname.endsWith('/events')) {
        const view = url.searchParams.get('view')
        const run = { ...event, seq: 3, id: 'event-run', data: { title: '程序结果未知', source: { runId: 'run-a' } } }
        value = { events: view === 'attention' ? [event] : view === 'all' ? [run, event] : [], before: null }
      } else if (url.pathname.includes('/runs/')) value = { runId: 'run-a', name: '夜间构建', cwd: '/work/project', state: 'failed', exitCode: 1, log: { text: '<script>unsafe</script>\nbuild failed', nextCursor: 40, hasMore: false } }
      else value = status
      await route.fulfill({ json: value })
    })
    await page.goto(`http://127.0.0.1:${vite.httpServer.address().port}`)
    const entry = page.getByRole('button', { name: '值班中 · 1 项待处理', exact: true })
    await entry.click()
    const drawer = page.locator('.app-drawer.watchdog-drawer')
    assert.equal(await page.locator('dialog.watchdog-drawer').count(), 0)
    await drawer.waitFor({ state: 'visible' })
    if (width === 1440) {
      assert.equal(await drawer.getAttribute('data-freeform'), '')
      const before = await drawer.boundingBox()
      await page.getByRole('button', { name: '移动浮窗', exact: true }).focus()
      await page.keyboard.press('ArrowRight')
      const moved = await drawer.boundingBox()
      assert.equal(Math.round(moved.x - before.x), 12)
      const edge = drawer.locator('[data-edge="right"]')
      await edge.focus()
      await page.keyboard.press('ArrowRight')
      assert.equal(Math.round((await drawer.boundingBox()).width - moved.width), 12)
      await page.getByRole('button', { name: '铺满窗口', exact: true }).click()
      assert.equal(await drawer.getAttribute('data-maximized'), '')
      await page.getByRole('button', { name: '还原浮窗', exact: true }).click()
    }
    await page.getByRole('heading', { name: '等待审批或回答' }).waitFor()
    await page.getByRole('button', { name: '打开原分支' }).click()
    assert.equal(await page.evaluate(() => window.__located.jobId), 'branch-a')
    await page.getByText('调用方参数缺失', { exact: true }).last().waitFor()
    await page.getByRole('button', { name: /^关闭/ }).last().click()
    await page.getByRole('button', { name: '返回单聊', exact: true }).click()
    await entry.click()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByLabel('晨报时间').fill('09:15')
    await page.getByRole('button', { name: '保存值班设置' }).click()
    await page.getByText('已保存', { exact: true }).waitFor()
    assert.equal(status.settings.briefingTime, '09:15')
    conflict = true
    await page.getByLabel('晨报时间').fill('10:20')
    await page.getByRole('button', { name: '保存值班设置' }).click()
    await page.getByRole('alert').filter({ hasText: '设置已变化' }).waitFor()
    assert.equal(await page.getByLabel('晨报时间').inputValue(), '10:20')
    assert.equal(saves, 2)
    await page.getByRole('button', { name: '全部记录', exact: true }).click()
    await page.getByRole('button', { name: '打开运行记录' }).click()
    await page.getByRole('heading', { name: '夜间构建' }).waitFor()
    assert.match(await page.locator('.watchdog-run pre').innerText(), /<script>unsafe<\/script>/)
    await page.getByRole('button', { name: '返回值班记录' }).click()
    await page.getByRole('button', { name: '晨报', exact: true }).click()
    await page.getByRole('heading', { name: '2026-12-13' }).waitFor()
    assert.equal(await page.locator('.watchdog-drawer').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
    const screenshot = process.env.DEVWISP_WATCHDOG_SCREENSHOT
    if (screenshot) await page.screenshot({ path: `${screenshot}-${width}.png` })
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
    await page.close()
  }
  for (const failure of [404, 503]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(15000)
    let recovered = false
    await page.route('**/api/v1/watchdog**', async route => {
      const path = new URL(route.request().url()).pathname
      if (!recovered && (failure === 404 || !path.endsWith('/catalog'))) {
        await route.fulfill({ status: failure, json: { detail: failure === 404 ? 'Not Found' : '值班进程未连接；请检查本机 devwisp-watchdog 服务。' } })
      } else {
        const value = path.endsWith('/catalog') ? { instanceId: 'qa-instance', supported: true, targets: [] }
          : path.endsWith('/events') ? { events: [event], before: null }
          : path.endsWith('/checks') ? { checks: [], before: null } : initial
        await route.fulfill({ json: value })
      }
    })
    await page.goto(`http://127.0.0.1:${vite.httpServer.address().port}`)
    await page.getByRole('button', { name: failure === 404 ? '值班暂不可用 · 0 项待处理' : '监控失联 · 0 项待处理', exact: true }).click()
    await page.getByRole('heading', { name: '值班记录暂不可用', exact: true }).waitFor()
    assert.equal(await page.getByText('正在读取值班记录…', { exact: true }).count(), 0)
    assert.equal(await page.getByText('Not Found', { exact: true }).count(), 0)
    const alert = page.getByRole('alert')
    if (failure === 404) assert.match(await alert.innerText(), /更新并重启 DevWisp 后端/)
    else {
      assert.match(await alert.innerText(), /值班进程未连接/)
      assert.doesNotMatch(await alert.innerText(), /尚不支持/)
    }
    await page.getByRole('button', { name: '巡检日志', exact: true }).click()
    await page.getByRole('heading', { name: '巡检日志暂不可用', exact: true }).waitFor()
    assert.equal(await page.getByText('正在读取巡检日志…', { exact: true }).count(), 0)
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('heading', { name: '值班设置暂不可用', exact: true }).waitFor()
    recovered = true
    await page.getByRole('button', { name: '重新连接', exact: true }).click()
    await page.getByLabel('晨报时间').waitFor()
    await page.getByRole('button', { name: '待处理 1', exact: true }).click()
    await page.getByRole('heading', { name: '等待审批或回答' }).waitFor()
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.close()
  }
  console.log('Watchdog shared drawer, 404/503 recovery and browser checks passed at 1440px and 390px')
} finally {
  await browser?.close()
  await vite?.close()
  await rm(directory, { recursive: true, force: true })
}
