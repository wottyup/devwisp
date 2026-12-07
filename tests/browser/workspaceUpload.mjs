import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, mkdir, mkdtemp, open as openFile, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import { startAnnotationApiMock } from '../features/composer/annotationApiMock.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const root = resolve(import.meta.dirname, '../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-workspace-upload-'))
const project = join(temp, 'project'), local = join(temp, 'local'), other = join(temp, 'other')
const errors = [], results = [], writes = []
let api, service, server, browser, output = ''
async function until(fn, label) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) { const result = await fn(); if (result) return result; await delay(30) }
  throw new Error('Timeout: ' + label + '\n' + output)
}
async function exists(path) { return access(path).then(() => true, () => false) }
try {
  await mkdir(join(project, 'docs'), { recursive: true }); await mkdir(local); await mkdir(other)
  await writeFile(join(other, 'other.md'), 'Other workspace')
  const contents = { 'README.md': 'Folder readme\n', 'src/index.ts': 'export const value = 1\n',
    'src/nested/same.txt': 'Nested file\n', 'assets/same.txt': 'Different file with the same name\n', 'empty.txt': '' }
  for (const [path, content] of Object.entries(contents)) {
    const target = join(local, 'kit', path)
    await mkdir(resolve(target, '..'), { recursive: true }); await writeFile(target, content)
  }
  await writeFile(join(local, 'note.txt'), 'Single file still works\n')
  api = await startAnnotationApiMock()
  for (const thread of api.state.threads) thread.cwd = project
  await writeFile(join(temp, 'threads.json'), JSON.stringify(api.state.threads))
  service = spawn(process.env.DEVWISP_PYTHON || 'python3', [join(root, 'tests/features/workbench/server_fixture.py'), temp], {
    env: { ...process.env, PYTHONPATH: join(root, 'server'), PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  service.stdout.on('data', chunk => output += chunk); service.stderr.on('data', chunk => output += chunk)
  const endpoints = await until(() => { try { return JSON.parse(output.split('\n').find(line => line.startsWith('{"api"'))) } catch { return false } }, 'fixture startup')
  await until(async () => { try { return (await fetch(endpoints.api + '/api/v1/workbench/context', { headers: { Authorization: 'Bearer s0-test' } })).ok } catch { return false } }, 'fixture ready')
  const build = process.env.DEVWISP_BROWSER_BUILD_DIR || join(root, 'dist')
  server = await createServer({ root: build, configFile: false, cacheDir: join(temp, 'vite'),
    server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [build] }, proxy: {
      '/api/v1/codex/workspace': endpoints.api, '/api/v1/workbench': endpoints.api, '/api': api.origin,
    } }, optimizeDeps: { noDiscovery: true } })
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server'] })
  async function open(width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width < 701, isMobile: width < 701 })
    await context.addInitScript(() => {
      localStorage.setItem('devwisp-token', 's0-test')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'false')
      localStorage.setItem('devwisp.workspace-explorer-presentation.v1', 'sidebar')
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0], selectedPaneIndex: 0,
        threadIdsByPane: { 0: 'annotation-alpha' }, enginesByPane: { 0: 'codex' }, panes: [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0' }))
    })
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: project, threadSubscriptions: true }))
    }))
    await context.route('**/api/v1/codex/models', route => route.fulfill({ json: [{ id: 'qa-model', model: 'qa-model', displayName: 'QA Model', isDefault: true, supportedReasoningEfforts: [], inputModalities: ['text'] }] }))
    const page = await context.newPage(); page.setDefaultTimeout(15_000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => { if (request.method() === 'POST' && /\/workspace\/(?:upload\?|entries$)/.test(request.url())) writes.push(request.url()) })
    await page.goto(server.resolvedUrls.local[0])
    await page.locator('article[data-message-id="alpha-reply"]').waitFor()
    if (width >= 701) await page.locator('.composer-preferences button').filter({ hasText: 'QA Model' }).waitFor()
    if (width < 701) {
      await page.locator('.message-composer textarea:visible').waitFor()
      const touch = await context.newCDPSession(page)
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: width - 2, y: 400 }] })
      for (let step = 1; step <= 10; step++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: width - 2 - step * 20, y: 400 }] })
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await touch.detach()
    }
    await page.locator('#workspace-explorer-panel').getByRole('button', { name: 'docs', exact: true }).waitFor()
    return { page, context }
  }
  async function choose(page, folder, files, contextPath, { start = true } = {}) {
    const explorer = page.locator('#workspace-explorer-panel')
    if (contextPath) await explorer.getByRole('button', { name: contextPath, exact: true }).click({ button: 'right' })
    else await explorer.getByRole('button', { name: '上传文件或文件夹', exact: true }).click()
    const selected = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: folder ? '上传文件夹' : '上传文件', exact: true }).click()
    const chooser = await selected
    assert.equal(await chooser.element().evaluate(input => input.hasAttribute('webkitdirectory')), folder)
    await chooser.setFiles(files)
    if (folder && start) await page.getByRole('button', { name: '开始上传', exact: true }).click()
  }
  async function addFolder(page, path) {
    const selected = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '继续添加文件夹', exact: true }).click()
    await (await selected).setFiles(path)
  }
  async function complete(page, count) {
    await until(async () => (await page.locator('.workspace-explorer__footer').innerText()).includes(`已上传 ${count}`), 'upload result ' + count)
  }
  const { page, context } = await open()
  const explorer = page.locator('#workspace-explorer-panel')
  await explorer.getByRole('button', { name: '上传文件或文件夹', exact: true }).click()
  assert.equal(await page.getByRole('menuitem').count(), 2, 'toolbar offers a compact file/folder choice')
  await page.keyboard.press('Escape'); assert.equal(await page.getByRole('menu').count(), 0)
  await choose(page, false, join(local, 'note.txt')); await complete(page, '1/1')
  assert.equal(await readFile(join(project, 'note.txt'), 'utf8'), 'Single file still works\n')
  results.push('ordinary file selection and upload retained')

  await choose(page, true, join(local, 'kit')); await complete(page, '5/5')
  for (const [path, content] of Object.entries(contents)) assert.equal(await readFile(join(project, 'kit', path), 'utf8'), content)
  assert.equal(await exists(join(project, 'index.ts')), false)
  assert.equal(await exists(join(project, 'same.txt')), false)
  await explorer.getByRole('button', { name: 'kit', exact: true }).waitFor()
  assert.equal(await explorer.locator('.workspace-explorer__entry--selected').getAttribute('aria-label'), 'kit')
  results.push('real folder picker preserves nested paths, duplicate basenames and empty files')

  await choose(page, true, join(local, 'kit'), 'docs'); await complete(page, '5/5')
  for (const [path, content] of Object.entries(contents)) assert.equal(await readFile(join(project, 'docs/kit', path), 'utf8'), content)
  results.push('folder context menu uploads into the chosen server directory')

  await writeFile(join(local, 'kit/README.md'), 'Do not replace the server copy')
  await writeFile(join(local, 'kit/new.md'), 'A new file in an existing folder')
  await choose(page, true, join(local, 'kit'), 'docs'); await complete(page, '1/6')
  assert.equal(await readFile(join(project, 'docs/kit/README.md'), 'utf8'), contents['README.md'])
  assert.equal(await readFile(join(project, 'docs/kit/new.md'), 'utf8'), 'A new file in an existing folder')
  const failureDetails = explorer.getByRole('alert', { name: '上传失败详情', exact: true })
  assert.match(await failureDetails.innerText(), /已存在/)
  assert.equal(await failureDetails.locator('li').count(), 5, 'all failures remain available, not just the first three')
  await failureDetails.getByRole('button', { name: '收起失败详情', exact: true }).click()
  assert.equal(await failureDetails.count(), 0)
  await explorer.getByRole('button', { name: '查看失败原因', exact: true }).click()
  assert.equal(await failureDetails.locator('li').count(), 5)
  results.push('existing folders merge; same-name files stay intact and partial failures are visible')

  await mkdir(join(local, 'blocked')); await writeFile(join(local, 'blocked/payload.txt'), 'Blocked upload')
  await writeFile(join(project, 'blocked'), 'Existing file must remain')
  await choose(page, true, join(local, 'blocked')); await complete(page, '0/1')
  assert.equal(await readFile(join(project, 'blocked'), 'utf8'), 'Existing file must remain')
  assert.equal(await exists(join(project, 'payload.txt')), false)
  results.push('a file occupying a folder path is never overwritten or flattened')

  const oversized = join(local, 'large.zip'), largeSize = 513 * 1024 * 1024
  const largeFile = await openFile(oversized, 'w')
  await largeFile.truncate(largeSize)
  await largeFile.write(Buffer.from('large upload begins'), 0, 19, 0)
  await largeFile.write(Buffer.from('large upload ends'), 0, 17, largeSize - 17)
  await largeFile.close()
  await choose(page, false, oversized); await complete(page, '1/1')
  assert.equal((await stat(join(project, 'large.zip'))).size, largeSize)
  const uploadedLarge = await openFile(join(project, 'large.zip'), 'r')
  try {
    const first = Buffer.alloc(19), last = Buffer.alloc(17)
    await uploadedLarge.read(first, 0, first.length, 0); await uploadedLarge.read(last, 0, last.length, largeSize - last.length)
    assert.equal(first.toString(), 'large upload begins'); assert.equal(last.toString(), 'large upload ends')
  } finally { await uploadedLarge.close() }
  assert.equal(await failureDetails.count(), 0)
  results.push('a real 513 MiB browser upload crosses the former limit and preserves length and end bytes')

  const longFolder = 'qiq文件夹(视频所展示的文件夹)', longName = '蓝色大肥鱼-qiq分享版-'.repeat(4) + '.zip'
  await mkdir(join(local, longFolder)); await writeFile(join(local, longFolder, longName), 'Failure display test')
  await page.route('**/api/v1/codex/workspace/upload?**', async route => {
    if (new URL(route.request().url()).searchParams.get('name') === longName) await route.fulfill({ status: 507, json: { detail: '服务器磁盘空间不足，文件上传失败' } })
    else await route.continue()
  })
  await choose(page, true, join(local, longFolder)); await complete(page, '0/1')
  assert.equal(await failureDetails.locator('.workspace-upload-result__reason').innerText(), '服务器磁盘空间不足，文件上传失败')
  assert.equal(await failureDetails.locator('.workspace-upload-result__path').innerText(), longFolder + '/' + longName)
  assert.equal(await failureDetails.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
  assert.ok((await explorer.locator('.workspace-explorer__tree').boundingBox()).height > 100)
  assert.ok((await failureDetails.locator('.workspace-upload-result__reason').boundingBox()).height > 0)
  if (process.env.DEVWISP_BROWSER_REPORT_DIR) {
    await mkdir(process.env.DEVWISP_BROWSER_REPORT_DIR, { recursive: true })
    await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, 'upload-failure-desktop.png') })
  }
  await failureDetails.getByRole('button', { name: '收起失败详情', exact: true }).click()
  results.push('long paths cannot hide failure reasons; details can be collapsed and reopened')

  for (const name of ['batch-a', 'batch-b', 'remove-pack', 'canceled-pack', 'unsubmitted']) {
    await mkdir(join(local, name)); await writeFile(join(local, name, 'same.txt'), name)
  }
  const beforeBatch = writes.length
  await choose(page, true, join(local, 'batch-a'), undefined, { start: false })
  await addFolder(page, join(local, 'batch-b'))
  await addFolder(page, join(local, 'batch-b'))
  const batch = page.getByRole('region', { name: '待上传内容', exact: true })
  assert.equal(await batch.getByRole('listitem').count(), 2)
  assert.match(await batch.getByRole('alert').innerText(), /同名项目/)
  await addFolder(page, join(local, 'remove-pack'))
  await batch.getByRole('button', { name: '移除 remove-pack', exact: true }).click()
  assert.equal(await batch.getByRole('listitem').count(), 2)
  assert.equal(writes.length, beforeBatch, 'selection and removal cannot upload before Start')
  assert.equal(await exists(join(project, 'batch-a')), false)
  assert.equal(await batch.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
  assert.ok((await explorer.locator('.workspace-explorer__tree').boundingBox()).height > 100, 'the staged batch leaves the file tree readable')
  const panelBox = await explorer.boundingBox(), footerBox = await explorer.locator('.workspace-explorer__footer').boundingBox()
  assert.ok(footerBox.y + footerBox.height <= panelBox.y + panelBox.height + 1, 'the staged batch keeps the footer inside the panel')
  if (process.env.DEVWISP_BROWSER_REPORT_DIR) {
    await mkdir(process.env.DEVWISP_BROWSER_REPORT_DIR, { recursive: true })
    await page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, 'folder-batch-desktop.png') })
  }
  await batch.getByRole('button', { name: '开始上传', exact: true }).click(); await complete(page, '2/2')
  assert.equal(await readFile(join(project, 'batch-a/same.txt'), 'utf8'), 'batch-a')
  assert.equal(await readFile(join(project, 'batch-b/same.txt'), 'utf8'), 'batch-b')
  assert.equal(await exists(join(project, 'remove-pack')), false)
  assert.equal(writes.slice(beforeBatch).filter(url => url.includes('/upload?')).length, 2)
  results.push('multiple picker selections form one batch; duplicate roots and removed folders are not uploaded')

  const beforeCancel = writes.length
  await choose(page, true, join(local, 'canceled-pack'), undefined, { start: false })
  await batch.getByRole('button', { name: '取消上传选择', exact: true }).click()
  assert.equal(await batch.count(), 0)
  assert.equal(writes.length, beforeCancel)
  assert.equal(await exists(join(project, 'canceled-pack')), false)
  await choose(page, true, join(local, 'unsubmitted'), undefined, { start: false })
  await explorer.getByRole('textbox', { name: '服务端目录路径', exact: true }).fill(other)
  await explorer.getByRole('button', { name: '打开', exact: true }).click()
  await explorer.getByRole('button', { name: 'other.md', exact: true }).waitFor()
  assert.equal(await batch.count(), 0)
  assert.equal(writes.length, beforeCancel)
  assert.equal(await exists(join(other, 'unsubmitted')), false)
  await explorer.getByRole('textbox', { name: '服务端目录路径', exact: true }).fill(project)
  await explorer.getByRole('button', { name: '打开', exact: true }).click()
  await explorer.getByRole('button', { name: 'docs', exact: true }).waitFor()
  results.push('canceling or changing the destination clears unsent selections without creating server files')

  await mkdir(join(local, 'drop-a')); await mkdir(join(local, 'drop-b/nested'), { recursive: true })
  for (let index = 0; index < 106; index++) await writeFile(join(local, 'drop-a', `page-${index}.txt`), `Entry ${index}`)
  await writeFile(join(local, 'drop-b/nested/hello.txt'), 'Second dropped directory')
  const beforeDrop = writes.length
  const dropBox = await explorer.boundingBox(), drag = await context.newCDPSession(page)
  const data = { items: [], files: [join(local, 'drop-a'), join(local, 'drop-b')], dragOperationsMask: 1 }
  for (const type of ['dragEnter', 'dragOver', 'drop']) await drag.send('Input.dispatchDragEvent', { type, x: dropBox.x + 25, y: dropBox.y + dropBox.height - 18, data })
  await drag.detach()
  await batch.getByRole('status').filter({ hasText: '共 107 个文件' }).waitFor()
  assert.equal(await batch.getByRole('listitem').count(), 2)
  assert.equal(writes.length, beforeDrop)
  await batch.getByRole('button', { name: '开始上传', exact: true }).click(); await complete(page, '107/107')
  for (let index = 0; index < 106; index++) assert.equal(await readFile(join(project, 'drop-a', `page-${index}.txt`), 'utf8'), `Entry ${index}`)
  assert.equal(await readFile(join(project, 'drop-b/nested/hello.txt'), 'utf8'), 'Second dropped directory')
  results.push('one native drop stages multiple folders and reads every directory page beyond 100 entries')

  await mkdir(join(local, 'slow/sub'), { recursive: true }); await writeFile(join(local, 'slow/sub/slow.txt'), 'Captured original destination')
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/v1/codex/workspace/upload?**', async route => {
    if (new URL(route.request().url()).searchParams.get('name') === 'slow.txt') await held
    await route.continue()
  })
  const pending = page.waitForRequest(request => request.url().includes('/workspace/upload?') && new URL(request.url()).searchParams.get('name') === 'slow.txt')
  try {
    await choose(page, true, join(local, 'slow')); await pending
    assert.equal(await explorer.getByRole('button', { name: '上传文件或文件夹', exact: true }).isDisabled(), true)
    await explorer.getByRole('textbox', { name: '服务端目录路径', exact: true }).fill(other)
    await explorer.getByRole('button', { name: '打开', exact: true }).click()
    await explorer.getByRole('button', { name: 'other.md', exact: true }).waitFor()
  } finally { release() }
  await until(() => exists(join(project, 'slow/sub/slow.txt')), 'original destination received file')
  await until(async () => !(await explorer.getByRole('button', { name: '上传文件或文件夹', exact: true }).isDisabled()), 'upload finished after root switch')
  assert.equal(await exists(join(other, 'slow')), false)
  assert.equal(await explorer.getByRole('button', { name: 'slow', exact: true }).count(), 0)
  results.push('switching the displayed directory during upload cannot redirect it or replace the new view')
  await context.close()

  const mobile = await open(390)
  await mobile.page.locator('#workspace-explorer-panel').getByRole('button', { name: '上传文件或文件夹', exact: true }).click()
  const menu = mobile.page.getByRole('menu'), box = await menu.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 1000)
  await menu.focus()
  const picker = mobile.page.waitForEvent('filechooser').catch(async error => {
    console.error({ passed: results, mobileBody: (await mobile.page.locator('body').innerText()).slice(-1800), errors })
    throw error
  })
  await menu.getByRole('menuitem', { name: '上传文件夹', exact: true }).press('Enter')
  const chooser = await picker
  assert.equal(await chooser.element().evaluate(input => input.hasAttribute('webkitdirectory')), true)
  // Chromium mobile emulation cannot populate directory inputs, including a
  // bare HTML input. Check the real chooser here; desktop checks above verify
  // the uploaded bytes and paths against the actual workspace API.
  assert.equal(await mobile.page.getByRole('menu').count(), 0)
  const mobileBatch = mobile.page.getByRole('region', { name: '待上传内容', exact: true })
  assert.equal(await mobileBatch.getByRole('button', { name: '开始上传', exact: true }).isDisabled(), true)
  assert.equal(await mobileBatch.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
  if (process.env.DEVWISP_BROWSER_REPORT_DIR) await mobile.page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, 'folder-batch-mobile.png') })
  results.push('390px menu stays onscreen and keyboard selection opens the folder picker')
  await mobileBatch.getByRole('button', { name: '取消上传选择', exact: true }).click()
  await mobile.page.route('**/api/v1/codex/workspace/upload?**', route => route.fulfill({ status: 507, json: { detail: '服务器磁盘空间不足，文件上传失败' } }))
  await choose(mobile.page, false, join(local, longFolder, longName)); await complete(mobile.page, '0/1')
  const mobileFailure = mobile.page.getByRole('alert', { name: '上传失败详情', exact: true })
  assert.equal(await mobileFailure.locator('.workspace-upload-result__reason').innerText(), '服务器磁盘空间不足，文件上传失败')
  assert.equal(await mobileFailure.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true)
  if (process.env.DEVWISP_BROWSER_REPORT_DIR) await mobile.page.screenshot({ path: join(process.env.DEVWISP_BROWSER_REPORT_DIR, 'upload-failure-mobile.png') })
  results.push('390px failure details keep long filenames and the complete reason readable')
  await mobile.context.close()
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: results, pageErrors: errors }, null, 2))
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
