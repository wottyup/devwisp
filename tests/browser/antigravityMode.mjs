import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-antigravity-browser-'))
const nativeModel = { id: 'gemini-test', model: 'gemini-test', displayName: 'Native Gemini', supportedReasoningEfforts: [{ reasoningEffort: 'high', description: 'High' }], inputModalities: ['text', 'image'] }
const status = { installed: true, available: true, authenticated: false, version: '1.5.16', models: [], loginCommand: 'agy acp --login', error: 'Antigravity 尚未登录' }
const errors = []
let browser, server
try {
  await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
  await cp(new URL('./groupParityApp.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.setDefaultTimeout(15000)
    page.on('pageerror', (error) => { errors.push(error.message); console.log('Page error:', error.stack) })
    let loggedIn = false, cpuError = false, failQuota = false, refreshed = false
    const quotaRequests = []
    const quotaData = () => ({ status: failQuota ? "error" : "ok", source: "official-api", plan: "Google AI Pro", updatedAt: 1795516800000, checkedAt: Date.now(), stale: failQuota, error: failQuota ? "额度查询超时，请稍后重试。" : null, groups: [{ id: "gemini", name: "Gemini Models", buckets: [{ id: "gemini-weekly", name: "Weekly", window: "weekly", remainingPercent: refreshed ? 20 : 75, usedPercent: refreshed ? 80 : 25, resetAt: "2026-12-01T08:05:57Z" }, { id: "gemini-5h", name: "5 hours", window: "5h", remainingPercent: 0, usedPercent: 100, resetAt: null }, { id: "new-group-window", name: "Future bucket", window: "future", remainingPercent: null, usedPercent: null, resetAt: null }] }] })
    const inputs = [], created = []
    const fileRequests = []
    const sockets = new Set(), decisions = [], questionAnswers = []
    let pendingPermissions = [], pendingQuestions = []
    let usageRevision = 0
    let usageTotals = { turns: 0, reportedTurns: 0, missingTurns: 0, partialTurns: 0, activeTurns: 0,
      inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, reasoningTokens: null, totalTokens: null }
    const threadId = 'antigravity:00000000-0000-0000-0000-000000000001'
    const history = { id: threadId, engine: 'antigravity', cwd: '/qa', status: { type: 'idle' }, turns: [] }
    const broadcast = (event) => { for (const socket of sockets) socket.send(JSON.stringify(event)) }
    await page.addInitScript(() => { window.qaTasks = []; localStorage.setItem('devwisp.settings-active-section.v1', 'antigravity-config') })
    await page.routeWebSocket('**', (socket) => {
      socket.onMessage((message) => {
        const data = JSON.parse(String(message))
        if (data.type === 'terminal.connect') socket.send(JSON.stringify({ type: 'ready', shell: '/bin/bash', cwd: '/qa', persistent: false, handoffAvailable: false }))
        if (data.type === 'input') inputs.push(data.data)
        if (data.type === 'codex.client.hello') {
          sockets.add(socket)
          socket.onClose(() => sockets.delete(socket))
          socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
        }
      })
    })
    await page.route('**/api/**', async (route) => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      let response = {}
      if (path === '/api/v1/questions') response = { requests: pendingQuestions }
      else if (path.startsWith('/api/v1/questions/') && request.method() === 'POST') {
        const payload = request.postDataJSON(); questionAnswers.push(payload)
        const question = pendingQuestions[0]; pendingQuestions = []
        response = { answered: true }
        broadcast({ type: 'agent/question/resolved', params: { threadId, questionId: question.questionId } })
        if (!payload.cancelled) broadcast({ type: 'notification', method: 'item/started', params: { threadId, turnId: 'turn-shared', item: {
          id: 'user-question-' + question.questionId, type: 'userMessage', content: [{ type: 'text', text: 'Test answer: Green, check and build' }] } } })
      } else if (path.includes('/permission/') && request.method() === 'POST') {
        decisions.push(request.postDataJSON()); pendingPermissions = []; response = { decided: true }
      } else if (path.endsWith('/permissions')) response = { requests: pendingPermissions }
      else if (path.includes('/antigravity/quota')) { quotaRequests.push({ path, method: request.method() }); response = quotaData() }
      else if (path.includes('/antigravity/')) response = cpuError ? { ...status, available: false, error: '当前虚拟 CPU 缺少 pclmul 指令' }
        : { ...status, authenticated: loggedIn, models: loggedIn ? [nativeModel] : [], error: loggedIn ? null : status.error }
      else if (path.endsWith('/threads') && request.method() === 'POST') {
        const payload = request.postDataJSON(); created.push(payload)
        response = { id: 'antigravity:00000000-0000-0000-0000-000000000001', engine: payload.engine, cwd: '/qa', status: { type: 'idle' } }
      } else if (path.endsWith('/threads')) response = created.length ? [history] : []
      else if (path.endsWith('/models')) response = []
      else if (path.endsWith('/translated-inputs')) response = { messages: [] }
      else if (path.includes('/queue/')) response = { queue: [] }
      else if (/\/threads\/antigravity:/.test(path)) response = history
      else if (path.endsWith('/claude/status')) response = { available: true }
      else if (path.endsWith('/deepseek/status')) response = { available: true, hasApiKey: true, model: 'deepseek-test', models: [{ model: 'deepseek-test' }] }
      else if (path.endsWith('/codex/status')) response = { available: true, connected: true, workspace: '/qa' }
      else if (path.endsWith('/mcp/approvals')) response = { approvals: [] }
      else if (path.endsWith('/translation/config')) response = { providers: {} }
      else if (path.endsWith('/pins')) response = { thread_ids: [] }
      else if (path.endsWith('/workspace/tree')) response = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/workspace/file')) {
        fileRequests.push(Object.fromEntries(new URL(request.url()).searchParams))
        response = { path: 'sample.txt', content: 'new\n', size: 4, revision: 'file-v2' }
      }
      else if (path.endsWith('/usage/local')) response = { enabledAt: 1, revision: usageRevision,
        threadId: new URL(request.url()).searchParams.get('thread_id'), totals: usageTotals,
        turns: [], engines: usageTotals.turns ? [{ ...usageTotals, engine: 'antigravity' }] : [],
        models: usageTotals.turns ? [{ ...usageTotals, model: nativeModel.model }] : [], daily: [], modelOptions: [nativeModel.model] }
      return route.fulfill({ json: response })
    })
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    await page.getByRole('group', { name: '聊天模式', exact: true }).waitFor()
    assert.equal(await page.getByRole('group', { name: '聊天模式', exact: true }).getByRole('button').count(), 4)
    if (width < 768) await page.getByRole('button', { name: '打开对话列表', exact: true }).click()
    await page.getByRole('link', { name: '设置', exact: true }).click()
    await page.locator('.theme-settings-panel__nav').getByRole('button', { name: 'Antigravity', exact: true }).click()
    const settings = page.locator('#settings-section-antigravity-config')
    await settings.getByText('尚未登录', { exact: true }).waitFor()
    await settings.getByRole('button', { name: '打开登录终端', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.terminal-dialog') !== null)
    await page.waitForTimeout(300)
    assert.deepEqual(inputs, ['agy acp --login\r'])
    await page.getByRole('dialog', { name: '本机终端', exact: true }).getByRole('button', { name: '关闭本机终端', exact: true }).click()
    await settings.getByRole('button', { name: '显示登录终端', exact: true }).click()
    await page.waitForTimeout(200)
    assert.deepEqual(inputs, ['agy acp --login\r'], 'showing the live terminal must not send another login command')
    await page.getByRole('dialog', { name: '本机终端', exact: true }).getByRole('button', { name: '关闭本机终端', exact: true }).click()
    loggedIn = true
    await settings.getByRole('button', { name: '检查连接', exact: true }).click()
    await settings.getByText('已登录', { exact: true }).waitFor()
    assert.match(await settings.innerText(), /Native Gemini/)
    assert.equal(quotaRequests.length, 0, 'login checks do not query quota')
    await settings.getByRole('button', { name: '查看额度', exact: true }).click()
    const quota = settings.getByRole('region', { name: '账户额度', exact: true })
    await quota.getByText('剩余 75%', { exact: true }).waitFor()
    assert.equal(await quota.getByText('剩余 0%', { exact: true }).count(), 1)
    assert.equal(await quota.getByText('剩余 —', { exact: true }).count(), 1)
    assert.equal(await quota.getByRole('progressbar').count(), 2)
    assert.match(await quota.innerText(), /Google AI Pro/)
    assert.match(await quota.innerText(), /重置时间未提供/)
    assert(await quota.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), 'quota does not overflow at this viewport')
    refreshed = true
    await quota.getByRole('button', { name: '刷新额度', exact: true }).click()
    await quota.getByText('剩余 20%', { exact: true }).waitFor()
    assert.equal(quotaRequests.at(-1).method, 'POST')
    if (process.env.DEVWISP_QA_OUTPUT) {
      await mkdir(process.env.DEVWISP_QA_OUTPUT, { recursive: true })
      await quota.scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(process.env.DEVWISP_QA_OUTPUT, `quota-${width}.png`) })
    }
    failQuota = true
    await quota.getByRole('button', { name: '刷新额度', exact: true }).click()
    await quota.getByRole('alert').waitFor()
    await quota.getByText('当前显示上次成功查询的额度，尚未刷新。', { exact: true }).waitFor()
    assert.equal(await quota.getByText('剩余 20%', { exact: true }).count(), 1)
    await settings.getByRole('button', { name: '收起额度', exact: true }).click()
    assert.equal(await settings.getByRole('region', { name: '账户额度', exact: true }).count(), 0)
    await page.getByRole('button', { name: '返回对话', exact: true }).click()
    await page.getByRole('button', { name: '切换到 Antigravity 聊天', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.remote-chat--antigravity') !== null)
    assert.equal(created.at(-1)?.engine, 'antigravity')
    if (width < 768) await page.getByRole('button', { name: '打开对话设置', exact: true }).click()
    await page.getByRole('button', { name: /^模型，当前值：/ }).click()
    await page.getByRole('listbox', { name: '模型', exact: true }).getByText('Native Gemini', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    history.status.type = 'active'
    history.turns = [{ id: 'turn-shared', status: 'inProgress', items: [], startedAt: new Date().toISOString() }]
    const notify = (method, params) => broadcast({ type: 'notification', method, params: { threadId, turnId: 'turn-shared', ...params } })
    notify('turn/started', { turn: history.turns[0] })
    notify('item/reasoning/textDelta', { itemId: 'thinking', delta: 'Inspecting workspace' })
    const activity = page.locator('.remote-chat--antigravity .running-indicator__activity')
    await activity.getByText(/正在思考/).waitFor()
    const command = { id: 'command', type: 'commandExecution', command: 'echo integration', nativeKind: 'execute', status: 'inProgress' }
    notify('item/started', { item: command })
    await activity.getByText(/正在运行/).waitFor()
    notify('item/completed', { item: { ...command, status: 'completed' } })
    notify('item/started', { item: { id: 'edit', type: 'mcpToolCall', server: 'antigravity', tool: 'Editing sample.txt', nativeKind: 'edit', status: 'inProgress' } })
    await activity.getByText(/正在修改文件/).waitFor()
    const fileChange = { id: 'workspace-change-turn-shared', type: 'fileChange', status: 'inProgress',
      changes: [{ path: 'sample.txt', kind: 'update', diff: '--- a/sample.txt\n+++ b/sample.txt\n@@ -1 +1 @@\n-old\n+new\n' }] }
    history.turns[0].items.push(fileChange)
    notify('item/fileChange/patchUpdated', { itemId: fileChange.id, changes: fileChange.changes })
    notify('item/completed', { item: { id: 'edit', type: 'mcpToolCall', server: 'antigravity', tool: 'Editing sample.txt', nativeKind: 'edit', status: 'completed' } })
    await page.locator('.composer-file-change-summary').getByText(/1.*个文件已更改/).waitFor()
    pendingPermissions = [{ threadId, permissionId: 'permission-shared', toolName: 'execute', command: 'echo integration', filePath: '', cwd: '/qa', reason: 'Run test command' }]
    broadcast({ type: 'claude/permission/request', params: pendingPermissions[0] })
    const requests = page.getByRole('dialog', { name: '审批与提问', exact: true })
    await requests.getByText('Antigravity 需要你的批准', { exact: true }).waitFor()
    assert.equal(await requests.getByText('Claude 需要你的批准', { exact: true }).count(), 0)
    await requests.getByRole('button', { name: '允许', exact: true }).click()
    await requests.waitFor({ state: 'hidden' })
    assert.deepEqual(decisions.at(-1), { allow: true })
    pendingQuestions = [{ threadId, turnId: 'turn-shared', questionId: 'question-shared', questions: [
      { id: '0', question: 'Pick a test color', options: [{ label: 'Green' }, { label: 'Blue' }] },
      { id: '1', question: 'Pick checks', multiSelect: true, options: [{ label: 'Check' }, { label: 'Build' }] },
    ] }]
    broadcast({ type: 'agent/question/request', params: pendingQuestions[0] })
    const questionForm = page.locator('.remote-chat--antigravity .message-stream').getByRole('form', { name: 'Antigravity 提问与计划审核', exact: true })
    await questionForm.waitFor()
    assert.equal(await requests.isVisible(), false, 'native questions stay inline instead of opening the approvals modal')
    await questionForm.getByText('Green', { exact: true }).click()
    await questionForm.getByText('Check', { exact: true }).click()
    await questionForm.getByText('Build', { exact: true }).click()
    await questionForm.getByText('其他答案（没有合适选项时填写）', { exact: true }).nth(1).click()
    await questionForm.locator('textarea').fill('Also inspect output')
    if (process.env.DEVWISP_QA_OUTPUT) await page.screenshot({ path: join(process.env.DEVWISP_QA_OUTPUT, `shared-questions-${width}.png`) })
    assert(await questionForm.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), 'inline question stays within viewport')
    await questionForm.getByRole('button', { name: '发送并继续', exact: true }).click()
    await questionForm.waitFor({ state: 'hidden' })
    assert.deepEqual(questionAnswers.at(-1), { answers: [{ id: '0', selected: ['Green'] }, { id: '1', selected: ['Check', 'Build'], custom: 'Also inspect output' }] })
    await page.getByText('Test answer: Green, check and build', { exact: true }).waitFor()
    pendingQuestions = [{ threadId, turnId: 'turn-shared', questionId: 'question-recover', questions: [{ id: '0', question: 'Recovered free text question' }] }]
    await page.reload()
    await questionForm.getByText('Recovered free text question', { exact: true }).waitFor()
    assert.equal(await requests.isVisible(), false, 'recovered questions also stay inline')
    await questionForm.getByRole('button', { name: '取消', exact: true }).click()
    await questionForm.waitFor({ state: 'hidden' })
    assert.deepEqual(questionAnswers.at(-1), { cancelled: true })
    await page.locator('.composer-file-change-summary').getByText(/1.*个文件已更改/).waitFor()
    const answer = { id: 'assistant-turn-shared', type: 'agentMessage', status: 'completed', text: 'Updated the sample file.' }
    fileChange.status = 'completed'
    history.turns[0].items.push(answer)
    notify('item/completed', { item: fileChange })
    notify('item/completed', { item: answer })
    history.status.type = 'idle'; history.turns[0].status = 'completed'
    notify('turn/completed', { turn: history.turns[0] })
    const footer = page.locator('.message-stream__content > .file-change-card')
    await footer.getByText('本次已编辑 1 个文件', { exact: true }).waitFor()
    assert.equal(await footer.count(), 1, 'one completed footer, without duplicate native/scan counts')
    assert(await footer.evaluate((element) => !!element.previousElementSibling?.textContent?.includes('Updated the sample file.')),
      'the file card follows the assistant reply')
    await footer.getByRole('button', { name: '审核', exact: true }).click()
    assert.match(await footer.locator('pre').innerText(), /-old[\s\S]*\+new/)
    assert(await footer.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), 'file card fits the viewport')
    await footer.getByRole('button', { name: '预览文件 sample.txt', exact: true }).filter({ visible: true }).click()
    const preview = page.getByRole('dialog', { name: '工作区文件预览', exact: true })
    await preview.waitFor()
    await preview.getByText('差异预览', { exact: true }).waitFor()
    assert.deepEqual(fileRequests.at(-1), { cwd: '/qa', path: 'sample.txt' })
    await preview.getByRole('button', { name: '关闭工作区文件预览', exact: true }).click()
    await page.reload()
    await footer.getByText('本次已编辑 1 个文件', { exact: true }).waitFor()
    assert.equal(await footer.count(), 1, 'completed file card survives a page reload')
    if (process.env.DEVWISP_QA_OUTPUT) await page.screenshot({ path: join(process.env.DEVWISP_QA_OUTPUT, `file-footer-${width}.png`) })
    // A final empty snapshot must clear live edits that were subsequently reverted.
    const emptyTurn = { id: 'turn-reverted', status: 'inProgress', items: [], startedAt: new Date().toISOString() }
    history.turns.push(emptyTurn); history.status.type = 'active'
    broadcast({ type: 'notification', method: 'turn/started', params: { threadId, turn: emptyTurn } })
    const reverted = { ...fileChange, id: 'workspace-change-turn-reverted', status: 'inProgress' }
    broadcast({ type: 'notification', method: 'item/fileChange/patchUpdated', params: { threadId, turnId: emptyTurn.id,
      itemId: reverted.id, changes: reverted.changes } })
    await page.locator('.composer-file-change-summary').getByText(/1.*个文件已更改/).waitFor()
    const revertedAnswer = { ...answer, id: 'assistant-reverted', text: 'No net file changes.' }
    emptyTurn.items.push({ ...reverted, status: 'completed', changes: [] }, revertedAnswer)
    for (const item of emptyTurn.items) broadcast({ type: 'notification', method: 'item/completed', params: { threadId, turnId: emptyTurn.id, item } })
    emptyTurn.status = 'completed'; history.status.type = 'idle'
    broadcast({ type: 'notification', method: 'turn/completed', params: { threadId, turn: emptyTurn } })
    await page.getByText('No net file changes.', { exact: true }).waitFor()
    assert.equal(await footer.count(), 1, 'the final empty event clears reverted edits before reloading')
    await page.reload()
    await page.getByText('No net file changes.', { exact: true }).waitFor()
    assert.equal(await footer.count(), 1, 'reverted edits do not add a zero-file or stale file card')
    usageTotals = { turns: 1, reportedTurns: 1, missingTurns: 0, partialTurns: 0, activeTurns: 0,
      inputTokens: 1000, outputTokens: 150, cacheReadTokens: 800, cacheWriteTokens: 75, reasoningTokens: 70, totalTokens: 1150 }
    usageRevision += 1
    broadcast({ type: 'notification', method: 'usage/local/updated', params: { engine: 'antigravity', threadId, revision: usageRevision, totals: usageTotals } })
    const chatUsage = page.getByRole('button', { name: '当前对话 Token 用量：1,150', exact: true })
    await chatUsage.waitFor()
    if (width >= 768) {
      await page.getByRole('button', { name: '今日全部对话 Token 用量：1,150', exact: true }).waitFor()
      await page.getByRole('button', { name: '全部对话 Token 总用量：1,150', exact: true }).waitFor()
    } else assert.equal(await page.locator('.composer-token-usage__aggregate').isVisible(), false,
      'mobile keeps aggregate token counters hidden')
    await chatUsage.click()
    await page.locator('.composer-usage-details--open').getByText(nativeModel.model, { exact: true }).waitFor()
    if (process.env.DEVWISP_QA_OUTPUT) await page.screenshot({ path: join(process.env.DEVWISP_QA_OUTPUT, `token-usage-${width}.png`) })
    await page.keyboard.press('Escape')
    if (width < 768) await page.getByRole('button', { name: '打开对话列表', exact: true }).click()
    await page.getByRole('link', { name: '设置', exact: true }).click()
    cpuError = true
    await settings.getByRole('button', { name: '检查连接', exact: true }).click()
    await settings.getByText('无法启动', { exact: true }).waitFor()
    assert.equal(await settings.getByRole('button', { name: '打开登录终端', exact: true }).isDisabled(), true)
    console.log(`Antigravity mode and login UI passed at ${width}px`)
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
