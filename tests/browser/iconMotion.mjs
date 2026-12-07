import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { build } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const bundle = await build({ configFile: false, plugins: [react()], logLevel: 'error', build: { write: false, rollupOptions: { input: resolve('tests/browser/iconMotion.html') } } })
const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
const assets = new Map(output.map(item => ['/' + item.fileName, item.type === 'chunk' ? item.code : item.source]))
const html = output.find(item => item.fileName.endsWith('.html')).source
let browser
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox'] })
  const url = 'http://icons.test/'
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error) })
  const serve = target => target.route('http://icons.test/**', route => {
    const path = new URL(route.request().url()).pathname
    const contentType = path.endsWith('.js') ? 'application/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html'
    return route.fulfill({ body: assets.get(path) ?? html, contentType })
  })
  await serve(page)
  await page.goto(url)
  const search = page.getByTestId('search')
  const searchSvg = search.locator(':scope > svg')
  assert.equal(await searchSvg.getAttribute('width'), '18')
  assert.equal(await searchSvg.getAttribute('aria-hidden'), 'true')
  assert.match(await searchSvg.getAttribute('class'), /lucide-search/)
  assert.equal(await searchSvg.evaluate(element => getComputedStyle(element).strokeWidth), '2px', 'animated actions retain the same default stroke as static development tools')
  assert.equal(await page.getByTestId('quote').locator('svg').evaluate(element => getComputedStyle(element).strokeWidth), '2px')
  assert.equal(await page.getByTestId('status').locator('.lucide-square').getAttribute('stroke-width'), '0', 'explicit filled-icon strokes remain intact')
  assert.equal(await page.getByTestId('status').locator('.spin').getAttribute('data-app-animated-icon'), null)
  assert.equal(await page.getByTestId('status').locator('.lucide-square').getAttribute('fill'), 'currentColor')

  // Real global styles must not rotate the bars or hide them in themed SVG rules.
  const large = page.getByTestId('loading-large')
  assert.equal(await large.getAttribute('aria-hidden'), null)
  assert.equal(await large.getAttribute('data-forwarded-ref'), 'true')
  assert.equal(await large.locator('rect').count(), 5)
  assert.equal((await large.boundingBox()).width, 63)
  assert.equal(await page.getByTestId('loading-ssh').getAttribute('aria-hidden'), 'true')
  assert.equal(await page.getByTestId('loading-reply').getByRole('status').getAttribute('aria-label'), '正在回复')
  assert.equal(await page.getByTestId('loading-reply').locator('.app-level-bars').getAttribute('width'), '12')
  for (const indicator of [page.getByTestId('status').locator('.spin'), page.getByTestId('loading-ssh'), page.getByTestId('loading-refresh').locator('svg')]) {
    assert(await indicator.evaluate(element => element.classList.contains('app-level-bars')))
    assert.equal(await indicator.evaluate(element => getComputedStyle(element).animationName), 'none', 'legacy rotation must not rotate the bars')
  }
  const before = await large.locator('rect').evaluateAll(bars => bars.map(bar => getComputedStyle(bar).transform))
  await page.waitForTimeout(180)
  const after = await large.locator('rect').evaluateAll(bars => bars.map(bar => getComputedStyle(bar).transform))
  assert.notDeepEqual(after, before, 'bars animate over time')
  assert.equal(await large.locator('rect').first().evaluate(bar => getComputedStyle(bar).animationDuration), '1.4s')
  await page.getByTestId('loading-refresh').click()
  assert.equal(await page.getByTestId('loading-refresh').locator('.app-level-bars').count(), 0)
  assert.equal(await page.getByTestId('loading-refresh').locator('.lucide-refresh-cw').count(), 1, 'idle refresh keeps its action icon')
  await page.getByTestId('loading-refresh').click()
  assert.equal(await page.getByTestId('loading-refresh').locator('.app-level-bars').count(), 1)
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const theme of ['dark', 'light', 'warm', 'custom', 'retro', 'chinese-retro', 'pixel']) {
      await page.getByTestId('loading-theme').evaluate((element, theme) => { element.className = `remote-shell remote-shell--theme-${theme}` }, theme)
      const appearance = await large.evaluate(element => ({ color: getComputedStyle(element).color, fill: getComputedStyle(element.querySelector('rect')).fill, background: getComputedStyle(element).backgroundImage, width: element.getBoundingClientRect().width }))
      assert.equal(appearance.fill, appearance.color, `${theme}: bars inherit the theme color`)
      assert(!['transparent', 'rgba(0, 0, 0, 0)'].includes(appearance.fill), `${theme}: bars remain visible`)
      assert.equal(appearance.background, 'none', `${theme}: no replacement bitmap hides the bars`)
      assert.equal(appearance.width, 63)
    }
  }
  if (process.env.DEVWISP_BROWSER_REPORT_DIR) {
    await mkdir(process.env.DEVWISP_BROWSER_REPORT_DIR, { recursive: true })
    await page.screenshot({ path: resolve(process.env.DEVWISP_BROWSER_REPORT_DIR, 'level-bars-mobile.png') })
  }
  await page.setViewportSize({ width: 1280, height: 900 })

  // Hover the button text, away from the icon: the whole action is the trigger.
  await search.hover({ position: { x: 175, y: 24 } })
  await page.waitForFunction(() => {
    const icon = document.querySelector('[data-testid="search"] svg')
    return icon && getComputedStyle(icon).transform !== 'none'
  }, null, { timeout: 3000 })
  await page.mouse.move(500, 500)

  // A glyph without an upstream icon uses the shared Animate UI fallback.
  const quote = page.getByTestId('quote')
  await quote.hover({ position: { x: 175, y: 24 } })
  await page.waitForFunction(() => {
    const icon = document.querySelector('[data-testid="quote"] svg')
    return icon && getComputedStyle(icon).transform !== 'none'
  }, null, { timeout: 3000 })
  await page.mouse.move(500, 500)

  await search.focus()
  await page.keyboard.down('Enter')
  await page.waitForFunction(() => {
    const icon = document.querySelector('[data-testid="search"] svg')
    return icon && getComputedStyle(icon).transform !== 'none'
  }, null, { timeout: 3000 })
  await page.keyboard.up('Enter')

  await quote.dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', bubbles: true })
  await page.waitForFunction(() => {
    const icon = document.querySelector('[data-testid="quote"] svg')
    return icon && getComputedStyle(icon).transform !== 'none'
  }, null, { timeout: 3000 })
  await quote.dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', bubbles: true })

  await page.getByTestId('disabled').hover({ force: true })
  await page.waitForTimeout(200)
  assert.equal(await page.getByTestId('disabled').locator('svg').evaluate(el => getComputedStyle(el).transform), 'none')
  assert.deepEqual(errors, [])
  await page.close()

  const reduced = await browser.newPage({ reducedMotion: 'reduce' })
  reduced.on('pageerror', error => errors.push(error.message))
  await serve(reduced)
  await reduced.goto(url)
  const reducedBars = reduced.getByTestId('loading-large').locator('rect')
  assert((await reducedBars.evaluateAll(bars => bars.map(bar => getComputedStyle(bar).animationPlayState))).every(state => state === 'paused'))
  const paused = await reducedBars.evaluateAll(bars => bars.map(bar => getComputedStyle(bar).transform))
  await reduced.waitForTimeout(180)
  assert.deepEqual(await reducedBars.evaluateAll(bars => bars.map(bar => getComputedStyle(bar).transform)), paused, 'reduced motion holds a static loading symbol')
  await reduced.getByTestId('search').hover({ position: { x: 175, y: 24 } })
  await reduced.waitForTimeout(300)
  assert.equal(await reduced.getByTestId('search').locator('svg').evaluate(el => getComputedStyle(el).transform), 'none')
  assert.deepEqual(errors, [])
  await reduced.close()
  console.log('Global five-bar loading, legacy rotation, idle refresh, 7 themes × 2 widths, reduced motion, icon interactions and disabled controls passed.')
} finally {
  await browser?.close()
}
