import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer as portProbe } from 'node:net'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { browserEnvironment, browserNetlogSummary, observeBrowserNetwork, previewBrowserLaunch, probeBrowserWebSockets } from './browserRuntime.mjs'
import { runFeedbackChecks } from './feedback.browser.mjs'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const report = resolve(process.env.DEVWISP_BROWSER_REPORT_DIR || join(repo, 'artifacts/s4-preview'))
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
await mkdir(report, { recursive: true })
const temp = await mkdtemp(join(report, 'qa-'))
let browser, upstream, host, logs = '', remoteOrigin, passed = false, failure
const requests = [], errors = [], checks = [], consoleErrors = []
const diagnostics = { environment: null, network: [], upstream: [], hmrWrite: null }
const intercept = handler => async route => {
  try { await handler(route) }
  catch (error) { errors.push(String(error)); await route.abort().catch(() => {}) }
}
try {
  const site = join(temp, 'site'), assets = join(temp, 'host')
  await mkdir(site)
  await writeFile(join(site, 'index.html'), '<!doctype html><html><head><title>Development fixture</title><link rel="stylesheet" href="/style.css"></head><body><h1 id="version">loading</h1><a id="next" href="/nested/">Next page</a><img id="image"><script type="module" src="/main.js"></script></body></html>')
  await mkdir(join(site, 'nested'))
  await writeFile(join(site, 'nested/index.html'), '<!doctype html><head><title>Nested</title></head><body><h1 id="nested">Nested page</h1><img src="../logo.svg"></body>')
  await writeFile(join(site, 'version.js'), 'export const version = "first"')
  await writeFile(join(site, 'style.css'), 'body { color: rgb(20, 40, 60); background-image: url("/logo.svg"); }')
  await writeFile(join(site, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><path fill="#fff" d="M0 0h2v2H0z"/></svg>')
  await writeFile(join(site, 'main.js'), `import {version} from '/version.js';
document.getElementById('version').textContent=version;
document.getElementById('image').src='/logo.svg';
fetch('/api/echo').then(r=>r.json()).then(value=>document.body.dataset.echo=value.result);
try { window.parent.localStorage.getItem('devwisp-token'); document.body.dataset.isolated='false'; } catch { document.body.dataset.isolated='true'; }
if(import.meta.hot) import.meta.hot.accept('/version.js', module => {document.getElementById('version').textContent=module.version;});`)
  if (process.env.DEVWISP_PREVIEW_FEEDBACK_TESTS === '1') {
    const document = await readFile(join(site, 'index.html'), 'utf8')
    await writeFile(join(site, 'index.html'), document.replace('</body>', '<button id="feedback-target" style="display:block;width:120px;height:80px;background:rgb(11,122,233);border:0;padding:0;color:white" onclick="document.body.dataset.clicked=String(Number(document.body.dataset.clicked||0)+1)">真实选区</button><div style="height:900px"></div><button id="lower-target" style="width:100px;height:60px;background:rgb(210,40,60);border:0">滚动后选区</button></body>'))
  }
  const probe = portProbe()
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
  const developmentPort = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  upstream = await createServer({ root: site, configFile: false, publicDir: false, cacheDir: join(temp, 'cache'), logLevel: 'error',
    server: { host: '127.0.0.1', port: developmentPort, strictPort: true }, plugins: [{ name: 'qa-api', configureServer(server) { server.middlewares.use('/api/echo', (req, res) => {
      assert.equal(req.headers.authorization, undefined); assert.equal(req.headers.cookie, undefined)
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ result: 'proxied' }))
    }) } }] })
  await upstream.listen()
  upstream.httpServer.on('upgrade', request => diagnostics.upstream.push({ at: Date.now(), kind: 'upgrade', path: request.url,
    origin: request.headers.origin, protocol: request.headers['sec-websocket-protocol'] }))
  upstream.ws.on('connection', () => diagnostics.upstream.push({ at: Date.now(), kind: 'connected', clients: upstream.ws.clients.size }))
  const upstreamPort = upstream.httpServer.address().port
  const html = join(temp, 'index.html')
  await writeFile(html, '<title>S4 preview fixture</title><div id="root"></div><script type="module" src="/tests/features/preview/panel.fixture.tsx"></script>')
  const built = await build({ root: repo, configFile: false, plugins: [react()], publicDir: false, logLevel: 'error', build: { outDir: assets, rollupOptions: { input: html }, emptyOutDir: false } })
  const output = Array.isArray(built) ? built.flatMap(item => item.output) : built.output
  await writeFile(join(assets, 'index.html'), output.find(item => item.fileName.endsWith('.html')).source)
  host = spawn(process.env.DEVWISP_PYTHON || 'python3', [join(repo, 'tests/features/preview/server_fixture.py'), assets], { cwd: repo, env: { ...process.env, PYTHONPATH: join(repo, 'server') }, stdio: ['ignore', 'pipe', 'pipe'] })
  let readyResolve, readyReject
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject })
  host.stdout.on('data', data => { logs += data; const match = logs.match(/\{"port":\s*(\d+)\}/); if (match) readyResolve(Number(match[1])) })
  host.stderr.on('data', data => { logs += data })
  host.on('error', readyReject); host.on('exit', () => readyReject(Error('QA host stopped: ' + logs.slice(-1000))))
  const timer = setTimeout(() => readyReject(Error('QA host did not start')), 10_000)
  const port = await ready.finally(() => clearTimeout(timer))
  const actual = `http://127.0.0.1:${port}`, origin = `http://remote-preview.test:${port}`
  remoteOrigin = origin
  const launch = previewBrowserLaunch()
  browser = await chromium.launch(launch)
  diagnostics.environment = await browserEnvironment(browser, process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright', launch)
  async function open(theme = 'dark', width = 1280, language = 'zh-CN', feedback = '', contextOptions = {}) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, ...contextOptions })
    const page = await context.newPage()
    await observeBrowserNetwork(page, diagnostics.network)
    page.setDefaultTimeout(10_000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    page.on('request', request => requests.push(request.url()))
    await page.addInitScript(language => { if (window === window.top) localStorage.setItem('devwisp-ui-language', language) }, language)
    await page.goto(`${feedback === 'native-tab' ? actual : origin}/?theme=${theme}&feedback=${feedback}&address=${encodeURIComponent(`http://localhost:${upstreamPort}/`)}`)
    await page.locator('.preview-panel').waitFor()
    return { page, context }
  }
  const first = await open()
  const page = first.page
  if (process.env.DEVWISP_PREVIEW_DIAGNOSTICS === '1') {
    diagnostics.probes = await probeBrowserWebSockets(page, [origin, actual])
  }
  await page.getByRole('button', { name: '打开预览', exact: true }).click()
  const frame = page.frameLocator('iframe')
  await frame.locator('#version').getByText('first', { exact: true }).waitFor()
  await frame.locator('body[data-echo="proxied"][data-isolated="true"]').waitFor()
  await page.getByRole('status').getByText('页面已载入', { exact: true }).waitFor()
  assert.equal(await frame.locator('#image').evaluate(element => element.complete && element.naturalWidth > 0), true)
  assert.equal(await page.locator('iframe').getAttribute('sandbox'), 'allow-scripts allow-forms')
  assert(!requests.some(url => { try { return new URL(url).port === String(upstreamPort) } catch { return false } }), 'Browser never requests development-computer localhost directly')
  diagnostics.hmrWrite = { at: Date.now(), connectedClients: upstream.ws.clients.size }
  await writeFile(join(site, 'version.js'), 'export const version = "updated through HMR"')
  await frame.getByRole('heading', { name: 'updated through HMR', exact: true }).waitFor({ timeout: 15_000 })
  checks.push('real Vite module/CSS/images/fetch, sandbox storage isolation and HMR over proxied WebSocket')
  await frame.locator('#next').click(); await frame.getByRole('heading', { name: 'Nested page', exact: true }).waitFor()
  await page.getByRole('button', { name: '返回', exact: true }).click()
  await frame.getByRole('heading', { name: 'updated through HMR', exact: true }).waitFor()
  await page.getByRole('button', { name: '前进', exact: true }).click()
  await frame.getByRole('heading', { name: 'Nested page', exact: true }).waitFor()
  await page.getByRole('button', { name: '刷新预览', exact: true }).click()
  await frame.getByRole('heading', { name: 'Nested page', exact: true }).waitFor()
  await page.getByRole('combobox', { name: '预览尺寸' }).selectOption('390')
  assert.equal(Math.round((await page.locator('iframe').boundingBox()).width), 390)
  await page.getByRole('button', { name: 'Toggle connection' }).click()
  assert.equal(await page.locator('iframe').count(), 0)
  assert.equal(await page.getByRole('textbox', { name: '开发服务地址' }).inputValue(), `http://localhost:${upstreamPort}/`)
  await page.getByRole('button', { name: 'Toggle connection' }).click()
  await page.getByRole('button', { name: '关闭预览' }).click()
  await page.waitForFunction(() => document.activeElement?.id === 'open-preview')
  checks.push('back/forward/reload, viewport, disconnect retains address, close restores focus')
  await first.context.close()
  const retry = await open()
  const retryBodies = [], retrySessions = []
  await retry.page.route('**/api/v1/preview/sessions', intercept(async route => {
    retryBodies.push(route.request().postDataJSON())
    const response = await route.fetch({ url: actual + new URL(route.request().url()).pathname + new URL(route.request().url()).search })
    retrySessions.push((await response.json()).id)
    if (retryBodies.length === 1) await route.abort()
    else await route.fulfill({ response })
  }))
  await retry.page.getByRole('button', { name: '打开预览', exact: true }).click()
  await retry.page.getByRole('alert').getByText('未能确认创建结果；重试会复用同一个请求。', { exact: true }).waitFor()
  await retry.page.getByRole('button', { name: '打开预览', exact: true }).click()
  await retry.page.frameLocator('iframe').getByRole('heading', { name: 'updated through HMR', exact: true }).waitFor()
  assert.equal(retryBodies[0].requestId, retryBodies[1].requestId)
  assert.equal(retrySessions[0], retrySessions[1])
  const released = retry.page.waitForResponse(response => response.request().method() === 'DELETE' && response.url().includes(retrySessions[0]))
  await retry.page.getByRole('button', { name: '关闭预览' }).click(); await released
  await retry.context.close()
  checks.push('lost create response retries the same request and receives the same server session')
  const late = await open()
  let unblock, created
  const hold = new Promise(resolve => { unblock = resolve })
  const identity = new Promise(resolve => { created = resolve })
  await late.page.route('**/api/v1/preview/sessions', intercept(async route => {
    const response = await route.fetch({ url: actual + new URL(route.request().url()).pathname + new URL(route.request().url()).search }); created((await response.json()).id)
    await hold; await route.fulfill({ response })
  }))
  await late.page.getByRole('button', { name: '打开预览', exact: true }).click()
  let identityTimeout
  const oldIdentity = await Promise.race([identity, new Promise((_, reject) => { identityTimeout = setTimeout(() => reject(Error('No create receipt')), 10_000) })]).finally(() => clearTimeout(identityTimeout))
  const removed = late.page.waitForResponse(response => response.request().method() === 'DELETE' && response.url().includes(oldIdentity))
  await late.page.getByRole('button', { name: 'Switch target' }).click()
  unblock(); await removed
  assert.equal(await late.page.locator('iframe').count(), 0)
  assert.match(await late.page.locator('.preview-panel__target').innerText(), /target 2/)
  const input = late.page.getByRole('textbox', { name: '开发服务地址' })
  await input.fill(`http://localhost:${upstreamPort}/second-draft`)
  await late.page.getByRole('button', { name: 'Switch target' }).click()
  assert.equal(await input.inputValue(), `http://localhost:${upstreamPort}/`)
  await late.page.getByRole('button', { name: 'Switch target' }).click()
  assert.match(await input.inputValue(), /second-draft$/)
  await late.context.close()
  checks.push('late response is revoked on the original connection; target drafts stay separate')
  for (const theme of ['dark', 'light', 'warm', 'custom', 'retro', 'pixel', 'chinese-retro']) {
    for (const width of [320, 720]) {
      const { page: p, context } = await open(theme, width, theme === 'light' ? 'en' : 'zh-CN')
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${theme}/${width}: no page overflow`)
      assert.equal(await p.locator('.preview-panel__address input').isVisible(), true)
      assert.equal(await p.locator('.preview-panel__toolbar select').isVisible(), true)
      if (width === 320) {
        const metrics = await p.locator('.preview-panel__toolbar button').first().boundingBox()
        assert(metrics.width >= 44 && metrics.height >= 44)
      }
      if (width === 720) await p.screenshot({ path: join(report, `panel-${theme}.png`) })
      checks.push({ theme, width, responsive: true })
      await context.close()
    }
  }
  if (process.env.DEVWISP_PREVIEW_FEEDBACK_TESTS === '1') await runFeedbackChecks({ open, checks })
  assert.deepEqual(errors, [])
  passed = true
} catch (error) {
  failure = String(error.stack || error)
  if (browser) for (const context of browser.contexts()) for (const page of context.pages()) {
    await page.screenshot({ path: join(report, 'failure.png') }).catch(() => {})
    await writeFile(join(report, 'failure.txt'), await page.locator('body').innerText().catch(() => ''))
    await writeFile(join(report, 'diagnostics.json'), JSON.stringify({ errors, consoleErrors, requests, frames: await Promise.all(page.frames().map(frame => frame.evaluate(() => ({ attributes: { ...document.body?.dataset }, text: document.body?.innerText })).catch(() => null))) }, null, 2))
  }
  console.error(logs.slice(-2000)); throw error
} finally {
  // Snapshot before shutdown, so expected teardown socket errors cannot be
  // mistaken for the handshake failure. Reports must never prevent cleanup.
  const runtime = JSON.stringify({ ...diagnostics, passed, failure, hostLogs: logs, checks, errors, consoleErrors }, null, 2)
  const cleanup = await Promise.allSettled([
    browser?.close(), upstream?.close(),
    (async () => {
      if (host && host.exitCode === null) {
        const exited = once(host, 'exit')
        host.kill('SIGTERM')
        const timer = setTimeout(() => host.kill('SIGKILL'), 3000)
        try { await exited } finally { clearTimeout(timer) }
      }
    })(),
  ])
  await rm(temp, { recursive: true, force: true })
  await writeFile(join(report, 'runtime.json'), runtime)
  await writeFile(join(report, 'browser-report.json'), JSON.stringify({ passed, failure, checks, realUpstream: 'local Vite fixture', remoteOrigin, realProductMounted: false }, null, 2))
  const cleanupErrors = cleanup.filter(result => result.status === 'rejected').map(result => result.reason)
  if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'Browser fixture cleanup failed')
  if (browser && process.env.DEVWISP_BROWSER_NETLOG) {
    await writeFile(join(report, 'netlog-summary.json'), JSON.stringify(await browserNetlogSummary(process.env.DEVWISP_BROWSER_NETLOG), null, 2))
  }
  if (passed) console.log(JSON.stringify({ passed, checks: checks.length, report }))
}
