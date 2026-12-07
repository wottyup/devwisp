import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const temporary = await mkdtemp(join(tmpdir(), 'devwisp-s3-http-'))
let server, browser, fixture, fixtureOutput = '', fixtureError
const pageErrors = [], requests = []
async function until(read, label) {
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    const result = await read()
    if (result) return result
    if (fixtureError || (fixture && fixture.exitCode !== null)) throw new Error(`Fixture exited: ${fixtureError ?? fixtureOutput}`)
    await delay(30)
  }
  throw new Error(`Timed out: ${label}\n${fixtureOutput}`)
}
try {
  fixture = spawn(process.env.DEVWISP_PYTHON || 'python3', [join(root, 'server/devwisp/features/execution/tests/http_fixture.py'), temporary], {
    env: { ...process.env, PYTHONPATH: join(root, 'server'), PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  fixture.on('error', error => { fixtureError = error })
  fixture.stdout.on('data', value => { fixtureOutput += value })
  fixture.stderr.on('data', value => { fixtureOutput += value })
  const api = await until(() => fixtureOutput.match(/HTTP_FIXTURE_ORIGIN=(http:\/\/127\.0\.0\.1:\d+)/)?.[1], 'fixture origin')
  async function readState() {
    return (await fetch(`${api}/qa/state`, { headers: { Authorization: 'Bearer s3-http-fixture' } })).json()
  }
  await until(async () => { try { return await readState() } catch { return false } }, 'fixture startup')
  await symlink(join(root, 'src'), join(temporary, 'src'))
  await symlink(join(root, 'node_modules'), join(temporary, 'node_modules'))
  await writeFile(join(temporary, 'index.html'), '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}</style><div id="root"></div><script type="module" src="/src/features/execution/http.fixture.tsx"></script>')
  server = await createServer({ configFile: false, root: temporary, cacheDir: join(temporary, '.vite'), plugins: [react()],
    server: { host: '127.0.0.1', port: 0, hmr: false, fs: { allow: [temporary, root, '/mnt/data/code/node_modules'] }, proxy: { '/api': api, '/qa': api } },
    optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react'] },
  })
  await server.listen()
  const local = server.resolvedUrls.local[0]
  // Preserve the real non-local HTTP origin; relay resources without injecting crypto mocks.
  const origin = new URL(local); origin.hostname = 'devwisp-lan.test'
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:https?|all|no)_proxy$/i.test(key)))
  browser = await chromium.launch({ headless: true, env, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  const secure = await browser.newPage()
  secure.on('pageerror', error => pageErrors.push(error.message))
  await secure.goto(local)
  await secure.waitForFunction(() => window.httpQA)
  assert.equal(await secure.evaluate(() => isSecureContext && !!crypto.subtle && !!crypto.randomUUID), true)
  const nativeSnapshot = await secure.evaluate(() => ({ ...window.httpQA.snapshot, capturedAt: '' }))
  await secure.close()

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  let dropReceipt = true
  await context.route(`${origin.origin}/**`, async route => {
    const url = new URL(route.request().url())
    const isRun = url.pathname === '/api/v1/execution/runs' && route.request().method() === 'POST'
    if (isRun) requests.push(route.request().postDataJSON())
    const upstream = new URL(`${url.pathname}${url.search}`, local)
    const response = await route.fetch({ url: upstream.href })
    if (isRun && dropReceipt) { dropReceipt = false; await route.abort('failed') }
    else await route.fulfill({ response })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.goto(origin.href)
  await page.waitForFunction(() => window.httpQA)
  assert.deepEqual(await page.evaluate(() => ({ secure: isSecureContext, uuid: typeof crypto.randomUUID, subtle: typeof crypto.subtle, random: typeof crypto.getRandomValues })),
    { secure: false, uuid: 'undefined', subtle: 'undefined', random: 'function' })
  assert.deepEqual(await page.evaluate(() => ({ ...window.httpQA.snapshot, capturedAt: '' })), nativeSnapshot)
  const review = page.getByRole('region', { name: '代码审阅', exact: true })
  const execution = page.getByRole('region', { name: '项目快捷动作', exact: true })
  await review.getByText('查看代码改动', { exact: true }).click()
  await review.getByRole('button', { name: '修改后第 1 行', exact: true }).click()
  await review.getByLabel('修改意见', { exact: true }).fill('HTTP 保存的批注')
  await review.getByRole('button', { name: '保存意见', exact: true }).click()
  await review.getByRole('button', { name: '待添加意见（1）', exact: true }).waitFor()
  await execution.getByRole('button', { name: '新增动作', exact: true }).click()
  await execution.getByLabel('名称', { exact: true }).fill('HTTP once')
  await execution.getByLabel('命令', { exact: true }).fill(await page.evaluate(() => window.httpQA.command))
  await execution.getByRole('button', { name: '保存', exact: true }).click()
  await execution.getByRole('button', { name: '运行', exact: true }).dblclick()
  await execution.getByRole('alert').filter({ hasText: '结果待确认' }).waitFor()
  const firstState = await until(async () => {
    const state = await readState()
    return state.runs[0]?.state === 'succeeded' ? state : false
  }, 'real command completion')
  assert.equal(requests.length, 1)
  assert.equal(firstState.runs.length, 1)
  assert.deepEqual(firstState.executions, ['once'])
  assert.equal(firstState.runs[0].exitCode, 0)
  const pending = await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('devwisp.execution.request.v1:')).map(key => localStorage.getItem(key)))
  assert.deepEqual(pending, [requests[0].requestId])
  assert.equal(firstState.runs[0].requestId, pending[0])

  await page.setViewportSize({ width: 390, height: 900 })
  await page.reload()
  await review.getByRole('article').filter({ hasText: 'HTTP 保存的批注' }).getByRole('button', { name: '编辑', exact: true }).click()
  await review.getByLabel('修改意见', { exact: true }).fill('HTTP 编辑后的批注')
  await review.getByRole('button', { name: '保存意见', exact: true }).click()
  await review.getByText('HTTP 编辑后的批注', { exact: true }).waitFor()
  await execution.getByRole('button', { name: '运行', exact: true }).dblclick()
  await execution.getByText('HTTP action completed', { exact: false }).waitFor()
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[1], requests[0])
  const confirmedState = await readState()
  assert.equal(confirmedState.runs.length, 1)
  assert.equal(confirmedState.runs[0].runId, firstState.runs[0].runId)
  assert.deepEqual(confirmedState.executions, ['once'])
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('devwisp.execution.request.v1:'))), [])
  await page.reload()
  await review.getByText('HTTP 编辑后的批注', { exact: true }).waitFor()
  await execution.getByRole('button', { name: '运行', exact: true }).waitFor()
  assert.equal(requests.length, 2, 'refresh must not submit a run')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  assert.deepEqual(pageErrors, [])
  await context.close()
  console.log(JSON.stringify({ origin: origin.origin, secureContext: false, viewports: [1280, 390], nativeAndPortableSnapshotMatch: true,
    persistedComments: 'created, edited, refreshed', runRequests: requests.length, requestIds: [...new Set(requests.map(request => request.requestId))],
    actualExecutions: confirmedState.executions.length, exitCode: confirmedState.runs[0].exitCode, pageErrors }))
} finally {
  await browser?.close()
  await server?.close()
  if (fixture?.pid && fixture.exitCode === null) {
    const stopped = once(fixture, 'exit')
    fixture.kill('SIGTERM')
    const timeout = setTimeout(() => fixture.kill('SIGKILL'), 10000)
    try { await stopped } finally { clearTimeout(timeout) }
  }
  await rm(temporary, { recursive: true, force: true })
}
