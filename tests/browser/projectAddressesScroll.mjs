import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const root = resolve(import.meta.dirname, '../..')
const temp = await mkdtemp('/tmp/devwisp-address-scroll-')
const output = process.env.DEVWISP_BROWSER_REPORT_DIR
const errors = [], checks = [], timings = []
let server, browser
try {
  if (output) await mkdir(output, { recursive: true })
  server = await createServer({ root, configFile: false, cacheDir: join(temp, 'vite'), plugins: [react()],
    server: { host: '127.0.0.1', port: 0, fs: { allow: [root, resolve(root, '../node_modules')] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox'] })
  for (const width of [1440, 700]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.message))
    const columns = Array.from({ length: 4 }, (_, index) => ({ id: 'column-' + index, name: 'Column ' + index }))
    const book = { revision: 1, updatedAt: null, columns, rows: Array.from({ length: 55 }, (_, index) => ({
      id: 'row-' + index, cells: Object.fromEntries(columns.map((column, columnIndex) => [column.id,
        columnIndex === 0 ? 'Project ' + index : 'https://example.com/' + ('project-' + index + '-').repeat(5)])),
    })) }
    await page.route('**/api/**', route => route.fulfill({ json: book }))
    await page.addInitScript(() => localStorage.setItem('devwisp.drawer-width.project-addresses.v1', '600'))
    try {
      await page.goto(server.resolvedUrls.local[0] + 'tests/browser/fixtures/projectAddresses.html', { waitUntil: 'domcontentloaded', timeout: 60000 })
      const grid = page.getByRole('region', { name: '项目地址表格', exact: true })
      await grid.waitFor({ timeout: 60000 })
      await grid.evaluate(element => {
        element.scrollLeft = 180
        window.addressWheelSamples = []
        element.addEventListener('wheel', event => {
          window.addressWheelStart = { x: element.scrollLeft, y: element.scrollTop, time: performance.now() }
        }, { capture: true, passive: true })
        // The component's native handler runs before this observer, in the same event.
        element.addEventListener('wheel', event => window.addressWheelSamples.push({
          ...window.addressWheelStart, afterX: element.scrollLeft, afterY: element.scrollTop,
          elapsed: performance.now() - window.addressWheelStart.time, prevented: event.defaultPrevented,
        }), { passive: true })
      })
      const bounds = await grid.boundingBox()
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 110)
      for (const delta of [120, -120, 60, -60]) {
        const count = await page.evaluate(() => window.addressWheelSamples.length)
        await page.keyboard.down('Shift')
        await page.mouse.wheel(0, delta)
        await page.keyboard.up('Shift')
        await page.waitForFunction(count => window.addressWheelSamples.length > count, count)
        const sample = await page.evaluate(() => window.addressWheelSamples.at(-1))
        assert.equal(sample.afterX - sample.x, delta, 'Shift+wheel moves horizontally within the wheel event')
        assert.equal(sample.afterY, sample.y, 'Shift+wheel keeps the vertical position')
        assert.equal(sample.prevented, true, 'cancel native scrolling to prevent delayed or doubled movement')
        timings.push({ width, delta, eventMs: sample.elapsed })
      }
      const settled = await grid.evaluate(element => element.scrollLeft)
      await page.waitForTimeout(200)
      assert.equal(await grid.evaluate(element => element.scrollLeft), settled, 'no trailing scroll animation after releasing Shift')
      await page.mouse.wheel(0, 120)
      await page.waitForFunction(() => document.querySelector('.project-addresses-grid-scroll').scrollTop > 0)
      assert.equal(await grid.evaluate(element => element.scrollLeft), settled, 'ordinary wheel still scrolls vertically')
      for (const [mode, expected] of [[1, 16], [2, await grid.evaluate(element => element.clientWidth)]]) {
        const result = await grid.evaluate((element, mode) => {
          element.scrollLeft = 0
          const event = new WheelEvent('wheel', { shiftKey: true, deltaY: 1, deltaMode: mode, bubbles: true, cancelable: true })
          element.dispatchEvent(event)
          return { x: element.scrollLeft, maximum: element.scrollWidth - element.clientWidth, prevented: event.defaultPrevented,
            lineHeight: parseFloat(getComputedStyle(element).lineHeight) || 16 }
        }, mode)
        assert.equal(result.x, Math.min(mode === 1 ? result.lineHeight : expected, result.maximum))
        assert.equal(result.prevented, true)
      }
      await grid.evaluate(element => { element.scrollLeft = 100 })
      const horizontal = await grid.evaluate(element => {
        const event = new WheelEvent('wheel', { shiftKey: true, deltaX: 50, deltaY: 0, bubbles: true, cancelable: true })
        element.dispatchEvent(event)
        return element.scrollLeft
      })
      assert.equal(horizontal, 150, 'browsers that report horizontal deltas are handled once')
      const zoom = await grid.evaluate(element => {
        const event = new WheelEvent('wheel', { shiftKey: true, ctrlKey: true, deltaY: 30, bubbles: true, cancelable: true })
        element.dispatchEvent(event)
        return { prevented: event.defaultPrevented, x: element.scrollLeft }
      })
      assert.deepEqual(zoom, { prevented: false, x: 150 }, 'preserve zoom shortcuts')
      await grid.evaluate(element => { element.scrollTop = 0; element.scrollLeft = 0 })
      await grid.locator('td.project-addresses-grid__cell').first().click()
      const editor = page.getByRole('textbox', { name: '编辑第 1 行，Column 0', exact: true })
      await editor.fill('Uncommitted cell draft')
      await page.keyboard.down('Shift'); await page.mouse.wheel(0, 100); await page.keyboard.up('Shift')
      assert.equal(await editor.inputValue(), 'Uncommitted cell draft', 'horizontal scrolling preserves the current edit')
      await editor.press('Escape')
      assert.equal(await grid.locator('td.project-addresses-grid__cell').first().innerText(), 'Project 0')
      if (output) await page.screenshot({ path: join(output, `addresses-${width}.png`) })
      checks.push(`${width}px: immediate Shift+wheel, reverse direction, native vertical scrolling, delta units, zoom and editor preservation`)
    } finally { await context.close() }
  }
  assert.deepEqual(errors, [])
  const report = { checks, timings, errors }
  if (output) await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} finally { await browser?.close(); await server?.close(); await rm(temp, { recursive: true, force: true }) }
