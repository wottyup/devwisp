import assert from 'node:assert/strict'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir } from 'node:fs/promises'
import { startAnnotationApiMock, originalImage } from './annotationApiMock.mjs'
const module = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const chromium = module.chromium ?? module.default.chromium
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const errors = [], passed = []
let server, browser, api
try {
  api = await startAnnotationApiMock()
  server = await createServer({ root: repo, configFile: false, cacheDir: join(repo, 'artifacts/s1-r01-api/vite-cache'), plugins: [react()],
    server: { host: '127.0.0.1', port: 46122, watch: { ignored: ['**/artifacts/**'] }, proxy: { '/api': api.origin }, fs: { allow: [repo, dirname(repo)] } },
    optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] } })
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox'] })
  const url = `${server.resolvedUrls.local[0]}tests/features/composer/annotationApp.html`
  const submissions = () => api.state.writes.filter((entry) => entry.path.endsWith('/submit') || entry.path.endsWith('/turns'))
  const readDraft = (page, label = 'alpha') => page.evaluate((id) => window.annotationDrafts.readComposerImageDraft(`thread:annotation-${id}`), label)
  const originalBubble = (page, label = 'alpha') => page.locator(`article[data-message-id="${label}-original"]`)
  const input = (page) => page.locator('.message-composer textarea:visible')
  async function scenario(name, run, { mobile = false, panes = false } = {}) {
    api.reset()
    const sockets = new Set()
    const context = await browser.newContext({ viewport: { width: mobile ? 390 : 1440, height: 900 }, hasTouch: mobile, isMobile: mobile })
    await context.addInitScript(({ panes }) => {
      localStorage.setItem('devwisp-token', 'annotation-local-api-fixture')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme: 'light' }))
      if (!sessionStorage.getItem('annotation-app-seeded')) {
        sessionStorage.setItem('annotation-app-seeded', 'true')
        sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: panes ? [0, 1] : [0], selectedPaneIndex: 0,
          threadIdsByPane: { 0: 'annotation-alpha', ...(panes ? { 1: 'annotation-beta' } : {}) }, enginesByPane: { 0: 'codex', ...(panes ? { 1: 'codex' } : {}) },
          panes: [{ kind: 'chat', index: 0 }, ...(panes ? [{ kind: 'chat', index: 1 }] : [])], selectedWorkspacePane: 'chat:0' }))
      }
    }, { panes })
    await context.routeWebSocket('**/api/v1/codex/ws*', (socket) => {
      socket.onMessage((raw) => { if (JSON.parse(String(raw)).type === 'codex.client.hello') { sockets.add(socket); socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true })) } })
      socket.onClose(() => sockets.delete(socket))
    })
    api.state.emit = (event) => { for (const socket of sockets) socket.send(JSON.stringify(event)) }
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', (reason) => errors.push(reason.message))
    try {
      await page.goto(url)
      await input(page).waitFor()
      await originalBubble(page).locator('.image-preview-button').waitFor()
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
  async function open(page, label = 'alpha') {
    const thumb = originalBubble(page, label).locator('.image-preview-button')
    assert.equal(await thumb.getAttribute('title'), null)
    assert.ok(await thumb.getAttribute('data-tooltip'))
    await thumb.click()
    await page.getByRole('button', { name: '标注', exact: true }).click()
    await page.locator('.image-annotation__surface').waitFor()
  }
  async function draw(page) {
    const box = await page.locator('.image-annotation__surface').boundingBox()
    await page.mouse.move(box.x + box.width * .1, box.y + box.height * .1); await page.mouse.down()
    await page.mouse.move(box.x + box.width * .4, box.y + box.height * .4, { steps: 5 }); await page.mouse.up()
  }
  async function save(page) {
    await page.getByRole('button', { name: '保存标注', exact: true }).click()
    await page.locator('.image-annotation').waitFor({ state: 'detached' })
  }
  async function holdExport(page) {
    await page.evaluate(() => {
      const original = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function(callback, ...args) { original.call(this, (blob) => { window.releaseAnnotationExport = () => callback(blob) }, ...args) }
    })
    await page.getByRole('button', { name: '保存标注', exact: true }).click()
    await page.waitForFunction(() => window.releaseAnnotationExport)
  }
  async function switchThread(page, label) {
    await page.evaluate((name) => {
      const button = [...document.querySelectorAll('button.thread-row')].find((element) => element.textContent.includes(`${name} history`))
      if (!button) throw new Error(`Missing thread ${name}`)
      button.click()
    }, label === 'alpha' ? 'Alpha' : 'Beta')
    await page.locator(`.conversation-pane--selected article[data-message-id="${label}-original"]`).waitFor()
  }
  for (const mobile of [false, true]) await scenario(`real App → HTTP request once → canonical image history after reload (${mobile ? 'mobile' : 'desktop'})`, async (page) => {
    await input(page).fill('Keep my text')
    const before = await originalBubble(page).locator('.image-preview-button img').getAttribute('src')
    await open(page); await draw(page); await save(page)
    const images = await readDraft(page)
    assert.equal(images.length, 1); assert.notEqual(images[0].data, originalImage.data)
    assert.equal(await originalBubble(page).locator('.image-preview-button img').getAttribute('src'), before)
    assert.equal(await input(page).inputValue(), 'Keep my text'); assert.equal(submissions().length, 0)
    // Inspect the edited pixel, independently of the vector overlay and request metadata.
    const pixel = await page.evaluate(async (attachment) => {
      const image = new Image(); image.src = `data:${attachment.mediaType};base64,${attachment.data}`; await image.decode()
      const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0)
      return Array.from(context.getImageData(80, 120, 1, 1).data)
    }, images[0])
    assert.ok(pixel[0] > 200 && pixel[1] < 110)
    await input(page).fill('Inspect annotated history image')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('body').textContent.includes('Local API mock reply'))
    assert.equal(submissions().length, 1)
    assert.deepEqual(submissions()[0].body.images, images)
    assert.match(submissions()[0].path, /annotation-alpha\/(?:submit|turns)$/)
    assert.equal(api.state.threads[0].turns[0].items[0].content[1].data, originalImage.data)
    const historyReads = api.state.reads.filter((path) => path.endsWith('/threads/annotation-alpha')).length
    await page.reload(); await originalBubble(page).locator('.image-preview-button').waitFor()
    await page.locator('.chat-message__images img').filter({ visible: true }).first().waitFor()
    await page.waitForFunction((data) => [...document.querySelectorAll('.chat-message__images img')].some((image) => image.getAttribute('src') === `data:image/png;base64,${data}`), images[0].data)
    assert.ok(api.state.reads.filter((path) => path.endsWith('/threads/annotation-alpha')).length > historyReads)
    assert.equal(submissions().length, 1)
    if (process.env.DEVWISP_BROWSER_REPORT_DIR) { await mkdir(process.env.DEVWISP_BROWSER_REPORT_DIR, { recursive: true }); await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, mobile ? 'history-mobile.png' : 'history-desktop.png') }) }
  }, { mobile })
  await scenario('cancel changes neither the original image nor existing draft and makes no request', async (page) => {
    await input(page).fill('untouched draft')
    const before = await readDraft(page)
    await open(page); await draw(page); await page.keyboard.press('Escape')
    await page.locator('.image-annotation').waitFor({ state: 'detached' })
    assert.deepEqual(await readDraft(page), before); assert.equal(await input(page).inputValue(), 'untouched draft')
    assert.equal(submissions().length, 0)
  })
  await scenario('history image read failure preserves the draft, can reload and cancel', async (page) => {
    await input(page).fill('keep during read error')
    await page.evaluate(() => {
      window.savedImageConstructor = window.Image
      window.Image = function() { const image = new window.savedImageConstructor(); Object.defineProperty(image, 'src', { set() { image.setAttribute('src', 'data:image/png;base64,AAAA') } }); return image }
    })
    await originalBubble(page).locator('.image-preview-button').click(); await page.getByRole('button', { name: '标注', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '无法读取图片' }).waitFor()
    await page.evaluate(() => { window.Image = window.savedImageConstructor })
    await page.getByRole('button', { name: '重新读取图片', exact: true }).click()
    await page.locator('.image-annotation__surface').waitFor()
    await page.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal(await input(page).inputValue(), 'keep during read error'); assert.deepEqual(await readDraft(page), []); assert.equal(submissions().length, 0)
  })
  await scenario('save quota failure keeps marks and draft; retry appends exactly one image', async (page) => {
    await input(page).fill('keep during quota')
    await open(page); await draw(page)
    await page.evaluate(() => { const transaction = IDBDatabase.prototype.transaction; let fail = true; IDBDatabase.prototype.transaction = function(...args) { if (fail && args[1] === 'readwrite') { fail = false; throw new DOMException('QA annotation quota', 'QuotaExceededError') } return transaction.apply(this, args) } })
    await page.getByRole('button', { name: '保存标注', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'QA annotation quota' }).waitFor()
    assert.equal(await page.locator('.image-annotation__surface path').count(), 1); assert.deepEqual(await readDraft(page), [])
    await save(page)
    assert.equal((await readDraft(page)).length, 1); assert.equal(await input(page).inputValue(), 'keep during quota'); assert.equal(submissions().length, 0)
  })
  await scenario('reading the exported file can fail and retry without changing the source or draft', async (page) => {
    await input(page).fill('keep during file read failure')
    await open(page); await draw(page)
    await page.evaluate(() => { window.originalReadAsDataURL = FileReader.prototype.readAsDataURL; FileReader.prototype.readAsDataURL = function() { this.onerror?.(new ProgressEvent('error')) } })
    await page.getByRole('button', { name: '保存标注', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '读取标注结果失败' }).waitFor()
    assert.equal(await page.locator('.image-annotation__surface path').count(), 1); assert.deepEqual(await readDraft(page), [])
    await page.evaluate(() => { FileReader.prototype.readAsDataURL = window.originalReadAsDataURL })
    await save(page)
    assert.equal((await readDraft(page)).length, 1); assert.equal(await input(page).inputValue(), 'keep during file read failure'); assert.equal(submissions().length, 0)
  })
  await scenario('a full draft rejects the append without evicting any image and can retry after explicit removal', async (page) => {
    await page.evaluate(async (original) => window.annotationDrafts.saveComposerImageDraft('thread:annotation-alpha', Array.from({ length: 8 }, (_, index) => ({ ...original, name: `kept-${index}.png` }))), originalImage)
    await page.waitForFunction(() => document.querySelectorAll('.composer-images img').length === 8)
    const before = await readDraft(page)
    await open(page); await draw(page)
    await page.getByRole('button', { name: '保存标注', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '原草稿的图片数量已达上限' }).waitFor()
    assert.deepEqual(await readDraft(page), before)
    await page.evaluate(() => document.querySelector('.composer-image__remove').click())
    await page.waitForFunction(() => document.querySelectorAll('.composer-images img').length === 7)
    await save(page)
    const after = await readDraft(page)
    assert.equal(after.length, 8); assert.deepEqual(after.slice(0, 7), before.slice(1)); assert.match(after[7].name, /annotated\.png$/)
    assert.equal(submissions().length, 0)
  })
  await scenario('late result after a conversation switch appends to the original scope and preserves both drafts', async (page) => {
    await input(page).fill('alpha text')
    await open(page); await draw(page); await holdExport(page)
    await switchThread(page, 'beta')
    await page.evaluate(() => window.releaseAnnotationExport())
    await page.locator('.image-annotation').waitFor({ state: 'detached' })
    assert.equal((await readDraft(page)).length, 1); assert.deepEqual(await readDraft(page, 'beta'), [])
    assert.equal(await input(page).inputValue(), '')
    await switchThread(page, 'alpha'); assert.equal(await input(page).inputValue(), 'alpha text')
    assert.equal(await page.locator('.composer-images img').count(), 1); assert.equal(submissions().length, 0)
  })
  await scenario('window switch and a concurrent newer attachment do not retarget or overwrite the late result', async (page) => {
    await open(page); await draw(page); await holdExport(page)
    await page.evaluate(async (original) => {
      await window.annotationDrafts.saveComposerImageDraft('thread:annotation-alpha', [{ ...original, name: 'newer.png' }])
      const pane = document.querySelector('[data-pane-index="1"] .conversation-pane')
      pane.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 0 }))
      pane.click()
    }, originalImage)
    await page.locator('[data-pane-index="1"] .conversation-pane--selected').waitFor()
    await page.evaluate(() => window.releaseAnnotationExport())
    await page.locator('.image-annotation').waitFor({ state: 'detached' })
    const images = await readDraft(page)
    assert.equal(images.length, 2); assert.equal(images[0].name, 'newer.png'); assert.match(images[1].name, /annotated\.png$/)
    assert.deepEqual(await readDraft(page, 'beta'), []); assert.equal(submissions().length, 0)
  }, { panes: true })
  await scenario('another actual App tab can add an attachment while the first tab exports without losing either image', async (page) => {
    await open(page); await draw(page); await holdExport(page)
    const other = await page.context().newPage()
    other.on('pageerror', (reason) => errors.push(reason.message))
    try {
      await other.goto(url); await input(other).waitFor(); await originalBubble(other).locator('.image-preview-button').waitFor()
      await input(other).evaluate((element, original) => {
        const clipboard = new DataTransfer()
        clipboard.items.add(new File([Uint8Array.from(atob(original.data), (character) => character.charCodeAt(0))], 'newer-tab.png', { type: original.mediaType }))
        element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
      }, originalImage)
      await other.locator('.composer-images img').waitFor()
      assert.equal((await readDraft(other))[0].name, 'newer-tab.png')
      await page.evaluate(() => window.releaseAnnotationExport())
      await page.locator('.image-annotation').waitFor({ state: 'detached' })
      const images = await readDraft(other)
      assert.equal(images.length, 2); assert.equal(images[0].name, 'newer-tab.png'); assert.match(images[1].name, /annotated\.png$/)
      assert.equal(submissions().length, 0)
    } finally { await other.close() }
  })
  await scenario('revoked original target keeps the editor and does not create a draft elsewhere', async (page) => {
    await open(page); await draw(page); await holdExport(page)
    await page.evaluate(() => { window.invalidAnnotationTargets.add('annotation-alpha'); window.releaseAnnotationExport() })
    await page.getByRole('alert').filter({ hasText: '原目标草稿已不可用' }).waitFor()
    assert.deepEqual(await readDraft(page), []); assert.deepEqual(await readDraft(page, 'beta'), []); assert.equal(submissions().length, 0)
    await page.evaluate(() => window.invalidAnnotationTargets.delete('annotation-alpha'))
    // Restore encoding too: the first export was intentionally held.
    await page.getByRole('button', { name: '取消', exact: true }).click()
  })
  console.log(JSON.stringify({ scenarios: passed.length, pageErrors: errors, app: 'unmodified App + DevWispPage + useDevWisp + client', transport: 'local HTTP API/history mock, mocked WebSocket events', pending: 'S0 production host/source binding; real engines and Android' }))
} finally { await browser?.close(); await server?.close(); await api?.close() }
