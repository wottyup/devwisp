import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-inline-questions-'))
const errors = []
const question = (id, thread = 'one') => ({ questionId: id, threadId: 'antigravity:' + thread, turnId: 'turn-' + id, questions: [
  { id: 'color', question: 'Choose a color', options: [{ label: 'Green' }, { label: 'Blue' }] },
  { id: 'checks', question: 'Choose checks', multiSelect: true, options: [{ label: 'Check' }, { label: 'Build' }] },
] })
let browser, server
try {
  await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(qa, 'src'), { recursive: true })
  await cp(new URL('./antigravityInlineQuestions.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(server.resolvedUrls.local[0])
    await page.waitForFunction(() => window.qaSetQuestions)
    const views = page.getByRole('group', { name: 'Test views', exact: true })
    const modal = page.getByRole('dialog', { name: '审批与提问', exact: true })
    const form = (surface) => page.locator(`[data-surface="${surface}"]`).getByRole('form')
    const setQuestions = (items) => page.evaluate((items) => window.qaSetQuestions(items), items)
    await setQuestions([question('first')])
    await form('one').waitFor()
    assert.equal(await modal.isVisible(), false)
    await form('one').getByRole('button', { name: 'Green', exact: true }).click()
    await form('one').getByRole('button', { name: 'Check', exact: true }).click()
    await form('one').getByRole('button', { name: '其他答案（没有合适选项时填写）', exact: true }).nth(1).click()
    await form('one').locator('textarea').fill('Keep my draft')
    await form('one').locator('textarea').evaluate((element) => {
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File([new Uint8Array([137,80,78,71])], 'answer.png', { type: 'image/png' }))
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    })
    await form('one').getByRole('img', { name: 'answer.png' }).waitFor()
    // Save the actual DOM form to distinguish retained state from rehydration.
    await form('one').evaluate((element) => { window.qaOriginalForm = element })
    await views.getByRole('button', { name: 'settings', exact: true }).click()
    const inbox = page.getByRole('navigation', { name: '快速选择', exact: true })
    await inbox.getByRole('button', { name: /one/ }).click()
    assert(await form('one').evaluate((element) => element === window.qaOriginalForm), 'moving between views retains the mounted form')
    assert.equal(await form('one').getByRole('button', { name: 'Green', exact: true }).getAttribute('aria-pressed'), 'true')
    assert.equal(await form('one').locator('textarea').inputValue(), 'Keep my draft')
    assert.equal(await form('one').getByRole('img', { name: 'answer.png' }).count(), 1)
    await form('one').getByRole('button', { name: '删除图片', exact: true }).click()

    await views.getByRole('button', { name: 'parallel', exact: true }).click()
    await setQuestions([question('first'), question('second', 'two')])
    await form('two').waitFor()
    assert.equal(await modal.isVisible(), false)
    await form('two').getByRole('button', { name: 'Blue', exact: true }).click()
    await form('two').getByRole('button', { name: 'Build', exact: true }).click()
    await form('two').getByRole('button', { name: '发送并继续', exact: true }).click()
    await form('two').waitFor({ state: 'hidden' })
    assert.equal(await form('one').locator('textarea').inputValue(), 'Keep my draft', 'another pane answering does not clear this draft')
    let deliveries = JSON.parse(await page.getByTestId('deliveries').innerText())
    assert.deepEqual(deliveries, [{ id: 'second', response: { answers: [{ id: 'color', selected: ['Blue'] }, { id: 'checks', selected: ['Build'] }] } }])

    // Questions must neither reopen a minimized permission nor grant it.
    await page.evaluate(() => window.qaSetPermissions([{ threadId: 'antigravity:one', permissionId: 'permission', toolName: 'execute', command: 'echo test', reason: 'Native operation' }]))
    await modal.getByText('Antigravity 需要你的批准', { exact: true }).waitFor()
    assert.equal(await modal.getByRole('form').count(), 0)
    await modal.getByRole('button', { name: '稍后处理', exact: true }).click()
    await setQuestions([question('first'), question('background', 'two')])
    await form('two').waitFor()
    assert.equal(await modal.isVisible(), false)
    await form('two').getByRole('button', { name: '取消', exact: true }).click()
    await page.getByRole('button', { name: '待处理请求（1）', exact: true }).click()
    await modal.getByRole('button', { name: '允许', exact: true }).click()
    await modal.waitFor({ state: 'hidden' })
    await page.evaluate(() => { window.qaFailAnswer = true })
    await form('one').getByRole('button', { name: '发送并继续', exact: true }).click()
    await form('one').getByRole('alert').waitFor()
    assert.equal(await form('one').locator('textarea').inputValue(), 'Keep my draft')
    await page.evaluate(() => { window.qaFailAnswer = false })
    await form('one').getByRole('button', { name: '发送并继续', exact: true }).click()
    await form('one').waitFor({ state: 'hidden' })

    // Team members and temporary worker threads share the team's inline slot.
    await views.getByRole('button', { name: 'team', exact: true }).click()
    await setQuestions([question('member-question', 'member'), question('worker-question', 'worker')])
    await form('team').nth(1).waitFor()
    await form('team').first().getByRole('button', { name: 'Green', exact: true }).click()
    await page.locator('[data-surface="team"]').getByRole('button', { name: 'Member pending', exact: true }).click()
    assert.equal(await form('team').count(), 2, 'opening a question notice keeps the team conversation visible')
    assert.equal(await modal.isVisible(), false)
    assert(await form('team').first().evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
    await views.getByRole('button', { name: 'settings', exact: true }).click()
    await views.getByRole('button', { name: 'team', exact: true }).click()
    assert.equal(await form('team').first().getByRole('button', { name: 'Green', exact: true }).getAttribute('aria-pressed'), 'true')
    await form('team').first().getByRole('button', { name: '取消', exact: true }).click()
    await form('team').getByRole('button', { name: '取消', exact: true }).click()
    deliveries = JSON.parse(await page.getByTestId('deliveries').innerText())
    assert.deepEqual(deliveries.slice(-2), [{ id: 'member-question', response: { cancelled: true } }, { id: 'worker-question', response: { cancelled: true } }])
    assert.equal(await inbox.count(), 0)
    console.log(`Inline Antigravity question routing, drafts, images, concurrent panes, teams and permissions passed at ${width}px`)
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
