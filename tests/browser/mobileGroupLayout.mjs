import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo
const qa = await mkdtemp(join(tmpdir(), 'devwisp-mobile-group-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const baseline = process.env.DEVWISP_BROWSER_EXPECT_BASELINE === '1'
const paths = ['checksums/checksums.lock', 'checksums/md5-checksums.bin', 'checksums/sha1-checksums.bin',
  'dependencies-accessors/gc.properties', 'executionHistory/executionHistory.bin',
  'executionHistory/executionHistory.lock', 'fileChanges/last-build.bin', 'fileHashes/fileHashes.bin']
const reason = '成员修改超出分工范围，成果已保留，未合入：' + paths.map((name) => `wotty-Aivoice-chat/android/.gradle/8.7/${name}`).join(', ')
  + '\n保留的开发目录：/tmp/devwisp-team-work-dh2mcge_/work'
const configurations = baseline ? [{ name: 'baseline-phone', width: 355, height: 683, touch: true }] : [
  { name: 'phone-small', width: 320, height: 640, touch: true },
  { name: 'phone-screenshot', width: 355, height: 683, touch: true },
  { name: 'phone-keyboard', width: 390, height: 420, touch: true },
  { name: 'phone-large-font', width: 360, height: 740, touch: true, query: 'font=6px' },
  { name: 'phone-landscape', width: 844, height: 390, touch: true, query: 'landscape=1' },
  { name: 'desktop-narrow-pane', width: 1440, height: 900, query: 'pane=380px' },
  { name: 'desktop-light', width: 1280, height: 900, query: 'theme=light' },
]
const scenarios = [], errors = []
let server, browser
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), JSON.stringify({ type: 'module' }))
  await writeFile(join(qa, 'qa.html'), '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
  await cp(new URL('./mobileGroupLayout.fixture.tsx', import.meta.url), join(qa, 'qa.tsx'))
  await writeFile(join(qa, 'fixture.css'), '.qa-shell{grid-template-columns:minmax(0,1fr)!important}.qa-shell>.remote-workspace{grid-column:1!important}.qa-shell .message-composer__footer{min-height:44px}')
  await writeFile(join(qa, 'qa.tsx'), (await readFile(join(qa, 'qa.tsx'), 'utf8')) + '\nimport "./fixture.css"\n')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()], server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const config of configurations) {
    const page = await browser.newPage({ viewport: { width: config.width, height: config.height }, hasTouch: Boolean(config.touch), isMobile: Boolean(config.touch) })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (error) => errors.push(error.message))
    let resumeCount = 0
    let task = { id: 'qa-group', title: 'AI聊天', goal: '', cwd: '/qa', kind: 'group', status: 'paused', phase: 'm1', round: 1, maxRounds: 6,
      members: { m1: { engine: 'codex', name: 'Codex 1', model: '', threadId: 'qa-codex' }, m2: { engine: 'deepseek-harness', name: 'DeepSeek 1', model: '', threadId: 'qa-deepseek' } },
      reason, workflowPhase: 'developing', createdAt: '2026-11-20T12:00:00Z', updatedAt: '2026-11-20T12:00:00Z',
      events: Array.from({ length: 18 }, (_, index) => ({ id: index, role: index % 2 ? 'm1' : 'human', text: `第 ${index + 1} 条对话：检查开发成果，保留当前修改，并继续完成后续任务。`, createdAt: '2026-11-20T12:00:00Z' })) }
    await page.route('**/api/**', async (route) => {
      if (route.request().url().endsWith('/control/resume')) {
        resumeCount++
        task = { ...task, status: 'running', reason: '' }
      }
      const payload = route.request().url().includes('/codex/status') ? { workspace: '/qa' } : task
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) })
    })
    await page.goto(server.resolvedUrls.local[0] + 'qa.html?' + (config.query || ''))
    const resume = page.locator('.collaboration-resume > button')
    await resume.waitFor()
    const geometry = async () => page.evaluate(() => {
      const box = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, width: r.width } }
      const button = document.querySelector('.collaboration-resume > button'), rect = button.getBoundingClientRect()
      return { feed: box('.collaboration-feed'), pane: box('.collaboration-main'), composer: box('.composer-dock'), button: box('.collaboration-resume > button'),
        buttonExposed: button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)), documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth }
    })
    let bounds = await geometry()
    if (baseline) {
      assert(bounds.feed.height < 24 || !bounds.buttonExposed || bounds.button.bottom > bounds.composer.top, 'The reported broken layout was not reproduced')
      await page.screenshot({ path: join(reportDir, 'baseline-phone.png') })
      scenarios.push({ name: config.name, reproduced: true, bounds })
      await page.close()
      continue
    }
    assert(bounds.feed.height >= 24, `${config.name}: message scroll area collapsed`)
    assert(bounds.buttonExposed, `${config.name}: Continue is covered`)
    assert(bounds.button.bottom <= bounds.composer.top + 1, `${config.name}: Continue overlaps composer`)
    assert(bounds.documentWidth <= bounds.viewportWidth + 1, `${config.name}: horizontal overflow`)
    await page.screenshot({ path: join(reportDir, config.name + '-paused.png') })
    const draft = page.getByRole('textbox', { name: '消息草稿' })
    await draft.fill('保留这个手机草稿')
    const summary = page.locator('.collaboration-notice__details > summary')
    assert.equal(await page.locator('.collaboration-notice__details[open]').count(), 0)
    await summary.click()
    const detail = page.locator('.collaboration-notice__detail-text')
    assert.equal(await detail.textContent(), reason)
    await page.locator('.collaboration-feed').evaluate((element) => { element.scrollTop = element.scrollHeight })
    const detailBounds = await detail.evaluate((element) => ({ client: element.clientHeight, scroll: element.scrollHeight }))
    assert(detailBounds.client > 0, `${config.name}: expanded diagnostics are not visible`)
    if (config.width <= 400 || config.query?.includes('pane=')) {
      assert(detailBounds.scroll > detailBounds.client, `${config.name}: long diagnostics must scroll inside their bounded details`)
    }
    assert(detailBounds.client <= config.height * .25 + 1)
    if (detailBounds.scroll > detailBounds.client) {
      await detail.evaluate((element) => { element.scrollTop = 80 })
      assert(await detail.evaluate((element) => element.scrollTop > 0))
    }
    bounds = await geometry()
    assert(bounds.buttonExposed && bounds.button.bottom <= bounds.composer.top + 1, 'Expanded details hide Continue')
    await summary.focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.locator('.collaboration-notice__details[open]').count(), 0)
    assert.equal(await draft.inputValue(), '保留这个手机草稿')
    const feed = page.locator('.collaboration-feed')
    await feed.evaluate((element) => { element.scrollTop = 0 })
    const feedBox = await feed.boundingBox()
    await page.mouse.move(feedBox.x + feedBox.width / 2, feedBox.y + feedBox.height / 2)
    await page.mouse.wheel(0, 160)
    await page.waitForFunction(() => document.querySelector('.collaboration-feed').scrollTop > 0)
    await page.screenshot({ path: join(reportDir, config.name + '.png') })
    if (config.touch) await resume.tap()
    else await resume.click()
    await page.waitForFunction(() => !document.querySelector('.collaboration-resume'))
    assert.equal(resumeCount, 1)
    assert.equal(await draft.inputValue(), '保留这个手机草稿')
    await page.getByRole('button', { name: '发送', exact: true }).click()
    assert.equal(await page.locator('output').getAttribute('data-sent'), '保留这个手机草稿')
    scenarios.push({ name: config.name, passed: true, bounds, fullDiagnosticsRetained: true, draftRetained: true, resumeRequests: resumeCount })
    await page.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(reportDir, baseline ? 'baseline-report.json' : 'browser-report.json'), JSON.stringify({ passed: true, scenarios, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, scenarios: scenarios.length, reportDir }))
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
