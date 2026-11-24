import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { screenshotReply, englishReply, detailText } from '../fixtures/groupReplySample.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-group-reply-browser-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const scenarios = [], errors = [], requests = []
const configurations = [
  { name: 'desktop-warm', width: 1280, height: 900 },
  { name: 'phone-screenshot', width: 355, height: 683, touch: true },
  { name: 'phone-custom', width: 320, height: 640, touch: true, query: 'theme=custom' },
  { name: 'english-narrow', width: 560, height: 800, query: 'language=en' },
]
let browser, server
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), JSON.stringify({ type: 'module' }))
  await cp(new URL('./groupReplyFocus.fixture.tsx', import.meta.url), join(qa, 'qa.tsx'))
  await cp(new URL('../fixtures/groupReplySample.mjs', import.meta.url), join(qa, 'samples.mjs'))
  await writeFile(join(qa, 'qa.html'), '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()], server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const config of configurations) {
    const page = await browser.newPage({ viewport: { width: config.width, height: config.height }, hasTouch: Boolean(config.touch), isMobile: Boolean(config.touch) })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (error) => errors.push(error.message))
    let task = { id: 'qa-group', title: '群聊重点展示', goal: '', cwd: '/qa', kind: 'group', status: 'idle', phase: 'm1', round: 1, maxRounds: 6,
      members: { m1: { engine: 'deepseek-harness', name: 'DeepSeek 1' }, m2: { engine: 'claude-code', name: 'Claude 1' }, m3: { engine: 'codex', name: 'Codex 1' } },
      createdAt: '2026-11-21T04:00:00Z', updatedAt: '2026-11-21T04:00:00Z',
      events: [
        { id: 1, role: 'm1', text: screenshotReply, documents: [{ name: '验收清单.md', content: '附件保留' }] },
        { id: 2, role: 'm2', text: englishReply },
        { id: 3, role: 'm3', text: '已经修好，刷新即可。' },
        { id: 4, role: 'human', text: '用户提供的详细需求不能折叠。\n' + detailText },
        { id: 5, role: 'system', text: '重要系统告警：合入失败，成果已保留。\n' + detailText },
      ].map((entry) => ({ ...entry, createdAt: '2026-11-21T04:00:00Z' })) }
    await page.route('**/api/**', async (route) => {
      requests.push({ path: new URL(route.request().url()).pathname, method: route.request().method() })
      assert.equal(route.request().method(), 'GET', 'Displaying replies must not write to the backend')
      await route.fulfill({ json: route.request().url().includes('/codex/status') ? { workspace: '/qa' } : task })
    })
    await page.goto(server.resolvedUrls.local[0] + 'qa.html?' + (config.query || ''), { timeout: 60000 })
    const first = page.locator('.collaboration-event--assistant').nth(0)
    const second = page.locator('.collaboration-event--assistant').nth(1)
    const summary = first.locator('.group-reply-focus > .claude-reply')
    await summary.waitFor()
    assert.match(await summary.innerText(), /任务 r4 已完成/)
    assert.match(await summary.innerText(), /尚未在真机运行自测|请确认真机测试设备/)
    assert.doesNotMatch(await summary.innerText(), /I have all the material|语音包导入|引擎初始化/)
    assert.equal(await first.locator('.group-reply-details .claude-reply').count(), 0)
    assert.equal(await first.locator('.message-document').innerText(), '验收清单.md')
    assert.match(await second.locator('.group-reply-focus > .claude-reply').innerText(), /Blocker: physical-device verification/)
    assert.equal(await page.locator('.collaboration-event--assistant').nth(2).locator('details').count(), 0)
    assert.equal(await page.locator('.collaboration-event--human details, .collaboration-event--system details').count(), 0)
    assert.match(await page.locator('.collaboration-event--human').innerText(), /文件 12/)
    assert.match(await page.locator('.collaboration-event--system').innerText(), /合入失败/)
    const trigger = first.locator('.group-reply-details > summary')
    assert.match(await trigger.innerText(), config.query?.includes('language=en') ? /View full reply/ : /查看完整回复/)
    const collapsedHeight = await first.evaluate((element) => element.getBoundingClientRect().height)
    assert(collapsedHeight < (config.width < 400 ? 650 : 430), `${config.name}: summary is still too tall`)
    await page.locator('.collaboration-feed').evaluate((element) => { element.scrollTop = 0 })
    await page.screenshot({ path: join(reportDir, config.name + '-collapsed.png') })

    await trigger.focus(); await page.keyboard.press('Enter')
    const full = first.locator('.group-reply-details > .claude-reply')
    await full.waitFor()
    assert.equal(await full.textContent(), await page.locator('[data-reference="screenshot"]').textContent())
    assert.equal(await second.locator('details[open]').count(), 0)
    assert(await first.evaluate((element) => element.getBoundingClientRect().height) > collapsedHeight)
    await page.evaluate(() => window.refreshGroup())
    assert.equal(await first.locator('details[open]').count(), 1, 'Polling must preserve the user-expanded state')
    task = { ...task, events: task.events.map((entry) => entry.id === 1 ? { ...entry, text: entry.text + '\n\n补充结果：附件已归档。' } : entry) }
    await page.evaluate(() => window.refreshGroup())
    await full.getByText('补充结果：附件已归档。', { exact: true }).waitFor()
    assert.equal(await first.locator('details[open]').count(), 1)
    await trigger.focus(); await page.keyboard.press('Space')
    await full.waitFor({ state: 'detached' })
    assert.equal(await first.locator('.group-reply-details > .claude-reply').count(), 0)
    const draft = page.getByRole('textbox', { name: '消息草稿' })
    assert.equal(await draft.inputValue(), '保留草稿')
    if (config.touch) {
      await trigger.tap(); await full.waitFor()
      await trigger.tap(); await full.waitFor({ state: 'detached' })
    }
    if (config.query?.includes('theme=custom')) {
      const color = await trigger.evaluate((element) => getComputedStyle(element).color)
      assert.equal(color, 'rgb(36, 179, 160)')
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'No horizontal overflow')
    assert(await trigger.evaluate((element) => element.getBoundingClientRect().height) >= 40)
    await page.screenshot({ path: join(reportDir, config.name + '-verified.png') })
    scenarios.push({ name: config.name, collapsedHeight, fullTextPreserved: true, warningsVisible: true, refreshPreservesExpansion: true, draftAndAttachmentPreserved: true })
    await page.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(reportDir, 'browser-report.json'), JSON.stringify({ passed: true, scenarios, requests, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, configurations: scenarios.length, reportDir }))
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
