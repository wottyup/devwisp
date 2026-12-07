import assert from 'node:assert/strict'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
const browserModule = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const { chromium } = browserModule.default || browserModule
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const results = [], errors = []
let server, browser
const screenshotDir = process.env.DEVWISP_BROWSER_REPORT_DIR
const cacheDir = await mkdtemp(join(tmpdir(), 'devwisp-annotation-drawer-'))
try {
  server = await createServer({ root: repo, configFile: false, plugins: [react()], cacheDir, optimizeDeps: { entries: ['tests/features/composer/annotation.html'] },
    server: { host: '127.0.0.1', port: 46121, fs: { allow: [repo, dirname(repo)] } } })
  await server.listen()
  const address = server.httpServer.address()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE || undefined, args: ['--no-sandbox'] })
  const url = `http://127.0.0.1:${address.port}/tests/features/composer/annotation.html`
  async function scenario(name, test, mobile = false) {
    const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: mobile })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (reason) => errors.push(reason.message))
    await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
    try {
      await page.goto(url, { timeout: 60000 })
      await page.waitForFunction(() => window.ready)
      await page.locator('.composer-images img').waitFor()
      await test(page)
      assert.deepEqual(errors, [])
      results.push(name)
      console.log(`PASS ${name}`)
    } catch (reason) {
      console.error({ scenario: name, pageErrors: errors, alerts: await page.getByRole('alert').allTextContents() })
      throw reason
    } finally { await context.close() }
  }
  async function open(page) {
    await page.locator('.composer-images .image-preview-button').first().click()
    assert.equal(await page.getByRole('button', { name: '标注', exact: true }).evaluate((element) => element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth), true)
    await page.getByRole('button', { name: '标注', exact: true }).click()
    await page.locator('.image-annotation__surface').waitFor()
  }
  async function draw(page, from = [.1, .1], to = [.4, .4]) {
    await page.locator('.image-annotation-drawer').evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))) })
    const box = await page.locator('.image-annotation__surface').boundingBox()
    await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1])
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 8 })
    await page.mouse.up()
  }
  const marks = (page) => page.locator('.image-annotation__surface svg > path, .image-annotation__surface svg > text, .image-annotation__surface svg > g')
  const images = (page, scope = 'a1:alpha') => page.evaluate((key) => window.readComposerImageDraft(key), scope)
  async function save(page) {
    await page.getByRole('button', { name: '保存标注', exact: true }).click()
    await page.locator('.image-annotation').waitFor({ state: 'detached' })
  }
  async function pixel(page, image, x, y) {
    return page.evaluate(async ({ image, x, y }) => {
      const loaded = new Image(); loaded.src = `data:${image.mediaType};base64,${image.data}`; await loaded.decode()
      const canvas = document.createElement('canvas'); canvas.width = loaded.naturalWidth; canvas.height = loaded.naturalHeight
      const context = canvas.getContext('2d'); context.drawImage(loaded, 0, 0)
      return { width: canvas.width, height: canvas.height, pixel: Array.from(context.getImageData(x, y, 1, 1).data) }
    }, { image, x, y })
  }
  await scenario('preview → all tools, history, full-resolution export, re-edit and original preservation', async (page) => {
    const before = await images(page)
    await open(page)
    await draw(page)
    assert.equal(await marks(page).count(), 1)
    await page.getByRole('button', { name: '箭头', exact: true }).click(); await draw(page, [.2, .2], [.5, .5])
    await page.getByRole('button', { name: '画笔', exact: true }).click()
    await page.getByRole('button', { name: '蓝色', exact: true }).click()
    await page.getByLabel('标注粗细', { exact: true }).selectOption('8')
    await draw(page, [.2, .6], [.7, .6])
    assert.equal(await marks(page).last().getAttribute('stroke'), '#2563eb')
    await page.getByRole('button', { name: '文字', exact: true }).click()
    await page.locator('.image-annotation__surface').click({ position: { x: 60, y: 50 } })
    await page.getByRole('textbox', { name: '标注文字' }).fill('你好 <script> plain text')
    await page.getByRole('button', { name: '添加文字', exact: true }).click()
    assert.equal(await marks(page).count(), 4)
    await page.getByRole('button', { name: '清除标注', exact: true }).click(); assert.equal(await marks(page).count(), 0)
    await page.getByRole('button', { name: '撤销', exact: true }).click(); assert.equal(await marks(page).count(), 4)
    await page.getByRole('button', { name: '重做', exact: true }).click(); assert.equal(await marks(page).count(), 0)
    await page.getByRole('button', { name: '撤销', exact: true }).click()
    if (screenshotDir) { await mkdir(screenshotDir, { recursive: true }); await page.screenshot({ path: join(screenshotDir, 'annotation-desktop.png') }) }
    await save(page)
    const after = await images(page)
    assert.equal(after.length, 1); assert.equal(after[0].name, 'original-annotated.png'); assert.notEqual(after[0].data, before[0].data)
    const exported = await pixel(page, after[0], 80, 150)
    assert.equal(exported.width, 800); assert.equal(exported.height, 600)
    assert.ok(exported.pixel[0] > 200 && exported.pixel[1] < 110)
    assert.deepEqual(await page.evaluate(() => window.original), before[0])
    assert.equal((await images(page, 'a1:beta'))[0].name, 'beta.png')
    await open(page); await draw(page); await save(page)
    assert.notEqual((await images(page))[0].data, after[0].data)
    assert.equal(await page.evaluate(() => window.sends.length), 0)
  })
  await scenario('cancel and Escape never change the draft or send', async (page) => {
    const before = await images(page)
    await open(page); await draw(page); await page.keyboard.press('Escape')
    await page.locator('.image-annotation').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.composer-images .image-preview-button').first().evaluate((element) => element === document.activeElement), true)
    assert.deepEqual(await images(page), before)
    assert.equal(await page.evaluate(() => window.sends.length), 0)
    await open(page); await draw(page); await page.getByRole('button', { name: '取消', exact: true }).click()
    assert.deepEqual(await images(page), before)
  })
  await scenario('zoom keeps natural coordinates and exported pixels aligned', async (page) => {
    await open(page)
    await page.getByRole('button', { name: '放大', exact: true }).click()
    await draw(page, [.1, .1], [.3, .3])
    const path = await marks(page).first().getAttribute('d')
    const numbers = path.match(/-?\d+(?:\.\d+)?/g).map(Number)
    assert.ok(Math.abs(numbers[0] - 80) < 2 && Math.abs(numbers[1] - 60) < 2)
    await save(page)
    const result = await pixel(page, (await images(page))[0], 80, 100)
    assert.ok(result.pixel[0] > 200 && result.pixel[1] < 110)
  })
  await scenario('async export stays in the original draft after switching chats', async (page) => {
    const beta = await images(page, 'a1:beta')
    await open(page); await draw(page)
    await page.evaluate(() => { const original = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function(cb, ...args) { original.call(this, (blob) => { window.finishExport = () => cb(blob) }, ...args) } })
    await page.getByRole('button', { name: '保存标注', exact: true }).click()
    await page.waitForFunction(() => window.finishExport)
    await page.evaluate(() => window.switchScope('a1:beta'))
    await page.waitForFunction(() => document.querySelector('main > p').textContent.includes('beta'))
    await page.evaluate(() => window.finishExport())
    await page.locator('.image-annotation').waitFor({ state: 'detached' })
    assert.equal((await images(page))[0].name, 'original-annotated.png')
    assert.deepEqual(await images(page, 'a1:beta'), beta)
    assert.equal(await page.evaluate(() => window.sends.length), 0)
  })
  await scenario('deletion while exporting rejects the result without resurrecting the attachment', async (page) => {
    await open(page); await draw(page)
    await page.evaluate(() => { const original = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function(cb, ...args) { original.call(this, (blob) => { window.finishExport = () => cb(blob) }, ...args) } })
    await page.getByRole('button', { name: '保存标注', exact: true }).click(); await page.waitForFunction(() => window.finishExport)
    await page.evaluate(async () => { await window.saveComposerImageDraft('a1:alpha', []); window.finishExport() })
    await page.getByRole('alert').filter({ hasText: '原草稿的图片已变更或移除' }).waitFor()
    assert.equal(await marks(page).count(), 1); assert.deepEqual(await images(page), [])
  })
  await scenario('storage quota failure retains marks and succeeds on retry', async (page) => {
    await open(page); await draw(page)
    await page.evaluate(() => { const original = IDBDatabase.prototype.transaction; let fail = true; IDBDatabase.prototype.transaction = function(...args) { if (fail && args[1] === 'readwrite') { fail = false; throw new DOMException('QA quota exceeded', 'QuotaExceededError') } return original.apply(this, args) } })
    await page.getByRole('button', { name: '保存标注', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'QA quota exceeded' }).waitFor()
    assert.equal(await marks(page).count(), 1); assert.equal((await images(page))[0].name, 'original.png')
    await save(page); assert.equal((await images(page))[0].name, 'original-annotated.png')
  })
  await scenario('encoding failure retains editor and input, then retries', async (page) => {
    await open(page); await draw(page)
    await page.evaluate(() => { window.originalToBlob = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function(cb) { cb(null) } })
    await page.getByRole('button', { name: '保存标注', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '图片编码失败' }).waitFor()
    assert.equal(await marks(page).count(), 1); assert.equal((await images(page))[0].name, 'original.png')
    await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = window.originalToBlob }); await save(page)
  })
  await scenario('bad image read gives a reason and cancel leaves input intact', async (page) => {
    const before = await images(page)
    await page.evaluate(() => window.openDirect('data:image/png;base64,broken'))
    await page.getByRole('alert').filter({ hasText: '无法读取图片' }).waitFor()
    assert.equal(await page.getByRole('button', { name: '保存标注', exact: true }).isDisabled(), true)
    await page.getByRole('button', { name: '取消', exact: true }).click()
    assert.deepEqual(await images(page), before)
  })
  await scenario('revision protects an identical attachment removed and re-added in a second browser tab', async (page) => {
    const snapshot = await page.evaluate(() => window.readComposerImageDraftSnapshot('a1:alpha'))
    const other = await page.context().newPage()
    try {
      await other.goto(url); await other.waitForFunction(() => window.ready)
      await other.evaluate(async () => { await window.saveComposerImageDraft('a1:alpha', []); await window.saveComposerImageDraft('a1:alpha', [window.original]) })
      const result = await page.evaluate(async (before) => {
        try { await window.replaceComposerImageDraftImage('a1:alpha', before, 0, { ...window.original, name: 'wrong.png' }); return 'unexpected success' } catch (reason) { return reason.message }
      }, snapshot)
      assert.match(result, /已变更或移除/); assert.equal((await images(page))[0].name, 'original.png')
    } finally { await other.close() }
  })
  await scenario('annotated attachment survives refresh and uses the existing send callback exactly once', async (page) => {
    await open(page); await draw(page); await save(page)
    const annotated = (await images(page))[0]
    await page.reload(); await page.waitForFunction(() => window.ready)
    await page.locator('.composer-images img').waitFor()
    assert.equal(await page.locator('.composer-images img').getAttribute('src'), `data:image/png;base64,${annotated.data}`)
    await page.getByRole('textbox').first().fill('Please check the annotated image')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    await page.waitForFunction(() => window.sends.length === 1)
    const sends = await page.evaluate(() => window.sends)
    assert.deepEqual(sends[0].images, [annotated]); assert.equal(sends.length, 1)
  })
  await scenario('unmount during encoding still saves to the original durable draft', async (page) => {
    await open(page); await draw(page)
    await page.evaluate(() => { const original = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function(cb, ...args) { original.call(this, (blob) => { window.finishExport = () => cb(blob) }, ...args) } })
    await page.getByRole('button', { name: '保存标注', exact: true }).click(); await page.waitForFunction(() => window.finishExport)
    await page.evaluate(() => window.setComposerVisible(false))
    await page.locator('.image-annotation').waitFor({ state: 'detached' })
    await page.evaluate(() => window.finishExport())
    await page.waitForFunction(async () => (await window.readComposerImageDraft('a1:alpha'))[0].name === 'original-annotated.png')
    assert.equal(await page.evaluate(() => window.sends.length), 0)
  })
  async function editQueue(page) {
    await page.evaluate(() => window.queueImage())
    if (await page.locator('.composer-queue--collapsed').count()) await page.locator('.composer-queue__heading').click()
    await page.locator('.composer-queue__edit').click()
    await page.locator('.composer-edit-bar').waitFor()
  }
  await scenario('queue image edits stay out of the normal draft and wait for explicit queue confirmation', async (page) => {
    const original = await images(page)
    await editQueue(page); await open(page); await draw(page); await save(page)
    assert.deepEqual(await images(page), original); assert.deepEqual(await page.evaluate(() => window.captures), [])
    await page.getByRole('button', { name: '确定编辑消息', exact: true }).click()
    await page.waitForFunction(() => window.captures.length === 1)
    assert.equal(await page.evaluate(() => window.captures[0].input.images[0].name), 'original-annotated.png')
    assert.deepEqual(await images(page), original)
  })
  await scenario('late queue result cannot write into a cancelled and reopened edit of the same queue item', async (page) => {
    await editQueue(page); await open(page); await draw(page)
    await page.evaluate(() => { const original = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = function(cb, ...args) { original.call(this, (blob) => { window.finishExport = () => cb(blob) }, ...args) } })
    await page.getByRole('button', { name: '保存标注', exact: true }).click(); await page.waitForFunction(() => window.finishExport)
    await page.evaluate(() => window.cancelQueueEdit())
    await page.locator('.composer-edit-bar').waitFor({ state: 'detached' })
    await page.evaluate(() => document.querySelector('.composer-queue__edit').click())
    await page.locator('.composer-edit-bar').waitFor()
    await page.evaluate(() => window.finishExport())
    await page.getByRole('alert').filter({ hasText: '排队编辑目标已变更' }).waitFor()
    assert.equal(await page.locator('.composer-images img').getAttribute('alt'), 'original.png')
    assert.deepEqual(await page.evaluate(() => window.captures), [])
  })
  await scenario('feature-local English copy and dark/custom themes work without shared catalog edits', async (page) => {
    await page.evaluate(() => { window.setUiLanguage('en'); window.setTheme('dark') })
    await page.locator('.composer-images .image-preview-button').first().click()
    await page.getByRole('button', { name: 'Annotate', exact: true }).click()
    await page.getByRole('dialog', { name: 'Annotate image', exact: true }).waitFor()
    await page.locator('.image-annotation__surface').waitFor()
    assert.equal(await page.getByRole('button', { name: 'Rectangle', exact: true }).isEnabled(), true)
    const dark = await page.locator('.image-annotation').evaluate((element) => getComputedStyle(element).backgroundColor)
    assert.equal(dark, 'rgb(25, 27, 32)')
    await page.evaluate(() => window.setTheme('custom'))
    assert.equal(await page.getByRole('button', { name: 'Save annotation', exact: true }).isEnabled(), true)
    for (const [theme, background] of [['retro', 'rgb(243, 246, 248)'], ['pixel', 'rgb(15, 27, 43)'], ['chinese-retro', 'rgb(232, 243, 245)']]) {
      await page.evaluate((value) => window.setTheme(value), theme)
      await page.waitForFunction((expected) => getComputedStyle(document.querySelector('.image-annotation')).backgroundColor === expected, background)
    }
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  })
  await scenario('draft revisions remain compatible when LAN HTTP does not expose randomUUID', async (page) => {
    const result = await page.evaluate(async () => {
      Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined })
      await window.saveComposerImageDraft('a1:alpha', [window.original])
      const snapshot = await window.readComposerImageDraftSnapshot('a1:alpha')
      await window.replaceComposerImageDraftImage('a1:alpha', snapshot, 0, { ...window.original, name: 'fallback.png' })
      return { revision: snapshot.revision, name: (await window.readComposerImageDraft('a1:alpha'))[0].name }
    })
    assert.equal(typeof result.revision, 'string'); assert.equal(result.name, 'fallback.png')
  })
  await scenario('mobile touch, zoom, theme and long-image export', async (page) => {
    await page.evaluate(() => window.setTheme('warm'))
    await open(page)
    await page.getByRole('button', { name: '放大', exact: true }).click()
    await page.locator('.image-annotation-drawer').evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))) })
    const box = await page.locator('.image-annotation__surface').boundingBox()
    const session = await page.context().newCDPSession(page)
    const start = { x: box.x + box.width * .12, y: box.y + box.height * .12 }
    const end = { x: box.x + box.width * .35, y: box.y + box.height * .35 }
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    assert.equal(await marks(page).count(), 1)
    assert.equal(await page.locator('.image-annotation').evaluate((element) => element.scrollWidth <= element.clientWidth), true)
    if (screenshotDir) await page.screenshot({ path: join(screenshotDir, 'annotation-mobile.png') })
    await save(page)
    const result = await pixel(page, (await images(page))[0], 96, 120)
    assert.ok(result.pixel[0] > 200 && result.pixel[1] < 110)
    await page.evaluate(() => window.openDirect(`data:image/png;base64,${window.longImage.data}`))
    await page.locator('.image-annotation__surface').waitFor(); await draw(page)
    await save(page)
    const exported = await page.evaluate(async () => { const last = window.captures.at(-1); const bitmap = await createImageBitmap(new Blob([new Uint8Array(last.data)], { type: last.type })); return [bitmap.width, bitmap.height] })
    assert.deepEqual(exported, [400, 6000])
  }, true)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ scenarios: results.length, pageErrors: errors, validation: 'Real editor, composer and IndexedDB; fixture engine/send APIs.' }))
} finally {
  await browser?.close()
  await server?.close()
  await rm(cacheDir, { recursive: true, force: true })
}
