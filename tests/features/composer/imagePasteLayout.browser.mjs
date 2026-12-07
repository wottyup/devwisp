import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, realpath, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { originalImage, startAnnotationApiMock } from './annotationApiMock.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const root = resolve(import.meta.dirname, '../../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-image-layout-'))
const errors = [], results = []
let api, service, vite, browser, output = ''
async function until(fn, label) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) { if (await fn()) return; await delay(30) }
  throw new Error('Timed out: ' + label + '\n' + output)
}
try {
  const project = join(temp, 'project'); await mkdir(project)
  const reportDir = process.env.DEVWISP_IMAGE_LAYOUT_REPORT_DIR
  if (reportDir) await mkdir(reportDir, { recursive: true })
  api = await startAnnotationApiMock()
  for (const thread of api.state.threads) {
    thread.cwd = project
    thread.turns[0].items[1].text = Array.from({ length: 45 }, (_, i) => `Paragraph ${i + 1}: stable history while preparing an image.\n\n\`\`\`ts\nconst value${i} = ${i}\n\`\`\``).join('\n\n')
  }
  await writeFile(join(temp, 'threads.json'), JSON.stringify(api.state.threads))
  service = spawn(process.env.DEVWISP_PYTHON || 'python3', [join(root, 'tests/features/workbench/server_fixture.py'), temp], {
    env: { ...process.env, PYTHONPATH: join(root, 'server'), PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  service.stdout.on('data', value => output += value); service.stderr.on('data', value => output += value)
  let endpoints
  await until(() => { try { endpoints = JSON.parse(output.split('\n').find(line => line.startsWith('{"api"'))); return true } catch { return false } }, 'API startup')
  const productionRoot = process.env.DEVWISP_IMAGE_LAYOUT_BUILD_DIR
  vite = await createServer({
    root: productionRoot || root, configFile: false, cacheDir: join(temp, 'vite'), plugins: productionRoot ? [] : [react()],
    server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [root, ...(productionRoot ? [productionRoot] : []), await realpath(join(root, 'node_modules'))] }, proxy: {
      '/api/v1/workbench': endpoints.api, '/api': api.origin,
    } },
    optimizeDeps: { noDiscovery: true, include: productionRoot ? [] : ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
  })
  await vite.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server'] })
  for (const scenario of [
    { width: 1440, theme: 'dark', panes: 1, reading: false },
    { width: 1440, theme: 'light', panes: 1, reading: true },
    { width: 1440, theme: 'dark', panes: 2, reading: false },
    { width: 390, theme: 'light', panes: 1, reading: false },
    { width: 390, theme: 'dark', panes: 1, reading: false, images: 6 },
  ]) {
    const context = await browser.newContext({ viewport: { width: scenario.width, height: 1000 }, isMobile: scenario.width < 700, hasTouch: scenario.width < 700 })
    await context.addInitScript(({ theme, panes }) => {
      if (window.top !== window) return
      localStorage.setItem('devwisp-token', 's0-test')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: panes === 2 ? [0, 1] : [0], selectedPaneIndex: 0,
        threadIdsByPane: { 0: 'annotation-alpha', 1: 'annotation-beta' }, enginesByPane: { 0: 'codex', 1: 'codex' },
        panes: panes === 2 ? [{ kind: 'chat', index: 0 }, { kind: 'chat', index: 1 }] : [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0' }))
      // Slow a completed storage operation to exercise the image/job handoff
      // over several painted frames, as on a busy browser or slower device.
      const remove = IDBObjectStore.prototype.delete
      IDBObjectStore.prototype.delete = function (...args) {
        const request = remove.apply(this, args)
        if (this.name === 'jobs' && this.transaction.db.name === 'devwisp-attachment-jobs') {
          const transaction = this.transaction, complete = transaction.oncomplete
          transaction.oncomplete = event => setTimeout(() => complete?.call(transaction, event), 180)
        }
        return request
      }
    }, scenario)
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: project, threadSubscriptions: true }))
    }))
    const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message))
    await page.goto(vite.resolvedUrls.local[0] + (productionRoot ? '' : 'tests/features/artifacts/app.html'))
    const input = page.locator('.message-composer textarea:visible'), stream = page.locator('[data-pane-index="0"] .message-stream')
    await input.waitFor(); await until(() => page.locator('input.image-input').isEnabled(), 'image input')
    await page.locator('article[data-message-id="alpha-reply"] pre code').last().waitFor()
    await input.fill('Keep original draft')
    await until(() => page.getByRole('button', { name: '暂存', exact: true }).isEnabled(), 'durable draft target')
    await input.focus()
    // Let the initial forced bottom-follow settle before simulating a reader.
    await page.waitForTimeout(600)
    if (scenario.reading) {
      await stream.hover(); await page.mouse.wheel(0, -700)
      await until(() => page.getByRole('button', { name: '回到底部', exact: true }).isVisible(), 'reader paused following')
    }
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.evaluate(() => {
      const stream = document.querySelector('[data-pane-index="0"] .message-stream'), content = stream.querySelector('.message-stream__content')
      const articles = [...content.querySelectorAll('article[data-message-id]')], text = content.textContent
      const sample = () => ({ height: stream.clientHeight, scroll: stream.scrollTop, content: stream.scrollHeight,
        composer: document.querySelector('.message-composer').getBoundingClientRect().height,
        jobs: document.querySelectorAll('.attachment-job').length, images: document.querySelectorAll('.composer-image').length,
        articleTop: articles.at(-1).getBoundingClientRect().top,
        stable: articles.every(article => article.isConnected) && content.textContent === text })
      window.imagePasteFrames = [sample()]
      window.imagePasteSampling = true
      const tick = () => { window.imagePasteFrames.push(sample()); if (window.imagePasteSampling) requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
    })
    await page.evaluate(() => {
      const read = FileReader.prototype.readAsDataURL, pending = []
      FileReader.prototype.readAsDataURL = function(file) {
        if (/^layout.*\.png$/.test(file.name)) { pending.push(() => read.call(this, file)); return }
        return read.call(this, file)
      }
      window.releaseLocalImageReads = () => { FileReader.prototype.readAsDataURL = read; pending.forEach(release => release()) }
    })
    await input.evaluate((element, { image, count }) => {
      const clipboard = new DataTransfer()
      for (let i = 0; i < count; i++) clipboard.items.add(new File([Uint8Array.from(atob(image.data), c => c.charCodeAt(0))], i ? `layout-${i}.png` : 'layout.png', { type: image.mediaType }))
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
    }, { image: originalImage, count: scenario.images ?? 1 })
    const pendingImage = page.locator('.attachment-job').filter({ hasText: 'layout.png' })
    await pendingImage.waitFor()
    if (process.env.DEVWISP_IMAGE_LAYOUT_OBSERVE !== '1') {
      const tile = await pendingImage.boundingBox(), remove = await pendingImage.getByRole('button', { name: '移除附件 layout.png' }).boundingBox()
      assert.equal(tile.width, 52); assert.equal(tile.height, 52)
      assert.equal(remove.width, 18); assert.equal(remove.height, 18)
    }
    if (reportDir) await page.locator('.composer-dock').screenshot({ path: join(reportDir, `${scenario.width}-${scenario.theme}-${scenario.panes}-${scenario.images ?? 1}-pending.png`) })
    await page.evaluate(() => window.releaseLocalImageReads())
    await page.locator('.composer-image img[alt="layout.png"]').waitFor()
    await until(async () => await page.getByRole('button', { name: '发送消息', exact: true }).isEnabled(), 'image ready')
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const frames = await page.evaluate(() => { window.imagePasteSampling = false; return window.imagePasteFrames })
    assert.equal(await page.locator('.composer-image').count(), scenario.images ?? 1)
    const final = frames.at(-1), initial = frames[0]
    const excessShrink = Math.max(...frames.map(frame => final.height - frame.height))
    const reversals = frames.reduce((count, frame, index) => count + (index && frame.height > frames[index - 1].height + 1 ? 1 : 0), 0)
    const textMotion = Math.max(...frames.map(frame => Math.abs(frame.articleTop - initial.articleTop)))
    results.push({ ...scenario, initialHeight: initial.height, finalHeight: final.height, minHeight: Math.min(...frames.map(f => f.height)), excessShrink, reversals, textMotion,
      overlapFrames: frames.filter(f => f.jobs && f.images).length, stableHistory: frames.every(f => f.stable) })
    console.log(JSON.stringify(results.at(-1)))
    if (process.env.DEVWISP_IMAGE_LAYOUT_OBSERVE !== '1') {
      assert(excessShrink <= 1, `Temporary attachment UI shrank history an extra ${excessShrink}px: ${JSON.stringify(scenario)}`)
      assert.equal(reversals, 0, 'Preparing an image must not shrink then re-expand the history viewport')
      assert(frames.every(frame => frame.stable), 'Pasting must preserve history DOM and text')
      if (scenario.reading) assert(textMotion <= 1, 'Pasting must preserve the reader’s position')
    }
    assert.equal(await input.inputValue(), 'Keep original draft')
    assert.equal(api.state.writes.filter(write => /\/(?:submit|turns)$/.test(write.path)).length, 0)
    await page.unrouteAll({ behavior: 'wait' })
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ results, pageErrors: errors }, null, 2))
} finally {
  await browser?.close(); await vite?.close(); await api?.close()
  if (service?.exitCode === null) {
    service.kill('SIGTERM')
    await until(() => service.exitCode !== null || service.signalCode !== null, 'fixture exit').catch(() => service.kill('SIGKILL'))
  }
  await rm(temp, { recursive: true, force: true })
}
