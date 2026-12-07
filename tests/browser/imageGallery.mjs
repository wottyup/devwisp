import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-image-gallery-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const errors = [], scenarios = []
let browser, server
try {
  await mkdir(reportDir, { recursive: true })
  await symlink(join(repo, 'src'), join(qa, 'src'), 'dir')
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'fixture.tsx'), (await readFile(new URL('./imageGallery.fixture.tsx', import.meta.url), 'utf8')).replaceAll('../../src/', './src/'))
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, publicDir: join(repo, 'public'), cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base', '@animate-ui/react/primitives/base-ui/drawer'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 701, isMobile: width < 701 })
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/**', route => route.fulfill({ json: {} }))
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    await page.locator('[data-gallery="engine-0"] .image-preview-button').first().waitFor()
    const sources = await page.evaluate(() => window.gallerySources)
    const dialog = page.locator('.image-preview-drawer[role="dialog"]:not([data-closed])')
    const check = async (index, count = 3) => {
      await page.waitForFunction(({ index, count }) => {
        const dialog = document.querySelector('.image-preview-drawer:not([data-closed])')
        return dialog?.querySelector('[role="status"]')?.textContent === `${index + 1} / ${count}`
      }, { index, count })
      await dialog.evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))) })
      assert.equal(await dialog.locator('.image-preview-drawer__body img').getAttribute('src'), sources[index])
      const panel = await dialog.boundingBox()
      const viewport = page.viewportSize()
      assert(Math.abs(panel.x + panel.width / 2 - viewport.width / 2) < 1 && Math.abs(panel.y + panel.height / 2 - viewport.height / 2) < 1, 'preview is centered outside contained messages and filtered composers')
      assert(Math.abs(panel.height - Math.min(viewport.height * .84, 840)) < 1, 'preview leaves space around the floating window')
      assert(await dialog.getByRole('button', { name: '关闭图片预览' }).evaluate(element => { const r = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }), 'close control is not clipped by the source message')
      const image = dialog.locator('.image-preview-drawer__body img')
      const size = await image.evaluate(async element => { await element.decode(); const rect = element.getBoundingClientRect(); return { width: rect.width, height: rect.height, naturalWidth: element.naturalWidth, naturalHeight: element.naturalHeight, fit: getComputedStyle(element).objectFit } })
      assert(size.width <= size.naturalWidth + 1 && size.height <= size.naturalHeight + 1, 'small originals retain their intrinsic size')
      assert(Math.abs(size.width / size.height - size.naturalWidth / size.naturalHeight) < .02, 'preview retains image aspect ratio')
      assert.equal(size.fit, 'contain', 'thumbnail crop styles must not affect preview')
      if (index > 0) assert(size.width > 230, 'large originals use the drawer rather than thumbnail width')
      assert.equal(await dialog.getByRole('button', { name: '上一张图片', exact: true }).isDisabled(), index === 0)
      assert.equal(await dialog.getByRole('button', { name: '下一张图片', exact: true }).isDisabled(), index === count - 1)
    }
    for (const kind of ['engine-0', 'engine-1', 'engine-2', 'engine-3', 'draft', 'queue']) {
      const thumbnail = page.locator(`[data-gallery="${kind}"] .image-preview-button`).nth(1)
      await thumbnail.click(); await check(1)
      assert(await dialog.evaluate(element => element.classList.contains('app-drawer')))
      if (width === 1280 && kind === 'engine-0') {
        const before = (await dialog.boundingBox()).width
        await dialog.getByRole('separator').press('ArrowLeft')
        assert((await dialog.boundingBox()).width > before)
        const resized = await dialog.boundingBox()
        const handle = await dialog.getByRole('separator').boundingBox()
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
        await page.mouse.down()
        await page.mouse.move(handle.x + handle.width / 2 - 12, handle.y + handle.height / 2)
        await page.mouse.up()
        assert(Math.abs((await dialog.boundingBox()).width - resized.width - 24) < 1, 'centered resizing follows the dragged edge on both sides')
        await check(1)
        await dialog.getByRole('button', { name: '关闭图片预览' }).focus()
      }
      if (kind === 'engine-0') {
        await page.setViewportSize({ width, height: 600 }); await check(1)
        await page.setViewportSize({ width, height: 900 }); await check(1)
      }
      await page.keyboard.press('ArrowRight'); await check(2)
      await page.keyboard.press('ArrowRight'); await check(2)
      await page.keyboard.press('ArrowLeft'); await check(1)
      for (const shortcut of ['Control+ArrowRight', 'Meta+ArrowLeft', 'Shift+ArrowRight']) { await page.keyboard.press(shortcut); await check(1) }
      await page.keyboard.press('ArrowLeft'); await check(0)
      await page.keyboard.press('ArrowLeft'); await check(0)
      await dialog.getByRole('button', { name: '下一张图片', exact: true }).click(); await check(1)
      await dialog.getByRole('button', { name: '上一张图片', exact: true }).click(); await check(0)
      await page.keyboard.press('ArrowRight'); await check(1)
      await dialog.getByRole('button', { name: '下一张图片', exact: true }).click(); await check(2)
      await page.keyboard.press('ArrowLeft'); await check(1)
      await page.keyboard.press('Escape'); await page.locator('.image-preview-drawer').waitFor({ state: 'detached' })
      assert(await thumbnail.evaluate(element => document.activeElement === element), `${kind}: focus restoration`)
      await thumbnail.click(); await check(1)
      assert(await dialog.evaluate(element => element.classList.contains('app-drawer')))
      if (width === 1280 && kind === 'engine-0') {
        const before = (await dialog.boundingBox()).width
        await dialog.getByRole('separator').press('ArrowLeft')
        assert((await dialog.boundingBox()).width > before)
        await check(1)
        await dialog.getByRole('button', { name: '关闭图片预览' }).focus()
      }
      await dialog.getByRole('button', { name: '关闭图片预览' }).click(); await page.locator('.image-preview-drawer').waitFor({ state: 'detached' })
      scenarios.push({ width, kind, correctStart: true, keyboard: true, boundaries: true, modifiers: true, controls: true, escape: true, reopened: true, focusRestored: true })
    }
    assert.equal(await page.locator('[data-gallery="draft"] .composer-image').count(), 3)
    assert.equal(await page.locator('[data-gallery="queue"] .composer-queue__item').count(), 2)
    const separate = page.locator('[data-gallery="separate"] .image-preview-button').first()
    await separate.click()
    assert.equal(await dialog.locator('[role="status"]').innerText(), '1 / 2')
    assert.equal(await dialog.locator('.image-preview-drawer__body img').getAttribute('src'), sources[2])
    await page.keyboard.press('ArrowLeft')
    assert.equal(await dialog.locator('[role="status"]').innerText(), '1 / 2')
    await page.keyboard.press('ArrowRight')
    assert.equal(await dialog.locator('.image-preview-drawer__body img').getAttribute('src'), sources[0])
    await page.keyboard.press('Escape'); await page.locator('.image-preview-drawer').waitFor({ state: 'detached' })
    const single = page.locator('[data-gallery="single"] .image-preview-button')
    await single.click(); assert.equal(await dialog.locator('.image-preview-drawer__navigation').count(), 0)
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft')
    assert.equal(await dialog.locator('.image-preview-drawer__body img').getAttribute('src'), sources[0])
    await page.mouse.click(3, 3); await page.locator('.image-preview-drawer').waitFor({ state: 'detached' })
    assert(await single.evaluate(element => document.activeElement === element))
    assert.deepEqual(await page.evaluate(() => window.galleryKeyLog), [], 'preview arrows must not reach chat shortcuts')
    for (const theme of ['dark', 'light', 'warm', 'retro', 'chinese-retro', 'pixel', 'custom']) {
      await page.evaluate(theme => window.gallerySetTheme(theme), theme)
      await page.locator('[data-gallery="engine-0"] .image-preview-button').first().click()
      await check(0)
      const bounds = await dialog.evaluate(element => {
        const rect = element.getBoundingClientRect()
        return { x: rect.x, right: rect.right, bottom: rect.bottom, controls: [...element.querySelectorAll('button, [role="status"]')].filter(button => button.checkVisibility()).map(button => { const r = button.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom } }) }
      })
      assert(bounds.x >= 0 && bounds.right <= width && bounds.bottom <= 900, `${theme}: viewport`)
      assert(bounds.controls.every(control => control.left >= bounds.x && control.right <= bounds.right), `${theme}: controls clipped`)
      if (theme === 'warm') await page.screenshot({ path: join(reportDir, `${width}-warm.png`) })
      await page.keyboard.press('Escape'); await page.locator('.image-preview-drawer').waitFor({ state: 'detached' })
    }
    await page.evaluate(() => window.gallerySetLanguage('en'))
    await page.locator('[data-gallery="engine-0"] .image-preview-button').nth(1).click()
    assert.equal(await dialog.getByRole('button', { name: 'Previous image', exact: true }).count(), 1)
    assert.equal(await dialog.getByRole('button', { name: 'Next image', exact: true }).count(), 1)
    assert.equal(await dialog.locator('[role="status"]').getAttribute('aria-label'), 'Image 2 of 3')
    await page.keyboard.press('ArrowRight')
    assert.equal(await dialog.locator('[role="status"]').getAttribute('aria-label'), 'Image 3 of 3')
    await page.keyboard.press('Escape'); await page.locator('.image-preview-drawer').waitFor({ state: 'detached' })
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.evaluate(() => window.galleryOutsideKeys), 1, 'normal shortcuts restored after close')
    scenarios.push({ width, messageIsolation: true, singleImage: true, backdrop: true, draftAndQueueUnchanged: true, themes: 7, english: true, keyboardIsolation: true })
    await page.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(reportDir, 'browser.json'), JSON.stringify({ scenarios, errors }, null, 2))
  console.log(JSON.stringify({ passed: scenarios.length, reportDir }))
} catch (error) { console.error(JSON.stringify({ pageErrors: errors })); throw error } finally { await browser?.close(); await server?.close(); await rm(qa, { recursive: true, force: true }) }
