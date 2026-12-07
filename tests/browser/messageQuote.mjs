import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-quote-browser-'))
const errors = [], results = []
const groups = process.env.DEVWISP_QUOTE_TEST_GROUP?.split(',') ?? ['layouts', 'interaction', 'limits', 'delivery', 'images']
assert(groups.every(group => ['layouts', 'interaction', 'limits', 'delivery', 'images'].includes(group)))
const run = group => groups.includes(group)
const definitions = [
  { slot: 0, id: 'quote-codex', engine: 'codex', name: 'Codex Quote', label: 'Codex' },
  { slot: 1, id: 'claude:quote', engine: 'claude-code', name: 'Claude Quote', label: 'Claude Code' },
  { slot: 5, id: 'deepseek:quote', engine: 'deepseek-harness', name: 'DeepSeek Quote', label: 'DeepSeek Harness' },
  { slot: 9, id: 'antigravity:quote', engine: 'antigravity', name: 'Antigravity Quote', label: 'Antigravity' },
]
const input = page => page.locator('.composer-editor textarea:visible')
const quoteCards = page => page.locator('.composer-quotes .message-quote-card')
async function assertQuote(page, index, author, text) {
  const card = quoteCards(page).nth(index)
  assert((await card.locator('strong').innerText()).includes(author))
  await card.locator('summary').click()
  assert.equal(await card.locator('textarea').inputValue(), text)
  await card.locator('summary').click()
}
const pane = (page, definition) => page.locator('.conversation-pane').filter({ has: page.locator('.remote-chat__title strong', { hasText: definition.name }) })
const bubble = (page, definition, role) => pane(page, definition).locator(`.chat-message--${role}`).first()
const quotePopover = page => page.locator('.message-quote-menu__popover')
const quoteTrigger = target => target.getByRole('button', { name: /引用到输入框|Quote in composer/ }).last()
let browser, server

async function until(check, label) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  assert.fail(label)
}

async function scenario({ width = 1280, theme = 'dark', slots = [0], translation = false, queued = false, queuedDocuments = [], english = false, assistantText, userText, userImages = [], queuedImages = [], imageInput = true, echoSends = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 700, isMobile: width < 700 })
  const page = await context.newPage(), sockets = new Set(), writes = []
  const threads = definitions.map(definition => ({ ...definition, cwd: '/qa', status: { type: 'idle' },
    turns: [{ id: `turn-${definition.slot}`, status: 'completed', items: [
      { id: 'user', type: 'userMessage', content: userImages.length ? [
        { type: 'text', text: userText ?? `Question for ${definition.label}.\nSecond line.` },
        ...userImages.map(image => ({ type: 'localImage', name: image.name, mediaType: image.mediaType, data: image.data })),
      ] : userText ?? `Question for ${definition.label}.\nSecond line.` },
      { id: 'assistant', type: 'agentMessage', text: assistantText ?? `Plan for ${definition.label}.\n\n\`\`\`ts\nconst ready = true\n\`\`\`\n\n> Existing quote` },
    ] }],
  }))
  const state = { queue: queued ? [{ id: 'queued-quote', text: 'Queued original', images: structuredClone(queuedImages), documents: structuredClone(queuedDocuments),
    createdAt: new Date().toISOString(), scheduledAt: '2099-01-01T00:00:00.000Z', deliveryState: 'pending' }] : [], hold: false }
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.stack || error.message))
  await page.addInitScript(({ threads, slots, theme, translation, english, imageInput }) => {
    localStorage.setItem('devwisp-token', 'qa-quote')
    if (!imageInput) localStorage.setItem('devwisp.thread-composer-preferences', JSON.stringify(Object.fromEntries(threads.map(thread => [thread.id, { model: 'vision-model' }]))))
    localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    localStorage.setItem('devwisp-ui-language', english ? 'en' : 'zh-CN')
    localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme, customTextColor: '#102030', customBackgroundColor: '#eeeeee' }))
    localStorage.setItem('devwisp.translation-preferences', JSON.stringify({ enabled: translation, showTranslated: translation, provider: 'microsoft', style: 'natural' }))
    sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: slots, selectedPaneIndex: slots[0],
      threadIdsByPane: Object.fromEntries(slots.map(slot => [slot, threads.find(thread => thread.slot === slot).id])),
      enginesByPane: Object.fromEntries(slots.map(slot => [slot, threads.find(thread => thread.slot === slot).engine])),
      panes: slots.map(index => ({ kind: 'chat', index })), selectedWorkspacePane: `chat:${slots[0]}` }))
  }, { threads, slots, theme, translation, english, imageInput })
  await page.routeWebSocket('**/api/v1/codex/ws*', socket => {
    socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type !== 'codex.client.hello') return
      sockets.add(socket)
      socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
    })
    socket.onClose(() => sockets.delete(socket))
  })
  await page.route('**/api/**', async route => {
    const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
    const body = request.postData() ? JSON.parse(request.postData()) : {}
    if (request.method() !== 'GET') writes.push({ path, body })
    let json = {}
    if (path.endsWith('/translation')) json = { text: '翻译后的计划。\n\n保留第二段。' }
    else if (path.endsWith('/edit/begin')) { state.queue = state.queue.map(item => ({ ...item, editing: true })); json = { queue: state.queue } }
    else if (path.endsWith('/edit/update')) { state.queue = state.queue.map(item => item.id === body.id ? { ...item, ...body, editing: true } : item); json = { queue: state.queue } }
    else if (path.endsWith('/edit/end')) { state.queue = state.queue.map(item => ({ ...item, editing: false })); json = { queue: state.queue } }
    else if (path.endsWith('/submit')) {
      if (state.hold) await new Promise(resolve => { state.release = resolve })
      json = { queue: [], sent: true }
      if (echoSends) {
        const threadId = path.split('/queue/')[1].split('/')[0]
        const thread = threads.find(item => item.id === threadId)
        const content = body.text + (body.documents ?? []).map(document => `\n\n[附件文档：${document.name}]\n${document.content}\n[/附件文档]`).join('')
        const turn = { id: `quote-sent-${body.id}`, status: 'completed', items: [
          { id: body.id, type: 'userMessage', content: body.images?.length ? [{ type: 'text', text: content }, ...body.images.map(image => ({ type: 'image', name: image.name, image_url: `data:${image.mediaType};base64,${image.data}` }))] : content }, { id: 'quote-sent-reply', type: 'agentMessage', text: 'Local mock reply' },
        ] }
        thread.turns.push(turn)
        await route.fulfill({ json })
        for (const socket of sockets) {
          socket.send(JSON.stringify({ type: 'turn.delivery', request_id: body.id, params: { threadId, turnId: turn.id } }))
          socket.send(JSON.stringify({ type: 'notification', method: 'turn/completed', params: { threadId, turn } }))
        }
        return
      }
    }
    else if (path.endsWith('/threads')) json = threads
    else if (/\/threads\/[^/]+$/.test(path)) json = threads.find(thread => path.endsWith('/' + thread.id)) ?? {}
    else if (path.endsWith('/models')) json = userImages.length ? [{ id: 'vision-model', model: 'vision-model', displayName: 'Vision model', isDefault: true, inputModalities: imageInput ? ['text', 'image'] : ['text'], supportedReasoningEfforts: [] }] : []
    else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
    else if (path.endsWith('/claude/status')) json = { available: true }
    else if (path.endsWith('/deepseek/status')) json = { available: true, hasApiKey: true, models: [] }
    else if (path.endsWith('/antigravity/status')) json = { available: true, authenticated: true, version: '1.5.16', models: userImages.length ? [{ id: 'vision-model', model: 'vision-model', displayName: 'Vision model', isDefault: true, inputModalities: ['text', 'image'], supportedReasoningEfforts: [] }] : [] }
    else if (path.endsWith('/pins') || path.endsWith('/queue/scheduled-thread-ids')) json = { thread_ids: [] }
    else if (path.endsWith('/translated-inputs')) json = { messages: [] }
    else if (path.includes('/queue/')) json = { queue: state.queue }
    else if (path.endsWith('/questions') || path.endsWith('/permissions')) json = { requests: [] }
    else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
    else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [] }
    else if (path.endsWith('/usage/local')) json = { totals: {}, turns: [], engines: [], models: [], daily: [] }
    return route.fulfill({ json })
  })
  await page.goto(process.env.DEVWISP_BROWSER_URL || server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await input(page).waitFor()
  for (const slot of slots) await bubble(page, definitions.find(definition => definition.slot === slot), 'assistant').waitFor({ state: 'attached' })
  return { context, page, state, writes, threads, emit: event => {
    assert(sockets.size)
    for (const socket of sockets) socket.send(JSON.stringify(event))
  } }
}

async function quoteMessage(page, target) {
  await target.scrollIntoViewIfNeeded()
  await page.mouse.move(0, 0)
  const trigger = quoteTrigger(target)
  assert(await trigger.isVisible(), 'quote button is visible without hovering')
  assert.equal(await trigger.evaluate(element => getComputedStyle(element).opacity), '1')
  await trigger.click()
  assert.equal(await page.getByRole('menuitem', { name: /引用到输入框|Quote in composer/ }).count(), 0, 'quoting needs no second menu action')
  return trigger
}

try {
  if (!process.env.DEVWISP_BROWSER_URL) {
    await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
    await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
    await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
    await writeFile(join(qa, 'package.json'), '{"type":"module"}')
    await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>')
    server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()], logLevel: 'error',
      optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
      server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
    await server.listen()
  }
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })

  if (run('layouts')) for (const width of [1280, 390]) for (const theme of ['dark', 'light', 'warm', 'custom', 'retro', 'pixel', 'chinese-retro']) {
    const x = await scenario({ width, theme }), { page } = x
    const user = bubble(page, definitions[0], 'user'), assistant = bubble(page, definitions[0], 'assistant')
    await input(page).fill('Keep my draft')
    if (width === 1280 && theme === 'dark') {
      await input(page).evaluate(element => {
        const clipboardData = new DataTransfer()
        const data = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII='), character => character.charCodeAt(0))
        clipboardData.items.add(new File([data], 'draft.png', { type: 'image/png' }))
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
      })
      await page.locator('.composer-image').waitFor()
    }
    await quoteMessage(page, user)
    assert.equal(await input(page).inputValue(), 'Keep my draft')
    await until(() => input(page).evaluate(element => document.activeElement === element), 'quote focuses the composer')
    await quoteMessage(page, assistant)
    assert.equal(await input(page).inputValue(), 'Keep my draft')
    assert.equal(await quoteCards(page).count(), 2)
    await assertQuote(page, 0, '你', 'Question for Codex.\nSecond line.')
    await assertQuote(page, 1, 'Codex', 'Plan for Codex.\n\n```ts\nconst ready = true\n```\n\n> Existing quote')
    assert.equal(x.writes.filter(entry => /\/(?:submit|turns|steer)$/.test(entry.path)).length, 0, 'quoting never sends')
    if (width === 1280 && theme === 'dark') assert.equal(await page.locator('.composer-image').count(), 1, 'existing image drafts survive quotation')
    if (width === 390) assert((await quoteTrigger(user).boundingBox()).height >= 44, 'touch trigger remains reachable')
    if (process.env.DEVWISP_BROWSER_REPORT_DIR && theme === 'warm') await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, `message-quote-${width}.png`) })
    results.push(`${width}/${theme}: Markdown quotes preserve draft, attachments and focus`)
    await x.context.close()
  }

  if (run('interaction')) {
    const x = await scenario({ width: 1800, slots: [0, 1, 5, 9] }), { page } = x
    for (const definition of definitions) {
      await quoteMessage(page, bubble(page, definition, 'assistant'))
      assert.equal(await quoteCards(page).count(), 1)
      assert((await quoteCards(page).locator('strong').innerText()).includes(definition.label), 'quote targets the selected message pane')
      await input(page).fill(`Draft ${definition.label}`)
    }
    for (const definition of definitions) {
      await pane(page, definition).locator('.remote-chat__title').click()
      await until(async () => await input(page).inputValue() === `Draft ${definition.label}`, 'each pane retains its own draft')
      assert.equal(await quoteCards(page).count(), 1, 'each pane retains its own quote document')
    }
    const target = bubble(page, definitions[0], 'assistant')
    const trigger = quoteTrigger(target)
    await trigger.focus()
    await page.keyboard.press('Enter')
    await until(async () => await quoteCards(page).count() === 2, 'Enter quotes directly')
    await trigger.focus()
    await page.keyboard.press('Space')
    await until(async () => await quoteCards(page).count() === 3, 'Space quotes directly')
    assert.equal(await quotePopover(page).count(), 0, 'keyboard quotation opens no menu')
    await page.evaluate(() => document.addEventListener('contextmenu', event => {
      queueMicrotask(() => { window.quoteContextPrevented = event.defaultPrevented })
    }, { once: true }))
    await target.locator('.chat-message__content').first().click({ button: 'right' })
    assert.equal(await page.evaluate(() => window.quoteContextPrevented), false, 'native browser context menu is not blocked')
    await page.keyboard.press('Escape')
    assert.equal(x.writes.filter(entry => /\/(?:submit|turns|steer|interrupt)$/.test(entry.path)).length, 0)
    results.push('four engines, pane draft isolation, direct mouse/keyboard quotation and native right click')
    await x.context.close()
  }

  if (run('interaction')) {
    const x = await scenario({ translation: true }), { page } = x
    const assistant = bubble(page, definitions[0], 'assistant')
    await assistant.getByText('翻译后的计划。').waitFor()
    await quoteMessage(page, assistant.locator('.assistant-translation > .chat-message__actions'))
    assert.equal(await input(page).inputValue(), '')
    await assertQuote(page, 0, 'Codex', '翻译后的计划。\n\n保留第二段。')
    await assistant.getByText('查看英文原文').click()
    await quoteMessage(page, assistant.locator('.assistant-translation__original .chat-message__actions'))
    await assertQuote(page, 1, 'Codex', 'Plan for Codex.\n\n```ts\nconst ready = true\n```\n\n> Existing quote')
    results.push('quotes the displayed translation or expanded original')
    await x.context.close()
  }

  if (run('interaction')) {
    const x = await scenario({ queued: true }), { page } = x
    await input(page).fill('Original unqueued draft')
    if (await page.locator('.composer-queue__heading').getAttribute('aria-expanded') === 'false') await page.locator('.composer-queue__heading').click()
    await page.locator('.composer-queue__edit').click()
    await until(async () => await input(page).inputValue() === 'Queued original', 'queue edit is loaded')
    await quoteMessage(page, bubble(page, definitions[0], 'user'))
    await quotePopover(page).getByRole('status').waitFor()
    assert.equal(await input(page).inputValue(), 'Queued original', 'quoting cannot change an editing queue message')
    assert.equal(await quoteCards(page).count(), 0)
    assert.equal(x.writes.filter(entry => /\/(?:submit|turns|steer|edit\/update)$/.test(entry.path)).length, 0)
    results.push('queue edit blocks quotation without changing its draft')
    await x.context.close()
  }

  if (run('interaction')) {
    const x = await scenario(), { page } = x
    x.state.hold = true
    await input(page).fill('Pending send')
    await input(page).press('Enter')
    await until(() => Boolean(x.state.release), 'mock sending request starts')
    const draftBeforeQuote = await input(page).inputValue()
    try {
      await quoteMessage(page, bubble(page, definitions[0], 'assistant'))
      await quotePopover(page).getByRole('status').waitFor()
      assert.equal(await input(page).inputValue(), draftBeforeQuote, 'quotation preserves the draft while delivery is pending')
      assert.equal(await quoteCards(page).count(), 0)
      assert.equal(x.writes.filter(entry => entry.path.endsWith('/submit')).length, 1)
    } finally { x.state.release() }
    results.push('pending send blocks quotation without duplicate requests')
    await x.context.close()
  }

  if (run('interaction')) {
    const x = await scenario({ english: true, assistantText: '    const ready = true\r\n    return ready\n' }), { page } = x
    await quoteMessage(page, bubble(page, definitions[0], 'user'))
    await assertQuote(page, 0, 'you', 'Question for Codex.\nSecond line.')
    await quoteMessage(page, bubble(page, definitions[0], 'assistant'))
    await assertQuote(page, 1, 'Codex', '    const ready = true\n    return ready\n')
    results.push('English labels, attribution, and preserved code indentation')
    await x.context.close()
  }

  if (run('interaction')) {
    const queuedDocument = { name: 'message-quote-queued.md', content: '<!-- devwisp-message-quote:v1 {"role":"assistant","author":"Codex"} -->\n# Message quote\n\nOriginal queued quote' }
    const normalDocument = { name: 'README.md', content: 'Ordinary Markdown attachment' }
    const x = await scenario({ queued: true, queuedDocuments: [queuedDocument, normalDocument] }), { page } = x
    await input(page).fill('Preserve original draft')
    await quoteMessage(page, bubble(page, definitions[0], 'assistant'))
    if (await page.locator('.composer-queue__heading').getAttribute('aria-expanded') === 'false') await page.locator('.composer-queue__heading').click()
    await page.locator('.composer-queue__edit').click()
    await until(async () => await input(page).inputValue() === 'Queued original', 'queued quote editor is loaded')
    assert.equal(await quoteCards(page).count(), 1)
    assert((await page.locator('.composer-documents').innerText()).includes('README.md'), 'ordinary documents keep their existing UI')
    const card = quoteCards(page).first()
    await card.locator('summary').click()
    await card.locator('textarea').fill('x'.repeat(5001))
    await input(page).press('Enter')
    assert.equal(x.writes.filter(entry => entry.path.endsWith('/edit/update')).length, 0, 'an invalid queued quote cannot be saved')
    await card.locator('textarea').fill('Edited queued quote')
    await input(page).fill('Edited queued reply')
    await input(page).press('Enter')
    await until(() => x.writes.some(entry => entry.path.endsWith('/edit/update')), 'queued document update is sent')
    const updated = x.writes.find(entry => entry.path.endsWith('/edit/update')).body
    assert.equal(updated.text, 'Edited queued reply')
    assert.equal(updated.documents.length, 2)
    assert(updated.documents[0].content.endsWith('Edited queued quote'))
    assert.deepEqual(updated.documents[1], normalDocument)
    await until(async () => await input(page).inputValue() === 'Preserve original draft', 'saving the queue restores the original draft')
    await assertQuote(page, 0, 'Codex', 'Plan for Codex.\n\n```ts\nconst ready = true\n```\n\n> Existing quote')
    assert.equal(x.writes.filter(entry => /\/(?:submit|turns|steer)$/.test(entry.path)).length, 0)
    results.push('queued Markdown quote limit, edited body, ordinary attachment UI and original draft restoration')
    await x.context.close()
  }

  if (run('limits')) for (const width of [1280, 390]) {
    const original = '中'.repeat(5001)
    const x = await scenario({ width, assistantText: original }), { page } = x
    await input(page).fill('Keep my own reply')
    await quoteMessage(page, bubble(page, definitions[0], 'assistant'))
    const editor = page.getByRole('dialog', { name: '编辑引用内容' })
    await editor.waitFor()
    await until(() => editor.locator('textarea').evaluate(element => document.activeElement === element), 'oversized quote editor receives focus')
    const bounds = await editor.boundingBox(), viewport = page.viewportSize()
    assert(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width + 1 && bounds.y + bounds.height <= viewport.height + 1, 'quote editor stays inside the viewport')
    assert.equal(await editor.locator('textarea').inputValue(), original, 'oversized source is not truncated')
    if (process.env.DEVWISP_BROWSER_REPORT_DIR) await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, `message-quote-editor-${width}.png`) })
    await page.keyboard.press('Escape')
    await editor.waitFor({ state: 'detached' })
    assert(await quoteTrigger(bubble(page, definitions[0], 'assistant')).evaluate(element => document.activeElement === element), 'Escape restores focus to the quote button')
    await quoteMessage(page, bubble(page, definitions[0], 'assistant'))
    await editor.waitFor()
    await input(page).click()
    await editor.waitFor({ state: 'detached' })
    assert.equal(await quoteCards(page).count(), 0, 'dismissing an oversized quote never adds it')
    await quoteMessage(page, bubble(page, definitions[0], 'assistant'))
    await editor.waitFor()
    assert.equal(await editor.locator('textarea').inputValue(), original, 'reopening retains the complete original')
    assert.equal(await quoteCards(page).count(), 0)
    assert(await editor.getByRole('button', { name: '添加引用' }).isDisabled())
    await editor.locator('textarea').fill('😀'.repeat(5000))
    await editor.getByRole('button', { name: '添加引用' }).click()
    assert.equal(await input(page).inputValue(), 'Keep my own reply')
    await assertQuote(page, 0, 'Codex', '😀'.repeat(5000))
    const card = quoteCards(page).first()
    await card.locator('summary').click()
    await card.locator('textarea').fill('中'.repeat(5001))
    assert(await page.locator('.message-composer button[type="submit"]').isDisabled())
    await input(page).press('Enter')
    const replyAfterKey = await input(page).inputValue()
    await page.waitForTimeout(120)
    assert.equal(x.writes.filter(entry => /\/(?:submit|turns|steer)$/.test(entry.path)).length, 0, 'invalid quote cannot send via keyboard')
    await card.locator('textarea').fill('Corrected quote')
    assert(await page.locator('.message-composer button[type="submit"]').isEnabled())
    await card.getByRole('button', { name: '移除引用 Codex' }).click()
    assert.equal(await quoteCards(page).count(), 0)
    assert.equal(await input(page).inputValue(), replyAfterKey)
    results.push(`${width}: direct oversized editor, keyboard/outside dismiss, 5000-character limit, Unicode count, send guard and correction`)
    await x.context.close()
  }

  if (run('delivery')) for (const width of [1280, 390]) {
    const x = await scenario({ width, theme: 'warm', echoSends: true }), { page } = x
    await input(page).fill('My own reply')
    await quoteMessage(page, bubble(page, definitions[0], 'assistant'))
    await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('devwisp.composer-table-draft.thread%3Aquote-codex') || '[]').length === 1), 'quote document is saved by thread')
    const fileName = await page.evaluate(() => {
      const documents = JSON.parse(localStorage.getItem('devwisp.composer-table-draft.thread%3Aquote-codex') || '[]')
      return documents[0]?.name
    })
    await page.reload()
    await quoteCards(page).first().waitFor()
    assert.equal(await input(page).inputValue(), 'My own reply', 'reply draft survives refresh')
    assert.equal(await quoteCards(page).count(), 1, 'Markdown quote draft survives refresh')
    await assertQuote(page, 0, 'Codex', 'Plan for Codex.\n\n```ts\nconst ready = true\n```\n\n> Existing quote')
    await input(page).press('Enter')
    await until(() => x.writes.some(entry => entry.path.endsWith('/submit')), 'document submit starts')
    const submitted = x.writes.find(entry => entry.path.endsWith('/submit')).body
    assert.equal(submitted.text, 'My own reply', 'quote text stays out of the reply prompt')
    assert.equal(submitted.documents.length, 1)
    assert.match(submitted.documents[0].name, /^message-quote-.*\.md$/)
    assert.equal(submitted.documents[0].name, fileName, 'refresh retains document identity')
    assert(submitted.documents[0].content.includes('Plan for Codex.'))
    await until(async () => await page.locator('.chat-message--user .message-quote-card').count() === 1, 'sent quote has a distinct card')
    assert.equal(await page.locator('.chat-message--user').last().locator('.chat-message__body > .chat-message__content').innerText(), 'My own reply')
    assert.equal(await quoteCards(page).count(), 0)
    await page.reload()
    const sent = page.locator('.chat-message--user .message-quote-card')
    await sent.waitFor()
    assert((await sent.locator('strong').innerText()).includes('Codex'))
    await sent.locator('summary').click()
    assert((await sent.locator('.message-quote-card__content').innerText()).includes('Plan for Codex.'))
    assert.equal(await page.locator('.chat-message--user').last().locator('.chat-message__body > .chat-message__content').innerText(), 'My own reply')
    assert.equal(await quoteCards(page).count(), 0, 'sent quote cannot reappear in the refreshed draft')
    if (process.env.DEVWISP_BROWSER_REPORT_DIR) await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, `message-quote-sent-${width}.png`) })
    results.push(`${width}: Markdown request body, draft persistence, distinct sent UI and history reload`)
    await x.context.close()
  }

  if (run('images')) {
    const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ZkAAAAASUVORK5CYII='
    const originalImages = ['reference-one.png', 'reference-two.png'].map(name => ({ name, mediaType: 'image/png', data }))
    const images = page => page.locator('.composer-images .composer-image')
    async function pasteImages(page, value) {
      await input(page).evaluate((element, images) => {
        const clipboardData = new DataTransfer()
        for (const image of images) clipboardData.items.add(new File([Uint8Array.from(atob(image.data), char => char.charCodeAt(0))], image.name, { type: image.mediaType }))
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
      }, value)
    }
    async function assertImages(page, expected) {
      await until(async () => await images(page).count() === expected.length, 'all source images are attached')
      assert.deepEqual(await images(page).locator('img').evaluateAll(elements => elements.map(element => element.getAttribute('src'))), expected.map(image => `data:${image.mediaType};base64,${image.data}`))
    }
    for (const width of [1280, 390]) for (const definition of definitions) {
      const original = width === 390 ? '' : 'Original message with two pictures'
      const x = await scenario({ width, slots: [definition.slot], userText: original, userImages: originalImages, echoSends: true }), { page } = x
      const ownImage = { name: 'existing-draft.png', mediaType: 'image/png', data }
      await input(page).fill('My reply with quoted pictures')
      await pasteImages(page, [ownImage])
      await images(page).first().waitFor()
      await quoteMessage(page, bubble(page, definition, 'user'))
      await assertImages(page, [ownImage, ...originalImages])
      assert.equal(await input(page).inputValue(), 'My reply with quoted pictures')
      const quotedText = [original, ...originalImages.map(image => `[图片：${image.name}]`)].filter(Boolean).join('\n\n')
      await assertQuote(page, 0, '你', quotedText)
      assert.equal(x.writes.filter(write => write.path.endsWith('/submit')).length, 0, 'quoting pictures never sends automatically')
      if (process.env.DEVWISP_BROWSER_REPORT_DIR && definition.slot === 0) await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, `message-quote-images-${width}.png`) })
      const scope = 'devwisp.composer-table-draft.' + encodeURIComponent('thread:' + definition.id)
      await until(() => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]').length === 1, scope), 'quoted picture draft is persisted')
      await page.reload()
      await quoteCards(page).first().waitFor()
      await assertImages(page, [ownImage, ...originalImages])
      assert.equal(await input(page).inputValue(), 'My reply with quoted pictures')
      await input(page).press('Enter')
      await until(() => x.writes.some(write => write.path.endsWith('/submit')), 'quoted pictures are sent')
      const submitted = x.writes.find(write => write.path.endsWith('/submit')).body
      assert.deepEqual(submitted.images, [ownImage, ...originalImages], 'request carries real image bytes in addition to the Markdown quote')
      assert.equal(submitted.text, 'My reply with quoted pictures')
      assert(submitted.documents[0].content.endsWith(quotedText))
      assert(!submitted.documents[0].content.includes(data), 'binary images stay out of the bounded Markdown document')
      await until(async () => await page.locator('.chat-message--user').last().locator('.message-quote-card').count() === 1, 'sent image quote has its own card')
      assert.equal(await page.locator('.chat-message--user').last().locator('.chat-message__images img').count(), 3)
      await page.reload()
      await page.locator('.chat-message--user').last().locator('.message-quote-card').waitFor()
      assert.deepEqual(await page.locator('.chat-message--user').last().locator('.chat-message__images img').evaluateAll(elements => elements.map(element => element.getAttribute('src'))), [ownImage, ...originalImages].map(image => `data:${image.mediaType};base64,${image.data}`))
      assert.equal(await images(page).count(), 0, 'sent pictures do not return to the draft')
      assert.equal(x.writes.filter(write => write.path.endsWith('/submit')).length, 1)
      results.push(`${width}/${definition.engine}: text or image-only source, existing draft, full image payload, draft/history refresh and one delivery`)
      await x.context.close()
    }
    for (const width of [1280, 390]) {
      const x = await scenario({ width, userText: '中'.repeat(5001), userImages: originalImages }), { page } = x
      await input(page).fill('Preserve my reply')
      await quoteMessage(page, bubble(page, definitions[0], 'user'))
      const editor = page.getByRole('dialog', { name: '编辑引用内容' })
      await editor.waitFor()
      assert.equal(await images(page).count(), 0, 'oversized quote adds no images before confirmation')
      assert.equal(await quoteCards(page).count(), 0)
      await editor.locator('textarea').fill('Shortened quote with pictures')
      await editor.getByRole('button', { name: '添加引用' }).click()
      await assertImages(page, originalImages)
      await assertQuote(page, 0, '你', 'Shortened quote with pictures')
      await quoteMessage(page, bubble(page, definitions[0], 'user'))
      await editor.waitFor()
      await editor.locator('textarea').fill('Second quote of the same pictures')
      await editor.getByRole('button', { name: '添加引用' }).click()
      await assertImages(page, originalImages)
      assert.equal(await quoteCards(page).count(), 2, 'repeated quotes share existing image attachments')
      assert.equal(await input(page).inputValue(), 'Preserve my reply')
      results.push(`${width}: oversized image quote confirmation, lossless source snapshot and image deduplication`)
      await x.context.close()
    }
    {
      const x = await scenario({ userImages: originalImages }), { page } = x
      const existing = Array.from({ length: 7 }, (_, index) => ({ name: `draft-${index}.png`, mediaType: 'image/png', data }))
      await input(page).fill('Keep all seven draft images')
      await pasteImages(page, existing)
      await assertImages(page, existing)
      await quoteMessage(page, bubble(page, definitions[0], 'user'))
      await quotePopover(page).getByRole('status').waitFor()
      await assertImages(page, existing)
      assert.equal(await quoteCards(page).count(), 0, 'image limit rejects the whole quote without a partial document')
      assert((await page.locator('.attachment-error').innerText()).includes('最多附加 8 张图片'))
      assert.equal(await input(page).inputValue(), 'Keep all seven draft images')
      assert.equal(x.writes.filter(write => write.path.endsWith('/submit')).length, 0)
      results.push('picture count limit rejects the quote atomically and preserves all draft content')
      await x.context.close()
    }
    {
      const x = await scenario({ userImages: originalImages, imageInput: false }), { page } = x
      await input(page).fill('Text-only model draft')
      await quoteMessage(page, bubble(page, definitions[0], 'user'))
      await quotePopover(page).getByRole('status').waitFor()
      assert.equal(await quoteCards(page).count(), 0)
      assert.equal(await images(page).count(), 0)
      assert((await page.locator('.attachment-error').innerText()).includes('当前模型不支持图片输入'))
      assert.equal(await input(page).inputValue(), 'Text-only model draft')
      results.push('text-only model blocks the entire image quote with an explicit error')
      await x.context.close()
    }
    {
      const x = await scenario({ width: 1800, slots: [0, 1, 5, 9], userImages: originalImages }), { page } = x
      for (const definition of definitions) {
        await pane(page, definition).locator('.remote-chat__title').click()
        await input(page).fill(`Picture draft for ${definition.label}`)
        await quoteMessage(page, bubble(page, definition, 'user'))
        await assertImages(page, originalImages)
        assert.equal(await quoteCards(page).count(), 1)
      }
      for (const definition of definitions) {
        await pane(page, definition).locator('.remote-chat__title').click()
        await until(async () => await input(page).inputValue() === `Picture draft for ${definition.label}`, 'image quote targets the correct pane')
        await assertImages(page, originalImages)
        assert.equal(await quoteCards(page).count(), 1)
      }
      results.push('four-pane quoted images and reply drafts stay isolated')
      await x.context.close()
    }
    {
      const queuedDocument = { name: 'message-quote-queued.md', content: '<!-- devwisp-message-quote:v1 {"role":"user","author":"you"} -->\n# Message quote\n\nQueued picture quote' }
      const queuedImage = { name: 'queued-image.png', mediaType: 'image/png', data }
      const x = await scenario({ queued: true, queuedDocuments: [queuedDocument], queuedImages: [queuedImage], userImages: originalImages }), { page } = x
      await input(page).fill('Original image quote draft')
      await quoteMessage(page, bubble(page, definitions[0], 'user'))
      await assertImages(page, originalImages)
      if (await page.locator('.composer-queue__heading').getAttribute('aria-expanded') === 'false') await page.locator('.composer-queue__heading').click()
      await page.locator('.composer-queue__edit').click()
      await until(async () => await input(page).inputValue() === 'Queued original', 'queued picture editor loads')
      await assertImages(page, [queuedImage])
      await quoteMessage(page, bubble(page, definitions[0], 'user'))
      await quotePopover(page).getByRole('status').waitFor()
      await assertImages(page, [queuedImage])
      assert.equal(await quoteCards(page).count(), 1, 'blocked quotation cannot change a queued document')
      await input(page).fill('Edited queued picture reply')
      await input(page).press('Enter')
      await until(() => x.writes.some(write => write.path.endsWith('/edit/update')), 'queued picture edit is saved')
      const updated = x.writes.find(write => write.path.endsWith('/edit/update')).body
      assert.deepEqual(updated.images, [queuedImage])
      assert.deepEqual(updated.documents, [queuedDocument])
      await until(async () => await input(page).inputValue() === 'Original image quote draft', 'original reply draft restores')
      await assertImages(page, originalImages)
      assert.equal(await quoteCards(page).count(), 1)
      results.push('queued image editing preserves its attachments and restores the original quoted images')
      await x.context.close()
    }
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: true, checks: results.length, results, pageerrors: errors }, null, 2))
} finally {
  if (browser) await browser.close()
  if (server) await server.close()
  await rm(qa, { recursive: true, force: true })
}
