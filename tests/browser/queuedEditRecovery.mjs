import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { writeFile, readFile, readdir, mkdtemp, cp, symlink, mkdir, rm } from 'node:fs/promises'
import assert from 'node:assert/strict'
// Optional browser tools are supplied by the workspace; this command never installs dependencies.
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qaDir = await mkdtemp(join(tmpdir(), 'devwisp-edit-browser-'))
const state = {
  qaDir,
  recoveryDir: process.env.DEVWISP_BROWSER_REPORT_DIR
    ? resolve(process.env.DEVWISP_BROWSER_REPORT_DIR)
    : qaDir,
}
const sourceRoot = process.env.DEVWISP_BROWSER_SOURCE_ROOT
  ? resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT)
  : repo
let browser, server
const scenarios = [],
  errors = []
try {
  await mkdir(state.recoveryDir, { recursive: true })
  await cp(join(sourceRoot, 'src'), join(qaDir, 'src'), { recursive: true })
  const modules = join(qaDir, 'node_modules')
  await mkdir(modules)
  for (const name of await readdir(join(repo, 'node_modules'))) {
    if (name === 'use-sync-external-store') continue
    await symlink(join(repo, 'node_modules', name), join(modules, name), 'dir')
  }
  const baseUi = createRequire(import.meta.resolve('@base-ui/react'))
  await symlink(dirname(baseUi.resolve('use-sync-external-store/package.json')), join(modules, 'use-sync-external-store'), 'dir')
  await writeFile(join(qaDir, 'package.json'), JSON.stringify({ type: 'module' }))
  await writeFile(
    join(qaDir, 'qa.html'),
    '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>'
  )
  // The old collaboration component was removed; exercise the live single-chat
  // composer here. Group queue editing is covered by workgroupQueueEdit.mjs.
  const oldFixture = await readFile(new URL('./queuedEditRecovery.fixture.tsx', import.meta.url), 'utf8')
  const singleFixture = oldFixture
    .replace("import './src/components/collaboration.css'\n", '')
    .replace("import { CollaborationComposer } from './src/components/CollaborationComposer'\n", '')
    .replace(/function Group\(\) \{[\s\S]*?\n\}\nfunction App\(\)/, 'function App()')
    .replace("{mode === 'group' ? <Group /> : <Single />}", '<Single />')
    .replace("  token: 'qa',", "  token: 'qa', webTools: { search: false, fetch: false }, onWebToolsChange: noop,")
  await writeFile(join(qaDir, 'qa.tsx'), singleFixture)
  server = await createServer({
    configFile: false,
    root: state.qaDir,
    plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base', 'use-sync-external-store/shim', 'use-sync-external-store/shim/with-selector'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [state.qaDir, dirname(repo)] } },
  })
  await server.listen()
  browser = await chromium.launch({
    headless: true,
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE }
      : {}),
    args: ['--no-sandbox'],
  })
  for (const mode of ['single']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.addInitScript(() => {
      const timers = new Map(),
        start = window.setInterval.bind(window),
        stop = window.clearInterval.bind(window)
      window.setInterval = (fn, ms, ...args) => {
        const id = start(fn, ms, ...args)
        if (ms === 10000 || ms === 60000) timers.set(id, () => fn(...args))
        return id
      }
      window.clearInterval = (id) => {
        timers.delete(id)
        return stop(id)
      }
      window.fireEditTimers = () => {
        for (const fn of timers.values()) fn()
      }
    })
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(8000)
    let item = {
        id: 'q1',
        text: '原排队消息',
        requestText: '原排队消息',
        images: [],
        documents: [],
        createdAt: '2026-11-20T12:00:00Z',
        deliveryState: 'pending',
        model: 'qa-model',
        effort: 'high',
      },
      editing = false,
      owner = null,
      failEnd = false,
      failUpdate = false,
      failBegin = false,
      holdEnd = null,
      holdBegin = null,
      holdRenew = null,
      includeItem = true
    const calls = []
    await page.route('**/api/**', async (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        path = url.pathname,
        body = req.postDataJSON()
      calls.push({ path, method: req.method(), body })
      const queue = () => (includeItem ? [{ ...item, editing }] : [])
      const json = (data, status = 200) => route.fulfill({ json: data, status })
      if (path.endsWith('/usage/local')) {
        const totals = {
          inputTokens: 100,
          outputTokens: 20,
          totalTokens: 120,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          reasoningTokens: 0,
          turns: 1,
          reportedTurns: 1,
          missingTurns: 0,
          partialTurns: 0,
          activeTurns: 0,
        }
        return json({
          enabledAt: 1,
          revision: 1,
          threadId: url.searchParams.get('thread_id'),
          totals,
          engines: [],
          models: [],
          daily: [],
          turns: [],
          modelOptions: [],
          offset: 0,
          limit: 50,
        })
      }
      if (path.endsWith('/edit/begin')) {
        if (holdBegin) await holdBegin
        if (failBegin) return json({ detail: '编辑占用冲突' }, 409)
        editing = true
        owner = body.owner_id
        return json({ queue: queue() })
      }
      if (path.endsWith('/edit/update')) {
        if (failUpdate) return json({ detail: '模拟保存失败' }, 503)
        if (!editing) return json({ detail: '这条排队消息已发送或不在编辑状态。' }, 409)
        item = { ...body }
        return json({ queue: queue() })
      }
      if (path.endsWith('/edit/end')) {
        if (holdEnd) await holdEnd
        if (failEnd) return json({ detail: '模拟释放失败' }, 503)
        editing = false
        owner = null
        return json({ queue: queue() })
      }
      if (path.endsWith('/edit/renew')) {
        if (holdRenew) {
          await holdRenew
          return json({ detail: '旧续约失败' }, 409)
        }
        if (!editing || owner !== body.owner_id)
          return json({ detail: '排队消息的编辑占用已失效，请重新打开编辑。' }, 409)
        return json({ renewed: true })
      }
      if (path.includes('/queue/')) return json({ queue: queue(), sent: true })
      return json({})
    })
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/qa.html?mode=${mode}`, { timeout: 60000 })
    await page.locator('textarea').waitFor()
    await page.locator('textarea').fill('原草稿不应丢失')
    await page.evaluate(() =>
      window.handle.current.addDocumentAttachment({ name: '原草稿.md', content: '保留原附件' })
    )
    await page.locator('button.composer-queue__heading').click()
    await page.locator('.composer-queue__edit').click()
    await page.getByRole('button', { name: '取消修改排队消息' }).waitFor()
    await page.locator('textarea').fill('编辑后的新要求 🌟')
    await page.evaluate(() =>
      window.handle.current.addDocumentAttachment({ name: '修改附件.md', content: '新要求附件' })
    )
    editing = false
    owner = null
    await page.getByRole('button', { name: '确定编辑消息', exact: true }).click()
    const editor = () => page.locator('textarea'),
      bar = () => page.locator('.composer-edit-bar'),
      confirm = () => page.getByRole('button', { name: '确定编辑消息', exact: true }),
      cancel = () => page.getByRole('button', { name: '取消修改排队消息' }),
      editButton = () => page.locator('.composer-queue__edit')
    const waitFor = async (predicate) => {
      for (let i = 0; i < 100; i++) {
        if (predicate()) return
        await page.waitForTimeout(20)
      }
      assert(predicate())
    }
    const begin = async () => {
      const heading = page.locator('button.composer-queue__heading')
      if ((await heading.getAttribute('aria-expanded')) === 'false') await heading.click()
      await editButton().click()
      await cancel().waitFor()
      await page.waitForFunction(() => !document.querySelector('textarea').disabled)
    }
    const exited = async () => {
      await bar().waitFor({ state: 'hidden' })
      assert.equal(await editor().inputValue(), '原草稿不应丢失')
      assert.equal(await editor().isEnabled(), true)
    }
    const ended = async () => {
      await waitFor(() => !editing)
      await page.waitForFunction(() => !document.querySelector('.composer-queue__edit')?.disabled)
    }
    await exited()
    await ended()
    assert.equal(item.text, '编辑后的新要求 🌟')
    assert.equal(item.documents[0].name, '修改附件.md')
    assert.equal(calls.filter((c) => c.path.endsWith('/edit/begin')).length, 2)
    assert.equal(calls.filter((c) => c.path.endsWith('/edit/update')).length, 1)
    assert.match(await page.locator('.composer-documents').innerText(), /原草稿.md/)
    scenarios.push({
      mode,
      name: 'expired lease is reacquired before one save; original draft and attachments are restored',
    })
    await begin()
    await editor().fill('保存失败后必须留下来的文字')
    failUpdate = true
    await confirm().click()
    await page.getByRole('alert').filter({ hasText: '修改未确认保存' }).waitFor()
    assert.equal(await editor().inputValue(), '保存失败后必须留下来的文字')
    assert.equal(await confirm().isEnabled(), true)
    const updatesBefore = calls.filter((c) => c.path.endsWith('/edit/update')).length
    await page.waitForTimeout(150)
    assert.equal(calls.filter((c) => c.path.endsWith('/edit/update')).length, updatesBefore)
    failUpdate = false
    await confirm().click()
    await exited()
    await ended()
    assert.equal(item.text, '保存失败后必须留下来的文字')
    scenarios.push({
      mode,
      name: 'failed save preserves edits and retries explicitly without automatic duplicate updates',
    })
    await begin()
    await editor().fill('冲突时保留文字')
    failBegin = true
    const beforeConflict = calls.filter((c) => c.path.endsWith('/edit/update')).length
    await confirm().click()
    await page.getByRole('alert').filter({ hasText: '修改未确认保存' }).waitFor()
    assert.equal(await editor().inputValue(), '冲突时保留文字')
    assert.equal(calls.filter((c) => c.path.endsWith('/edit/update')).length, beforeConflict)
    failBegin = false
    await cancel().click()
    await exited()
    await ended()
    scenarios.push({
      mode,
      name: 'another owner or removed item blocks saving while preserving edited content; cancel still works',
    })
    await begin()
    await editor().fill('取消的修改不覆盖原草稿')
    failEnd = true
    let releaseEnd
    holdEnd = new Promise((r) => (releaseEnd = r))
    await cancel().click()
    await exited()
    assert.equal(await editButton().isDisabled(), true)
    await editor().fill('释放请求没返回时仍能打字')
    assert.equal(await editor().inputValue(), '释放请求没返回时仍能打字')
    await editor().fill('原草稿不应丢失')
    releaseEnd()
    holdEnd = null
    await page.getByRole('alert').filter({ hasText: '已返回输入框，但队列解除暂停尚未确认' }).waitFor()
    const renewBefore = calls.filter((c) => c.path.endsWith('/edit/renew')).length
    await page.evaluate(() => window.fireEditTimers())
    await page.waitForTimeout(100)
    assert.equal(calls.filter((c) => c.path.endsWith('/edit/renew')).length, renewBefore)
    assert.equal(editing, true)
    assert.equal(await bar().count(), 0)
    assert.match(await editButton().innerText(), /解除编辑/)
    await page.screenshot({ path: state.recoveryDir + `/cancel-failed-${mode}.png`, fullPage: true })
    failEnd = false
    await editButton().click()
    await ended()
    await page.waitForFunction(
      () =>
        !Array.from(document.querySelectorAll('[role=alert]')).some((e) =>
          e.textContent.includes('已返回输入框，但队列解除暂停尚未确认')
        )
    )
    scenarios.push({
      mode,
      name: 'cancelling returns to an editable original draft before release finishes; failed release stops renewing and offers explicit unlock',
    })
    await begin()
    await editor().fill('保存成功但释放失败')
    failEnd = true
    await confirm().click()
    await exited()
    await page.getByRole('alert').filter({ hasText: '修改已保存，但队列解除暂停尚未确认' }).waitFor()
    assert.equal(item.text, '保存成功但释放失败')
    const savedUpdates = calls.filter((c) => c.path.endsWith('/edit/update')).length
    failEnd = false
    await editButton().click()
    await ended()
    assert.equal(calls.filter((c) => c.path.endsWith('/edit/update')).length, savedUpdates)
    scenarios.push({
      mode,
      name: 'saved content stays saved when unlock fails; release retry does not resubmit the message',
    })
    await begin()
    editing = false
    owner = null
    const invalidBefore = calls.filter((c) => c.path.endsWith('/edit/renew')).length
    await page.evaluate(() => window.fireEditTimers())
    await waitFor(() => calls.filter((c) => c.path.endsWith('/edit/renew')).length > invalidBefore)
    await page.waitForTimeout(100)
    const invalidAfter = calls.filter((c) => c.path.endsWith('/edit/renew')).length
    await page.evaluate(() => window.fireEditTimers())
    await page.waitForTimeout(100)
    assert.equal(calls.filter((c) => c.path.endsWith('/edit/renew')).length, invalidAfter)
    await editor().fill('续约失效后仍可保存')
    await confirm().click()
    await exited()
    await ended()
    assert.equal(item.text, '续约失效后仍可保存')
    scenarios.push({
      mode,
      name: 'invalid renewals stop recurring; the still-open editor can reacquire and save',
    })
    await begin()
    let releaseRenew
    holdRenew = new Promise((r) => (releaseRenew = r))
    const lateBefore = calls.filter((c) => c.path.endsWith('/edit/renew')).length
    await page.evaluate(() => window.fireEditTimers())
    await waitFor(() => calls.filter((c) => c.path.endsWith('/edit/renew')).length > lateBefore)
    failUpdate = true
    await editor().fill('新编辑占用不受迟到错误影响')
    await confirm().click()
    await page.getByRole('alert').filter({ hasText: '修改未确认保存' }).waitFor()
    releaseRenew()
    holdRenew = null
    await page.waitForTimeout(100)
    const lateAfter = calls.filter((c) => c.path.endsWith('/edit/renew')).length
    await page.evaluate(() => window.fireEditTimers())
    await waitFor(() => calls.filter((c) => c.path.endsWith('/edit/renew')).length > lateAfter)
    failUpdate = false
    await cancel().click()
    await exited()
    await ended()
    scenarios.push({
      mode,
      name: 'a late failure from the old lease cannot remove the new lease or overwrite its editing state',
    })
    if (mode === 'single') {
      await begin()
      await editor().fill('并发控制器切换后保存')
      editing = false
      owner = null
      await page.evaluate(() => window.swapController())
      await confirm().click()
      await exited()
      await ended()
      assert.equal(item.text, '并发控制器切换后保存')
      scenarios.push({
        mode,
        name: 'the current native controller rebuilds its edit mapping after switching panes and losing the lease',
      })
    } else {
      includeItem = false
      await page.waitForFunction(() => !document.querySelector('.composer-queue'))
      await page.evaluate(() => (window.staleUpdate = window.groupProps.onUpdateQueuedMessage))
      includeItem = true
      const ok = await page.evaluate(() =>
        window.staleUpdate('q1', {
          prompt: '旧渲染回调仍保存到当前队列',
          images: [],
          documents: [],
          model: 'qa-model',
          effort: 'high',
        })
      )
      assert.equal(ok, true)
      assert.equal(item.text, '旧渲染回调仍保存到当前队列')
      await page.evaluate(() => window.groupProps.onEndQueuedEdit('q1'))
      await ended()
      scenarios.push({
        mode,
        name: 'an older group callback uses the newly acquired queue acknowledgement instead of a stale empty snapshot',
      })
    }
    let releaseBegin
    holdBegin = new Promise((r) => (releaseBegin = r))
    const beginBefore = calls.filter((c) => c.path.endsWith('/edit/begin')).length
    await editButton().evaluate((button) => {
      button.click()
      button.click()
    })
    await waitFor(() => calls.filter((c) => c.path.endsWith('/edit/begin')).length > beginBefore)
    assert.equal(calls.filter((c) => c.path.endsWith('/edit/begin')).length, beginBefore + 1)
    releaseBegin()
    holdBegin = null
    await cancel().waitFor()
    await page.waitForFunction(() => !document.querySelector('textarea').disabled)
    await cancel().click()
    await exited()
    await ended()
    scenarios.push({ mode, name: 'rapid edit clicks acquire once and preserve the original draft snapshot' })
    await page.setViewportSize({ width: 390, height: 844 })
    await begin()
    failEnd = true
    await cancel().click()
    await exited()
    await page.getByRole('alert').filter({ hasText: '已返回输入框，但队列解除暂停尚未确认' }).waitFor()
    const box = await editor().boundingBox()
    assert(box && box.x >= 0 && box.x + box.width <= 390)
    await page.screenshot({ path: state.recoveryDir + `/mobile-${mode}.png`, fullPage: true })
    failEnd = false
    await editButton().click()
    await ended()
    scenarios.push({
      mode,
      name: '390px input remains editable and its recovery action stays inside the composer',
    })
    const budgets = await page.evaluate(async () => {
      const fetchBefore = window.fetch,
        timeoutBefore = window.setTimeout
      let attempts = 0
      window.fetch = (input, options) => {
        if (String(input).includes('/edit/')) {
          attempts++
          return new Promise((resolve, reject) =>
            options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
          )
        }
        return fetchBefore(input, options)
      }
      window.setTimeout = (fn, ms, ...args) => timeoutBefore(fn, ms === 15000 ? 25 : ms, ...args)
      const results = []
      try {
        for (const action of ['begin', 'end', 'update']) {
          const started = performance.now()
          try {
            await (action === 'update'
              ? window.client.updateQueuedMessage('qa', 'budget', { id: 'q' })
              : window.client.queueAction('qa', 'budget', 'edit/' + action, 'q', 'owner'))
            results.push({ action, failed: false })
          } catch (e) {
            results.push({ action, failed: true, name: e.name, elapsed: performance.now() - started })
          }
        }
      } finally {
        window.fetch = fetchBefore
        window.setTimeout = timeoutBefore
      }
      return { attempts, results }
    })
    assert.equal(budgets.attempts, 3)
    assert(budgets.results.every((r) => r.failed && r.name === 'TimeoutError' && r.elapsed < 1000))
    scenarios.push({
      mode,
      name: 'begin, save and release use a short deadline and do not repeat ambiguous editing writes',
    })
    const mutationPaths = calls.filter((c) => c.method === 'POST').map((c) => c.path)
    assert(
      mutationPaths.every((path) =>
        path.startsWith(
          mode === 'group' ? '/api/v1/codex/queue/collaboration%3Aalpha/' : '/api/v1/codex/queue/single/'
        )
      )
    )
    scenarios.push({
      mode,
      name: 'all queue mutations stay inside the selected group or single conversation',
    })

    await page.close()
  }
  assert.deepEqual(errors, [])
  await writeFile(
    state.recoveryDir + '/browser-report.json',
    JSON.stringify({ passed: true, scenarios, errors }, null, 2)
  )
  console.log(JSON.stringify({ passed: true, scenarios, errors }))
} catch (e) {
  console.error(e)
  console.error({ scenarios, errors })
  if (browser) {
    const pages = browser.contexts().flatMap((c) => c.pages())
    if (pages[0]) {
      await pages[0].screenshot({ path: state.recoveryDir + '/failure.png', fullPage: true })
      console.error((await pages[0].locator('body').innerText()).slice(0, 2000))
    }
  }
  process.exitCode = 1
} finally {
  await browser?.close()
  await server?.close()
  await rm(qaDir, { recursive: true, force: true })
}
