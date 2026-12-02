import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-websources-ui-'))
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const errors = []
let server, browser

try {
  await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
  await cp(new URL('./webSourcesUi.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })

  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  const mockFavicons = (target) => target.route('https://**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/favicon.ico' && url.hostname === 'example.com') return route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" rx="4" fill="#487b70"/></svg>' })
    return route.fulfill({ status: 404, body: '' })
  })
  await mockFavicons(page)
  await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
  await page.waitForSelector('#harness', { state: 'attached' })

  const toggle = page.locator('.web-sources__toggle')
  assert.equal(await toggle.count(), 1, 'only the showOperations assistant bubble exposes a sources entry')
  const toggleText = await toggle.textContent()
  assert.ok(toggleText.includes('本轮检索来源'), 'entry label is present')
  assert.ok(toggleText.includes('2'), 'badge counts unique sources across operations')

  // Hover preview opens, leaving closes.
  await toggle.hover()
  await page.locator('.web-sources__popover').waitFor()
  await page.getByText('结果标题甲', { exact: true }).waitFor()
  await page.mouse.move(4, 4)
  await page.waitForTimeout(500)
  assert.equal(await page.locator('.web-sources__popover').count(), 0, 'hover-away closes the popover')

  // Click opens; content lists title, site, snippet and date; links open off-site.
  await toggle.click()
  await page.locator('.web-sources__popover').waitFor()
  await page.getByText('结果标题甲', { exact: true }).waitFor()
  await page.getByText('网页标题乙', { exact: true }).waitFor()
  await page.getByText('站点甲', { exact: true }).waitFor()
  await page.getByText('2026-01-02', { exact: true }).waitFor()
  const links = page.locator('.web-sources__title')
  assert.equal(await links.count(), 2)
  assert.equal(await links.nth(0).getAttribute('href'), 'https://example.com/a')
  assert.equal(await links.nth(0).getAttribute('target'), '_blank')
  assert.equal(await links.nth(0).getAttribute('rel'), 'noopener noreferrer')
  assert.equal(await links.nth(1).getAttribute('href'), 'https://example.org/b')
  await page.waitForFunction(() => {
    const icon = document.querySelector('.web-sources__icon img')
    return icon?.complete && icon.naturalWidth > 0
  })
  assert.equal(await page.locator('.web-sources__icon').nth(1).locator('img').count(), 0, 'a missing site favicon uses the stable fallback')

  // Escape closes and returns focus to the trigger.
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.web-sources__popover').count(), 0)
  const focusedAfterEscape = await page.evaluate(() => document.activeElement === document.querySelector('.web-sources__toggle'))
  assert.ok(focusedAfterEscape, 'Escape restores focus to the sources toggle')

  await toggle.click()
  const closeButton = page.getByRole('button', { name: '关闭本轮检索来源', exact: true })
  await closeButton.click()
  assert.equal(await page.locator('.web-sources__popover').count(), 0, 'the visible close button closes the panel')
  assert.ok(await toggle.evaluate((element) => element === document.activeElement), 'close restores trigger focus')
  await toggle.click()
  await page.locator('.web-sources__popover').waitFor()
  await page.keyboard.press('Escape')

  // Hook-count stability: an empty→populated→empty source list must never
  // trip React's hook mismatch errors or unmount the UI.
  await page.evaluate(() => window.setTopOps(0))
  await page.waitForTimeout(150)
  assert.equal(await toggle.count(), 0, 'no sources entry when the turn has no sources')
  await page.evaluate(() => window.setTopOps(2))
  await page.waitForTimeout(150)
  assert.equal(await toggle.count(), 1, 'sources entry reappears without hook-count errors')

  // Keyboard: Enter opens, Escape closes AND clears the pinned state, so a
  // following Enter reopens. (Regression: a stale pin closed the panel again.)
  await toggle.focus()
  await page.keyboard.press('Enter')
  await page.locator('.web-sources__popover').waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(120)
  assert.equal(await page.locator('.web-sources__popover').count(), 0, 'Escape closes')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(120)
  assert.equal(await page.locator('.web-sources__popover').count(), 1, 'Enter reopens after Escape (pin cleared)')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(120)

  // Outside pointerdown closes and unpins; the next click opens again.
  await toggle.click()
  await page.locator('.web-sources__popover').waitFor()
  await page.mouse.click(4, 4)
  await page.waitForTimeout(120)
  assert.equal(await page.locator('.web-sources__popover').count(), 0, 'outside pointerdown closes')
  await toggle.click()
  await page.waitForTimeout(120)
  assert.equal(await page.locator('.web-sources__popover').count(), 1, 'click opens after outside close (pin cleared)')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(120)

  // A hover preview must never pull focus away from where the user is. Move the
  // mouse off the trigger first so the hover actually fires a fresh mouseenter.
  await page.mouse.move(4, 4)
  await page.waitForTimeout(60)
  await page.locator('#neutral-focus').focus()
  await toggle.hover()
  await page.locator('.web-sources__popover').waitFor()
  const activeInPopover = await page.evaluate(() => Boolean(document.activeElement && document.activeElement.closest('.web-sources__popover')))
  assert.ok(!activeInPopover, 'hover preview does not steal focus from the user')
  await page.mouse.move(4, 4)
  await page.waitForTimeout(400)
  assert.equal(await page.locator('.web-sources__popover').count(), 0, 'hover-away closes after the focus check')

  // A pinned (click) open lands focus on the first source link so keyboard
  // interaction works inside the panel.
  await toggle.click()
  await page.locator('.web-sources__popover').waitFor()
  const focusedLink = await page.evaluate(() => Boolean(document.activeElement && document.activeElement.classList.contains('web-sources__title')))
  assert.ok(focusedLink, 'pinned open focuses the first source link')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(120)

  // The reference-style panel keeps its header fixed and scrolls only the
  // source list. Long content must wrap without pushing the ordinal outside.
  await page.evaluate(() => window.setSourceMode('long'))
  await toggle.click()
  const panel = page.locator('.web-sources__popover')
  const list = page.locator('.web-sources__list')
  await panel.waitFor()
  const desktopBox = await panel.boundingBox()
  assert.ok(desktopBox.width >= 390 && desktopBox.height > 500, `desktop list is wide and tall: ${JSON.stringify(desktopBox)}`)
  const headerBefore = await page.locator('.web-sources__heading').boundingBox()
  await list.hover()
  await page.mouse.wheel(0, 700)
  await page.waitForFunction(() => document.querySelector('.web-sources__list').scrollTop > 100)
  const headerAfter = await page.locator('.web-sources__heading').boundingBox()
  assert.ok(Math.abs(headerBefore.y - headerAfter.y) < 1, 'list scroll leaves the header and close control fixed')
  assert.equal(await panel.evaluate((element) => element.scrollTop), 0, 'the panel shell itself does not scroll')
  const overflow = await panel.evaluate((element) => ({ panel: element.scrollWidth - element.clientWidth,
    list: element.querySelector('.web-sources__list').scrollWidth - element.querySelector('.web-sources__list').clientWidth }))
  assert.ok(overflow.panel <= 1 && overflow.list <= 1, `long titles, dates and URLs remain inside the panel: ${JSON.stringify(overflow)}`)
  const stable = await panel.evaluate(async (element) => {
    const positions = []
    for (let index = 0; index < 16; index++) {
      await new Promise(requestAnimationFrame)
      const box = element.getBoundingClientRect()
      positions.push([box.x, box.y, box.width, box.height])
    }
    return positions.every((position) => position.every((value, index) => Math.abs(value - positions[0][index]) < .5))
  })
  assert.ok(stable, 'ResizeObserver and positioning settle without oscillating')
  await page.getByRole('button', { name: '关闭本轮检索来源', exact: true }).click()

  // Every theme and the user's font adjustment propagate through the portal.
  const styles = {}
  for (const theme of ['light', 'dark', 'warm', 'custom', 'retro', 'pixel', 'chinese-retro']) {
    await page.evaluate((theme) => window.setSourceTheme(theme), theme)
    await toggle.click()
    await panel.waitFor()
    styles[theme] = await panel.evaluate((element) => ({ color: getComputedStyle(element).color,
      font: getComputedStyle(element.querySelector('.web-sources__title')).fontSize }))
    if (process.env.DEVWISP_QA_SCREENSHOTS) {
      await mkdir(process.env.DEVWISP_QA_SCREENSHOTS, { recursive: true })
      await page.screenshot({ path: join(process.env.DEVWISP_QA_SCREENSHOTS, `sources-${theme}.png`) })
    }
    await page.keyboard.press('Escape')
  }
  assert.notEqual(styles.light.color, styles.dark.color, 'light and dark use different readable foregrounds')
  assert.equal(styles.custom.color, 'rgb(230, 241, 255)', 'custom foreground is retained in the portal')
  await page.evaluate(() => window.setSourceTheme('light', 5))
  await toggle.click()
  await panel.waitFor()
  const adjustedFont = await page.locator('.web-sources__title').first().evaluate((element) => parseFloat(getComputedStyle(element).fontSize))
  assert.ok(Math.abs(adjustedFont - parseFloat(styles.light.font) - 5) < .1, `source font follows the user adjustment: ${styles.light.font} -> ${adjustedFont}`)
  await page.keyboard.press('Escape')

  // URL-only history stays honest: no invented title, date or summary.
  await page.evaluate(() => window.setSourceMode('sparse'))
  await toggle.click()
  await panel.waitFor()
  assert.equal(await page.locator('.web-sources__title').textContent(), 'https://plain.example.com/a/verified/page')
  assert.equal(await page.locator('.web-sources__date, .web-sources__snippet').count(), 0)
  await page.waitForFunction(() => document.querySelector('.web-sources__icon img') === null)
  assert.equal(await page.locator('.web-sources__icon svg').count(), 1, 'a failed favicon keeps the globe fallback')
  await page.evaluate(() => window.setTopOps(0))
  assert.equal(await panel.count(), 0, 'removing all sources also clears an open panel')
  await page.evaluate(() => window.setTopOps(2))

  // Hiding the top bubble removes the entry entirely.
  await page.locator('#toggle-top').click()
  assert.equal(await toggle.count(), 0, 'no sources entry when nothing is attributed')
  await page.close()

  // Mobile: tap opens, popover stays within the viewport.
  const mobile = await browser.newPage({ viewport: { width: 390, height: 850 }, isMobile: true, hasTouch: true })
  mobile.setDefaultTimeout(12000)
  mobile.on('pageerror', error => errors.push(error.message))
  await mockFavicons(mobile)
  await mobile.goto(server.resolvedUrls.local[0], { timeout: 60000 })
  await mobile.waitForSelector('#harness', { state: 'attached' })
  const mobileToggle = mobile.locator('.web-sources__toggle')
  assert.equal(await mobileToggle.count(), 1)
  await mobileToggle.tap()
  await mobile.locator('.web-sources__popover').waitFor()
  const box = await mobile.locator('.web-sources__popover').boundingBox()
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390, `mobile popover fits viewport: ${JSON.stringify(box)}`)
  await mobile.keyboard.press('Escape')
  await mobile.evaluate(() => window.setSourceMode('long'))
  await mobileToggle.tap()
  const mobilePanel = mobile.locator('.web-sources__popover')
  const mobileBox = await mobilePanel.boundingBox()
  assert.ok(mobileBox.y >= 0 && mobileBox.y + mobileBox.height <= 850, `long mobile panel remains reachable: ${JSON.stringify(mobileBox)}`)
  const mobileHeader = await mobile.locator('.web-sources__heading').boundingBox()
  await mobile.locator('.web-sources__list').evaluate((element) => { element.scrollTop = element.scrollHeight })
  const mobileHeaderAfter = await mobile.locator('.web-sources__heading').boundingBox()
  assert.ok(Math.abs(mobileHeader.y - mobileHeaderAfter.y) < 1, 'mobile list scroll keeps close reachable')
  assert.ok(await mobilePanel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), 'mobile long content has no horizontal overflow')
  if (process.env.DEVWISP_QA_SCREENSHOTS) await mobile.screenshot({ path: join(process.env.DEVWISP_QA_SCREENSHOTS, 'sources-mobile.png') })
  await mobile.getByRole('button', { name: '关闭本轮检索来源', exact: true }).tap()
  assert.equal(await mobilePanel.count(), 0, 'mobile close tap works after scrolling to the final source')
  await mobile.close()

  assert.deepEqual(errors, [])
  console.log('WEB SOURCES UI CASES PASSED')
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
