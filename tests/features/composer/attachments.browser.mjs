import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, realpath, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import * as XLSX from '@e965/xlsx'
import { originalImage, startAnnotationApiMock } from './annotationApiMock.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const root = resolve(import.meta.dirname, '../../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-attachment-app-'))
const errors = [], uploads = [], results = [], releases = []
let api, service, vite, browser, activePage, output = ''
function samplePdf() {
  const stream = 'BT /F1 30 Tf 40 140 Td (PDF preview check) Tj ET'
  const secondStream = 'BT /F1 30 Tf 40 140 Td (Second PDF page) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 350 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 350 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >>',
    `<< /Length ${secondStream.length} >>\nstream\n${secondStream}\nendstream`,
  ]
  let contents = '%PDF-1.4\n'
  const offsets = []
  for (const [index, object] of objects.entries()) { offsets.push(Buffer.byteLength(contents)); contents += `${index + 1} 0 obj\n${object}\nendobj\n` }
  const xref = Buffer.byteLength(contents)
  contents += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(contents)
}
async function until(fn, label) {
  const end = Date.now() + 30_000
  while (Date.now() < end) { if (await fn()) return; await delay(30) }
  throw new Error('Timed out: ' + label + '\n' + output)
}
try {
  const project = join(temp, 'project'); await mkdir(project)
  api = await startAnnotationApiMock()
  for (const thread of api.state.threads) thread.cwd = project
  await writeFile(join(temp, 'threads.json'), JSON.stringify(api.state.threads))
  service = spawn(process.env.DEVWISP_PYTHON || 'python3', [join(root, 'tests/features/workbench/server_fixture.py'), temp], {
    env: { ...process.env, PYTHONPATH: join(root, 'server'), PYTHONDONTWRITEBYTECODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  service.stdout.on('data', value => output += value); service.stderr.on('data', value => output += value)
  let endpoints
  await until(() => { try { endpoints = JSON.parse(output.split('\n').find(line => line.startsWith('{"api"'))); return true } catch { return false } }, 'API startup')
  const productionRoot = process.env.DEVWISP_ATTACHMENT_BUILD_DIR
  vite = await createServer({
    root: productionRoot || root, configFile: false, cacheDir: join(temp, 'vite'), plugins: productionRoot ? [] : [react()],
    server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [root, ...(productionRoot ? [productionRoot] : []), await realpath(join(root, 'node_modules')), await realpath(join(root, 'node_modules/pdfjs-dist'))] }, proxy: {
      '/api/v1/codex/pdf-attachments': endpoints.api,
      '/api/v1/codex/workspace': endpoints.api, '/api/v1/workbench': endpoints.api, '/qa': endpoints.api, '/api': api.origin,
    } },
    optimizeDeps: { noDiscovery: true, include: productionRoot ? [] : ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
  })
  await vite.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } })
  await context.addInitScript(() => {
    if (window.top !== window) return
    localStorage.setItem('devwisp-token', 's0-test')
    localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme: 'light' }))
    if (!sessionStorage.getItem('attachment-seeded')) {
      sessionStorage.setItem('attachment-seeded', '1')
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0], selectedPaneIndex: 0, threadIdsByPane: { 0: 'annotation-alpha' }, enginesByPane: { 0: 'codex' }, panes: [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0' }))
    }
  })
  await context.routeWebSocket('**/api/v1/codex/ws*', socket => {
    socket.onMessage(raw => { if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: project, threadSubscriptions: true })) })
  })
  const page = await context.newPage(); activePage = page; page.setDefaultTimeout(20_000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/pdf-attachments?')) uploads.push(request.url())
  })
  await page.goto(vite.resolvedUrls.local[0] + (productionRoot ? '' : 'tests/features/artifacts/app.html'), { timeout: 60_000 })
  const input = page.locator('.message-composer textarea:visible')
  const fileInput = page.locator('input.image-input')
  await input.waitFor(); await until(() => fileInput.isEnabled(), 'attachment input ready')
  await input.fill('已有草稿')
  await until(async () => await page.getByRole('button', { name: '暂存', exact: true }).isEnabled(), 'draft target ready')
  let imageValidationRequests = 0
  const rejectImageValidation = async route => { imageValidationRequests++; await route.abort('failed') }
  await page.route('**/api/v1/workbench/target', rejectImageValidation)
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction
    let jobReads = 0
    IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
      const transaction = original.call(this, stores, mode, ...args)
      if (this.name !== 'devwisp-attachment-jobs' || stores !== 'jobs' || mode !== 'readonly' || ++jobReads !== 2) return transaction
      return new Proxy(transaction, {
        get(target, property) {
          const value = Reflect.get(target, property, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
        set(target, property, value) {
          if (property === 'oncomplete') {
            target.oncomplete = event => { window.qaCleanupHeld = true; window.qaReleaseCleanup = () => value.call(target, event) }
            return true
          }
          return Reflect.set(target, property, value, target)
        },
      })
    }
    window.qaRestoreTransactions = () => { IDBDatabase.prototype.transaction = original }
  })
  await input.evaluate((element, image) => {
    const clipboard = new DataTransfer()
    clipboard.items.add(new File([Uint8Array.from(atob(image.data), character => character.charCodeAt(0))], 'fast-send.png', { type: image.mediaType }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
  }, originalImage)
  await page.waitForFunction(() => window.qaCleanupHeld === true)
  await page.locator('.composer-image img[alt="fast-send.png"]').waitFor()
  await until(async () => await page.getByRole('button', { name: '发送消息', exact: true }).isEnabled(), 'image send while cleanup is held')
  await page.getByRole('button', { name: '草稿箱', exact: true }).click()
  await page.getByRole('button', { name: /已有草稿/ }).first().click()
  await page.getByLabel('草稿名称', { exact: true }).fill('手动保留的恢复稿')
  await page.getByRole('button', { name: '保存名称', exact: true }).click()
  await page.getByRole('button', { name: /手动保留的恢复稿/ }).first().waitFor()
  assert.equal(api.state.writes.filter(write => /\/(?:submit|turns)$/.test(write.path)).length, 0)
  await page.getByRole('button', { name: '关闭草稿箱', exact: true }).click()
  await page.getByRole('button', { name: '发送消息', exact: true }).click()
  await until(() => api.state.writes.some(write => /\/(?:submit|turns)$/.test(write.path)), 'image sent before cleanup')
  const fastSend = api.state.writes.findLast(write => /\/(?:submit|turns)$/.test(write.path)).body
  assert.equal(fastSend.images[0].name, 'fast-send.png')
  assert.equal(fastSend.images[0].data, originalImage.data)
  assert.equal(imageValidationRequests, 0, 'Pasting and sending a local image must not validate it with a server request')
  await page.unroute('**/api/v1/workbench/target', rejectImageValidation)
  await page.evaluate(() => { window.qaReleaseCleanup(); window.qaRestoreTransactions() })
  await page.reload(); await until(() => fileInput.isEnabled(), 'reload after image send')
  assert.equal(await page.locator('.composer-image').count(), 0)
  await page.getByRole('button', { name: '草稿箱', exact: true }).click()
  await page.getByRole('button', { name: /手动保留的恢复稿/ }).first().click()
  await page.getByRole('button', { name: '删除草稿', exact: true }).click()
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await page.getByRole('button', { name: /手动保留的恢复稿/ }).first().waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '关闭草稿箱', exact: true }).click()
  api.state.writes.length = 0
  await input.fill('已有草稿')
  await until(async () => await page.getByRole('button', { name: '暂存', exact: true }).isEnabled(), 'draft target ready again')
  results.push('local image sends exact bytes without target validation or pre-upload during delayed cleanup; refresh does not resurrect it and an edited recovery copy is retained')

  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL
    FileReader.prototype.readAsDataURL = function(file) {
      if (file.name === 'cancel-preview.png') { window.qaImageReadHeld = true; return }
      return read.call(this, file)
    }
    window.qaRestoreImageReader = () => { FileReader.prototype.readAsDataURL = read }
  })
  await input.evaluate((element, image) => {
    const clipboard = new DataTransfer()
    clipboard.items.add(new File([Uint8Array.from(atob(image.data), character => character.charCodeAt(0))], 'cancel-preview.png', { type: image.mediaType }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
  }, originalImage)
  await page.waitForFunction(() => window.qaImageReadHeld === true)
  const previewJob = page.locator('.attachment-job').filter({ hasText: 'cancel-preview.png' })
  await previewJob.locator('.attachment-job__thumbnail').waitFor()
  assert.equal(await page.getByRole('button', { name: '发送消息', exact: true }).isDisabled(), true)
  const removedAt = Date.now()
  await previewJob.getByRole('button', { name: '移除附件 cancel-preview.png' }).click()
  await page.evaluate(() => window.qaRestoreImageReader())
  await until(async () => await fileInput.isEnabled(), 'cancelled image staging completed')
  assert.ok(Date.now() - removedAt < 5000, 'Removing a reading image must abort it without waiting for its timeout')
  await page.reload(); await until(() => fileInput.isEnabled(), 'cancelled preview reload')
  assert.equal(await page.locator('.composer-image').count(), 0)
  assert.equal(await page.locator('.attachment-job').filter({ hasText: 'cancel-preview.png' }).count(), 0)
  assert.equal(await input.inputValue(), '已有草稿')
  assert.equal(await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('devwisp-saved-drafts', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      if (!open.result.objectStoreNames.contains('items')) { open.result.close(); resolve(false); return }
      const request = open.result.transaction('items').objectStore('items').getAll()
      request.onerror = () => reject(request.error)
      request.onsuccess = () => { resolve(request.result.some(item => item.pendingImages?.some(file => file.name === 'cancel-preview.png'))); open.result.close() }
    }
  })), false)
  results.push('local thumbnail appears during file reading; removal aborts reading immediately and leaves no restored image or recovery copy')

  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL
    FileReader.prototype.readAsDataURL = function(file) {
      if (file.name === 'timeout.png') return
      return read.call(this, file)
    }
    window.qaRestoreImageReader = () => { FileReader.prototype.readAsDataURL = read }
  })
  await input.evaluate((element, image) => {
    const clipboard = new DataTransfer()
    clipboard.items.add(new File([Uint8Array.from(atob(image.data), character => character.charCodeAt(0))], 'timeout.png', { type: image.mediaType }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
  }, originalImage)
  const timedOut = page.locator('.attachment-job[data-phase="failed"]').filter({ hasText: 'timeout.png' })
  await timedOut.waitFor()
  assert.match(await timedOut.innerText(), /图片读取超时/)
  await page.evaluate(() => window.qaRestoreImageReader())
  await timedOut.getByRole('button', { name: '重试附件 timeout.png' }).click()
  await page.locator('.composer-image img[alt="timeout.png"]').waitFor()
  await until(() => page.getByRole('button', { name: '发送消息', exact: true }).isEnabled(), 'retry after local image read timeout')
  await page.getByRole('button', { name: '移除图片 timeout.png' }).click()
  results.push('a stalled local file read fails within ten seconds; original bytes can be retried and sent')

  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction
    let fail = true
    IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
      if (fail && this.name === 'devwisp-composer-drafts' && mode === 'readwrite') {
        fail = false
        throw new DOMException('QA local image save quota', 'QuotaExceededError')
      }
      return transaction.call(this, stores, mode, ...args)
    }
  })
  await input.evaluate((element, image) => {
    const clipboard = new DataTransfer()
    clipboard.items.add(new File([Uint8Array.from(atob(image.data), character => character.charCodeAt(0))], 'save-retry.png', { type: image.mediaType }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
  }, originalImage)
  const unsavedImage = page.locator('.attachment-job[data-phase="paused"]').filter({ hasText: 'save-retry.png' })
  await unsavedImage.waitFor()
  assert.match(await unsavedImage.innerText(), /QA local image save quota/)
  assert.equal(await page.getByRole('button', { name: '发送消息', exact: true }).isDisabled(), true)
  await page.reload()
  await unsavedImage.getByRole('button', { name: '重试附件 save-retry.png' }).click()
  await page.locator('.composer-image img[alt="save-retry.png"]').waitFor()
  await until(() => page.getByRole('button', { name: '发送消息', exact: true }).isEnabled(), 'image recovery after local save failure')
  assert.equal(await page.locator('.composer-image').count(), 1)
  await page.getByRole('button', { name: '移除图片 save-retry.png' }).click()
  results.push('a failed local image save retains its original recovery job through refresh and retry without duplication')

  await input.evaluate((element, image) => {
    const clipboard = new DataTransfer()
    clipboard.setData('text/html', `<div data-devwisp-message-text="单图正文"><img src="data:${image.mediaType};base64,${image.data}" alt="html-copy.png"></div>`)
    clipboard.items.add(new File([Uint8Array.from(atob(image.data), character => character.charCodeAt(0))], 'native-single.png', { type: image.mediaType }))
    element.setSelectionRange(element.value.length, element.value.length)
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
  }, originalImage)
  await page.locator('.composer-image img[alt="native-single.png"]').waitFor()
  assert.equal(await input.inputValue(), '已有草稿单图正文')
  await page.getByRole('button', { name: '移除图片 native-single.png' }).click()
  await input.fill('已有草稿')
  results.push('single-image rich clipboard keeps its native file and copied message text')

  await input.evaluate((element, image) => {
    const clipboard = new DataTransfer()
    clipboard.setData('text/plain', '复制正文')
    clipboard.setData('text/html', `<div data-devwisp-message-text="复制正文"><img src="data:${image.mediaType};base64,${image.data}" alt="embedded-first.png"><img src="data:${image.mediaType};base64,${image.data}" alt="embedded-second.png"></div>`)
    clipboard.items.add(new File([Uint8Array.from(atob(image.data), character => character.charCodeAt(0))], 'native.png', { type: image.mediaType }))
    element.setSelectionRange(element.value.length, element.value.length)
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
  }, originalImage)
  await until(async () => await page.locator('.composer-image').count() === 2, 'rich clipboard retains both embedded images')
  assert.deepEqual(await page.locator('.composer-image img').evaluateAll(images => images.map(image => image.alt)), ['embedded-first.png', 'embedded-second.png'])
  assert.equal(await input.inputValue(), '已有草稿复制正文')
  await page.getByRole('button', { name: '移除图片 embedded-first.png' }).click()
  await page.getByRole('button', { name: '移除图片 embedded-second.png' }).click()
  await input.fill('已有草稿')
  results.push('rich clipboard preserves original text and all embedded images when native files contain only one image')

  let lost = false
  await page.route('**/api/v1/codex/pdf-attachments?*', async route => {
    if (!lost && route.request().url().includes('fail.pdf')) {
      lost = true
      const response = await route.fetch()
      assert.equal(response.ok(), true)
      await route.abort('failed')
    } else await route.continue()
  })
  const pdf = samplePdf()
  await fileInput.setInputFiles([
    { name: 'first.txt', mimeType: 'text/plain', buffer: Buffer.from('first content') },
    { name: 'fail.pdf', mimeType: 'application/pdf', buffer: pdf },
    { name: 'third.txt', mimeType: 'text/plain', buffer: Buffer.from('third content') },
  ])
  const failed = page.locator('.attachment-job[data-phase="failed"]').filter({ hasText: 'fail.pdf' })
  await failed.waitFor()
  await until(async () => await page.locator('.composer-document').count() === 2, 'independent successful files applied')
  assert.equal(await input.inputValue(), '已有草稿')
  assert.equal(await page.getByRole('button', { name: '发送消息', exact: true }).isDisabled(), true)
  const requestId = new URL(uploads.find(url => url.includes('fail.pdf'))).searchParams.get('request_id')
  assert.ok(requestId)
  await page.reload(); await until(() => fileInput.isEnabled(), 'attachment input after reload')
  const restored = page.locator('.attachment-job').filter({ hasText: 'fail.pdf' })
  await restored.waitFor()
  assert.equal(await restored.getAttribute('data-attachment-job-id'), requestId)
  await restored.getByRole('button', { name: '重试附件 fail.pdf' }).click()
  await until(async () => await page.locator('.composer-document').count() === 3, 'same-ID receipt restored')
  await until(async () => await page.locator('.attachment-job').count() === 0, 'all jobs applied')
  assert.equal(uploads.filter(url => url.includes('fail.pdf')).length, 1)
  assert.deepEqual(await page.locator('.composer-document strong').allTextContents(), ['first.txt', 'fail.pdf', 'third.txt'])
  assert.equal(await input.inputValue(), '已有草稿')
  results.push('partial failure, refresh, same-ID receipt check without duplicate upload and stable selection order')

  await page.getByRole('button', { name: '暂存', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '暂存成功' }).waitFor()
  await page.getByRole('button', { name: '草稿箱', exact: true }).click()
  await page.locator('.draft-shelf-row').filter({ hasText: '已有草稿' }).click()
  await page.getByRole('button', { name: '恢复到输入框', exact: true }).click()
  await until(async () => await page.locator('.composer-document').count() === 3, 'saved draft restored')
  await page.getByRole('button', { name: '移除文档 first.txt' }).click()
  await until(async () => await page.locator('.composer-document').count() === 2, 'remove from current draft')
  await page.getByRole('button', { name: '草稿箱', exact: true }).click()
  await page.locator('.draft-shelf-row').filter({ hasText: '已有草稿' }).click()
  await page.getByRole('button', { name: '合并到当前稿', exact: true }).click()
  await until(async () => await page.locator('.composer-document').count() === 3, 'saved original restored after removal')
  results.push('saved draft retains its original file even after removing it from the active draft')

  await page.getByRole('button', { name: '查看附件 first.txt' }).click()
  const preview = page.getByRole('dialog', { name: '查看附件 first.txt' })
  await preview.waitFor()
  assert.equal(await preview.locator('pre').innerText(), 'first content')
  await preview.getByRole('button', { name: '原件', exact: true }).click()
  await until(async () => (await preview.locator('pre').innerText().catch(() => '')) === 'first content', 'original text preview')
  await preview.getByRole('button', { name: '关闭' }).click()
  await page.getByRole('button', { name: '查看附件 fail.pdf' }).click()
  const pdfPreview = page.getByRole('dialog', { name: '查看附件 fail.pdf' })
  const pdfCanvas = pdfPreview.locator('canvas[data-rendered="true"]')
  await pdfCanvas.waitFor({ timeout: 30_000 })
  const darkPixels = await pdfCanvas.evaluate(canvas => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0
    for (let index = 0; index < data.length; index += 4) if (data[index] < 100 && data[index + 1] < 100 && data[index + 2] < 100) count++
    return count
  })
  assert.ok(darkPixels > 100, 'PDF page rendered visible text')
  await pdfPreview.getByRole('button', { name: '下一页', exact: true }).click()
  await pdfPreview.locator('canvas[aria-label="PDF 第 2 页"][data-rendered="true"]').waitFor()
  assert.equal(await pdfPreview.getByRole('button', { name: '上一页', exact: true }).isEnabled(), true)
  const pdfBytes = await pdfPreview.getByRole('link', { name: '下载原件' }).evaluate(async link => Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())))
  assert.deepEqual(Buffer.from(pdfBytes), pdf)
  await pdfPreview.getByRole('button', { name: '关闭' }).click()
  await page.locator('.composer-attachment-entry').filter({ hasText: 'third.txt' }).dragTo(page.locator('.composer-attachment-entry').filter({ hasText: 'fail.pdf' }))
  assert.deepEqual(await page.locator('.composer-document strong').allTextContents(), ['third.txt', 'fail.pdf', 'first.txt'])
  await page.getByRole('button', { name: '向上移动附件 first.txt' }).click()
  assert.deepEqual(await page.locator('.composer-document strong').allTextContents(), ['third.txt', 'first.txt', 'fail.pdf'])
  await page.getByRole('button', { name: '发送消息', exact: true }).click()
  await until(() => api.state.writes.some(write => /\/(?:submit|turns)$/.test(write.path)), 'actual send')
  const sent = api.state.writes.findLast(write => /\/(?:submit|turns)$/.test(write.path)).body
  const requestText = sent.requestText ?? sent.prompt
  assert.ok(requestText.indexOf('third content') < requestText.indexOf('first content'))
  const sentOriginal = sent.documents.filter(document => document.sourceFileId)
  assert.equal(sentOriginal.length, 1)
  const originalUrl = vite.resolvedUrls.local[0] + 'api/v1/codex/pdf-attachments/' + sentOriginal[0].sourceFileId + '/content'
  assert.equal((await page.request.get(originalUrl)).status(), 401)
  const originalResponse = await page.request.get(originalUrl, { headers: { Authorization: 'Bearer s0-test' } })
  assert.equal(originalResponse.status(), 200)
  assert.deepEqual(await originalResponse.body(), pdf)
  results.push('original/extracted and PDF preview, drag/keyboard reordering and actual request body')

  await page.reload()
  let release
  const held = new Promise(resolveHeld => { release = resolveHeld })
  releases.push(release)
  await page.route('**/api/v1/codex/pdf-attachments?*', async route => {
    if (route.request().url().includes('remove.pdf')) { await held; await route.continue() }
    else await route.fallback()
  })
  await until(() => fileInput.isEnabled(), 'attachment input after send')
  await fileInput.setInputFiles({ name: 'remove.pdf', mimeType: 'application/pdf', buffer: pdf })
  const removing = page.locator('.attachment-job').filter({ hasText: 'remove.pdf' })
  await until(async () => (await removing.getAttribute('data-phase')) === 'uploading', 'held upload')
  await removing.getByRole('button', { name: '移除附件 remove.pdf' }).click()
  await removing.waitFor({ state: 'detached' })
  release()
  await delay(700)
  assert.equal(await page.locator('.composer-document').filter({ hasText: 'remove.pdf' }).count(), 0)
  await page.reload()
  await until(() => fileInput.isEnabled(), 'attachment input after removed-job reload')
  assert.equal(await page.locator('.attachment-job').filter({ hasText: 'remove.pdf' }).count(), 0)
  results.push('removal during upload prevents a late response or refresh from reviving the file')

  let releaseSwitch
  const switchHeld = new Promise(resolveHeld => { releaseSwitch = resolveHeld })
  releases.push(releaseSwitch)
  await page.route('**/api/v1/codex/pdf-attachments?*', async route => {
    if (route.request().url().includes('switch.pdf')) { await switchHeld; await route.continue() }
    else await route.fallback()
  })
  await fileInput.setInputFiles({ name: 'switch.pdf', mimeType: 'application/pdf', buffer: pdf })
  const switching = page.locator('.attachment-job').filter({ hasText: 'switch.pdf' })
  await until(async () => (await switching.getAttribute('data-phase')) === 'uploading', 'upload before thread switch')
  await page.getByText('Beta history', { exact: true }).click()
  await until(async () => (await input.inputValue()) === '', 'second conversation draft')
  await input.fill('Beta draft stays here')
  releaseSwitch()
  await delay(500)
  assert.equal(await page.locator('.composer-document').filter({ hasText: 'switch.pdf' }).count(), 0)
  assert.equal(await input.inputValue(), 'Beta draft stays here')
  await page.getByText('Alpha history', { exact: true }).click()
  await page.locator('.composer-document').filter({ hasText: 'switch.pdf' }).waitFor({ timeout: 30_000 })
  assert.equal(await input.inputValue(), '')
  let releaseTarget
  const targetHeld = new Promise(resolveHeld => { releaseTarget = resolveHeld })
  releases.push(releaseTarget)
  let delayedTarget = false
  const delayTarget = async route => {
    if (!delayedTarget && route.request().postDataJSON()?.threadId === 'annotation-beta') {
      delayedTarget = true
      await targetHeld
    }
    await route.fallback()
  }
  await page.route('**/api/v1/workbench/target', delayTarget)
  await page.getByText('Beta history', { exact: true }).click()
  await until(() => delayedTarget, 'destination identity resolution held')
  assert.equal(await input.inputValue(), 'Beta draft stays here')
  assert.equal(await page.locator('.composer-document').filter({ hasText: 'switch.pdf' }).count(), 0)
  results.push('a late upload stays with its original conversation and preserves the other draft')

  const submissionsBeforePaste = api.state.writes.filter(write => /\/(?:submit|turns)$/.test(write.path)).length
  const pasteResult = await input.evaluate((element, image) => {
    const bytes = Uint8Array.from(atob(image.data), character => character.charCodeAt(0))
    const clipboard = new DataTransfer()
    clipboard.items.add(new File([bytes], 'first.png', { type: image.mediaType }))
    clipboard.items.add(new File([bytes], 'second.png', { type: image.mediaType }))
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard })
    element.dispatchEvent(event)
    return { handled: event.defaultPrevented, files: clipboard.files.length, value: element.value }
  }, originalImage)
  assert.equal(pasteResult.handled, true)
  await until(async () => await page.locator('.composer-image').count() === 2, 'local images ready before destination identity resolves')
  await until(() => page.getByRole('button', { name: '发送消息', exact: true }).isEnabled(), 'send available while destination identity is held')
  assert.equal(await input.inputValue(), 'Beta draft stays here')
  assert.equal(api.state.writes.filter(write => /\/(?:submit|turns)$/.test(write.path)).length, submissionsBeforePaste, 'Pasting images must not send a message')
  releaseTarget()
  await page.unroute('**/api/v1/workbench/target', delayTarget)
  try { await until(async () => await page.locator('.composer-image').count() === 2, 'two pasted images') }
  catch (reason) {
    const jobs = await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('devwisp-attachment-jobs', 1)
      open.onerror = () => reject(open.error)
      open.onsuccess = () => { const req = open.result.transaction('jobs').objectStore('jobs').getAll(); req.onsuccess = () => resolve(req.result.map(job => ({ name: job.file.name, phase: job.phase, targetKey: job.targetKey, error: job.error }))) }
    }))
    console.error({ pasteResult, jobs, input: await input.inputValue(), alerts: await page.getByRole('alert').allTextContents() })
    throw reason
  }
  assert.deepEqual(await page.locator('.composer-image img').evaluateAll(images => images.map(image => image.alt)), ['first.png', 'second.png'])
  await page.getByRole('button', { name: '向前移动图片 second.png' }).click()
  assert.deepEqual(await page.locator('.composer-image img').evaluateAll(images => images.map(image => image.alt)), ['second.png', 'first.png'])
  await page.reload()
  await until(async () => await page.locator('.composer-image').count() === 2, 'reordered images after reload')
  assert.deepEqual(await page.locator('.composer-image img').evaluateAll(images => images.map(image => image.alt)), ['second.png', 'first.png'])
  assert.equal(await input.inputValue(), 'Beta draft stays here')
  await page.getByRole('button', { name: '发送消息', exact: true }).click()
  await until(() => api.state.writes.some(write => /\/queue\/annotation-beta\/(?:submit|enqueue)$/.test(write.path)), 'ordered image request')
  const imageSend = api.state.writes.findLast(write => /\/queue\/annotation-beta\/(?:submit|enqueue)$/.test(write.path)).body
  assert.deepEqual(imageSend.images.map(image => image.name), ['second.png', 'first.png'])
  assert.deepEqual(imageSend.images.map(image => image.data), [originalImage.data, originalImage.data])
  await until(() => page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('devwisp-attachment-jobs', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const request = open.result.transaction('jobs').objectStore('jobs').getAll()
      request.onerror = () => reject(request.error)
      request.onsuccess = () => { resolve(request.result.filter(job => job.kind === 'image').length === 0); open.result.close() }
    }
  })), 'applied image recovery copies released')
  results.push('image jobs, reorder, draft refresh and actual send preserve both images')

  // An old server that cannot check upload receipts must never receive an
  // unverified retry. Keep the failed job through a storage read failure too.
  const noReceipts = async route => route.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"Not Found"}' })
  await page.route('**/api/v1/codex/pdf-attachments/receipts/*', noReceipts)
  await until(() => fileInput.isEnabled(), 'input ready for old-server test')
  await input.fill('保留的待处理草稿')
  await fileInput.setInputFiles({ name: 'old-server.pdf', mimeType: 'application/pdf', buffer: pdf })
  const oldServer = page.locator('.attachment-job[data-phase="failed"]').filter({ hasText: 'old-server.pdf' })
  await oldServer.waitFor()
  assert.match(await oldServer.innerText(), /不支持安全核对/)
  assert.equal(uploads.filter(url => url.includes('old-server.pdf')).length, 0)
  await page.unroute('**/api/v1/codex/pdf-attachments/receipts/*', noReceipts)
  await page.addInitScript(() => {
    if (sessionStorage.getItem('qa-fail-attachment-read') !== 'yes') return
    sessionStorage.removeItem('qa-fail-attachment-read')
    const original = IDBDatabase.prototype.transaction
    window.qaAllowAttachmentRead = false
    IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
      if (!window.qaAllowAttachmentRead && this.name === 'devwisp-attachment-jobs' && mode === 'readonly') {
        throw new Error('QA attachment storage read failed')
      }
      return original.call(this, stores, mode, ...args)
    }
  })
  await page.evaluate(() => sessionStorage.setItem('qa-fail-attachment-read', 'yes'))
  await page.reload()
  const storageError = page.getByRole('alert').filter({ hasText: 'QA attachment storage read failed' })
  await storageError.waitFor()
  assert.equal(await input.inputValue(), '保留的待处理草稿')
  assert.equal(await page.getByRole('button', { name: '发送消息', exact: true }).isDisabled(), true)
  await input.evaluate((element, image) => {
    const clipboard = new DataTransfer()
    clipboard.items.add(new File([Uint8Array.from(atob(image.data), character => character.charCodeAt(0))], 'paste-while-loading.png', { type: image.mediaType }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
  }, originalImage)
  await page.locator('.attachment-job').filter({ hasText: 'paste-while-loading.png' }).waitFor()
  await page.evaluate(() => {
    document.addEventListener('click', event => {
      if (event.target instanceof Element && event.target.closest('.attachment-jobs[role="alert"] button')) window.qaAllowAttachmentRead = true
    }, { capture: true, once: true })
  })
  await storageError.getByRole('button', { name: '重试', exact: true }).click()
  await oldServer.waitFor()
  const recoveredPaste = page.locator('.attachment-job').filter({ hasText: 'paste-while-loading.png' })
  await recoveredPaste.getByRole('button', { name: '重试附件 paste-while-loading.png' }).click()
  await page.locator('.composer-image img[alt="paste-while-loading.png"]').waitFor()
  await page.getByRole('button', { name: '移除图片 paste-while-loading.png' }).click()
  await oldServer.getByRole('button', { name: '移除附件 old-server.pdf' }).click()
  await oldServer.waitFor({ state: 'detached' })
  results.push('old servers do not receive unverified uploads; a pasted image is retained while storage recovery is unavailable')

  let lostBeforeRestart = false
  const dropBeforeRestart = async route => {
    if (!lostBeforeRestart && route.request().url().includes('restart.pdf')) {
      lostBeforeRestart = true
      assert.equal((await route.fetch()).ok(), true)
      await route.abort('failed')
    } else await route.fallback()
  }
  await page.route('**/api/v1/codex/pdf-attachments?*', dropBeforeRestart)
  await fileInput.setInputFiles({ name: 'restart.pdf', mimeType: 'application/pdf', buffer: pdf })
  const afterRestart = page.locator('.attachment-job[data-phase="failed"]').filter({ hasText: 'restart.pdf' })
  await afterRestart.waitFor()
  assert.equal(uploads.filter(url => url.includes('restart.pdf')).length, 1)
  const restartedReceipt = async route => {
    const response = await route.fetch()
    const receipt = await response.json()
    await route.fulfill({ response, json: { ...receipt, state: 'missing', server_instance: 'new-server-instance-after-restart' } })
  }
  await page.route('**/api/v1/codex/pdf-attachments/receipts/*', restartedReceipt)
  await page.reload(); await afterRestart.waitFor()
  await afterRestart.getByRole('button', { name: '重试附件 restart.pdf' }).click()
  await until(async () => (await afterRestart.innerText()).includes('电脑端已重启'), 'uncertain upload after restart')
  assert.equal(uploads.filter(url => url.includes('restart.pdf')).length, 1)
  await afterRestart.getByRole('button', { name: '移除附件 restart.pdf' }).click()
  await afterRestart.waitFor({ state: 'detached' })
  await page.unroute('**/api/v1/codex/pdf-attachments/receipts/*', restartedReceipt)
  await page.unroute('**/api/v1/codex/pdf-attachments?*', dropBeforeRestart)
  results.push('server restart after an unknown receipt never triggers a duplicate upload')

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Item', 'Value'], ['A', 42]]), 'Data')
  const spreadsheet = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })
  await until(() => fileInput.isEnabled(), 'input ready for spreadsheet')
  await fileInput.setInputFiles({ name: 'sheet.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: spreadsheet })
  await page.locator('.composer-document').filter({ hasText: 'sheet.xlsx' }).waitFor()
  await page.getByRole('button', { name: '查看附件 sheet.xlsx' }).click()
  const sheetPreview = page.getByRole('dialog', { name: '查看附件 sheet.xlsx' })
  const sheetBytes = await sheetPreview.getByRole('link', { name: '下载原件' }).evaluate(async link => Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())))
  assert.deepEqual(Buffer.from(sheetBytes), spreadsheet)
  await sheetPreview.getByRole('button', { name: '关闭' }).click()
  await page.getByRole('button', { name: '发送消息', exact: true }).click()
  await until(() => api.state.writes.some(write => write.body.documents?.some(document => document.name === 'sheet.xlsx')), 'spreadsheet request')
  const sentSheet = api.state.writes.findLast(write => write.body.documents?.some(document => document.name === 'sheet.xlsx')).body.documents.find(document => document.name === 'sheet.xlsx')
  const sheetResponse = await page.request.get(vite.resolvedUrls.local[0] + 'api/v1/codex/pdf-attachments/' + sentSheet.sourceFileId + '/content', { headers: { Authorization: 'Bearer s0-test' } })
  assert.equal(sheetResponse.status(), 200)
  assert.deepEqual(await sheetResponse.body(), spreadsheet)
  results.push('real Excel workbook keeps its original bytes through preview, upload and send')

  await until(() => fileInput.isEnabled(), 'input ready for invalid PDF')
  await fileInput.setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\ninvalid') })
  await page.locator('.composer-document').filter({ hasText: 'broken.pdf' }).waitFor()
  await page.getByRole('button', { name: '查看附件 broken.pdf' }).click()
  const brokenPreview = page.getByRole('dialog', { name: '查看附件 broken.pdf' })
  await brokenPreview.getByRole('status').filter({ hasText: '无法预览 PDF' }).waitFor()
  assert.equal(await brokenPreview.getByRole('link', { name: '下载原件' }).isVisible(), true)
  await brokenPreview.getByRole('button', { name: '关闭' }).click()
  await page.getByRole('button', { name: '移除文档 broken.pdf' }).click()
  results.push('damaged PDF shows a preview error and retains the original download')

  let releaseBusy
  const busyHeld = new Promise(resolveHeld => { releaseBusy = resolveHeld })
  releases.push(releaseBusy)
  let heldOnce = false
  const holdBusy = async route => {
    if (!heldOnce && route.request().url().includes('busy.pdf')) {
      heldOnce = true
      await busyHeld
      await route.continue().catch(() => undefined)
    } else await route.fallback()
  }
  await page.route('**/api/v1/codex/pdf-attachments?*', holdBusy)
  await fileInput.setInputFiles({ name: 'busy.pdf', mimeType: 'application/pdf', buffer: pdf })
  await until(async () => await page.locator('.attachment-job').filter({ hasText: 'busy.pdf' }).getAttribute('data-phase') === 'uploading', 'held upload before paste')
  await input.evaluate((element, image) => {
    const clipboard = new DataTransfer()
    clipboard.items.add(new File([Uint8Array.from(atob(image.data), character => character.charCodeAt(0))], 'during-upload.png', { type: image.mediaType }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
  }, originalImage)
  await page.locator('.attachment-job[data-phase="ready"]').filter({ hasText: 'during-upload.png' }).waitFor()
  await page.reload()
  releaseBusy()
  const busyJob = page.locator('.attachment-job').filter({ hasText: 'busy.pdf' })
  await busyJob.getByRole('button', { name: '重试附件 busy.pdf' }).click()
  await page.locator('.composer-document').filter({ hasText: 'busy.pdf' }).waitFor()
  await page.locator('.composer-image img[alt="during-upload.png"]').waitFor()
  const busyIds = uploads.filter(url => url.includes('busy.pdf')).map(url => new URL(url).searchParams.get('request_id'))
  assert.equal(new Set(busyIds).size, 1)
  await page.unroute('**/api/v1/codex/pdf-attachments?*', holdBusy)
  results.push('pasting an image during an upload survives refresh and the upload keeps its request identity')

  await page.getByText('Alpha history', { exact: true }).click()
  await page.locator('.composer-document').filter({ hasText: 'switch.pdf' }).waitFor()
  let releaseQuotaTarget
  const quotaTargetHeld = new Promise(resolveHeld => { releaseQuotaTarget = resolveHeld })
  releases.push(releaseQuotaTarget)
  let quotaTargetDelayed = false
  const delayQuotaTarget = async route => {
    if (!quotaTargetDelayed && route.request().postDataJSON()?.threadId === 'annotation-beta') {
      quotaTargetDelayed = true
      await quotaTargetHeld
    }
    await route.fallback()
  }
  await page.route('**/api/v1/workbench/target', delayQuotaTarget)
  await page.getByText('Beta history', { exact: true }).click()
  await until(() => quotaTargetDelayed, 'destination identity held during quota failure')
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction
    let fail = true
    IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
      if (fail && this.name === 'devwisp-attachment-jobs' && mode === 'readwrite') {
        fail = false
        throw new DOMException('QA attachment quota', 'QuotaExceededError')
      }
      return original.call(this, stores, mode, ...args)
    }
  })
  await input.evaluate((element, image) => {
    const clipboard = new DataTransfer()
    clipboard.items.add(new File([Uint8Array.from(atob(image.data), character => character.charCodeAt(0))], 'quota-target.png', { type: image.mediaType }))
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
  }, originalImage)
  const quotaTarget = page.locator('.attachment-job[data-phase="failed"]').filter({ hasText: 'quota-target.png' })
  await quotaTarget.waitFor()
  releaseQuotaTarget()
  await page.unroute('**/api/v1/workbench/target', delayQuotaTarget)
  await quotaTarget.waitFor()
  await quotaTarget.getByRole('button', { name: '重试附件 quota-target.png' }).click()
  await page.locator('.composer-image img[alt="quota-target.png"]').waitFor()
  results.push('a quota failure retains pasted bytes while the destination identity is still loading')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: results, pageErrors: errors }, null, 2))
  await context.close()
} catch (error) {
  if (activePage && !activePage.isClosed()) console.error({ body: (await activePage.locator('body').innerText()).slice(-6000), pageErrors: errors, uploads, writes: api?.state.writes })
  throw error
} finally {
  releases.forEach(release => release())
  await browser?.close(); await vite?.close(); await api?.close()
  if (service?.exitCode === null) {
    service.kill('SIGTERM')
    await until(() => service.exitCode !== null || service.signalCode !== null, 'fixture exit').catch(() => service.kill('SIGKILL'))
  }
  await rm(temp, { recursive: true, force: true })
}
