import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { originalImage, startAnnotationApiMock } from '../composer/annotationApiMock.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const root = resolve(import.meta.dirname, '../../..'), temp = await mkdtemp(join(tmpdir(), 'devwisp-f1-app-'))
const report = process.env.DEVWISP_BROWSER_REPORT_DIR
let api, service, vite, browser, activePage, output = ''
const results = [], errors = [], requests = []
const run = name => !process.env.DEVWISP_PLAN_TEST_GROUP || process.env.DEVWISP_PLAN_TEST_GROUP.split(',').includes(name)
const input = page => page.locator('.message-composer textarea:visible')
const comparison = page => page.locator('[data-plan-set="workspace-layout"]')
const tile = (page, id) => comparison(page).locator(`[data-plan-id="${id}"]`)
const feedback = page => comparison(page).getByRole('textbox', { name: /补充意见|Feedback/ })
const documents = page => page.locator('.composer-document').filter({ hasText: 'plan-selection-' })
const sent = () => api.state.writes.filter(write => /\/(?:submit|turns)$/.test(write.path))
async function until(fn, label) {
  const end = Date.now() + 20_000
  while (Date.now() < end) { if (await fn()) return; await delay(30) }
  throw new Error('Timed out: ' + label + '\n' + output)
}
const set = { schema: 1, id: 'workspace-layout', version: '1', title: '工作台方案', plans: [
  { id: 'calm', title: '清爽布局', description: '侧栏收紧，把对话和工作区放在阅读中心。', preview: { kind: 'html', content: '<style>body{font:16px system-ui;background:#f6f2e9;color:#29372e;padding:26px}main{border-top:3px solid #365b47;padding-top:26px}small{letter-spacing:.15em;font-size:10px}h1{font-size:34px;line-height:1.1;margin:20px 0}p{line-height:1.7;max-width:430px;color:#5a685e}.row{display:flex;gap:12px}.row span{padding:9px;border:1px solid #bdc8b5}</style><main><small>DEVWISP · DEVELOPMENT WORKSPACE</small><h1 id="proposal-heading">Space for<br>your next idea.</h1><p>A focused place for conversation, code and the details that matter.</p><div class="row"><span>Conversation</span><span>Workspace</span></div></main><script>parent.planEscaped=true;fetch("/qa/exfiltrate")</script><meta http-equiv="refresh" content="0;url=https://invalid.test"><a href="https://invalid.test">External</a><form action="/qa/exfiltrate"><input value="disabled"></form><img src="https://invalid.test/pixel">' } },
  { id: 'dense', title: '信息密度', description: '比较来自开发电脑的实际图片方案。', preview: { kind: 'image', path: 'plan.png' } },
  { id: 'missing', title: '资料未齐', description: '没有可验证的预览资源。', preview: { kind: 'none', reason: '尚未提供页面或图片，先补充需求。' } },
] }
const reply = value => '先比较以下方案，再告诉我你的选择。\n\n```devwisp-plans\n' + JSON.stringify(value) + '\n```\n\n选择后再继续细化。'
try {
  const project = join(temp, 'project'); await mkdir(project)
  api = await startAnnotationApiMock({ translation: true })
  for (const thread of api.state.threads) thread.cwd = project
  api.state.threads[0].turns[0].items[1].text = reply(set)
  const originalThreads = structuredClone(api.state.threads)
  await writeFile(join(project, 'plan.png'), Buffer.from(originalImage.data, 'base64'))
  await writeFile(join(temp, 'threads.json'), JSON.stringify(api.state.threads))
  service = spawn(process.env.DEVWISP_PYTHON || 'python3', [join(root, 'tests/features/workbench/server_fixture.py'), temp], { env: { ...process.env, PYTHONPATH: join(root, 'server'), PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
  service.stdout.on('data', value => output += value); service.stderr.on('data', value => output += value)
  let endpoints
  await until(() => { try { endpoints = JSON.parse(output.split('\n').find(line => line.startsWith('{"api"'))); return true } catch { return false } }, 'API startup')
  await until(async () => { try { return (await fetch(endpoints.api + '/api/v1/workbench/context', { headers: { Authorization: 'Bearer s0-test' } })).ok } catch { return false } }, 'API ready')
  vite = await createServer({ root, configFile: false, cacheDir: join(temp, 'vite'), plugins: [react()], server: { host: '127.0.0.1', port: 0, watch: null, allowedHosts: ['workbench-qa.test'], fs: { allow: [root, '/mnt/data/code/node_modules'] }, proxy: { '/api/v1/codex/workspace': endpoints.api, '/api/v1/workbench': endpoints.api, '/qa': endpoints.api, '/api': api.origin } }, optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] } })
  await vite.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server', '--host-resolver-rules=MAP workbench-qa.test 127.0.0.1'] })
  const base = vite.resolvedUrls.local[0], url = base + 'tests/features/artifacts/app.html'
  async function updateThreads(threads) {
    api.state.threads = structuredClone(threads)
    const response = await fetch(endpoints.api + '/qa/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threads }) })
    assert.equal(response.ok, true)
  }
  async function pageFor({ width = 1440, lan = false, translation = false, english = false, expectPlans = true } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 1100 }, hasTouch: width < 600 })
    await context.addInitScript(({ translation, english }) => {
      if (window.top !== window) return
      localStorage.setItem('devwisp-token', 's0-test')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      if (!localStorage.getItem('devwisp.theme-preferences')) localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme: 'light' }))
      localStorage.setItem('devwisp-ui-language', english ? 'en' : 'zh-CN')
      localStorage.setItem('devwisp.translation-preferences', JSON.stringify({ enabled: translation, showTranslated: translation, provider: 'microsoft', profileIds: {}, style: 'natural' }))
      if (!sessionStorage.getItem('f1-seeded')) { sessionStorage.setItem('f1-seeded', '1'); sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0], selectedPaneIndex: 0, threadIdsByPane: { 0: 'annotation-alpha' }, enginesByPane: { 0: 'codex' }, panes: [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0' })) }
    }, { translation, english })
    const sockets = new Set()
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => {
      sockets.add(socket); socket.onClose(() => sockets.delete(socket))
      socket.onMessage(raw => { if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: project, threadSubscriptions: true })) })
    })
    const page = await context.newPage(); activePage = page; page.setDefaultTimeout(15_000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => requests.push({ url: request.url(), method: request.method() }))
    await page.goto(lan ? url.replace('127.0.0.1', 'workbench-qa.test') : url, { timeout: 60_000 })
    await input(page).waitFor(); await page.locator('.chat-message--assistant').first().waitFor()
    if (expectPlans) { await comparison(page).waitFor(); await until(() => feedback(page).isEnabled(), 'selection storage ready') }
    return { page, context, emit: event => sockets.forEach(socket => socket.send(JSON.stringify(event))) }
  }
  async function choose(page, id) {
    const tabs = comparison(page).getByRole('group', { name: /切换预览方案|Switch preview/ })
    if (await tabs.isVisible()) await tabs.getByRole('button').filter({ hasText: set.plans.find(plan => plan.id === id).title }).click()
    await tile(page, id).getByRole('button', { name: /^(选择此方案|已选择|Choose this plan|Selected)$/ }).click()
  }
  if (run('desktop')) {
    const { page, context } = await pageFor()
    await input(page).fill('Existing requirements')
    await tile(page, 'calm').locator('[data-preview-state="ready"]').waitFor()
    await tile(page, 'dense').scrollIntoViewIfNeeded(); await tile(page, 'dense').locator('[data-preview-state="ready"]').waitFor()
    assert.equal(await comparison(page).locator('.plan-tile:visible').count(), 3)
    assert.equal(await page.locator('code').filter({ hasText: '"schema":1' }).count(), 0)
    await tile(page, 'calm').getByRole('button', { name: '放大预览: 清爽布局', exact: true }).click()
    const enlarged = page.getByRole('dialog', { name: '方案预览: 清爽布局', exact: true })
    await enlarged.waitFor()
    const frame = enlarged.frameLocator('iframe')
    await frame.locator('#proposal-heading').waitFor()
    assert.equal(await frame.locator('script,meta[http-equiv="refresh"],a[href],form,img[src^="https"]').count(), 0)
    assert.equal(await frame.locator('input').isDisabled(), true)
    assert.equal(await page.evaluate(() => window.planEscaped), undefined)
    assert.equal(requests.filter(request => /invalid\.test|exfiltrate/.test(request.url)).length, 0)
    await page.keyboard.press('Escape'); await enlarged.waitFor({ state: 'detached' })
    results.push('Actual App: desktop comparison, enlargement, inert HTML and blocked script/navigation/network resources')
    await page.getByRole('button', { name: '开发工具', exact: true }).click()
    await page.getByRole('dialog', { name: '开发工具', exact: true }).getByRole('button', { name: '方案预览', exact: true }).click()
    const countBefore = sent().length
    await page.getByRole('button', { name: '添加方案请求到输入框', exact: true }).click()
    await page.getByRole('status').filter({ hasText: '已加入草稿，确认需求后再发送。' }).waitFor()
    await page.getByRole('button', { name: '关闭开发工具', exact: true }).click()
    assert.ok((await input(page).inputValue()).startsWith('Existing requirements'))
    await page.locator('.composer-document').filter({ hasText: 'plan-preview-guide.md' }).waitFor()
    assert.equal(sent().length, countBefore)
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await until(() => sent().length === countBefore + 1, 'one explicit request send')
    assert.equal(sent().at(-1).body.documents[0].name, 'plan-preview-guide.md')
    assert.ok(sent().at(-1).path.includes('annotation-alpha'))
    results.push('Discoverable tool entry appends a plan request to the real draft; only explicit Send makes one native request')
    await choose(page, 'dense')
    await feedback(page).fill('Keep this version, narrow the sidebar 🙂')
    await page.reload(); await comparison(page).waitFor()
    await until(async () => (await feedback(page).inputValue()).includes('narrow the sidebar'), 'selection feedback restored')
    assert.equal(await tile(page, 'dense').getByRole('button', { name: '已选择', exact: true }).getAttribute('aria-pressed'), 'true')
    results.push('Selected plan and unsent feedback survive actual App reload')
    await tile(page, 'dense').scrollIntoViewIfNeeded(); await tile(page, 'dense').locator('[data-preview-state="ready"]').waitFor()
    await input(page).fill('Original selection draft')
    // Fail only the durable receipt after the real draft append has committed.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function(value, ...args) {
        if (this.name === 'records' && value.status === 'applied' && !window.receiptFailed) { window.receiptFailed = true; throw new DOMException('Injected receipt failure', 'QuotaExceededError') }
        return put.call(this, value, ...args)
      }
    })
    await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).click()
    await documents(page).waitFor()
    await comparison(page).getByRole('button', { name: '重试追加', exact: true }).waitFor()
    assert.equal(await documents(page).count(), 1)
    assert.equal(await page.locator('.composer-images img').count(), 1)
    assert.equal(await input(page).inputValue(), 'Original selection draft')
    const pendingId = await page.evaluate(() => new Promise(resolve => { const request = indexedDB.open('devwisp-plan-selections'); request.onsuccess = () => { const all = request.result.transaction('records').objectStore('records').getAll(); all.onsuccess = () => resolve(all.result.find(record => record.status === 'prepared').id) } }))
    // Changing the file after preparation must not change the image in a retry.
    await writeFile(join(project, 'plan.png'), Buffer.concat([Buffer.from(originalImage.data, 'base64'), Buffer.from('updated-preview')]))
    await page.reload(); await comparison(page).waitFor(); await comparison(page).getByRole('button', { name: '重试追加', exact: true }).waitFor()
    await comparison(page).getByRole('button', { name: '重试追加', exact: true }).click()
    await comparison(page).getByRole('button', { name: '已加入草稿', exact: true }).waitFor()
    assert.equal(await documents(page).count(), 1)
    assert.equal(await page.locator('.composer-images img').count(), 1)
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await until(() => sent().length === countBefore + 2, 'selection sent once')
    const payload = sent().at(-1).body
    const document = payload.documents.find(document => document.name === `plan-selection-${pendingId}.md`)
    assert.ok(document); assert.ok(document.content.includes('"planId":"dense"'))
    assert.ok(document.content.includes('"version":"1"')); assert.ok(document.content.includes('"messageId":"alpha-reply"'))
    assert.ok(document.content.includes(createHash('sha256').update('image/png:' + originalImage.data).digest('hex')))
    assert.equal(payload.images[0].data, originalImage.data)
    await writeFile(join(project, 'plan.png'), Buffer.from(originalImage.data, 'base64'))
    await page.reload(); await page.locator('.plan-selection-card').waitFor()
    await page.locator('.plan-selection-card summary').click()
    assert.ok((await page.locator('.plan-selection-card').innerText()).includes('narrow the sidebar'))
    results.push('Lost local receipt → refresh → same-ID retry appends one image/document even after the file changes; explicit send/history retain exact plan/version/source/image snapshot')
    await context.close()
  }
  await updateThreads(originalThreads)
  if (run('target')) {
    const { page, context } = await pageFor()
    await input(page).fill('Alpha retained')
    await feedback(page).fill('Keep the original source')
    let release, held = false
    const barrier = new Promise(resolve => release = resolve)
    await page.route('**/api/v1/workbench/target', async route => { if (route.request().postDataJSON()?.threadId === 'annotation-alpha') { held = true; await barrier } await route.continue() })
    await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).click()
    await until(() => held, 'held original target validation')
    await page.getByRole('button').filter({ hasText: 'Beta history' }).first().click()
    await page.locator('article[data-message-id="beta-reply"]').waitFor()
    await input(page).fill('Beta untouched')
    release()
    await page.unrouteAll({ behavior: 'wait' })
    await until(async () => await input(page).inputValue() === 'Beta untouched', 'other draft retained')
    await page.getByRole('button').filter({ hasText: 'Alpha history' }).first().click()
    await documents(page).waitFor()
    assert.equal(await input(page).inputValue(), 'Alpha retained')
    await page.getByRole('button').filter({ hasText: 'Beta history' }).first().click()
    assert.equal(await documents(page).count(), 0)
    await until(async () => await input(page).inputValue() === 'Beta untouched', 'beta draft restored')
    results.push('Actual sidebar switch during held validation writes only to the inactive original conversation draft')
    await context.close()
  }
  if (run('deleted')) {
    const { page, context } = await pageFor()
    await input(page).fill('Protected draft')
    await feedback(page).fill('Do not drop this feedback')
    await updateThreads(originalThreads.filter(thread => thread.id !== 'annotation-alpha'))
    await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).click()
    await comparison(page).getByRole('button', { name: '重试追加', exact: true }).waitFor()
    assert.equal(await documents(page).count(), 0)
    assert.equal(await input(page).inputValue(), 'Protected draft')
    assert.equal(await feedback(page).inputValue(), 'Do not drop this feedback')
    await updateThreads(originalThreads)
    await comparison(page).getByRole('button', { name: '重试追加', exact: true }).click()
    await documents(page).waitFor(); assert.equal(await documents(page).count(), 1)
    results.push('Deleted original source rejects append without losing draft/feedback; restoring the source permits the original retry')
    await context.close()
  }
  if (run('quota')) {
    const { page, context } = await pageFor()
    await feedback(page).fill('🙂'.repeat(5_001))
    assert.equal(await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).isDisabled(), true)
    await feedback(page).fill('🙂'.repeat(5_000))
    assert.equal(await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).isDisabled(), false)
    await feedback(page).fill('Quota protection')
    await page.evaluate(() => { const add = IDBObjectStore.prototype.add; IDBObjectStore.prototype.add = function(value, ...args) { if (this.name === 'commands' && !window.quotaFailed) { window.quotaFailed = true; throw new DOMException('Injected storage quota', 'QuotaExceededError') } return add.call(this, value, ...args) } })
    await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).click()
    await comparison(page).getByRole('alert').filter({ hasText: 'Injected storage quota' }).waitFor()
    assert.equal(await documents(page).count(), 0)
    const count = await page.evaluate(() => new Promise(resolve => { const open = indexedDB.open('devwisp-plan-selections'); open.onsuccess = () => { const request = open.result.transaction('records').objectStore('records').count(); request.onsuccess = () => resolve(request.result) } }))
    assert.equal(count, 0)
    assert.equal(await feedback(page).inputValue(), 'Quota protection')
    await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).click(); await documents(page).waitFor()
    results.push('5,000 Unicode boundary and actual IndexedDB quota failure keep feedback intact and roll back the entire prepared snapshot')
    await context.close()
  }
  if (run('image')) {
    const { page, context } = await pageFor()
    let failImage = true
    await page.route('**/api/v1/codex/workspace/image?*', route => failImage ? route.fulfill({ status: 503, json: { detail: 'Preview temporarily unavailable' } }) : route.continue())
    await page.reload(); await comparison(page).waitFor()
    await choose(page, 'dense'); await tile(page, 'dense').getByRole('button', { name: '重新加载', exact: true }).waitFor()
    assert.equal(await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).isDisabled(), true)
    failImage = false
    await tile(page, 'dense').getByRole('button', { name: '重新加载', exact: true }).click()
    await tile(page, 'dense').locator('[data-preview-state="ready"]').waitFor()
    await page.evaluate(() => { const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function(value, ...args) { if (this.name === 'records' && value.status === 'applied' && !window.receiptFailed) { window.receiptFailed = true; throw new DOMException('Lost receipt', 'QuotaExceededError') } return put.call(this, value, ...args) } })
    await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).click()
    await comparison(page).getByRole('button', { name: '重试追加', exact: true }).waitFor()
    await page.getByRole('button', { name: '移除图片 plan-dense.png', exact: true }).click()
    await page.reload(); await comparison(page).getByRole('button', { name: '重试追加', exact: true }).waitFor()
    await comparison(page).getByRole('button', { name: '重试追加', exact: true }).click()
    await comparison(page).getByRole('button', { name: '已加入草稿', exact: true }).waitFor()
    assert.equal(await documents(page).count(), 1); assert.equal(await page.locator('.composer-images img').count(), 0)
    results.push('Authenticated image failure/reload preserves choice; same-ID receipt retry respects deliberate image removal and does not resurrect attachments')
    await context.close()
  }
  if (run('version')) {
    const { page, context } = await pageFor()
    await choose(page, 'missing'); await feedback(page).fill('Keep the first version')
    await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).click(); await documents(page).waitFor()
    const revised = structuredClone(originalThreads), version2 = { ...set, version: '2' }
    revised[0].turns[0].items[1].text = reply(version2).replaceAll('```', '~~~~')
    await updateThreads(revised); await page.reload(); await page.locator('[data-plan-version="2"]').waitFor()
    await until(() => feedback(page).isEnabled(), 'new version ready')
    assert.equal(await feedback(page).inputValue(), '')
    assert.equal(await tile(page, 'calm').getByRole('button', { name: '已选择', exact: true }).count(), 1)
    assert.equal(await comparison(page).locator('.plan-comparison__history').count(), 0)
    assert.equal((await page.locator('article[data-message-id="alpha-reply"] .chat-message__content').innerText()).includes('"schema":1'), false)
    assert.equal(await documents(page).count(), 1)
    const reusedVersion = structuredClone(set); reusedVersion.plans[0].preview.content += '<p>Revised content</p>'
    revised[0].turns[0].items[1].text = reply(reusedVersion)
    await updateThreads(revised); await page.reload(); await until(() => feedback(page).isEnabled(), 'reused public version ready')
    assert.equal(await feedback(page).inputValue(), '')
    assert.equal(await comparison(page).locator('.plan-comparison__history').count(), 0)
    await updateThreads(originalThreads); await page.reload(); await comparison(page).locator('.plan-comparison__history summary').waitFor()
    await until(async () => await feedback(page).inputValue() === 'Keep the first version', 'original version choice restored')
    assert.equal(await tile(page, 'missing').getByRole('button', { name: '已选择', exact: true }).count(), 1)
    results.push('Public version or actual content changes start independent choices/history; original revision restores its choice and retains its existing draft attachment')
    await context.close()
  }
  if (run('stream')) {
    const initial = structuredClone(originalThreads)
    initial[0].turns[0].items[1].text = 'Preparing proposals.'
    await updateThreads(initial)
    const { page, context, emit } = await pageFor({ expectPlans: false })
    const params = { threadId: 'annotation-alpha', turnId: 'live-plan-turn' }
    const fullText = '```devwisp-plans\n' + JSON.stringify(set) + '\n```', partialText = fullText.slice(0, -24)
    emit({ type: 'notification', method: 'turn/started', params: { ...params, turn: { id: params.turnId, status: 'inProgress', startedAt: new Date().toISOString() } } })
    emit({ type: 'notification', method: 'item/started', params: { ...params, item: { id: 'live-plan-reply', type: 'agentMessage', text: '' } } })
    emit({ type: 'notification', method: 'item/agentMessage/delta', params: { ...params, itemId: 'live-plan-reply', delta: partialText } })
    await until(async () => (await page.locator('.chat-message--assistant').last().innerText()).includes('"schema":1'), 'incomplete stream source visible')
    assert.equal(await comparison(page).count(), 0)
    emit({ type: 'notification', method: 'item/agentMessage/delta', params: { ...params, itemId: 'live-plan-reply', delta: fullText.slice(partialText.length) } })
    emit({ type: 'notification', method: 'item/completed', params: { ...params, item: { id: 'live-plan-reply', type: 'agentMessage', text: fullText } } })
    await comparison(page).waitFor()
    assert.equal(await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).isDisabled(), true)
    initial[0].turns.push({ id: params.turnId, status: 'completed', items: [{ id: 'live-plan-reply', type: 'agentMessage', text: fullText }] })
    await updateThreads(initial)
    emit({ type: 'notification', method: 'turn/completed', params: { ...params, turn: { id: params.turnId, status: 'completed' } } })
    await until(async () => await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).isEnabled(), 'complete source enables selection')
    const invalid = structuredClone(originalThreads)
    invalid[0].turns[0].items[1].text = reply({ ...set, schema: 2 })
    await updateThreads(invalid); await page.reload(); await page.locator('article[data-message-id="alpha-reply"] code').waitFor()
    assert.equal(await comparison(page).count(), 0)
    assert.ok((await page.locator('article[data-message-id="alpha-reply"] code').innerText()).includes('"schema":2'))
    await updateThreads(originalThreads)
    results.push('Real App/WS: incomplete stream stays source code, completed source becomes one card, actions wait for turn completion, and unknown schemas retain readable source')
    await context.close()
  }
  if (run('translation')) {
    const { page, context } = await pageFor({ translation: true })
    await page.locator('.assistant-translation').first().scrollIntoViewIfNeeded()
    await page.locator('.assistant-translation__heading').filter({ hasText: '中文译文' }).first().waitFor()
    assert.equal(await comparison(page).count(), 1)
    await feedback(page).fill('译文界面选择原版本')
    await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).click(); await documents(page).waitFor()
    results.push('Actual assistant translation keeps one original-source proposal set and selects its exact version')
    await context.close()
  }
  if (run('mobile')) {
    const { page, context } = await pageFor({ width: 390, lan: true })
    assert.equal(await page.evaluate(() => isSecureContext), false)
    assert.equal(await comparison(page).locator('.plan-tile:visible').count(), 1)
    for (const id of ['dense', 'missing', 'calm']) { await choose(page, id); assert.equal(await tile(page, id).isVisible(), true) }
    await feedback(page).fill('Phone feedback')
    await choose(page, 'dense'); await page.reload(); await comparison(page).waitFor()
    await until(async () => await feedback(page).inputValue() === 'Phone feedback', 'phone draft restored')
    assert.equal(await tile(page, 'dense').isVisible(), true)
    await choose(page, 'calm')
    for (const theme of ['light', 'dark', 'warm', 'retro', 'pixel', 'custom', 'chinese-retro']) {
      await page.evaluate(theme => localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme })), theme)
      await page.reload(); await comparison(page).waitFor(); await until(async () => await feedback(page).inputValue() === 'Phone feedback', 'theme retains selection draft')
      assert.equal(await comparison(page).evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, theme + ' card overflow')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, theme + ' page overflow')
    }
    if (report) { await mkdir(report, { recursive: true }); await comparison(page).screenshot({ path: join(report, 'plans-mobile.png') }) }
    const add = comparison(page).getByRole('button', { name: '添加到输入框', exact: true })
    await add.focus(); await add.press('Enter'); await documents(page).waitFor()
    results.push('390px insecure HTTP: switch all previews, 7 themes without overflow, persistent feedback and keyboard activation')
    await context.close()
  }
  if (run('english')) {
    const { page, context } = await pageFor({ english: true })
    await comparison(page).getByRole('button', { name: 'Add to composer', exact: true }).waitFor()
    assert.equal(await page.getByRole('heading', { name: '工作台方案', exact: true }).count(), 1)
    if (report) {
      await page.setViewportSize({ width: 1440, height: 1500 }); await comparison(page).scrollIntoViewIfNeeded()
      await tile(page, 'calm').locator('[data-preview-state="ready"]').waitFor(); await tile(page, 'dense').locator('[data-preview-state="ready"]').waitFor()
      await mkdir(report, { recursive: true }); await comparison(page).screenshot({ path: join(report, 'plans-desktop.png') })
    }
    results.push('English controls retain original proposal content; desktop visual evidence captured')
    await context.close()
  }
  if (run('quote')) {
    const { page, context } = await pageFor()
    const user = page.locator('article[data-message-id="alpha-original"]')
    await user.getByRole('button', { name: '引用到输入框', exact: true }).click()
    await page.locator('.composer-quotes .message-quote-card').waitFor()
    await until(async () => await page.locator('.composer-images img').count() === 1, 'quoted original image in draft')
    await input(page).fill('Compare this with the quoted message')
    await feedback(page).fill('Use this design')
    await comparison(page).getByRole('button', { name: '添加到输入框', exact: true }).click(); await documents(page).waitFor()
    assert.equal(await page.locator('.composer-quotes .message-quote-card').count(), 1)
    const before = sent().length
    await page.getByRole('button', { name: '发送消息', exact: true }).click(); await until(() => sent().length === before + 1, 'one combined quote/plan send')
    const payload = sent().at(-1).body
    assert.equal(payload.text, 'Compare this with the quoted message')
    assert.equal(payload.documents.filter(document => document.name.startsWith('plan-selection-')).length, 1)
    assert.equal(payload.documents.filter(document => document.name.startsWith('message-quote-')).length, 1)
    assert.equal(payload.images[0].data, originalImage.data)
    await page.reload(); await page.locator('.plan-selection-card').waitFor(); await page.locator('.chat-message .message-quote-card').waitFor()
    assert.equal(await page.locator('.plan-selection-card').count(), 1)
    assert.equal(await page.locator('.chat-message .message-quote-card').count(), 1)
    results.push('Actual production App: a quoted user image and a plan selection coexist, send once with separate documents, and restore distinct history cards')
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: results, pageErrors: errors }, null, 2))
} catch (error) {
  if (activePage && !activePage.isClosed()) console.error({ body: (await activePage.locator('body').innerText()).slice(-6_000), pageErrors: errors })
  throw error
} finally {
  await browser?.close(); await vite?.close(); await api?.close()
  if (service?.exitCode === null) { service.kill('SIGTERM'); await until(() => service.exitCode !== null || service.signalCode !== null, 'fixture exit').catch(() => service.kill('SIGKILL')) }
  await rm(temp, { recursive: true, force: true })
}
