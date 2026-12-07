import assert from 'node:assert/strict'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir } from 'node:fs/promises'
import { startAnnotationApiMock, originalImage } from '../annotationApiMock.mjs'
const module = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const chromium = module.chromium ?? module.default.chromium
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const errors = [], passed = []
const queueEntries = []
let server, browser, api
try {
  api = await startAnnotationApiMock({ translation: true, queue: queueEntries })
  server = await createServer({ root: repo, configFile: false, cacheDir: join(repo, 'artifacts/s1-a2/vite-cache'), plugins: [react()],
    server: { host: '127.0.0.1', port: 46124, allowedHosts: ['drafts-qa.test'], watch: { ignored: ['**/artifacts/**'] }, proxy: { '/api': api.origin }, fs: { allow: [repo, dirname(repo)] } },
    optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] } })
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server', '--host-resolver-rules=MAP drafts-qa.test 127.0.0.1'] })
  const url = `${server.resolvedUrls.local[0]}tests/features/composer/drafts/draftShelfApp.html`
  const submissions = () => api.state.writes.filter((entry) => entry.path.endsWith('/submit') || entry.path.endsWith('/turns'))
  const readDraft = (page, label = 'alpha') => page.evaluate((id) => window.annotationDrafts.readComposerImageDraft(`thread:annotation-${id}`), label)
  const originalBubble = (page, label = 'alpha') => page.locator(`article[data-message-id="${label}-original"]`)
  const input = (page) => page.locator('.message-composer textarea:visible')
  async function scenario(name, run, { mobile = false, panes = false, queued = false, lan = false, theme = 'light' } = {}) {
    if (process.env.DEVWISP_DRAFT_SCENARIO_FILTER && !name.includes(process.env.DEVWISP_DRAFT_SCENARIO_FILTER)) return
    api.reset()
    queueEntries.length = 0
    if (queued) queueEntries.push({ id: 'queued-a2', text: 'Scheduled queue content', requestText: 'Scheduled queue content', images: [originalImage], documents: [{ name: 'queue.txt', content: 'queue only' }], createdAt: new Date().toISOString(), scheduledAt: '2099-01-01T00:00:00Z', deliveryState: 'pending' })
    const sockets = new Set()
    const context = await browser.newContext({ viewport: { width: mobile ? 390 : 1440, height: 900 }, hasTouch: mobile, isMobile: mobile })
    await context.addInitScript(({ panes, theme }) => {
      localStorage.setItem('devwisp-token', 'annotation-local-api-fixture')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      if (!sessionStorage.getItem('annotation-app-seeded')) {
        sessionStorage.setItem('annotation-app-seeded', 'true')
        sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: panes ? [0, 1] : [0], selectedPaneIndex: 0,
          threadIdsByPane: { 0: 'annotation-alpha', ...(panes ? { 1: 'annotation-beta' } : {}) }, enginesByPane: { 0: 'codex', ...(panes ? { 1: 'codex' } : {}) },
          panes: [{ kind: 'chat', index: 0 }, ...(panes ? [{ kind: 'chat', index: 1 }] : [])], selectedWorkspacePane: 'chat:0' }))
      }
    }, { panes, theme })
    await context.routeWebSocket('**/api/v1/codex/ws*', (socket) => {
      socket.onMessage((raw) => { if (JSON.parse(String(raw)).type === 'codex.client.hello') { sockets.add(socket); socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true })) } })
      socket.onClose(() => sockets.delete(socket))
    })
    api.state.emit = (event) => { for (const socket of sockets) socket.send(JSON.stringify(event)) }
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', (reason) => errors.push(reason.message))
    try {
      await page.goto(lan ? url.replace('127.0.0.1', 'drafts-qa.test') : url)
      await input(page).waitFor()
      await originalBubble(page).locator('.image-preview-button').waitFor()
      await page.getByRole('button', { name: '草稿箱', exact: true }).waitFor()
      await run(page)
      assert.deepEqual(errors, [])
      assert.deepEqual(api.state.unknownWrites, [])
      passed.push(name)
      console.log(`PASS ${name}`)
    } catch (reason) {
      console.error({ scenario: name, errors, writes: api.state.writes.map((entry) => ({ path: entry.path, keys: Object.keys(entry.body) })), alerts: await page.getByRole('alert').allTextContents(), body: (await page.locator('body').innerText()).slice(-1800) })
      throw reason
    } finally { await context.close() }
  }
  const target = (scope = 'alpha') => ({ ownerId: 'local-api-fixture', scope: 'thread:annotation-' + scope })
  const saved = (page, scope = 'alpha') => page.evaluate((binding) => window.draftShelf.listDraftItems(binding), target(scope))
  const payload = (page, id) => page.evaluate((id) => window.draftShelf.readDraftItem(id), id)
  const stash = async (page) => {
    await page.getByRole('button', { name: '暂存', exact: true }).click()
    await page.getByRole('status').filter({ hasText: '暂存成功' }).waitFor()
  }
  async function box(page) {
    if (!await page.locator('.draft-shelf-panel').count()) await page.getByRole('button', { name: '草稿箱', exact: true }).click()
    await page.locator('.draft-shelf-panel').waitFor()
  }
  async function choose(page, name) { await box(page); await page.locator('.draft-shelf-row').filter({ hasText: name }).click(); await page.getByRole('region', { name: '预览草稿' }).waitFor() }
  async function editQueue(page) {
    const edit = page.locator('.composer-queue__edit')
    await edit.waitFor({ state: 'attached' })
    if (!await edit.isVisible()) await page.locator('.composer-queue__heading').click()
    await edit.click(); await page.locator('.composer-edit-bar').waitFor()
  }
  async function paste(page, text = '', image = false, imageName = originalImage.name) {
    await input(page).evaluate((element, data) => {
      const clipboard = new DataTransfer()
      if (data.text) clipboard.setData('text/plain', data.text)
      if (data.image) clipboard.items.add(new File([Uint8Array.from(atob(data.original.data), (c) => c.charCodeAt(0))], data.imageName, { type: data.original.mediaType }))
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
    }, { text, image, imageName, original: originalImage })
  }
  async function fullDraft(page, text) {
    await input(page).fill(text); await paste(page, '', true); await page.locator('.composer-image img').waitFor()
    await page.locator('.image-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('ordinary document — 完整内容\nline two') })
    await page.locator('.composer-document').waitFor()
    await paste(page, 'Name\tResult\nS1\tReady')
    await page.locator('.composer-tables').waitFor()
    // Use the existing native quote UI, including its source image.
    await originalBubble(page).locator('button').filter({ has: page.locator('svg.lucide-quote') }).click()
    await page.locator('.composer-quotes').waitFor()
  }
  for (const mobile of [false, true]) await scenario('multiple complete drafts → rename/restore → real request once and reload history (' + (mobile ? 'mobile' : 'desktop') + ')', async (page) => {
    await fullDraft(page, 'Complete draft')
    await stash(page)
    assert.equal(await input(page).inputValue(), '')
    assert.equal(await page.locator('.composer-image img').count(), 0); assert.equal(await page.locator('.composer-document').count(), 0)
    const first = (await saved(page))[0], full = await payload(page, first.id)
    assert.ok(full.payload.images.length >= 1); assert.equal(full.payload.documents.length, 3)
    await input(page).fill('Second independent draft'); await stash(page)
    assert.equal((await saved(page)).length, 2)
    await choose(page, 'Complete draft')
    await page.getByRole('textbox', { name: '草稿名称' }).fill('Review later')
    await page.getByRole('button', { name: '保存名称', exact: true }).click()
    await page.locator('.draft-shelf-row').filter({ hasText: 'Review later' }).waitFor()
    await page.getByRole('button', { name: '恢复到输入框', exact: true }).click()
    await page.locator('.draft-shelf-panel').waitFor({ state: 'detached' })
    assert.equal(await input(page).inputValue(), 'Complete draft')
    assert.equal(await page.locator('.composer-tables details[open]').count(), 0)
    await page.reload(); await input(page).waitFor(); await page.locator('.composer-document').waitFor()
    assert.equal(await input(page).inputValue(), 'Complete draft')
    assert.equal(await page.locator('.composer-quotes').count(), 1)
    assert.equal(submissions().length, 0)
    const delivery = page.waitForResponse((response) => /\/(?:submit|turns)$/.test(new URL(response.url()).pathname) && response.request().method() === 'POST')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    assert.equal((await delivery).status(), 200)
    assert.equal(submissions().length, 1)
    assert.deepEqual(submissions()[0].body.images, full.payload.images)
    assert.deepEqual(submissions()[0].body.documents, full.payload.documents)
    await page.reload(); await page.getByText('Local API mock reply', { exact: true }).waitFor()
    const history = page.locator('article[data-message-id=' + JSON.stringify(api.state.threads[0].turns.at(-1).items[0].id) + ']')
    await history.waitFor()
    assert.deepEqual(await history.locator('.chat-message__images img').evaluateAll((images) => images.map((image) => image.getAttribute('src'))), full.payload.images.map((image) => 'data:' + image.mediaType + ';base64,' + image.data))
    assert.match(await history.locator('.message-document').innerText(), /notes.txt/)
    assert.equal(submissions().length, 1)
    assert.equal((await saved(page)).length, 2)
    if (process.env.DEVWISP_BROWSER_REPORT_DIR) { await mkdir(process.env.DEVWISP_BROWSER_REPORT_DIR, { recursive: true }); await box(page); await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, mobile ? 'drafts-mobile.png' : 'drafts-desktop.png') }) }
  }, { mobile })
  await scenario('storage quota rejection keeps text and attachments; explicit retry saves a single item', async (page) => {
    await input(page).fill('Quota preserved'); await paste(page, '', true); await page.locator('.composer-image img').waitFor()
    await page.waitForFunction(() => { const button = document.querySelector('button[aria-label="暂存"]'); return button && !button.disabled })
    // Image recovery cleanup is deliberately independent of the send/stash
    // buttons. Inject the quota failure only after that transaction completes.
    await page.waitForFunction(async binding => (await window.draftShelf.listDraftItems(binding)).length === 0, target())
    await page.evaluate(() => {
      const original = IDBDatabase.prototype.transaction
      let once = true
      IDBDatabase.prototype.transaction = function(stores, mode, ...rest) {
        if (once && this.name === 'devwisp-saved-drafts' && mode === 'readwrite' && Array.isArray(stores) && stores.includes('items')) { once = false; throw new DOMException('QA quota', 'QuotaExceededError') }
        return original.call(this, stores, mode, ...rest)
      }
    })
    await page.getByRole('button', { name: '暂存', exact: true }).click(); await page.getByRole('alert').filter({ hasText: 'QA quota' }).waitFor()
    assert.equal(await input(page).inputValue(), 'Quota preserved'); assert.equal(await page.locator('.composer-image img').count(), 1)
    assert.equal((await saved(page)).length, 0)
    await stash(page); assert.equal((await saved(page)).length, 1); assert.equal(submissions().length, 0)
  })
  await scenario('editing during asynchronous save retains new input and the immutable saved snapshot', async (page) => {
    await input(page).fill('Captured before validation')
    await page.evaluate(() => { window.draftControls.hold = true })
    await page.getByRole('button', { name: '暂存', exact: true }).click()
    await page.waitForFunction(() => window.draftControls.release)
    await input(page).fill('Newer edit')
    await page.evaluate(() => { window.draftControls.hold = false; window.draftControls.release() })
    await page.getByRole('status').filter({ hasText: '当前稿保留' }).waitFor()
    assert.equal(await input(page).inputValue(), 'Newer edit')
    const item = await payload(page, (await saved(page))[0].id)
    assert.equal(item.payload.text, 'Captured before validation'); assert.equal(submissions().length, 0)
  })
  async function switchThread(page, label) {
    await page.waitForFunction((name) => [...document.querySelectorAll('button.thread-row')].some((button) => button.textContent.includes(name + ' history')), label === 'alpha' ? 'Alpha' : 'Beta')
    await page.evaluate((name) => [...document.querySelectorAll('button.thread-row')].find((button) => button.textContent.includes(name + ' history')).click(), label === 'alpha' ? 'Alpha' : 'Beta')
    await page.locator('article[data-message-id="' + label + '-original"]').waitFor()
  }
  await scenario('late save after thread switch stays in its source and never clears the new composer', async (page) => {
    await input(page).fill('Alpha source draft')
    await page.evaluate(() => { window.draftControls.hold = true })
    await page.getByRole('button', { name: '暂存', exact: true }).click()
    await page.waitForFunction(() => window.draftControls.release)
    await switchThread(page, 'beta'); await input(page).fill('Beta private draft')
    await page.evaluate(() => { window.draftControls.hold = false; window.draftControls.release() })
    await page.waitForFunction(async (binding) => (await window.draftShelf.listDraftItems(binding)).length === 1, target())
    assert.equal(await input(page).inputValue(), 'Beta private draft'); assert.equal((await saved(page, 'beta')).length, 0)
    await switchThread(page, 'alpha'); assert.equal(await input(page).inputValue(), 'Alpha source draft')
    assert.equal(submissions().length, 0)
  })
  await scenario('restore can merge or save the current draft first without discarding either version', async (page) => {
    await input(page).fill('Original A'); await stash(page)
    await input(page).fill('Current B'); await choose(page, 'Original A')
    await page.getByRole('button', { name: '合并到当前稿', exact: true }).click()
    await page.locator('.draft-shelf-panel').waitFor({ state: 'detached' })
    assert.equal(await input(page).inputValue(), 'Current B\n\nOriginal A')
    await choose(page, 'Original A'); await page.getByRole('button', { name: '先另存当前稿并恢复', exact: true }).click()
    await page.locator('.draft-shelf-panel').waitFor({ state: 'detached' })
    assert.equal(await input(page).inputValue(), 'Original A'); assert.equal((await saved(page)).length, 2)
    const items = await saved(page)
    assert.ok(items.some((item) => item.excerpt === 'Current B\n\nOriginal A')); assert.equal(submissions().length, 0)
  })
  await scenario('a raw image import survives refresh before FileReader finishes and can be restored from its real bytes', async (page) => {
    await input(page).fill('Keep during image import')
    await page.evaluate(() => { FileReader.prototype.readAsDataURL = function(file) { window.heldImageFile = file } })
    await paste(page, '', true)
    await page.waitForFunction(() => window.heldImageFile)
    assert.equal((await saved(page))[0].kind, 'reading-images')
    await page.reload(); await input(page).waitFor(); await choose(page, 'Keep during image import')
    await page.getByRole('button', { name: '合并到当前稿', exact: true }).click()
    await page.locator('.draft-shelf-panel').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.composer-image img').getAttribute('src'), 'data:' + originalImage.mediaType + ';base64,' + originalImage.data)
    assert.equal(submissions().length, 0)
  })
  await scenario('two real App tabs save independent records; deleting an importing draft invalidates its late image result', async (page) => {
    await input(page).fill('Tab one'); await stash(page)
    const other = await page.context().newPage()
    try {
      other.on('pageerror', (reason) => errors.push(reason.message)); await other.goto(url); await input(other).waitFor()
      await input(other).fill('Tab two'); await stash(other)
      assert.equal((await saved(page)).length, 2)
      await input(page).fill('Import original')
      await page.evaluate(() => { const original = FileReader.prototype.readAsDataURL; FileReader.prototype.readAsDataURL = function(...args) { window.releaseImageImport = () => original.apply(this, args) } })
      await paste(page, '', true); await page.waitForFunction(() => window.releaseImageImport)
      const item = (await saved(page)).find((item) => item.kind === 'reading-images')
      await choose(other, item.name)
      await other.getByRole('button', { name: '删除草稿', exact: true }).click()
      await other.getByRole('button', { name: '确认删除', exact: true }).click()
      await page.evaluate(() => window.releaseImageImport())
      await page.locator('.attachment-job--image').waitFor({ state: 'detached' })
      assert.equal(await page.locator('.composer-image img').count(), 0)
      assert.equal(await input(page).inputValue(), 'Import original')
      assert.equal((await saved(page)).length, 2); assert.equal(submissions().length, 0)
    } finally { await other.close() }
  })
  await scenario('stashing in one App tab cannot erase another tab unsent images or documents after reload', async (page) => {
    await input(page).fill('First tab source'); await paste(page, '', true); await page.locator('.composer-image img').waitFor()
    const other = await page.context().newPage()
    try {
      other.on('pageerror', (reason) => errors.push(reason.message)); await other.goto(url)
      await other.locator('.composer-image img').waitFor()
      await input(other).fill('Second tab private text')
      await other.locator('.image-input').setInputFiles({ name: 'private.txt', mimeType: 'text/plain', buffer: Buffer.from('Second tab document') })
      await other.locator('.composer-document').waitFor()
      await other.waitForFunction(() => { const button = document.querySelector('button[aria-label="暂存"]'); return button && !button.disabled })
      await stash(page)
      assert.equal(await input(page).inputValue(), '')
      await other.reload(); await input(other).waitFor()
      await other.waitForFunction(() => { const button = document.querySelector('button[aria-label="暂存"]'); return button && !button.disabled })
      assert.equal(await input(other).inputValue(), 'Second tab private text')
      assert.equal(await other.locator('.composer-image img').getAttribute('src'), 'data:' + originalImage.mediaType + ';base64,' + originalImage.data)
      assert.match(await other.locator('.composer-document').innerText(), /private.txt/)
      const delivery = other.waitForResponse((response) => /\/(?:submit|turns)$/.test(new URL(response.url()).pathname) && response.request().method() === 'POST')
      await other.getByRole('button', { name: '发送消息', exact: true }).click(); assert.equal((await delivery).status(), 200)
      assert.equal(submissions().length, 1); assert.deepEqual(submissions()[0].body.images, [originalImage])
      assert.equal(submissions()[0].body.documents[0].content, 'Second tab document')
      await page.reload(); await page.getByRole('button', { name: '草稿箱', exact: true }).waitFor()
      assert.equal(await input(page).inputValue(), '')
      assert.equal(await page.locator('.composer-image img').count(), 0)
    } finally { await other.close() }
  })
  await scenario('two tabs retain a restored document original after deleting the saved copy and removing it in one tab', async (page) => {
    await input(page).fill('Shared source file')
    await page.locator('.image-input').setInputFiles({ name: 'shared-source.txt', mimeType: 'text/plain', buffer: Buffer.from('original shared document') })
    await page.locator('.composer-document').filter({ hasText: 'shared-source.txt' }).waitFor()
    await stash(page)
    const other = await page.context().newPage()
    try {
      other.on('pageerror', (reason) => errors.push(reason.message))
      await other.goto(url); await input(other).waitFor()
      await choose(page, 'Shared source file'); await page.getByRole('button', { name: '恢复到输入框', exact: true }).click()
      await choose(other, 'Shared source file'); await other.getByRole('button', { name: '恢复到输入框', exact: true }).click()
      await other.locator('.composer-document').filter({ hasText: 'shared-source.txt' }).waitFor()
      await choose(page, 'Shared source file')
      await page.getByRole('button', { name: '删除草稿', exact: true }).click()
      await page.getByRole('button', { name: '确认删除', exact: true }).click()
      await page.waitForFunction(async (binding) => (await window.draftShelf.listDraftItems(binding)).length === 0, target())
      await page.getByRole('button', { name: '关闭草稿箱', exact: true }).click()
      await page.getByRole('button', { name: '移除文档 shared-source.txt' }).click()
      await other.getByRole('button', { name: '查看附件 shared-source.txt' }).click()
      const preview = other.getByRole('dialog', { name: '查看附件 shared-source.txt' })
      await preview.getByRole('button', { name: '原件', exact: true }).click()
      await preview.locator('pre').filter({ hasText: 'original shared document' }).waitFor()
      assert.equal(await preview.locator('pre').innerText(), 'original shared document')
      assert.equal(submissions().length, 0)
    } finally { await other.close() }
  })
  await scenario('opener-copied session storage starts an independent tab; immediate reload retains the last typed text', async (page) => {
    await fullDraft(page, 'Opener complete draft')
    const sourceTab = await page.evaluate(() => sessionStorage.getItem('devwisp.draft-tab'))
    const popup = page.waitForEvent('popup')
    await page.evaluate((url) => { window.open(url, '_blank') }, url)
    const other = await popup
    try {
      other.on('pageerror', (reason) => errors.push(reason.message))
      await other.getByRole('button', { name: '草稿箱', exact: true }).waitFor()
      await other.waitForFunction(() => { const button = document.querySelector('button[aria-label="暂存"]'); return button && !button.disabled })
      assert.notEqual(await other.evaluate(() => sessionStorage.getItem('devwisp.draft-tab')), sourceTab)
      assert.equal(await input(other).inputValue(), 'Opener complete draft')
      assert.equal(await other.locator('.composer-document').count(), 1)
      await input(other).fill('Popup separate draft'); await stash(other)
      await page.reload(); await page.locator('.composer-document').waitFor()
      assert.equal(await input(page).inputValue(), 'Opener complete draft')
      assert.equal(await page.locator('.composer-image img').count(), 1)
      // No debounce wait between the final edit and actual navigation.
      await input(page).fill('Newest keystroke before reload'); await page.reload()
      await page.locator('.composer-document').waitFor()
      assert.equal(await input(page).inputValue(), 'Newest keystroke before reload')
      await other.reload(); await other.getByRole('button', { name: '草稿箱', exact: true }).waitFor()
      await choose(other, 'Popup separate draft')
      await other.getByRole('button', { name: '恢复到输入框', exact: true }).click({ trial: true })
      await other.getByRole('button', { name: '关闭草稿箱', exact: true }).click()
      assert.equal(await input(other).inputValue(), '')
      assert.equal(await other.locator('.composer-document').count(), 0)
      assert.equal(await other.locator('.composer-image img').count(), 0)
      assert.equal((await saved(page)).length, 1); assert.equal(submissions().length, 0)
    } finally { await other.close() }
  })
  await scenario('typing during a delayed working-draft restore preserves both the new edit and the recovered complete version', async (page) => {
    await fullDraft(page, 'Previous complete working draft')
    await page.addInitScript(() => {
      if (sessionStorage.getItem('qa-hold-draft-hydration') !== '1') return
      const original = IDBDatabase.prototype.transaction
      let held = false
      IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
        const transaction = original.call(this, stores, mode, ...args)
        if (held || this.name !== 'devwisp-saved-drafts' || stores !== 'working' || (mode && mode !== 'readonly')) return transaction
        held = true
        return new Proxy(transaction, {
          get: (target, property) => { const value = Reflect.get(target, property, target); return typeof value === 'function' ? value.bind(target) : value },
          set(target, property, value) {
            if (property === 'oncomplete' && typeof value === 'function') {
              target.oncomplete = event => { window.releaseWorkingDraftRead = () => value.call(target, event) }
              return true
            }
            return Reflect.set(target, property, value, target)
          },
        })
      }
    })
    await page.evaluate(() => sessionStorage.setItem('qa-hold-draft-hydration', '1'))
    await page.reload(); await page.waitForFunction(() => window.releaseWorkingDraftRead)
    await input(page).fill('New edit during restore')
    await page.evaluate(() => { sessionStorage.removeItem('qa-hold-draft-hydration'); window.releaseWorkingDraftRead() })
    await page.waitForFunction(() => { const button = document.querySelector('button[aria-label="暂存"]'); return button && !button.disabled })
    assert.equal(await input(page).inputValue(), 'New edit during restore')
    const previous = await payload(page, (await saved(page))[0].id)
    assert.equal(previous.payload.text, 'Previous complete working draft')
    assert.equal(previous.payload.documents.length, 3); assert.equal(previous.payload.images.length, 1)
    await page.reload(); await page.waitForFunction(() => { const button = document.querySelector('button[aria-label="暂存"]'); return button && !button.disabled })
    assert.equal(await input(page).inputValue(), 'New edit during restore')
    assert.equal((await saved(page)).length, 1); assert.equal(submissions().length, 0)
  })
  await scenario('image imports after another tab edits the same conversation keep each tab own attachments', async (page) => {
    await input(page).fill('First tab own draft')
    const other = await page.context().newPage()
    try {
      other.on('pageerror', (reason) => errors.push(reason.message)); await other.goto(url)
      await input(other).fill('Other tab attachment')
      await other.waitForFunction(() => { const button = document.querySelector('button[aria-label="暂存"]'); return button && !button.disabled })
      await paste(other, '', true, 'other-tab.png')
      await other.locator('.composer-image img').waitFor()
      await paste(page, '', true); await page.locator('.composer-image img').waitFor()
      assert.equal(await page.locator('.composer-image img').count(), 1)
      assert.equal(await page.locator('.composer-image img').getAttribute('alt'), originalImage.name)
      await stash(page)
      assert.deepEqual((await payload(page, (await saved(page))[0].id)).payload.images.map((image) => image.name), [originalImage.name])
      await other.reload(); await other.waitForFunction(() => document.querySelector('.composer-image img')?.alt === 'other-tab.png')
      assert.equal(await input(other).inputValue(), 'Other tab attachment')
      assert.equal(await other.locator('.composer-image img').count(), 1)
      assert.equal(submissions().length, 0)
    } finally { await other.close() }
  })
  await scenario('draft shelf restoration preserves a late history annotation bound to the original conversation', async (page) => {
    await switchThread(page, 'beta'); await input(page).fill('Other conversation untouched')
    await page.waitForFunction(() => { const button = document.querySelector('button[aria-label="暂存"]'); return button && !button.disabled })
    await switchThread(page, 'alpha')
    await input(page).fill('Original annotation target')
    await originalBubble(page).locator('.image-preview-button').click()
    await page.getByRole('button', { name: '标注', exact: true }).click()
    const surface = await page.locator('.image-annotation__surface').boundingBox()
    await page.mouse.move(surface.x + 30, surface.y + 30); await page.mouse.down()
    await page.mouse.move(surface.x + 100, surface.y + 100); await page.mouse.up()
    await page.evaluate(() => { const original = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function(callback, ...args) { original.call(this, (blob) => { window.releaseDraftAnnotation = () => callback(blob) }, ...args) } })
    await page.getByRole('button', { name: '保存标注', exact: true }).click()
    await page.waitForFunction(() => window.releaseDraftAnnotation)
    await switchThread(page, 'beta')
    await page.evaluate(() => window.releaseDraftAnnotation())
    await page.locator('.image-annotation').waitFor({ state: 'detached' })
    assert.equal(await input(page).inputValue(), 'Other conversation untouched')
    assert.equal(await page.locator('.composer-image img').count(), 0)
    // Refresh before remounting the source composer; the shelf snapshot must not
    // hide a successful annotation that arrived while its composer was absent.
    await page.reload(); await originalBubble(page, 'beta').waitFor()
    await switchThread(page, 'alpha'); await page.locator('.composer-image img').waitFor()
    assert.equal(await input(page).inputValue(), 'Original annotation target')
    const encoded = await page.locator('.composer-image img').getAttribute('src')
    assert.notEqual(encoded, 'data:' + originalImage.mediaType + ';base64,' + originalImage.data)
    await stash(page)
    assert.equal((await payload(page, (await saved(page))[0].id)).payload.images.length, 1)
    assert.equal(submissions().length, 0)
  })
  await scenario('deletion in another App tab during final restore validation prevents a late restore from reviving attachments', async (page) => {
    await fullDraft(page, 'Delete during restore'); await stash(page)
    const other = await page.context().newPage()
    try {
      other.on('pageerror', (reason) => errors.push(reason.message)); await other.goto(url)
      await other.getByRole('button', { name: '草稿箱', exact: true }).waitFor()
      await choose(page, 'Delete during restore'); await choose(other, 'Delete during restore')
      await page.evaluate(() => { window.draftControls.release = null; window.draftControls.holdAt = window.draftControls.calls + 3 })
      await page.getByRole('button', { name: '恢复到输入框', exact: true }).click()
      await page.waitForFunction(() => window.draftControls.release)
      await paste(other, '', true, 'other-tab-kept.png'); await other.locator('.composer-image img').waitFor()
      await other.getByRole('button', { name: '删除草稿', exact: true }).click()
      await other.getByRole('button', { name: '确认删除', exact: true }).click()
      await other.waitForFunction(async (binding) => (await window.draftShelf.listDraftItems(binding)).length === 0, target())
      await page.evaluate(() => { window.draftControls.holdAt = 0; window.draftControls.release() })
      await page.getByRole('alert').filter({ hasText: '草稿已被修改或删除' }).waitFor()
      assert.equal(await input(page).inputValue(), '')
      assert.equal(await page.locator('.composer-image img').count(), 0); assert.equal(await page.locator('.composer-document').count(), 0)
      assert.equal((await saved(page)).length, 0); assert.equal(submissions().length, 0)
      await page.reload(); await originalBubble(page).waitFor(); await input(page).fill('Check failed restore recovery')
      await page.waitForFunction(() => { const button = document.querySelector('button[aria-label="暂存"]'); return button && !button.disabled })
      assert.equal(await page.locator('.composer-image img').count(), 0)
      await other.reload(); await other.waitForFunction(() => document.querySelector('.composer-image img')?.alt === 'other-tab-kept.png')
      assert.equal(await other.locator('.composer-image img').count(), 1)
    } finally { await other.close() }
  })
  await scenario('restoring saved translation settings preserves the original Chinese and uses the existing HTTP send path once', async (page) => {
    await page.evaluate(() => { localStorage.setItem('devwisp.translation-preferences', JSON.stringify({ enabled: true, showTranslated: true, provider: 'microsoft', profileIds: {}, style: 'formal' })) })
    await input(page).fill('请检查草稿')
    await page.locator('.composer-translation-preview').filter({ hasText: 'Translated:' }).waitFor()
    await stash(page)
    await page.evaluate(() => { localStorage.setItem('devwisp.translation-preferences', JSON.stringify({ enabled: false, showTranslated: false, provider: 'google', profileIds: {}, style: 'natural' })) })
    await choose(page, '请检查草稿'); await page.getByRole('button', { name: '恢复到输入框', exact: true }).click()
    await page.locator('.draft-shelf-panel').waitFor({ state: 'detached' })
    assert.equal(await input(page).inputValue(), '请检查草稿')
    const delivery = page.waitForResponse((response) => /\/(?:submit|turns)$/.test(new URL(response.url()).pathname) && response.request().method() === 'POST')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    assert.equal((await delivery).status(), 200)
    assert.equal(submissions().length, 1); assert.equal(submissions()[0].body.text, 'Translated: 请检查草稿'); assert.equal(submissions()[0].body.originalText, '请检查草稿')
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('devwisp.translation-preferences')).provider), 'google')
  })
  await scenario('revoked target and failed draft reads preserve the current input and stored item', async (page) => {
    await input(page).fill('Saved source'); await stash(page)
    await input(page).fill('Current target'); await choose(page, 'Saved source')
    await page.evaluate(() => { window.draftControls.invalid = true })
    await page.getByRole('button', { name: '合并到当前稿', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '目标已切换' }).waitFor()
    assert.equal(await input(page).inputValue(), 'Current target'); assert.equal((await saved(page)).length, 1)
    await page.evaluate(() => {
      window.draftControls.invalid = false
      const original = IDBObjectStore.prototype.get
      let once = true
      IDBObjectStore.prototype.get = function(...args) { if (once && this.name === 'items') { once = false; throw new Error('QA draft read failure') } return original.apply(this, args) }
    })
    await page.getByRole('button', { name: '合并到当前稿', exact: true }).click(); await page.getByRole('alert').filter({ hasText: 'QA draft read failure' }).waitFor()
    assert.equal(await input(page).inputValue(), 'Current target'); assert.equal(submissions().length, 0)
  })
  await scenario('queue edits cannot be stashed or overwritten by restoring a normal draft', async (page) => {
    await input(page).fill('Normal unsent draft'); await stash(page)
    await input(page).fill('Parked current input')
    await editQueue(page)
    assert.equal(await input(page).inputValue(), 'Scheduled queue content')
    assert.equal(await page.getByRole('button', { name: '暂存', exact: true }).isDisabled(), true)
    await choose(page, 'Normal unsent draft')
    assert.equal(await page.getByRole('button', { name: '合并到当前稿', exact: true }).isDisabled(), true)
    await page.getByRole('button', { name: '关闭草稿箱', exact: true }).click()
    await page.getByRole('button', { name: '取消修改排队消息', exact: true }).click()
    await page.locator('.composer-edit-bar').waitFor({ state: 'detached' })
    assert.equal(await input(page).inputValue(), 'Parked current input')
    assert.equal((await saved(page)).length, 1); assert.equal(submissions().length, 0)
  }, { queued: true })
  await scenario('queue attachment processing survives refresh and saves the original ordered snapshot', async (page) => {
    await input(page).fill('Parked normal draft')
    await editQueue(page)
    await page.evaluate(() => { const read = FileReader.prototype.readAsDataURL; FileReader.prototype.readAsDataURL = function(...args) { window.releaseQueuedRead = () => read.apply(this, args) } })
    await paste(page, '', true, 'queue-added.png')
    await page.waitForFunction(() => window.releaseQueuedRead)
    await page.reload(); await input(page).waitFor()
    await editQueue(page)
    const pending = page.locator('.attachment-job').filter({ hasText: 'queue-added.png' })
    await pending.waitFor()
    await pending.getByRole('button', { name: '重试附件 queue-added.png' }).click()
    await page.waitForFunction(() => [...document.querySelectorAll('.composer-image img')].some((image) => image.alt === 'queue-added.png'))
    await page.getByRole('button', { name: '向前移动图片 queue-added.png' }).click()
    await page.getByRole('button', { name: '确定编辑消息', exact: true }).click()
    await page.locator('.composer-edit-bar').waitFor({ state: 'detached' })
    const updates = api.state.writes.filter((entry) => entry.path.endsWith('/edit/update'))
    assert.equal(updates.length, 1)
    assert.deepEqual(updates[0].body.images.map((image) => image.name), ['queue-added.png', originalImage.name])
    assert.equal(updates[0].body.documents[0].content, 'queue only')
    await page.waitForFunction(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('devwisp-attachment-jobs', 1)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const request = open.result.transaction('jobs').objectStore('jobs').getAll()
        request.onerror = () => reject(request.error)
        request.onsuccess = () => { resolve(!request.result.some(job => job.file?.name === 'queue-added.png')); open.result.close() }
      }
    }))
    assert.equal(await input(page).inputValue(), 'Parked normal draft')
    await page.reload(); await input(page).waitFor()
    await editQueue(page)
    assert.deepEqual(await page.locator('.composer-image img').evaluateAll((images) => images.map((image) => image.alt)), ['queue-added.png', originalImage.name])
    assert.equal(api.state.writes.filter((entry) => entry.path.endsWith('/edit/update')).length, 1)
  }, { queued: true })
  await scenario('canceling a queue edit invalidates an attachment still being read', async (page) => {
    await input(page).fill('Parked normal draft')
    await editQueue(page)
    await page.evaluate(() => { const read = FileReader.prototype.readAsDataURL; FileReader.prototype.readAsDataURL = function(...args) { window.releaseCancelledQueueRead = () => read.apply(this, args) } })
    await paste(page, '', true, 'cancelled-queue.png')
    await page.waitForFunction(() => window.releaseCancelledQueueRead)
    await page.getByRole('button', { name: '取消修改排队消息', exact: true }).click()
    await page.locator('.composer-edit-bar').waitFor({ state: 'detached' })
    await page.evaluate(() => window.releaseCancelledQueueRead())
    assert.equal(await input(page).inputValue(), 'Parked normal draft')
    await editQueue(page)
    await page.waitForTimeout(500)
    assert.equal(await page.locator('.attachment-job').filter({ hasText: 'cancelled-queue.png' }).count(), 0)
    assert.equal(await page.locator('.composer-image img[alt="cancelled-queue.png"]').count(), 0)
    assert.equal(api.state.writes.filter((entry) => entry.path.endsWith('/edit/update')).length, 0)
  }, { queued: true })
  await scenario('merge limits reject the operation without trimming saved or current attachments', async (page) => {
    await input(page).fill('Image source'); await paste(page, '', true); await page.locator('.composer-image img').waitFor(); await stash(page)
    await page.evaluate(async (image) => window.imageDrafts.saveComposerImageDraft('thread:annotation-alpha', Array.from({ length: 8 }, (_, index) => ({ ...image, name: 'kept-' + index + '.png' }))), originalImage)
    await page.waitForFunction(() => document.querySelectorAll('.composer-image img').length === 8)
    await choose(page, 'Image source'); await page.getByRole('button', { name: '合并到当前稿', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '附件数量超限' }).waitFor()
    assert.equal(await page.locator('.composer-image img').count(), 8)
    assert.equal((await payload(page, (await saved(page))[0].id)).payload.images.length, 1); assert.equal(submissions().length, 0)
  })
  await scenario('a connection generation change cannot let an old save clear new input or leave stale preview', async (page) => {
    await input(page).fill('Old version')
    await page.evaluate(() => { window.draftControls.hold = true })
    await page.getByRole('button', { name: '暂存', exact: true }).click()
    await page.waitForFunction(() => window.draftControls.release)
    await page.evaluate(() => { window.draftControls.version = 'fixture-v2' })
    await input(page).fill('New version input')
    await page.evaluate(() => { window.draftControls.hold = false; window.draftControls.release() })
    await page.waitForFunction(async (binding) => (await window.draftShelf.listDraftItems(binding)).length === 1, target())
    assert.equal(await input(page).inputValue(), 'New version input')
    await box(page); assert.equal(await page.locator('.draft-shelf-preview').count(), 0)
    assert.equal((await payload(page, (await saved(page))[0].id)).sourceVersion, 'fixture-v1')
    assert.equal(submissions().length, 0)
  })
  await scenario('failure of the second atomic store write rolls back the first and never clears input', async (page) => {
    await input(page).fill('Atomic full payload')
    await page.evaluate(() => {
      const original = IDBObjectStore.prototype.add
      let fail = true
      IDBObjectStore.prototype.add = function(...args) { if (fail && this.name === 'summaries') { fail = false; throw new DOMException('QA second-store quota', 'QuotaExceededError') } return original.apply(this, args) }
    })
    await page.getByRole('button', { name: '暂存', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'QA second-store quota' }).waitFor()
    assert.equal(await input(page).inputValue(), 'Atomic full payload'); assert.equal((await saved(page)).length, 0)
    const count = await page.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.open('devwisp-saved-drafts', 1)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => { const database = request.result; const count = database.transaction('items').objectStore('items').count(); count.onsuccess = () => { resolve(count.result); database.close() } }
    }))
    assert.equal(count, 0); await stash(page); assert.equal((await saved(page)).length, 1)
  })
  await scenario('English controls, keyboard dismissal and dark theme keep the draft and focus usable', async (page) => {
    await page.evaluate(() => window.setUiLanguage('en'))
    await input(page).fill('English draft')
    await page.getByRole('button', { name: 'Save draft', exact: true }).click()
    await page.getByRole('status').filter({ hasText: 'Draft saved' }).waitFor()
    await page.getByRole('button', { name: 'Drafts', exact: true }).click()
    await page.getByRole('dialog', { name: 'Drafts', exact: true }).waitFor()
    const background = await page.locator('.draft-shelf-panel').evaluate((element) => getComputedStyle(element).backgroundColor)
    assert.equal(background, 'rgb(25, 27, 32)')
    await page.keyboard.press('Escape'); await page.locator('.draft-shelf-panel').waitFor({ state: 'detached' })
    assert.equal(await page.getByRole('button', { name: 'Drafts', exact: true }).evaluate((element) => document.activeElement === element), true)
    assert.equal((await saved(page)).length, 1); assert.equal(submissions().length, 0)
  }, { theme: 'dark' })
  await scenario('non-secure HTTP origin supports image import and complete draft save/restore without secure UUID APIs', async (page) => {
    assert.equal(await page.evaluate(() => window.isSecureContext), false)
    assert.equal(await page.evaluate(() => typeof crypto.randomUUID), 'undefined')
    await input(page).fill('LAN draft'); await paste(page, '', true); await page.locator('.composer-image img').waitFor()
    await stash(page); await choose(page, 'LAN draft'); await page.getByRole('button', { name: '恢复到输入框', exact: true }).click()
    await page.locator('.draft-shelf-panel').waitFor({ state: 'detached' })
    assert.equal(await input(page).inputValue(), 'LAN draft')
    assert.equal(await page.locator('.composer-image img').getAttribute('src'), 'data:' + originalImage.mediaType + ';base64,' + originalImage.data)
    assert.equal(submissions().length, 0)
  }, { lan: true, theme: 'pixel' })
  await scenario('failed image reads keep a real original-file recovery item and retry without losing the draft', async (page) => {
    await input(page).fill('Read failure kept')
    await page.evaluate(() => { window.originalImageRead = FileReader.prototype.readAsDataURL; FileReader.prototype.readAsDataURL = function() { this.onerror?.(new ProgressEvent('error')) } })
    await paste(page, '', true); await page.getByRole('alert').filter({ hasText: '无法读取图片' }).waitFor()
    assert.equal(await input(page).inputValue(), 'Read failure kept'); assert.equal((await saved(page))[0].kind, 'reading-images')
    await page.evaluate(() => { FileReader.prototype.readAsDataURL = window.originalImageRead })
    await choose(page, 'Read failure kept'); await page.getByRole('button', { name: '合并到当前稿', exact: true }).click()
    await page.locator('.draft-shelf-panel').waitFor({ state: 'detached' })
    assert.equal(await input(page).inputValue(), 'Read failure kept'); assert.equal(await page.locator('.composer-image img').count(), 1)
    assert.equal(submissions().length, 0)
  })
  await scenario('a late image import after selecting another actual pane remains recoverable at its source', async (page) => {
    await input(page).fill('Alpha pending image')
    await page.evaluate(() => { const read = FileReader.prototype.readAsDataURL; FileReader.prototype.readAsDataURL = function(...args) { window.releaseImageRead = () => read.apply(this, args) } })
    await paste(page, '', true); await page.waitForFunction(() => window.releaseImageRead)
    await page.evaluate(() => { const pane = document.querySelector('[data-pane-index="1"] .conversation-pane'); pane.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0 })); pane.click() })
    await page.locator('[data-pane-index="1"] .conversation-pane--selected').waitFor()
    await input(page).fill('Beta pane input')
    await page.evaluate(() => window.releaseImageRead())
    assert.equal(await page.locator('.composer-image img').count(), 0)
    assert.equal(await input(page).inputValue(), 'Beta pane input')
    assert.equal((await saved(page))[0].kind, 'reading-images'); assert.equal((await saved(page, 'beta')).length, 0)
    assert.equal(submissions().length, 0)
  }, { panes: true })
  await scenario('an image write quota failure retains newly decoded bytes in the actual composer', async (page) => {
    await input(page).fill('Memory image kept')
    await page.evaluate(() => { const original = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = function(stores, mode, ...args) { if (this.name === 'devwisp-composer-drafts' && mode === 'readwrite') throw new DOMException('QA image write quota', 'QuotaExceededError'); return original.call(this, stores, mode, ...args) } })
    await paste(page, '', true); await page.getByRole('alert').filter({ hasText: '图片仍保留在输入框' }).waitFor()
    assert.equal(await input(page).inputValue(), 'Memory image kept')
    assert.equal(await page.locator('.composer-image img').getAttribute('src'), 'data:' + originalImage.mediaType + ';base64,' + originalImage.data)
    assert.equal((await saved(page))[0].kind, 'reading-images'); assert.equal(submissions().length, 0)
  })
  await scenario('local image preparation does not require remote validation; explicit draft operations still reject an invalid target', async (page) => {
    await input(page).fill('Local image target')
    const calls = await page.evaluate(() => window.draftControls.calls)
    await page.evaluate(() => { window.draftControls.invalid = true })
    await paste(page, '', true)
    await page.locator('.composer-image img').waitFor()
    await page.waitForFunction(() => !document.querySelector('button[aria-label="发送消息"]').disabled)
    assert.equal(await page.evaluate(() => window.draftControls.calls), calls)
    await page.getByRole('button', { name: '暂存', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '目标已切换' }).waitFor()
    assert.equal(await input(page).inputValue(), 'Local image target')
    assert.equal(await page.locator('.composer-image img').count(), 1)
    assert.equal(submissions().length, 0)
  })
  console.log(JSON.stringify({ scenarios: passed.length, pageErrors: errors, app: 'real App + MessageComposer + Hook/client', transport: 'loopback HTTP API/history mock', binding: 'explicit S0 fixture; production provider pending' }))
} finally { await browser?.close(); await server?.close(); await api?.close() }
