import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-group-approval-browser-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const scenarios = [], errors = []
const at = '2026-11-24T09:00:00Z'
const group = { id: 'alpha', kind: 'group', title: '审批测试群', status: 'paused', goal: '', cwd: '/qa',
  phase: '', round: 1, maxRounds: 1, createdAt: at, updatedAt: at, run: null,
  members: {
    c: { name: 'Codex 1', engine: 'codex', threadId: 'native-member' },
    a: { name: 'Claude 2', engine: 'claude-code', threadId: 'claude:member' },
    d: { name: 'DeepSeek 3', engine: 'deepseek-harness', threadId: 'deepseek:member' },
  }, activeMemberThreads: {}, events: [{ id: 1, role: 'human', text: '继续已授权的工作', createdAt: at }] }
const command = (id, method = 'item/commandExecution/requestApproval') => ({ type: 'server_request', request_id: id,
  method, params: { threadId: 'native-member', command: 'echo simulated-' + id, cwd: '/qa' } })
let browser, server
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await cp(new URL('./groupParityApp.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { include: ['react', 'react-dom/client', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => errors.push(error.stack || error.message))
    const sockets = new Set(), responses = [], permissions = [], writes = []
    let handshakes = 0, failPermission = false
    await page.addInitScript(({ task, disableLocks }) => {
      window.qaTasks = [task]
      if (disableLocks) Object.defineProperty(navigator, 'locks', { value: undefined })
      if (!localStorage.getItem('qa:initialized')) {
        localStorage.setItem('devwisp-approval-types-v1', JSON.stringify([
          { id: 'codex:command', createdAt: '2026-11-24' },
          { id: 'claude-code:tool:Read', createdAt: '2026-11-24' },
          { id: 'deepseek-harness:tool:Read', createdAt: '2026-11-24' },
        ]))
        localStorage.setItem('qa:initialized', 'yes')
      }
      window.qaModalCalls = 0
      window.qaInlineCards = 0
      const show = HTMLDialogElement.prototype.showModal
      HTMLDialogElement.prototype.showModal = function () { window.qaModalCalls++; return show.call(this) }
      const observer = new MutationObserver((records) => {
        for (const record of records) for (const node of record.addedNodes) {
          if (node instanceof Element && (node.matches('.collaboration-feed .approval-card')
            || node.querySelector('.collaboration-feed .approval-card')
            || node.matches('.collaboration-event') && node.querySelector('.approval-card'))) window.qaInlineCards++
        }
      })
      observer.observe(document, { childList: true, subtree: true })
    }, { task: group, disableLocks: width < 768 })
    const broadcast = (event) => { for (const socket of sockets) socket.send(JSON.stringify(event)) }
    await page.routeWebSocket('**/api/v1/codex/ws', (socket) => {
      sockets.add(socket)
      socket.onClose(() => sockets.delete(socket))
      socket.onMessage((raw) => {
        const message = JSON.parse(String(raw))
        if (message.type === 'codex.client.hello') {
          handshakes++
          socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
        } else if (message.type === 'approval.response') responses.push(message)
      })
    })
    await page.route('**/api/**', async (route) => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (request.method() !== 'GET') writes.push({ path, payload: request.postDataJSON() })
      let response = {}
      if (path.includes('/permission/')) {
        permissions.push({ path, payload: request.postDataJSON() })
        if (failPermission) return route.fulfill({ status: 403, json: { detail: 'Simulated permission delivery failure' } })
        response = { decided: true }
      } else if (path.endsWith('/threads') || path.endsWith('/models')) response = []
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) response = { requests: [] }
      else if (path.endsWith('/pins')) response = { thread_ids: [] }
      else if (path.includes('/collaboration/tasks/')) response = group
      else if (path.includes('/queue/')) response = { queue: [] }
      else if (path.endsWith('/codex/status')) response = { available: true, workspace: '/qa', connected: true, ready: true, approvalPolicy: 'on-request' }
      else if (path.endsWith('/workspace/tree')) response = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) response = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      else if (path.endsWith('/claude/status')) response = { available: true }
      return route.fulfill({ json: response })
    })
    const openGroup = async () => {
      const row = page.locator('.thread-row').filter({ hasText: group.title })
      await row.waitFor({ state: 'attached' })
      if (width < 768 && !await page.locator('.remote-sidebar').evaluate((element) => element.classList.contains('remote-sidebar--open'))) await page.getByRole('button', { name: '打开对话列表', exact: true }).click()
      await row.click()
      await page.getByRole('region', { name: group.title, exact: true }).waitFor()
      await page.locator('.collaboration-feed').waitFor()
    }
    const waitForCount = async (items, count) => {
      const deadline = Date.now() + 8000
      while (items.length < count && Date.now() < deadline) await page.waitForTimeout(20)
      assert.equal(items.length, count)
    }
    const assertNoFlash = async () => {
      await page.waitForTimeout(120)
      assert.equal(await page.evaluate(() => window.qaInlineCards), 0, 'Remembered approvals must never mount a group message card')
      assert.equal(await page.locator('.collaboration-feed .approval-card').count(), 0)
      assert.equal(await page.locator('.global-requests[open]').count(), 0)
    }
    const resolveRequest = (id) => broadcast({ type: 'server_request.resolved', request_id: id })
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    await openGroup()
    broadcast(command('remembered'))
    await waitForCount(responses, 1)
    await assertNoFlash()
    assert.equal(await page.evaluate(() => window.qaModalCalls), 0)
    assert.equal(sockets.size, 1, 'Opening group chat must not add an independent approval subscription')
    resolveRequest('remembered')
    scenarios.push(width + ': remembered group command stays absent from DOM and modal while acknowledgement is pending; one subscription and one response')
    if (process.env.DEVWISP_APPROVAL_REPRO) break

    broadcast(command(7, 'execCommandApproval'))
    broadcast(command('7'))
    await waitForCount(responses, 3)
    await assertNoFlash()
    assert.deepEqual(responses.slice(1).map((entry) => entry.request_id).sort(), [7, '7'])
    resolveRequest(7); resolveRequest('7')
    scenarios.push(width + ': continuous legacy and modern requests preserve numeric/string IDs without flashing or duplicate decisions')

    for (const threadId of ['claude:member', 'deepseek:member']) {
      const count = permissions.length
      broadcast({ type: 'claude/permission/request', params: { threadId, permissionId: 'read-' + threadId, toolName: 'Read', filePath: 'demo.ts', cwd: '/qa' } })
      await waitForCount(permissions, count + 1)
      await assertNoFlash()
    }
    assert.equal(await page.evaluate(() => window.qaModalCalls), 0)
    scenarios.push(width + ': remembered Claude and DeepSeek tools auto-respond silently through the unified queue')

    broadcast(command('manual-file', 'applyPatchApproval'))
    const dialog = page.locator('.global-requests[open]')
    await dialog.waitFor()
    assert.equal(await dialog.locator('.approval-card').count(), 1)
    assert.match(await dialog.innerText(), /审批测试群.*Codex 1/)
    assert.equal(await page.locator('.collaboration-feed .approval-card').count(), 0)
    broadcast(command('mixed-auto'))
    await waitForCount(responses, 4)
    assert.equal(await dialog.locator('.approval-card').count(), 1)
    resolveRequest('mixed-auto')
    await dialog.getByRole('button', { name: '该类型总是允许', exact: true }).click()
    await waitForCount(responses, 5)
    assert.equal(responses.at(-1).request_id, 'manual-file')
    resolveRequest('manual-file')
    await dialog.waitFor({ state: 'hidden' })
    broadcast(command('remembered-file', 'item/fileChange/requestApproval'))
    await waitForCount(responses, 6)
    await assertNoFlash()
    resolveRequest('remembered-file')
    scenarios.push(width + ': unapproved file operation is manual once; mixed auto requests do not open duplicate cards; clicking remember applies to later file operations')

    const beforeQuestion = responses.length
    broadcast({ ...command('question', 'item/tool/requestUserInput'), params: { threadId: 'native-member', questions: [
      { id: 'q', header: '确认需求', question: '选择需要保留的功能', options: [{ label: '保留', description: '保留现有功能' }] },
    ] } })
    await dialog.waitFor()
    await dialog.getByText('选择需要保留的功能', { exact: true }).waitFor()
    assert.equal(responses.length, beforeQuestion)
    resolveRequest('question')
    await dialog.waitFor({ state: 'hidden' })
    scenarios.push(width + ': genuine user questions stay manual even when command and file approvals are remembered')

    failPermission = true
    broadcast({ type: 'claude/permission/request', params: { threadId: 'claude:member', permissionId: 'failed-read', toolName: 'Read', cwd: '/qa' } })
    await dialog.waitFor()
    await dialog.getByText('自动批准未成功，请手动处理。', { exact: true }).waitFor()
    assert.equal(await page.locator('.collaboration-feed .approval-card').count(), 0)
    failPermission = false
    const beforeRetry = permissions.length
    await dialog.getByRole('button', { name: '允许', exact: true }).click()
    await waitForCount(permissions, beforeRetry + 1)
    await dialog.waitFor({ state: 'hidden' })
    scenarios.push(width + ': failed automatic permission decision returns to the one global dialog and can be retried manually')

    broadcast(command('timeout'))
    await waitForCount(responses, beforeQuestion + 1)
    await assertNoFlash()
    await dialog.getByText('自动批准未成功，请手动处理。', { exact: true }).waitFor({ timeout: 14000 })
    resolveRequest('timeout')
    await dialog.waitFor({ state: 'hidden' })
    scenarios.push(width + ': missing server acknowledgement restores manual handling after the existing timeout')

    await page.reload()
    await openGroup()
    const afterReload = responses.length
    broadcast(command('after-reload'))
    await waitForCount(responses, afterReload + 1)
    await assertNoFlash()
    assert.equal(await page.evaluate(() => window.qaModalCalls), 0)
    resolveRequest('after-reload')
    scenarios.push(width + ': saved grants survive a full refresh with no group or modal flash')

    const beforeReconnect = handshakes, oldSockets = [...sockets]
    sockets.clear()
    for (const socket of oldSockets) socket.close()
    const reconnectDeadline = Date.now() + 8000
    while (handshakes === beforeReconnect && Date.now() < reconnectDeadline) await page.waitForTimeout(20)
    assert(handshakes > beforeReconnect, 'Wait for a new authenticated connection before sending requests')
    assert.equal(sockets.size, 1)
    const afterReconnect = responses.length
    broadcast(command('after-reconnect'))
    await waitForCount(responses, afterReconnect + 1)
    await assertNoFlash()
    assert.equal(await page.evaluate(() => window.qaModalCalls), 0)
    resolveRequest('after-reconnect')
    scenarios.push(width + ': a reconnected subscription keeps remembered operations silent without spawning a group observer')

    await page.evaluate(() => {
      const key = 'devwisp-approval-types-v1'
      localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).filter((grant) => grant.id !== 'codex:command')))
      dispatchEvent(new Event('devwisp:approval-types-changed'))
    })
    const beforeRevoked = responses.length
    broadcast(command('revoked'))
    await dialog.waitFor()
    assert.equal(responses.length, beforeRevoked)
    assert.equal(await dialog.locator('.approval-card').count(), 1)
    assert.equal(await page.locator('.collaboration-feed .approval-card').count(), 0)
    resolveRequest('revoked')
    await dialog.waitFor({ state: 'hidden' })
    scenarios.push(width + ': revocation returns future requests to one manual dialog without duplicate group cards')
    assert(writes.every((write) => write.path.includes('/permission/')), 'No group control, model or queue requests may be sent by approval checks')
    assert.equal(await page.evaluate(() => window.qaInlineCards), 0)
    await page.screenshot({ path: join(reportDir, width + '-approvals.png') })
    await page.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(reportDir, 'browser-report.json'), JSON.stringify({ passed: true, scenarios, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, scenarios: scenarios.length, reportDir }))
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
