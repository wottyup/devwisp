import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import jsQr from 'jsqr'
import { createServer } from 'vite'
import { startAnnotationApiMock } from '../features/composer/annotationApiMock.mjs'

const { PNG } = createRequire(import.meta.resolve('qrcode'))('pngjs')
const decodeQr = jsQr.default || jsQr
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const root = resolve(import.meta.dirname, '../..'), temp = await mkdtemp(join(tmpdir(), 'devwisp-qr-browser-'))
const errors = [], passed = [], ownerHeaders = { Authorization: 'Bearer s0-test' }
const reachableAddress = 'http://192.168.1.8:26546'
const remoteAddress = 'http://10.126.126.3:26546'
const detectedAddresses = { addresses: [{ url: reachableAddress, kind: 'lan' }, { url: remoteAddress, kind: 'remote' }] }
let api, service, server, browser, output = '', origin
async function until(fn, label) {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await delay(40) }
  throw new Error('Timeout: ' + label + '\n' + output)
}
try {
  await mkdir(join(temp, 'project'))
  api = await startAnnotationApiMock()
  for (const thread of api.state.threads) thread.cwd = join(temp, 'project')
  await writeFile(join(temp, 'threads.json'), JSON.stringify(api.state.threads))
  service = spawn(process.env.DEVWISP_PYTHON || 'python3', [join(root, 'tests/features/workbench/server_fixture.py'), temp], {
    env: { ...process.env, PYTHONPATH: join(root, 'server'), PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  service.stdout.on('data', chunk => output += chunk); service.stderr.on('data', chunk => output += chunk)
  const endpoints = await until(() => { try { return JSON.parse(output.split('\n').find(line => line.startsWith('{"api"'))) } catch { return false } }, 'real API startup')
  const build = process.env.DEVWISP_BROWSER_BUILD_DIR || join(root, 'dist')
  server = await createServer({ root: build, configFile: false, cacheDir: join(temp, 'vite'),
    server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [build] }, proxy: {
      '/api/v1/pairing-links': endpoints.api, '/api/v1/pair': endpoints.api,
      '/api/v1/unpair': endpoints.api, '/api/v1/workbench': endpoints.api, '/api': api.origin,
    } }, optimizeDeps: { noDiscovery: true } })
  await server.listen(); origin = server.resolvedUrls.local[0].replace(/\/$/, '')
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server'] })
  async function context({ paired = false, width = 1440, language = 'zh-CN', theme = 'dark' } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width < 701, isMobile: width < 701, permissions: ['clipboard-read', 'clipboard-write'] })
    await context.addInitScript(({ paired, language, theme }) => {
      if (paired && !localStorage.getItem('devwisp-token')) localStorage.setItem('devwisp-token', 's0-test')
      localStorage.setItem('devwisp-ui-language', language)
      if (!localStorage.getItem('devwisp.theme-preferences')) localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      localStorage.setItem('devwisp.settings-active-section.v1', 'connections')
    }, { paired, language, theme })
    await context.route('**/api/v1/codex/translation/config', route => route.fulfill({ json: { providers: {} } }))
    await context.route('**/api/v1/pairing-links/addresses', route => route.fulfill({ json: detectedAddresses }))
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: join(temp, 'project'), threadSubscriptions: true }))
    }))
    const page = await context.newPage(); page.setDefaultTimeout(15_000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) errors.push(message.text())
    })
    return { context, page }
  }
  async function settings(page, language = 'zh-CN') {
    await page.goto(page.viewportSize().width < 701 ? origin + '/?panel=settings' : origin)
    try { if (page.viewportSize().width >= 701) await page.getByRole('link', { name: language === 'en' ? 'Settings' : '设置', exact: true }).click() }
    catch (error) { console.error({ body: (await page.locator('body').innerText()).slice(0, 2400), errors }); throw error }
    try {
      await page.getByRole('button', { name: language === 'en' ? 'Connections' : '连接管理', exact: true }).click()
      await page.getByRole('heading', { name: language === 'en' ? 'Connect a phone' : '手机扫码连接', exact: true }).waitFor()
    } catch (error) { console.error({ settingsBody: (await page.locator('body').innerText()).slice(-3000), errors }); throw error }
  }
  async function generate(page, name = '生成二维码') {
    const response = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/pairing-links' && response.request().method() === 'POST')
    await page.getByRole('button', { name, exact: true }).click()
    const actual = await response; assert.equal(actual.status(), 200)
    return actual.json()
  }
  async function scan(page, expected) {
    const png = PNG.sync.read(await page.locator('svg.mobile-pairing__qr').screenshot())
    const decoded = decodeQr(new Uint8ClampedArray(png.data), png.width, png.height)
    assert.ok(decoded, 'the QR code screenshot must decode')
    assert.equal(decoded.data, expected)
    return decoded.data
  }
  async function status(page, ticket) {
    return (await page.request.post(origin + '/api/v1/pairing-links/status', { headers: ownerHeaders, data: { ticket } })).json()
  }
  const owner = await context({ paired: true })
  await settings(owner.page)
  const card = owner.page.getByRole('region', { name: '手机扫码连接', exact: true })
  const address = card.getByRole('textbox', { name: '手机可访问的网页地址', exact: true })
  await until(async () => await address.inputValue() === reachableAddress, 'automatic LAN address')
  assert.equal(await card.getByRole('button', { name: '生成二维码', exact: true }).isEnabled(), true)
  assert.match(await card.innerText(), /已自动匹配/)
  assert.equal(await card.locator('details').getAttribute('open'), null)
  let ticket = (await generate(owner.page)).ticket
  let link = await scan(owner.page, reachableAddress + '/#pair=' + ticket)
  assert.equal((await owner.page.request.post(origin + '/api/v1/pairing-links')).status(), 401)
  const malformed = await owner.page.request.post(origin + '/api/v1/pair/qr', { data: { ticket: 'private-ticket-do-not-echo' } })
  assert.equal(malformed.status(), 422)
  assert.equal((await malformed.text()).includes('private-ticket-do-not-echo'), false)
  assert.equal((await owner.page.request.get(origin + '/api/v1/pairing-links/addresses')).status(), 401)
  const discovery = await owner.page.request.get(origin + '/api/v1/pairing-links/addresses', { headers: ownerHeaders })
  assert.equal(discovery.status(), 200)
  assert.match(discovery.headers()['cache-control'], /no-store/)
  assert.ok(Array.isArray((await discovery.json()).addresses))
  passed.push('real settings navigation, address validation, decodable QR and authenticated issuance')

  await card.getByText('更换连接地址', { exact: true }).click()
  await card.getByRole('group', { name: '组网／内网穿透地址', exact: true }).getByRole('button', { name: remoteAddress, exact: true }).click()
  assert.equal(await address.inputValue(), remoteAddress)
  await until(async () => (await status(owner.page, ticket)).status === 'expired', 'address selection revokes LAN QR')
  assert.equal(await card.locator('svg.mobile-pairing__qr').count(), 0)
  ticket = (await generate(owner.page)).ticket
  await scan(owner.page, remoteAddress + '/#pair=' + ticket)
  const remoteTicket = ticket
  await card.getByRole('group', { name: '局域网地址', exact: true }).getByRole('button', { name: reachableAddress, exact: true }).click()
  assert.equal(await address.inputValue(), reachableAddress)
  await until(async () => (await status(owner.page, remoteTicket)).status === 'expired', 'LAN selection revokes remote QR')
  ticket = (await generate(owner.page)).ticket
  link = await scan(owner.page, reachableAddress + '/#pair=' + ticket)
  passed.push('LAN and private-network URLs are displayed separately; selection changes QR destination and revokes the old link')

  await card.getByRole('button', { name: '复制配对链接', exact: true }).click()
  assert.equal(await owner.page.evaluate(() => navigator.clipboard.readText()), link)
  const old = ticket; ticket = (await generate(owner.page, '重新生成二维码')).ticket
  const reused = await owner.page.request.post(origin + '/api/v1/pair/qr', { data: { ticket: old } })
  assert.equal(reused.status(), 410)
  passed.push('copied links contain only the fragment ticket; refresh invalidates the previous link')

  const phone = await context({ width: 390 }), phoneRequests = []
  phone.page.on('request', request => phoneRequests.push({ url: request.url(), method: request.method() }))
  await phone.page.goto(origin + '/#pair=' + ticket)
  await phone.page.getByRole('heading', { name: '确认连接电脑', exact: true }).waitFor()
  assert.equal(await phone.page.evaluate(() => window.location.hash), '')
  assert.equal(await phone.page.evaluate(() => localStorage.getItem('devwisp-token')), null)
  assert.equal(phoneRequests.filter(request => request.url.endsWith('/api/v1/pair/qr')).length, 0, 'opening or previewing the link must not pair')
  const paired = phone.page.waitForResponse(response => response.url().endsWith('/api/v1/pair/qr'))
  await phone.page.getByRole('button', { name: '连接这台电脑', exact: true }).click()
  const response = await paired
  assert.equal(response.status(), 200); assert.match(response.headers()['cache-control'], /no-store/)
  const phoneToken = (await response.json()).token
  assert.notEqual(phoneToken, 's0-test')
  await until(() => phone.page.evaluate(() => Boolean(localStorage.getItem('devwisp-token'))), 'phone credential saved')
  assert.equal(phoneRequests.some(request => request.url.includes(ticket)), false)
  assert.equal((await phone.page.request.get(origin + '/api/v1/workbench/context', { headers: { Authorization: 'Bearer ' + phoneToken } })).status(), 200)
  await phone.page.reload()
  assert.equal(await phone.page.evaluate(() => localStorage.getItem('devwisp-token')), phoneToken)
  assert.equal(phoneRequests.filter(request => request.url.endsWith('/api/v1/pair/qr')).length, 1)
  await card.getByText('已完成配对', { exact: true }).first().waitFor()
  passed.push('390px phone confirmation, URL scrubbing, one-time durable authorization and refresh reconnection')

  const replay = await context()
  await replay.page.goto(origin + '/#pair=' + ticket)
  await replay.page.getByRole('button', { name: '连接这台电脑', exact: true }).click()
  assert.match(await replay.page.getByRole('alert').innerText(), /过期或已使用/)
  assert.equal(await replay.page.evaluate(() => localStorage.getItem('devwisp-token')), null)
  await replay.page.getByRole('button', { name: '改用配对码', exact: true }).click()
  await replay.page.getByRole('textbox', { name: '8 位配对码', exact: true }).waitFor()
  await replay.page.goto(origin + '/#pair=bad')
  assert.match(await replay.page.getByRole('alert').innerText(), /二维码无效/)
  assert.equal(await replay.page.getByRole('button', { name: '连接这台电脑', exact: true }).isDisabled(), true)
  passed.push('used and malformed links cannot authorize a browser; manual pairing remains reachable')

  await owner.page.route('**/api/v1/pairing-links', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    const response = await route.fetch(); const body = await response.json()
    await route.fulfill({ response, json: { ...body, expiresInSeconds: 1 } })
  })
  await generate(owner.page, '重新生成二维码')
  await card.getByText('二维码已过期', { exact: true }).waitFor()
  assert.equal(await card.locator('svg.mobile-pairing__qr').count(), 0)
  assert.equal(await card.getByRole('button', { name: '复制配对链接', exact: true }).isDisabled(), true)
  await owner.page.unroute('**/api/v1/pairing-links')
  passed.push('expiration hides the QR and disables copying while allowing regeneration')

  let release, delayedTicket
  const held = new Promise(resolve => { release = resolve })
  await owner.page.route('**/api/v1/pairing-links', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    const response = await route.fetch(); delayedTicket = (await response.json()).ticket
    await held; await route.fulfill({ response })
  })
  await card.getByRole('button', { name: '重新生成二维码', exact: true }).click()
  await until(() => delayedTicket, 'held generation response')
  await address.fill('https://tunnel.example.com')
  release()
  await until(async () => (await status(owner.page, delayedTicket)).status === 'expired', 'stale ticket revoked')
  assert.equal(await card.locator('svg.mobile-pairing__qr').count(), 0)
  await owner.page.unroute('**/api/v1/pairing-links')
  passed.push('editing the target while generation is pending cannot display or retain the old credential')

  await owner.page.route('**/api/v1/pairing-links', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 503, json: { detail: '本地测试：服务暂时不可用' } }) : route.continue())
  await card.getByRole('button', { name: '生成二维码', exact: true }).click()
  assert.match(await card.getByRole('alert').innerText(), /暂时不可用/)
  await owner.page.unroute('**/api/v1/pairing-links')
  ticket = (await generate(owner.page)).ticket
  await owner.page.getByRole('button', { name: '主题', exact: true }).click()
  await until(async () => (await status(owner.page, ticket)).status === 'expired', 'leaving the page revokes its QR')
  assert.equal((await phone.page.request.get(origin + '/api/v1/workbench/context', { headers: { Authorization: 'Bearer ' + phoneToken } })).status(), 200)
  passed.push('generation errors are retryable; leaving settings revokes the QR without revoking paired phones')

  for (const theme of ['dark', 'light', 'warm', 'custom', 'retro', 'pixel', 'chinese-retro']) {
    const themed = await context({ paired: true, theme })
    await settings(themed.page)
    await themed.page.getByRole('textbox', { name: '手机可访问的网页地址', exact: true }).fill(reachableAddress)
    const generated = await generate(themed.page)
    await scan(themed.page, reachableAddress + '/#pair=' + generated.ticket)
    const themedCard = themed.page.getByRole('region', { name: '手机扫码连接', exact: true })
    assert.equal(await themedCard.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
    if (process.env.DEVWISP_BROWSER_REPORT_DIR && ['dark', 'light', 'warm'].includes(theme)) {
      await mkdir(process.env.DEVWISP_BROWSER_REPORT_DIR, { recursive: true })
      await themed.page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, 'qr-' + theme + '.png') })
    }
    await themed.context.close()
  }
  passed.push('QR screenshots decode in all seven themes without horizontal overflow')

  const mobile = await context({ paired: true, width: 390 })
  await settings(mobile.page)
  await until(async () => await mobile.page.getByRole('textbox', { name: '手机可访问的网页地址', exact: true }).inputValue() === reachableAddress, 'automatic mobile LAN address')
  ticket = (await generate(mobile.page)).ticket
  await scan(mobile.page, reachableAddress + '/#pair=' + ticket)
  assert.equal(await mobile.page.locator('.mobile-pairing').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
  if (process.env.DEVWISP_BROWSER_REPORT_DIR) await mobile.page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, 'qr-mobile.png'), fullPage: true })
  await mobile.context.close()
  const english = await context({ paired: true, language: 'en' })
  await settings(english.page, 'en')
  await english.page.getByRole('textbox', { name: 'Web address reachable from your phone', exact: true }).fill(reachableAddress)
  const keyboardGenerate = english.page.getByRole('button', { name: 'Generate QR code', exact: true })
  await keyboardGenerate.focus(); await keyboardGenerate.press('Enter')
  await english.page.getByRole('img', { name: 'Phone pairing QR code', exact: true }).waitFor()
  await english.page.getByText('Change connection address', { exact: true }).click()
  await english.page.getByRole('group', { name: 'LAN addresses', exact: true }).waitFor()
  assert.match(await english.page.locator('.mobile-pairing').innerText(), /Single use/)
  passed.push('390px layout, English labels and keyboard generation remain usable')
  const recovery = await context({ paired: true })
  await recovery.page.route('**/api/v1/pairing-links/addresses', route => route.fulfill({ status: 503, json: { detail: 'QA unavailable' } }))
  await settings(recovery.page)
  await recovery.page.getByText('地址识别失败，仍可手动填写。', { exact: false }).waitFor()
  await recovery.page.getByRole('textbox', { name: '手机可访问的网页地址', exact: true }).fill('https://manual.example.com')
  await recovery.page.unroute('**/api/v1/pairing-links/addresses')
  await recovery.page.getByRole('button', { name: '重新识别地址', exact: true }).click()
  await recovery.page.getByText('更换连接地址', { exact: true }).click()
  await recovery.page.getByRole('group', { name: '局域网地址', exact: true }).getByRole('button', { name: reachableAddress, exact: true }).waitFor()
  assert.equal(await recovery.page.getByRole('textbox', { name: '手机可访问的网页地址', exact: true }).inputValue(), 'https://manual.example.com')
  const manualTicket = (await generate(recovery.page)).ticket
  await scan(recovery.page, 'https://manual.example.com/#pair=' + manualTicket)
  await recovery.context.close()
  passed.push('discovery failures are retryable and cannot overwrite a manually entered tunnel address')
  const late = await context({ paired: true })
  let releaseDiscovery, discoveryArrived
  const discovered = new Promise(resolve => { discoveryArrived = resolve })
  await late.page.route('**/api/v1/pairing-links/addresses', async route => {
    discoveryArrived()
    await new Promise(resolve => { releaseDiscovery = resolve })
    await route.fulfill({ json: detectedAddresses })
  })
  await settings(late.page); await discovered
  const lateAddress = late.page.getByRole('textbox', { name: '手机可访问的网页地址', exact: true })
  await lateAddress.fill('https://chosen.example.com')
  const lateTicket = (await generate(late.page)).ticket
  releaseDiscovery()
  await late.page.getByText('更换连接地址', { exact: true }).click()
  await late.page.getByRole('group', { name: '局域网地址', exact: true }).getByRole('button', { name: reachableAddress, exact: true }).waitFor()
  assert.equal(await lateAddress.inputValue(), 'https://chosen.example.com')
  await scan(late.page, 'https://chosen.example.com/#pair=' + lateTicket)
  await late.context.close()
  passed.push('late discovery preserves the manually chosen address and its generated QR')
  await english.context.close(); await replay.context.close(); await phone.context.close(); await owner.context.close()
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed, pageErrors: errors }, null, 2))
} finally {
  await browser?.close(); await server?.close(); await api?.close()
  if (service && service.exitCode === null && service.signalCode === null) {
    await new Promise(resolve => {
      const timer = setTimeout(() => service.kill('SIGKILL'), 5000)
      service.once('exit', () => { clearTimeout(timer); resolve() }); service.kill('SIGTERM')
    })
  }
  await rm(temp, { recursive: true, force: true })
}
