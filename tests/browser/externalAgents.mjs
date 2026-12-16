import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { chromium } from 'playwright'

const root = resolve(import.meta.dirname, '../..')
const fixture = await mkdtemp(join(root, 'src/features/workgroups/.external-agent-fixture-'))
const evidence = '/tmp/devwisp-external-agent-qa'
await mkdir(evidence, { recursive: true })
let server, browser
const errors = []
try {
  await writeFile(join(fixture, 'index.html'), '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/main.tsx"></script></body></html>')
  await writeFile(join(fixture, 'main.tsx'), `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { GroupEditor } from '${root}/src/features/workgroups/GroupEditor'
    import { ExternalTaskView } from '${root}/src/features/workgroups/ExternalTaskView'
    import '${root}/src/styles.css'
    const engines = ['codex', 'claude-code', 'deepseek-harness', 'antigravity']
    const models = Object.fromEntries(engines.map(engine => [engine, []]))
    const reasoning = Object.fromEntries(engines.map(engine => [engine, {models: {}}]))
    const group = {id:'group', name:'外部 Agent 验证群', revision:1, leaderId:'lead', members:[{threadId:'lead', name:'负责人', engine:'codex', cwd:'/qa'}]}
    createRoot(document.getElementById('root')!).render(<div className="app-root"><div className={'remote-shell remote-shell--theme-' + (new URLSearchParams(location.search).get('theme') || 'dark')} style={{display:'block',height:'100dvh'}}>{location.pathname === '/task'
      ? <main style={{maxWidth:720, padding:16}}><ExternalTaskView token="paired" taskId="task" /></main>
      : <GroupEditor token="paired" group={group} models={models} reasoning={reasoning} settings={() => ({})} threads={[]}
        onClose={() => {}} onSaved={saved => { document.body.dataset.saved = JSON.stringify(saved) }} />}</div></div>)
  `)
  server = await createServer({ root: fixture, configFile: false, logLevel: 'error', plugins: [react(), tailwindcss()],
    cacheDir: join(fixture, '.vite'), optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'lucide-react'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [root, '/mnt/data/code/node_modules'] } } })
  await server.listen()
  const base = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 950 }, acceptDownloads: true })
    page.on('pageerror', error => errors.push(error.message))
    let provider, saved, decision, cancelled = false
    const traffic = []
    await page.route('**/api/**', async route => {
      const req = route.request()
      const url = new URL(req.url())
      traffic.push(url.pathname)
      let value = {}
      if (url.pathname === '/api/v1/agent-providers') {
        if (req.method() === 'POST') {
          const body = req.postDataJSON()
          assert.equal(body.token, 'qa-service-secret')
          provider = { ...body, token: undefined, providerId: 'provider', revision: 1, enabled: true }
          value = provider
        } else value = provider ? [provider] : []
      } else if (url.pathname.endsWith('/probe')) {
        provider = { ...provider, probe: { status: 'ready' }, manifest: { name: 'QA Agent', capabilities: ['example.echo'] } }
        value = provider
      } else if (url.pathname === '/api/v1/workgroups/group') {
        saved = req.postDataJSON()
        assert.equal(saved.supportsExternalAgents, true)
        assert.equal(saved.members[1].kind, 'external_agent')
        assert.equal(saved.members[1].providerId, 'provider')
        assert.equal(saved.members[1].threadId, undefined)
        value = { ...saved, id: 'group', revision: 2 }
      } else if (url.pathname.endsWith('/events')) value = { events: [{ eventId: 'event-1', sequence: 1, type: 'log.appended', data: { text: '<script>window.injected=true</script>' } }], nextSequence: 1, hasMore: false }
      else if (url.pathname.endsWith('/decisions/question')) {
        decision = req.postDataJSON()
        value = {}
      } else if (url.pathname.endsWith('/cancel')) { cancelled = true; value = {} }
      else if (url.pathname.endsWith('/artifacts/file')) return route.fulfill({ contentType: 'text/plain', body: 'verified log' })
      else if (url.pathname === '/api/v1/agent-tasks/task') value = { taskId: 'task', observation: 'connected', snapshot: {
        state: cancelled ? 'cancelled' : 'waiting_input', revision: 3,
        pendingDecisions: decision || cancelled ? [] : [{ decisionId: 'question', title: '选择服务', kind: 'question', schema: { required: ['service'], properties: { service: { type: 'string', enum: ['app', 'worker'] } } } }],
        result: { summary: '已读取日志', outcome: 'partial', artifacts: [{ artifactId: 'file', name: 'qa.log', bytes: 12 }] },
      } }
      return route.fulfill({ json: value })
    })
    const theme = width === 390 ? '?theme=light' : ''
    await page.goto(base + theme)
    await page.getByRole('button', { name: '添加连接', exact: true }).click()
    await page.getByLabel('连接名称', { exact: true }).fill('QA Agent')
    await page.getByLabel('Agent 地址', { exact: true }).fill('http://127.0.0.1:3012/agent/v1')
    await page.getByLabel('访问令牌', { exact: true }).fill('qa-service-secret')
    await page.getByLabel('允许的能力（逗号分隔）', { exact: true }).fill('example.echo')
    await page.screenshot({ path: join(evidence, `connection-${width}.png`) })
    await page.getByRole('button', { name: '保存连接', exact: true }).click()
    await page.getByRole('button', { name: '探测', exact: true }).click()
    await page.getByText('探测通过', { exact: true }).waitFor()
    await page.getByRole('button', { name: '添加成员', exact: true }).click()
    await page.getByRole('button', { name: '选择模型', exact: true }).click()
    await page.getByText('模型由外部 Agent 管理', { exact: true }).waitFor()
    await page.screenshot({ path: join(evidence, `members-${width}.png`) })
    await page.getByRole('button', { name: '指定负责人', exact: true }).click()
    assert.equal(await page.getByRole('radio').count(), 1, 'External executors cannot be group leaders')
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.waitForFunction(() => document.body.dataset.saved)
    assert.ok(saved)
    assert.equal(traffic.some(path => path.includes('/threads/undefined')), false)
    await page.goto(base + '/task' + theme)
    await page.getByLabel('service', { exact: true }).selectOption('worker')
    await page.getByRole('button', { name: '提交答复', exact: true }).click()
    await page.waitForFunction(() => ![...document.querySelectorAll('button')].some(button => button.textContent === '提交答复'))
    assert.equal(decision.answer.service, 'worker')
    assert.equal(await page.evaluate(() => window.injected), undefined, 'Agent output must remain text')
    await page.screenshot({ path: join(evidence, `task-${width}.png`) })
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'qa.log · 12 B', exact: true }).click()
    assert.equal((await download).suggestedFilename(), 'qa.log')
    await page.getByRole('button', { name: '停止任务', exact: true }).click()
    await page.getByText('已停止', { exact: true }).waitFor()
    assert.ok(cancelled)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'No horizontal page overflow')
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('External Agent browser checks passed at 1440px and 390px')
} catch (error) {
  console.error('Browser errors:', errors)
  for (const context of browser?.contexts() ?? []) for (const page of context.pages()) {
    console.error('Page:', page.url(), (await page.locator('body').innerText()).slice(0, 2500))
    await page.screenshot({ path: join(evidence, 'failure.png') })
  }
  throw error
} finally {
  await browser?.close()
  await server?.close()
  await rm(fixture, { recursive: true, force: true })
}
