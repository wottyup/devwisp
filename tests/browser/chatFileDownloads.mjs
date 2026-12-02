import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-chat-downloads-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const errors = [], scenarios = []
const tickets = new Map()
let browser, server
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'fixture.tsx'), (await readFile(new URL('./chatFileDownloads.fixture.tsx', import.meta.url), 'utf8')).replaceAll('../../src/', './src/'))
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>')
  // Native browser downloads bypass Playwright's request interception. Serve
  // the attachment over real HTTP so the saved bytes are actually verified.
  const downloads = { name: 'fixture-downloads', configureServer(vite) {
    vite.middlewares.use((request, response, next) => {
      const match = /^\/api\/v1\/codex\/workspace\/download\/([A-Za-z\d_-]+)$/.exec(request.url || '')
      if (!match) return next()
      const body = tickets.get(match[1]); tickets.delete(match[1])
      if (!body) { response.writeHead(404); response.end(); return }
      const name = body.path.split('/').at(-1)
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` })
      response.end(Buffer.from(`${body.cwd}/${body.path}\nverified file bytes`))
    })
  } }
  server = await createServer({ configFile: false, root: qa, publicDir: join(repo, 'public'), cacheDir: join(qa, '.vite'), plugins: [react(), downloads],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 701, isMobile: width < 701, acceptDownloads: true })
    page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message))
    const requests = [], nativeDownloads = []
    page.on('download', download => nativeDownloads.push(download.suggestedFilename()))
    let sequence = 0, fail = true, slowRequests = 0, releaseSlow, slowArrived
    const slow = new Promise(resolve => { releaseSlow = resolve })
    const arrival = new Promise(resolve => { slowArrived = resolve })
    await page.context().route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path.endsWith('/workspace/download') && request.method() === 'POST') {
        assert.equal(request.headers().authorization, 'Bearer download-fixture')
        const body = request.postDataJSON(); requests.push(body)
        if (body.path === 'missing.zip' && fail) return route.fulfill({ status: 404, json: { detail: '文件或文件夹不存在' } })
        if (body.path === 'slow.zip') { slowRequests++; slowArrived(); await slow }
        const ticket = `test_${++sequence}`; tickets.set(ticket, body)
        return route.fulfill({ json: { url: `/api/v1/codex/workspace/download/${ticket}` } })
      }
      if (path.includes('/workspace/download/')) return route.continue()
      if (path.endsWith('/translation')) return route.fulfill({ json: { text: '下载[译文文件](artifacts/translated.zip)，查看[译文源码](src/translated.tsx)。' } })
      return route.fulfill({ json: {} })
    })
    await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
    const download = async (button, expectedName, expectedCwd, expectedPath) => {
      const received = page.waitForEvent('download').catch(async error => {
        console.error(JSON.stringify({ width, expectedName, requests, pendingTickets: [...tickets.keys()], alerts: await page.getByRole('alert').allTextContents() }))
        throw error
      })
      await button.click(); const file = await received
      assert.equal(file.suggestedFilename(), expectedName)
      assert.equal(await readFile(await file.path(), 'utf8'), `${expectedCwd}/${expectedPath}\nverified file bytes`)
      assert.equal(await file.failure(), null)
    }
    for (let engine = 0; engine < 4; engine++) {
      const section = page.locator(`[data-engine="${engine}"]`)
      if (engine % 2 === 0) await download(section.getByRole('button', { name: '下载文件：安装包', exact: true }), '客户端 (1).apk', `/qa/chat-${engine}`, 'artifacts/客户端 (1).apk')
      else await download(section.getByRole('button', { name: '下载文件：artifacts/release.zip', exact: true }), 'release.zip', `/qa/chat-${engine}`, 'artifacts/release.zip')
      if (engine === 0) await download(section.getByRole('button', { name: '下载文件：source.tsx', exact: true }), 'setup.exe', `/qa/chat-${engine}`, 'artifacts/setup.exe')
      const beforeRequests = requests.length, beforeDownloads = nativeDownloads.length
      for (const label of ['DevWispPage.tsx', 'styles.css', 'docs/README.md', '图片', 'installer.exe']) {
        assert((await section.innerText()).includes(label))
        assert.equal(await section.getByRole('button', { name: `下载文件：${label}`, exact: true }).count(), 0)
      }
      assert.equal(requests.length, beforeRequests); assert.equal(nativeDownloads.length, beforeDownloads)
      assert.equal(await section.getByRole('button', { name: '下载文件：DevWispPage.tsx', exact: true }).count(), 0)
      assert.equal(await section.getByRole('button', { name: '下载文件：styles.css', exact: true }).count(), 0)
      assert.equal(await section.locator('.chat-message__code-wrap .message-file-link').count(), 0)
      const link = section.getByRole('link'); assert.equal(await link.getAttribute('href'), 'https://example.com/docs')
      assert.equal(await link.getAttribute('target'), '_blank')
    }
    assert.equal(await page.locator('[data-user] .message-file-link').count(), 0)
    const translated = page.locator('[data-translated]')
    await translated.scrollIntoViewIfNeeded()
    await download(translated.getByRole('button', { name: '下载文件：译文文件', exact: true }), 'translated.zip', '/qa/translated', 'artifacts/translated.zip')
    assert((await translated.innerText()).includes('译文源码'))
    assert.equal(await translated.getByRole('button', { name: '下载文件：译文源码', exact: true }).count(), 0)
    await download(page.locator('[data-group]').getByRole('button', { name: '下载文件：群文件', exact: true }), 'group.zip', '/qa/group/native', 'artifacts/group.zip')
    assert((await page.locator('[data-group]').innerText()).includes('群源码'))
    assert.equal(await page.locator('[data-group]').getByRole('button', { name: '下载文件：群源码', exact: true }).count(), 0)
    const first = page.locator('[data-engine="0"]'), missing = first.getByRole('button', { name: '下载文件：缺失文件', exact: true })
    await missing.click(); await first.getByRole('alert').waitFor(); assert(await missing.isEnabled())
    fail = false; await download(missing, 'missing.zip', '/qa/chat-0', 'missing.zip'); assert.equal(await first.getByRole('alert').count(), 0)
    const button = first.getByRole('button', { name: '下载文件：慢速请求', exact: true })
    await button.evaluate(element => { element.click(); element.click(); element.click() })
    await arrival
    await page.waitForFunction(() => document.querySelector('[aria-label="下载文件：慢速请求"]').disabled)
    assert.equal(slowRequests, 1)
    const received = page.waitForEvent('download'); releaseSlow(); const result = await received
    assert.equal(result.suggestedFilename(), 'slow.zip'); assert.equal(await result.failure(), null)
    assert(requests.every(request => request.cwd && !request.path.startsWith('/')))
    for (const theme of ['dark', 'light', 'warm', 'retro', 'chinese-retro', 'pixel', 'custom']) {
      await page.evaluate(theme => window.fileDownloadTheme(theme), theme)
      await button.scrollIntoViewIfNeeded()
      assert(await button.isVisible()); assert(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), theme + ' overflow')
      if (theme === 'warm') await page.screenshot({ path: join(reportDir, `${width}-warm.png`) })
    }
    assert.equal(await page.evaluate(() => window.filePreviews.length), 0)
    scenarios.push({ width, engines: 4, checkedFiles: 9, ordinaryFileReferences: 22, translated: true, groupCwd: true, retry: true, deduplicated: true, themes: 7 })
    await page.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(reportDir, 'browser.json'), JSON.stringify({ scenarios, errors }, null, 2))
  console.log(JSON.stringify({ passed: scenarios.length, reportDir }))
} finally { await browser?.close(); await server?.close(); await rm(qa, { recursive: true, force: true }) }
