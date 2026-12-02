import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-reply-browser-'))
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR || qa
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const errors = [], results = []
let server, browser
try {
  await mkdir(reportDir, { recursive: true })
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), JSON.stringify({ type: 'module' }))
  await cp(new URL('./assistantReplyFormatting.fixture.tsx', import.meta.url), join(qa, 'qa.tsx'))
  await writeFile(join(qa, 'index.html'), '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()], server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const theme of ['dark', 'light', 'warm', 'custom', 'retro', 'pixel', 'chinese-retro']) {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: width < 768, hasTouch: width < 768 })
      page.setDefaultTimeout(10000)
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => { if (message.type() === 'error' && !message.text().includes('404')) errors.push(message.text()) })
      await page.route('**/api/**', (route) => {
        if (route.request().method() === 'POST' && route.request().url().endsWith('/translation')) return route.fulfill({ json: { text: '### 翻译后的重点\n\n这是 **中文译文**。\n\n- 第一项\n  - 子项' } })
        return route.fulfill({ json: {} })
      })
      await page.goto(`${server.resolvedUrls.local[0]}?theme=${theme}`, { timeout: 60000 })
      const gravity = page.locator('[data-engine="antigravity"]')
      await gravity.getByRole('heading', { name: '1. 移动端与触屏横屏适配', exact: true }).waitFor()
      const reference = await gravity.locator('.assistant-reply').allInnerTexts()
      for (const engine of ['codex', 'claude-code', 'deepseek-harness', 'antigravity']) {
        const message = page.locator(`[data-engine="${engine}"]`)
        assert.deepEqual(await message.locator('.assistant-reply').allInnerTexts(), reference, 'All engines share the same content structure')
        assert.equal(await message.getByRole('heading').count(), 3)
        assert.equal(await message.locator('ul > li > ul > li > ul > li').count(), 1, 'Third-level items stay nested')
        assert.equal(await message.locator('ul > li > ul > li > ol > li').count(), 2, 'Nested ordered lists retain their parent')
        assert.equal(await message.locator('ol[start="3"]').count(), 1)
        assert.equal(await message.locator('blockquote p').count(), 1)
        assert.equal(await message.locator('table').count(), 1)
        assert.equal(await message.getByRole('button', { name: '复制表格', exact: true }).count(), 1)
        assert.equal(await message.locator('.chat-message__code').count(), 1)
        assert.match(await message.locator('.chat-message__code').innerText(), /### 代码中的标题保持原样/)
        assert.equal(await message.locator('a[href="https://example.com/code"]').count(), 1)
        assert.equal(await message.getByRole('button', { name: /下载文件：.*devwisp.zip/ }).count(), 1)
        assert.equal(await message.locator('script').count(), 0)
        const metrics = await message.locator('.assistant-reply').first().evaluate((element) => {
          const title = element.querySelector('[role="heading"]'), para = element.querySelector('p')
          return { headingGap: parseFloat(getComputedStyle(title).marginTop), paragraphGap: parseFloat(getComputedStyle(para).marginBottom),
            size: getComputedStyle(para).fontSize, contentSize: getComputedStyle(element.closest('.chat-message__content')).fontSize,
            overflow: element.scrollWidth > element.clientWidth + 1 }
        })
        assert(metrics.headingGap > 0 && metrics.paragraphGap > 0)
        assert.equal(metrics.size, metrics.contentSize, 'Body inherits the global chat font size')
        assert.equal(metrics.overflow, false, `${engine}/${theme}/${width}: no text overflow`)
      }
      assert.equal(await page.locator('[data-user] .assistant-reply').count(), 0)
      assert.match(await page.locator('[data-user]').innerText(), /### 用户原文\n- 原始列表/)
      assert.equal(await page.evaluate(() => window.untrustedMarkupExecuted), undefined)
      await gravity.locator('.assistant-translation > .chat-message__actions button').click()
      assert.equal(await page.evaluate(() => window.copiedReply === window.replySample), true, 'Copy preserves original Markdown')
      if (theme === 'dark' || theme === 'warm') {
        await gravity.evaluate((element) => element.scrollIntoView({ block: 'start' }))
        await page.screenshot({ path: join(reportDir, `antigravity-${theme}-${width}.png`) })
      }
      // Exercise partial lists, live replacement, completion and restored timeline rendering.
      await page.evaluate(() => window.updateReply({ text: '### 流式标题\n\n- 父项\n  - 正在', streaming: true }))
      await gravity.getByRole('heading', { name: '流式标题', exact: true }).waitFor()
      await page.evaluate(() => window.updateReply({ text: '### 流式标题\n\n- 父项\n  - 正在生成的代码\n  - 下一项', streaming: true }))
      await gravity.getByText('正在生成的代码', { exact: true }).waitFor()
      await gravity.getByText('下一项', { exact: true }).waitFor()
      assert.equal(await gravity.locator('ul > li > ul > li').count(), 2)
      await page.evaluate(() => window.updateReply({ streaming: false, timeline: true }))
      await gravity.getByRole('heading', { name: '流式标题', exact: true }).waitFor()
      assert.equal(await gravity.locator('ul > li > ul > li').count(), 2)
      await page.evaluate(() => window.updateReply({ text: '### Original heading\n\nEnglish response with **important details**.', translated: true }))
      await gravity.scrollIntoViewIfNeeded()
      await gravity.locator('.assistant-translation__result').getByRole('heading', { name: '翻译后的重点', exact: true }).waitFor()
      await gravity.getByText('查看英文原文', { exact: true }).click()
      await gravity.locator('.assistant-translation__original').getByRole('heading', { name: 'Original heading', exact: true }).waitFor()
      await page.evaluate(() => window.updateReply({ text: '### 群聊重点\n\n- 已完成\n  - 验证通过', translated: false, timeline: false, group: true }))
      await gravity.getByRole('heading', { name: '群聊重点', exact: true }).waitFor()
      assert.equal(await gravity.locator('ul > li > ul > li').count(), 1)
      assert.match(await gravity.locator('.chat-message__assistant-name').innerText(), /Antigravity 1/)
      assert.equal(await page.getByRole('textbox', { name: '保留草稿' }).inputValue(), '未发送的消息')
      results.push({ theme, width, engines: 4, streaming: true, translation: true, group: true })
      await page.close()
    }
  }
  assert.deepEqual(errors, [])
  await writeFile(join(reportDir, 'reply-format-report.json'), JSON.stringify({ passed: true, results }, null, 2))
  console.log(JSON.stringify({ passed: true, configurations: results.length, reportDir }))
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
