import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// Use the actual App entry: mounting GroupComposer alone misses caller wiring.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const bundle = await build({ root: repo, logLevel: 'error', build: { write: false } })
const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
const assets = new Map(output.map(item => ['/' + item.fileName, item.type === 'chunk' ? item.code : item.source]))
const types = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.html': 'text/html' }
const model = (id, levels) => ({ id, model: id, displayName: id, isDefault: id === 'qa-alpha',
  supportedReasoningEfforts: levels.map(reasoningEffort => ({ reasoningEffort })), defaultReasoningEffort: levels[0] })
const models = [model('qa-alpha', ['low', 'high']), model('qa-beta', ['low'])]
const errors = [], consoleErrors = [], checks = [], viewportFailures = []
let browser, activePage
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  for (const width of process.env.DEVWISP_QUEUE_ONLY ? [] : [1440, 1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 950 } })
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    await page.addInitScript(() => {
      localStorage.setItem('devwisp-token', 'qa-token')
      sessionStorage.setItem('devwisp.active-workgroup', 'qa-group')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      sessionStorage.setItem('devwisp.web-tools-draft-policies', JSON.stringify({
        '0:codex': { search: true, fetch: true },
      }))
      localStorage.setItem('devwisp.thread-composer-preferences', JSON.stringify({
        'qa-lead': { webTools: { search: true, fetch: false } },
        'qa-worker': { webTools: { search: false, fetch: true } },
      }))
    })
    let group = { id: 'qa-group', name: '集成验证群', revision: 1, leaderId: 'qa-lead', members: [
      { threadId: 'qa-lead', name: '负责人', engine: 'codex', cwd: '/qa', model: 'qa-alpha' },
      { threadId: 'qa-worker', name: 'Codex', engine: 'codex', cwd: '/qa', model: 'qa-alpha' },
      { threadId: 'qa-worker-2', name: 'Codex 2', engine: 'codex', cwd: '/qa', model: 'qa-alpha', effort: 'high' },
    ] }
    const rounds = [{ id: 'qa-blocked', groupId: group.id, mode: 'develop', text: '原有待验收任务', revision: 1,
      createdAt: new Date().toISOString(), status: 'blocked', leader: 1, target: 0, members: group.members, jobs: [
        { id: 'qa-plan', stage: 'plan', member: 1, status: 'done', attempt: 1, title: '分工', feedback: '', brief: '分两路执行' },
        { id: 'qa-work', stage: 'work', member: 2, status: 'done', attempt: 1, title: '输入框', feedback: '', brief: '组件已交付' },
        { id: 'qa-work-2', stage: 'work', member: 3, status: 'blocked', attempt: 3, title: '调用方接线', feedback: '', brief: '调用方未接入' },
      ] }]
    const writes = [], messages = []
    let failures = 2
    let editFailures = 1
    const editWrites = []
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('http://workgroup-integration.test/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path.startsWith('/api/')) {
        let json = {}
        if (path === '/api/v1/workgroups') json = [group]
        else if (path === '/api/v1/web-tools/capabilities') json = {
          engines: Object.fromEntries(['codex', 'claude-code', 'deepseek-harness', 'antigravity']
            .map(engine => [engine, { search: true, fetch: true }])),
        }
        else if (path === '/api/v1/web-tools/settings') json = { provider: 'searxng', configured: true }
        else if (path === '/api/v1/workgroups/qa-group' && request.method() === 'PUT') {
          const body = request.postDataJSON()
          assert.equal(body.revision, group.revision)
          writes.push(body)
          group = { ...group, ...body, revision: group.revision + 1,
            members: body.members.map(member => ({ ...group.members.find(current => current.threadId === member.threadId), ...member })) }
          json = group
        } else if (path === '/api/v1/workgroups/qa-group/overview') json = {
          group, requirements: rounds.filter(round => !['complete', 'stopped'].includes(round.status)), teams: [],
          totalReview: { coordinator: group.leaderId, status: 'idle', pending: 0, accepted: 0 },
          resources: { concurrency: 3, running: 0, memberCount: group.members.length },
        }
        else if (/^\/api\/v1\/workgroups\/qa-group\/rounds\/[^/]+\/queued-message$/.test(path)) {
          const id = path.split('/')[6]
          const round = rounds.find(item => item.id === id)
          if (!round || round.status !== 'queued') return route.fulfill({ status: 409, json: { detail: '这条群消息已开始' } })
          if (request.method() === 'PATCH') {
            const body = request.postDataJSON()
            editWrites.push(body)
            if (editFailures-- > 0) return route.fulfill({ status: 409, json: { detail: '版本冲突' } })
            Object.assign(round, body, { revision: round.revision + 1 })
          }
          json = round
        }
        else if (path === '/api/v1/workgroups/qa-group') json = { group, rounds, before: null }
        else if (path === '/api/v1/workgroups/qa-group/rounds/qa-cancel/control') {
          const cancelRound = rounds.find(item => item.id === 'qa-cancel')
          assert.equal(request.postDataJSON().action, 'stop')
          cancelRound.status = 'stopped'
          cancelRound.jobs = cancelRound.jobs.map(item => ({ ...item, status: 'stopped' }))
          json = cancelRound
        }
        else if (path === '/api/v1/workgroups/qa-group/messages') {
          const body = request.postDataJSON()
          messages.push(body)
          if (failures-- > 0) return route.abort('failed')
          json = { ...body, groupId: group.id, members: group.members, leader: 1, target: 1, status: 'queued',
            createdAt: new Date().toISOString(), attachments: [...body.images.map(item => ({ kind: 'image', name: item.name })),
              ...body.documents.map(item => ({ kind: 'document', name: item.name }))],
            jobs: [{ id: body.id, stage: 'chat', member: 1, status: 'pending', attempt: 1, title: '', feedback: '' }] }
          rounds.push(json)
        } else if (path.endsWith('/workbench/context')) return route.fulfill({ status: 404, json: { detail: 'No workbench in this fixture' } })
        else if (path.endsWith('/threads')) json = group.members.map(member => ({ id: member.threadId, name: member.name, engine: member.engine, cwd: '/qa', status: { type: 'idle' }, turns: [] }))
        else if (/\/threads\/qa-/.test(path)) json = { id: path.split('/').at(-1), cwd: '/qa', status: { type: 'idle' }, turns: [] }
        else if (path.endsWith('/models')) json = models
        else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
        else if (path.endsWith('/claude/status') || path.endsWith('/deepseek/status') || path.endsWith('/antigravity/status')) json = { available: false, models: [] }
        else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
        else if (path.endsWith('/pins')) json = { thread_ids: [] }
        else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
        else if (path === '/api/v1/watchdog') json = {
          revision: 1, settings: { instanceId: null, paused: false, until: null, timezone: 'UTC', briefingTime: '08:00', targets: [] },
          lastCheckAt: Math.floor(Date.now() / 1000), nextCheckAt: null, lastSuccessAt: null, stale: false,
          attention: 0, error: null, observations: [], briefings: [], events: [], before: null,
        }
        else if (path.endsWith('/translated-inputs')) json = { messages: [] }
        else if (path.includes('/queue/')) json = { queue: [] }
        else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
        else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
        return route.fulfill({ json })
      }
      const file = path === '/' ? '/index.html' : path
      const body = assets.get(file) ?? await readFile(join(repo, 'public', file)).catch(() => null)
      return route.fulfill({ status: body === null ? 404 : 200, body: body ?? '', contentType: types[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' })
    })
    await page.goto('http://workgroup-integration.test/')
    const groupPane = page.locator('.remote-pane-slot .wg-chat').first()
    const chat = page.locator('.shared-workspace-composer__content')
    await chat.getByRole('textbox', { name: '发送群消息', exact: true }).waitFor()
    assert.equal(await chat.locator('.message-composer').count(), 1, 'group mode uses the shared message composer')
    assert.equal(await page.locator('.remote-pane-slot .wg-composer').count(), 0, 'group panes do not mount a second editor')
    await chat.getByRole('button', { name: /^成员模型/ }).click()
    const panel = chat.locator('.wg-preferences-panel')
    await panel.waitFor()
    if (width <= 450) {
      const rowLayout = await panel.locator('.wg-preferences-row').first().evaluate(row => {
        const model = row.querySelector('.wg-preferences-model')?.getBoundingClientRect()
        const effort = row.querySelector('.wg-preferences-effort')?.getBoundingClientRect()
        return model && effort ? { model: { top: model.top, bottom: model.bottom, left: model.left },
          effort: { top: effort.top, bottom: effort.bottom, left: effort.left } } : null
      })
      assert(rowLayout && Math.abs(rowLayout.model.top - rowLayout.effort.top) < 1
        && Math.abs(rowLayout.model.bottom - rowLayout.effort.bottom) < 1
        && rowLayout.model.left < rowLayout.effort.left, 'Mobile member model and reasoning controls share one row')
    }
    const choose = async (name, option) => {
      await panel.getByRole('button', { name: new RegExp(name) }).click()
      await page.getByRole('option', { name: option, exact: true }).click()
    }
    await choose('Codex 2 的模型', 'qa-beta')
    await page.waitForFunction(() => document.querySelector('.wg-preferences-status')?.dataset.status === 'saved')
    assert.equal(writes.at(-1).members[2].model, 'qa-beta')
    assert.equal(writes.at(-1).members[2].effort, 'low', 'The actual caller supplies model-specific reasoning capabilities')
    await choose('Codex 的思考等级', 'high')
    await page.waitForFunction(() => document.querySelector('.wg-preferences-status')?.dataset.status === 'saved')
    assert.equal(writes.at(-1).members[1].effort, 'high')
    const rect = await panel.boundingBox()
    const overlayMetrics = await panel.evaluate(element => ({
      left: getComputedStyle(element).left, position: getComputedStyle(element).position,
      offsetParent: element.offsetParent?.className ?? null,
      innerWidth, visualViewportWidth: window.visualViewport?.width ?? null,
      visualViewportLeft: window.visualViewport?.offsetLeft ?? null,
    }))
    if (!(rect && rect.x >= 0 && rect.x + rect.width <= width + 1)) {
      viewportFailures.push(`Member settings remain within the viewport at ${width}px: ${JSON.stringify({ rect, overlayMetrics })}`)
    }
    await chat.getByRole('button', { name: /^成员模型/ }).click()
    if (width <= 450) {
      const controls = chat.locator('.message-composer__footer')
      for (const selector of ['.wg-modes', '.wg-recipient-select', '.wg-member-preferences', '.attach-button', '.send-button']) {
        await controls.locator(selector).waitFor()
      }
      const overflow = await chat.locator('.composer-dock').evaluate(element => element.scrollWidth - element.clientWidth)
      assert(overflow <= 1, `The shared group composer fits the mobile viewport (${overflow}px overflow)`)
    }
    const input = chat.getByRole('textbox', { name: '发送群消息', exact: true })
    await input.fill('验证群输入框接线')
    await chat.locator('.image-input').setInputFiles([
      { name: 'acceptance.md', mimeType: 'text/markdown', buffer: Buffer.from('需要验证模型、等级和附件') },
    ])
    const pastePrevented = await input.evaluate(textarea => {
      const transfer = new DataTransfer()
      const image = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
        0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 11, 73, 68, 65, 84,
        120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 160, 19, 241, 104, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130])
      transfer.items.add(new File([image], 'pasted.png', { type: 'image/png', lastModified: 1234 }))
      const event = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
      textarea.dispatchEvent(event)
      return event.defaultPrevented
    })
    assert.equal(pastePrevented, true, 'pasting an image is handled by the shared composer in group mode')
    await chat.locator('.composer-document strong').getByText('acceptance.md', { exact: true }).waitFor()
    await chat.getByRole('button', { name: '查看图片：pasted.png', exact: true }).waitFor()
    const send = chat.getByRole('button', { name: '发送群消息', exact: true })
    await send.click()
    await chat.locator('.attachment-error').waitFor()
    assert(messages.length > 0, 'group sending reaches its own endpoint when the single-chat draft has shared tools enabled')
    assert.equal(await input.inputValue(), '验证群输入框接线')
    assert.equal(await chat.locator('.composer-document').count(), 1)
    assert.equal(await chat.getByRole('button', { name: '查看图片：pasted.png', exact: true }).count(), 1)
    await send.click()
    const queueToggle = chat.locator('.wg-queue__toggle')
    await queueToggle.waitFor()
    if (await queueToggle.getAttribute('aria-expanded') === 'false') await queueToggle.click()
    await chat.locator('.composer-input-stack__body .wg-queue__message').getByText('验证群输入框接线', { exact: true }).waitFor()
    assert(messages.length >= 3)
    assert(messages.every(message => message.id === messages[0].id), 'Lost-response retry retains the original request ID')
    assert.equal(messages.at(-1).revision, group.revision)
    assert.equal(messages.at(-1).settings['qa-worker'].memberEffort, 'high')
    assert.deepEqual(messages.at(-1).settings['qa-lead'].webTools, { search: true, fetch: false })
    assert.deepEqual(messages.at(-1).settings['qa-worker'].webTools, { search: false, fetch: true })
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('devwisp.web-tools-draft-policies'))['0:codex']),
      { search: true, fetch: true }, 'group sending preserves the single-chat shared-tool switches')
    assert.equal(messages.at(-1).documents[0].content, '需要验证模型、等级和附件')
    assert.equal(messages.at(-1).images[0].name, 'pasted.png', 'pasted clipboard images reach the group message request')
    assert.equal(messages.at(-1).images[0].mediaType, 'image/png')
    assert(messages.at(-1).images[0].data.length > 0, 'the pasted image bytes are sent with the request')
    assert.equal(await input.inputValue(), '')
    assert.equal(await groupPane.locator('.wg-stream').getByText('验证群输入框接线', { exact: true }).count(), 0)
    assert.equal(await chat.locator('.wg-queue__message').getByText('pasted.png、acceptance.md', { exact: true }).count(), 1)
    const queuedId = messages.at(-1).id
    const sentRound = rounds.find(round => round.id === queuedId)
    await input.fill('原有输入草稿')
    await chat.locator(`.wg-queue__message[data-round-id="${queuedId}"]`).getByRole('button', { name: '编辑排队消息' }).click()
    const editInput = chat.getByRole('textbox', { name: '编辑排队消息', exact: true })
    await editInput.waitFor()
    assert.equal(await editInput.inputValue(), '验证群输入框接线')
    assert.equal(await page.locator('.wg-queued-editor').count(), 0, 'shared input replaces the drawer')
    await editInput.fill('队列编辑后的正文')
    await editInput.press('Enter')
    await chat.locator('.attachment-error').waitFor()
    assert.equal(await editInput.inputValue(), '队列编辑后的正文', 'conflict preserves edited draft')
    await editInput.press('Enter')
    await input.waitFor()
    assert.equal(await input.inputValue(), '原有输入草稿', 'save restores previous draft')
    assert.equal(editWrites.length, 2)
    assert.equal(editWrites[0].requestId, editWrites[1].requestId, 'retry is idempotent')
    assert.equal(editWrites[1].images[0].name, 'pasted.png')
    assert.equal(editWrites[1].documents[0].name, 'acceptance.md')
    assert.deepEqual(editWrites[1].settings, messages.at(-1).settings)
    await chat.locator(`.wg-queue__message[data-round-id="${queuedId}"]`).getByRole('button', { name: '编辑排队消息' }).click()
    await editInput.waitFor()
    assert.equal(await editInput.inputValue(), '队列编辑后的正文')
    await editInput.fill('取消不应保存')
    await chat.getByRole('button', { name: '取消修改排队消息' }).click()
    await input.waitFor()
    assert.equal(await input.inputValue(), '原有输入草稿')
    assert.equal(sentRound.text, '队列编辑后的正文')
    await chat.locator(`.wg-queue__message[data-round-id="${queuedId}"]`).getByRole('button', { name: '编辑排队消息' }).click()
    await editInput.waitFor()
    await editInput.fill('开始执行时保留的草稿')
    sentRound.status = 'active'
    await page.evaluate(() => window.dispatchEvent(new Event('devwisp:workgroups-changed')))
    await chat.getByRole('alert').getByText('这条群消息已开始，无法编辑；本地草稿仍保留。').waitFor()
    await editInput.press('Enter')
    assert.equal(editWrites.length, 2, 'an executing message is not patched')
    assert.equal(await editInput.inputValue(), '开始执行时保留的草稿')
    await chat.getByRole('button', { name: '取消修改排队消息' }).click()
    await input.waitFor()
    assert.equal(await input.inputValue(), '原有输入草稿')
    const startedAt = new Date(Date.now() - 5000).toISOString()
    sentRound.status = 'active'
    sentRound.jobs[0] = { ...sentRound.jobs[0], status: 'running', startedAt }
    await page.evaluate(() => window.dispatchEvent(new Event('devwisp:workgroups-changed')))
    const executing = groupPane.locator(`.wg-stream .wg-round[data-round-id="${queuedId}"]`)
    await executing.waitFor()
    await executing.locator('.wg-job-elapsed').getByText(/^已用 /).waitFor()
    await page.waitForFunction(id => !document.querySelector(`.wg-queue__entry[data-queued="true"] [data-round-id="${id}"]`), queuedId)
    sentRound.status = 'complete'
    sentRound.jobs[0] = { ...sentRound.jobs[0], status: 'done', finishedAt: new Date(Date.parse(startedAt) + 9000).toISOString() }
    await page.evaluate(() => window.dispatchEvent(new Event('devwisp:workgroups-changed')))
    await executing.locator('.wg-job-elapsed').getByText('用时 9秒', { exact: true }).waitFor()
    await page.waitForTimeout(1100)
    assert.equal(await executing.locator('.wg-job-elapsed').innerText(), '用时 9秒', 'finished duration stays fixed')
    sentRound.status = 'stopped'
    sentRound.jobs[0] = { ...sentRound.jobs[0], status: 'stopped' }
    await page.evaluate(() => window.dispatchEvent(new Event('devwisp:workgroups-changed')))
    await page.getByText(/已停止/).first().waitFor()
    sentRound.jobs[0] = { ...sentRound.jobs[0], finishedAt: undefined }
    await page.evaluate(() => window.dispatchEvent(new Event('devwisp:workgroups-changed')))
    await executing.locator('.wg-job-elapsed').waitFor({ state: 'detached' })
    rounds.push({ ...sentRound, id: 'qa-cancel', text: '待取消的排队消息', workflowVersion: 3,
      status: 'queued', jobs: [{ id: 'qa-cancel-job', stage: 'chat', member: 1, status: 'pending', attempt: 1, title: '', feedback: '' }] })
    await page.evaluate(() => window.dispatchEvent(new Event('devwisp:workgroups-changed')))
    const cancelled = chat.locator('.wg-queue__message[data-round-id="qa-cancel"]')
    await cancelled.getByText('待取消的排队消息', { exact: true }).waitFor()
    await cancelled.getByRole('button', { name: '取消', exact: true }).click()
    await cancelled.waitFor({ state: 'hidden' })
    assert.equal(await groupPane.locator('.wg-stream .wg-round[data-round-id="qa-cancel"]').count(), 0,
      'a cancelled message that never started does not enter the conversation')
    await input.fill('关闭工作流仍保留草稿')
    assert.equal(await input.inputValue(), '关闭工作流仍保留草稿')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    checks.push({ width, callerCatalogs: true, clipboardImagePaste: true, attachmentRetry: true, history: true, splitSend: width >= 701 })
    await context.close()
  }
  // Exercise actual App routing with independent group targets and a single shared input.
  for (const layout of ['single', 'phone', 'groups', 'mixed']) {
    const context = await browser.newContext({ viewport: { width: layout === 'phone' ? 390 : 1440, height: 950 } })
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    const members = [{ threadId: 'lead', name: '负责人', engine: 'codex', cwd: '/qa' }, { threadId: 'worker', name: '成员', engine: 'codex', cwd: '/qa' }]
    const groups = ['a', 'b'].map(id => ({ id, name: `验证群${id}`, revision: 1, leaderId: 'lead', members }))
    const image = { name: 'same.png', mediaType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII=' }
    const queued = Object.fromEntries(groups.map(group => [group.id, { id: `queued-${group.id}`, groupId: group.id, mode: 'chat', text: `排队${group.id}`, revision: 1,
      createdAt: '2026-01-01T00:00:00Z', status: 'queued', leader: 1, target: 0, targetId: null, members, jobs: [],
      settings: { worker: { model: 'qa-alpha', effort: 'high', approvalPolicy: 'never' } }, images: [image, { ...image, data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/aAT8WgAAAAASUVORK5CYII=' }],
      documents: [{ name: 'note.md', content: '保留文档' }], attachments: [{ name: 'same.png', kind: 'image' }, { name: 'same.png', kind: 'image' }, { name: 'note.md', kind: 'document' }] }]))
    const writes = []
    let fail = 2
    await page.addInitScript(({ layout }) => {
      localStorage.setItem('devwisp-token', 'qa-token')
      sessionStorage.setItem('devwisp.active-workgroup', 'a')
      const panes = layout === 'groups' ? [{ kind: 'group', groupId: 'a' }, { kind: 'group', groupId: 'b' }]
        : layout === 'mixed' ? [{ kind: 'group', groupId: 'a' }, { kind: 'chat', index: 0 }] : [{ kind: 'group', groupId: 'a' }]
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0], selectedPaneIndex: 0,
        threadIdsByPane: { 0: 'single' }, enginesByPane: { 0: 'codex' }, panes, selectedWorkspacePane: 'group:a', concurrentEnabled: panes.length > 1 }))
    }, { layout })
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('http://workgroup-integration.test/**', async route => {
      const req = route.request(), path = new URL(req.url()).pathname
      if (path.startsWith('/api/')) {
        let json = {}
        const group = groups.find(item => path === `/api/v1/workgroups/${item.id}` || path.startsWith(`/api/v1/workgroups/${item.id}/`))
        if (path === '/api/v1/workgroups') json = groups
        else if (group && path === `/api/v1/workgroups/${group.id}`) json = { group, rounds: [queued[group.id]], before: null }
        else if (group && path.endsWith('/overview')) json = { group, requirements: [queued[group.id]], teams: [], totalReview: { coordinator: 'lead', status: 'idle', pending: 0, accepted: 0 }, resources: { concurrency: 2, running: 0, memberCount: 2 } }
        else if (group && path.endsWith('/queued-message')) {
          if (req.method() === 'PATCH') {
            const body = req.postDataJSON(); writes.push({ group: group.id, body })
            if (fail > 0) { const status = fail-- === 2 ? 500 : 409; return route.fulfill({ status, json: { detail: status === 500 ? '保存失败' : '版本冲突' } }) }
            Object.assign(queued[group.id], body, { revision: queued[group.id].revision + 1 })
          }
          json = queued[group.id]
        } else if (path === '/api/v1/watchdog') json = { revision: 1, settings: { instanceId: null, paused: false, until: null, timezone: 'UTC', briefingTime: '08:00', targets: [] }, lastCheckAt: null, nextCheckAt: null, lastSuccessAt: null, stale: false, attention: 0, error: null, observations: [], briefings: [], events: [], before: null }
        else if (path.endsWith('/workbench/context')) return route.fulfill({ status: 404, json: { detail: 'No workbench' } })
        else if (path.endsWith('/threads')) json = [{ id: 'single', name: '测试单聊', engine: 'codex', cwd: '/qa' }]
        else if (path.endsWith('/translated-inputs')) json = { messages: [] }
        else if (path.includes('/threads/single')) json = { id: 'single', name: '测试单聊', engine: 'codex', cwd: '/qa', turns: [], status: { type: 'idle' } }
        else if (path.includes('/queue/')) json = { queue: [], thread_ids: [] }
        else if (path.endsWith('/models')) json = models
        else if (path.endsWith('/status')) json = { available: true, connected: true, workspace: '/qa' }
        else if (path.endsWith('/permissions') || path.endsWith('/questions') || path.endsWith('/mcp/approvals')) json = { requests: [], approvals: [] }
        else if (path.endsWith('/pins')) json = { thread_ids: [] }
        else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
        else if (path.endsWith('/usage/local')) json = { totals: {}, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
        return route.fulfill({ json })
      }
      const file = path === '/' ? '/index.html' : path
      const body = assets.get(file) ?? await readFile(join(repo, 'public', file)).catch(() => null)
      return route.fulfill({ status: body === null ? 404 : 200, body: body ?? '', contentType: types[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' })
    })
    await page.goto('http://workgroup-integration.test/')
    const input = page.locator('.shared-workspace-composer__content textarea:visible')
    await input.waitFor()
    await input.fill('群a原草稿')
    await page.locator('.wg-shared-composer-adapter:visible .image-input').setInputFiles([
      { name: 'draft.md', mimeType: 'text/markdown', buffer: Buffer.from('原草稿附件') },
      { name: 'draft.png', mimeType: 'image/png', buffer: Buffer.from(image.data, 'base64') },
    ])
    await page.locator('.wg-shared-composer-adapter:visible .composer-document strong').getByText('draft.md').waitFor()
    await page.getByRole('button', { name: '查看图片：draft.png' }).waitFor()
    const toggle = page.locator('.wg-queue__toggle:visible')
    await toggle.waitFor()
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
    await page.locator('.wg-queue__message:visible').getByRole('button', { name: '编辑排队消息' }).click()
    const edited = page.getByRole('textbox', { name: '编辑排队消息', exact: true })
    await edited.waitFor(); assert.equal(await edited.inputValue(), '排队a')
    assert.equal(await page.getByRole('button', { name: '查看图片：same.png' }).count(), 2)
    await edited.fill('群a未保存编辑')
    await page.locator('.wg-recipient-select .translation-select__trigger:visible').click()
    await page.getByRole('option', { name: '@成员', exact: true }).click()
    await page.getByRole('button', { name: '成员模型设置' }).click()
    await page.getByRole('button', { name: '成员 的模型' }).click()
    await page.getByRole('option', { name: 'qa-beta', exact: true }).click()
    await page.getByRole('option', { name: 'low', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await page.locator('.wg-queued-inline-settings summary:visible').click()
    await page.locator('.wg-queued-inline-settings fieldset').filter({ hasText: '成员' }).getByLabel('审批方式').selectOption('on-request')
    await page.locator('.wg-queued-inline-settings summary:visible').click()
    if (layout === 'groups' || layout === 'mixed') {
      const target = layout === 'groups' ? 'group:b' : 'chat:0'
      await page.locator(`.workspace-pane-tab[data-pane-key="${target}"]`).getByRole('tab').click()
      await input.fill('另一个窗口草稿')
      await page.locator('.workspace-pane-tab[data-pane-key="group:a"]').getByRole('tab').click()
      assert.equal(await edited.inputValue(), '群a未保存编辑')
    }
    if (layout === 'phone') {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      const bounds = await page.locator('.message-composer--group:visible .message-composer__footer').evaluate(footer => {
        const selectors = ['.wg-modes', '.wg-recipient-select', '.wg-preferences-toggle', '.wg-queued-inline-settings', '.attach-button', '.send-button']
        return selectors.map(selector => { const box = footer.querySelector(selector).getBoundingClientRect(); return { selector, left: box.left, right: box.right, top: box.top, bottom: box.bottom } })
      })
      assert(bounds.every(box => box.left >= 0 && box.right <= 391 && box.right > box.left), `phone edit controls remain reachable: ${JSON.stringify(bounds)}`)
      for (let i = 0; i < bounds.length; i++) for (const other of bounds.slice(i + 1)) {
        const box = bounds[i]
        assert(!(Math.min(box.right, other.right) - Math.max(box.left, other.left) > 1 && Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 1), `phone controls do not overlap: ${JSON.stringify(bounds)}`)
      }
    }
    const failedSave = page.waitForResponse(response => response.request().method() === 'PATCH' && response.status() === 500)
    await edited.press('Enter'); await failedSave; await page.locator('.attachment-error:visible').waitFor()
    assert.equal(await edited.inputValue(), '群a未保存编辑')
    const conflictSave = page.waitForResponse(response => response.request().method() === 'PATCH' && response.status() === 409)
    await edited.press('Enter'); await conflictSave
    assert.equal(await edited.inputValue(), '群a未保存编辑')
    await edited.press('Enter'); await edited.waitFor({ state: 'hidden' }); await input.waitFor(); assert.equal(await input.inputValue(), '群a原草稿')
    await page.locator('.wg-shared-composer-adapter:visible .composer-document strong').getByText('draft.md').waitFor()
    await page.getByRole('button', { name: '查看图片：draft.png' }).waitFor()
    assert.equal(writes.length, 3); assert(writes.every(write => write.group === 'a'))
    assert.equal(writes[0].body.requestId, writes[2].body.requestId)
    assert.deepEqual(writes[2].body.images, queued.a.images); assert.equal(writes[2].body.documents[0].content, '保留文档')
    assert.equal(writes[2].body.targetId, 'worker')
    assert.equal(writes[2].body.settings.worker.model, 'qa-beta')
    assert.equal(writes[2].body.settings.worker.effort, 'low')
    assert.equal(writes[2].body.settings.worker.approvalPolicy, 'on-request')
    await page.locator('.wg-queue__message:visible').getByRole('button', { name: '编辑排队消息' }).click()
    await edited.waitFor(); assert.equal(await edited.inputValue(), '群a未保存编辑')
    await page.getByRole('button', { name: '取消修改排队消息' }).click(); await edited.waitFor({ state: 'hidden' }); await input.waitFor()
    assert.equal(await input.inputValue(), '群a原草稿')
    await page.locator('.wg-queue__message:visible').getByRole('button', { name: '编辑排队消息' }).click()
    await edited.waitFor()
    await page.getByRole('button', { name: '成员模型设置' }).click()
    await page.getByRole('button', { name: '成员 的模型' }).click()
    await page.getByRole('option', { name: /^跟随会话/ }).first().click()
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
    await edited.press('Enter'); await edited.waitFor({ state: 'hidden' }); await input.waitFor()
    assert.equal(writes.at(-1).body.settings.worker.model, null, 'following the session clears the previous queued model override')
    checks.push({ layout, sharedQueueEditing: true, groupIsolation: true })
    await context.close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(viewportFailures, [], viewportFailures.join('\n'))
  console.log(JSON.stringify({ checks, pageErrors: errors }))
} catch (error) {
  console.error(JSON.stringify({ checks, errors, consoleErrors, body: await activePage?.locator('body').innerText().catch(() => '') }))
  throw error
} finally {
  await browser?.close()
}
