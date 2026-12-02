import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-reveal-stability-'))
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const errors = []
let server, browser

// A long stable source. The reveal animation takes ~360ms to catch up, so a
// mid-stream snapshot that briefly shrinks it must not rewind shown text.
const A = '稳定的流式渲染文本用于验证快照回退与追加增长。'.repeat(30)
assert.ok(A.length > 500)

try {
  await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
  await cp(new URL('./streamingRevealStability.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
  await page.waitForSelector('#harness', { state: 'attached' })
  const visibleText = () => page.locator('#visible').innerText()
  const setText = text => page.evaluate(t => window.revealSetText(t), text)
  const setStreaming = s => page.evaluate(v => window.revealSetStreaming(v), s)
  const waitFull = length => page.waitForFunction(len => {
    const el = document.querySelector('#visible')
    return el && el.innerText.length === len
  }, length, { timeout: 8000 })
  // Drop any held prefix so a later case animates from an empty mount.
  const reset = async () => {
    await setText('')
    await setStreaming(false)
    await page.waitForTimeout(50)
  }

  // 1. A snapshot reconcile briefly shortens the source, then the stream keeps
  //    growing. The shown prefix must never rewind, and the end result must
  //    equal the full extended source (no lost tail).
  await setStreaming(true)
  await setText(A)
  let l1 = 0
  for (let i = 0; i < 20 && (l1 === 0 || l1 >= A.length); i++) {
    await page.waitForTimeout(30)
    l1 = (await visibleText()).length
  }
  assert.ok(l1 > 0, 'reveal makes progress')
  const interim = A.slice(0, 60)
  await setText(interim)
  await page.waitForTimeout(120)
  const l2 = (await visibleText()).length
  assert.ok(l2 >= l1, `held text never shrinks during streaming: ${l2} >= ${l1}`)
  assert.notEqual(await visibleText(), interim, 'interim snapshot is not echoed')
  const extended = A + '继续追加的稳定输出，用于确认后续增长仍然正常显示。'.repeat(4)
  await setText(extended)
  await waitFull(extended.length)
  assert.equal(await visibleText(), extended, 'final extended source is fully revealed, no leftover')
  console.log(`case1 temp-shorten→grow ok (${l1}→${l2}→${extended.length})`)

  // 2. The stream is superseded by a shorter final text. Once streaming stops,
  //    the true shorter final must land exactly, replacing any longer held text.
  await reset()
  await setStreaming(true)
  await setText(A)
  await page.waitForTimeout(450)
  assert.equal(await visibleText(), A, 'long stream fully shown before finalize')
  const finalShort = '完成。'
  await setText(finalShort)
  await page.waitForTimeout(120)
  await setStreaming(false)
  await page.waitForTimeout(80)
  assert.equal(await visibleText(), finalShort, 'shorter final accurately lands with no leftover longer text')
  console.log('case2 final-shorter lands ok')

  // 3. While an overlay interaction owns the pointer the reveal pauses; on
  //    resume it continues to the full source without jumping or rewinding.
  await reset()
  await setStreaming(true)
  await setText(A)
  await page.waitForTimeout(150)
  await page.evaluate(() => window.revealBeginPause())
  await page.waitForTimeout(100)
  const p1 = (await visibleText()).length
  await page.waitForTimeout(250)
  const p2 = (await visibleText()).length
  assert.equal(p2, p1, `reveal pauses during overlay interaction: ${p2} == ${p1}`)
  assert.ok(p1 < A.length, 'pause observed before reveal completed')
  await page.evaluate(() => window.revealEndPause())
  await waitFull(A.length)
  assert.equal(await visibleText(), A, 'reveal resumes and reaches the full source')
  console.log(`case3 pause/resume ok (frozen at ${p1}/${A.length})`)

  assert.deepEqual(errors, [])
  console.log('ALL STREAMING REVEAL STABILITY CASES PASSED')
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
