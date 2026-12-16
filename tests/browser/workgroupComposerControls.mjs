import assert from 'node:assert/strict'
import { mkdtemp, writeFile, symlink, rm, mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Use the actual App entry: mounting GroupComposer alone misses caller wiring.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const appFixture = await mkdtemp(join(repo, 'src/features/workgroups/.controls-fixture-'))
await mkdir(join(appFixture, 'node_modules/@base-ui'), { recursive: true })
for (const name of ['react', 'react-dom', 'lucide-react', 'qrcode', '@base-ui/react']) {
  await symlink(join(repo, 'node_modules', name), join(appFixture, 'node_modules', name), 'dir')
}
await symlink(join(repo, 'node_modules/.pnpm/use-sync-external-store@1.7.0_react@19.2.3/node_modules/use-sync-external-store'), join(appFixture, 'node_modules/use-sync-external-store'), 'dir')
await writeFile(join(appFixture, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
await writeFile(join(appFixture, 'app.tsx'), `import '${join(repo, 'src/main.tsx')}'`)
const appServer = await createServer({ root: appFixture, publicDir: join(repo, 'public'), cacheDir: join(appFixture, '.vite'), configFile: false, logLevel: 'error', plugins: [react(), tailwindcss()],
  optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'qrcode', '@base-ui/react', 'use-sync-external-store/shim', 'use-sync-external-store/shim/with-selector'] },
  server: { host: '127.0.0.1', port: 0, fs: { allow: [appFixture, repo, '/mnt/data/code/node_modules'] } } })
await appServer.listen()
const appUrl = `http://127.0.0.1:${appServer.httpServer.address().port}/`
const model = (id, levels) => ({ id, model: id, displayName: id, isDefault: id === 'qa-alpha',
  supportedReasoningEfforts: levels.map(reasoningEffort => ({ reasoningEffort })), defaultReasoningEffort: levels[0] })
const models = [model('qa-alpha', ['low', 'high']), model('qa-beta', ['low']), model('qa-empty', [])]
const errors = [], consoleErrors = [], checks = [], viewportFailures = [], fontChecks = []
let browser, activePage
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  for (const { width, mixed } of [{ width: 1440, mixed: false }, { width: 1440, mixed: true }, { width: 390, mixed: false }, { width: 390, mixed: true }, { width: 844, mixed: false }]) {
    const context = await browser.newContext({ viewport: { width, height: width === 844 ? 390 : 950 } })
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    await page.addInitScript(() => {
      localStorage.setItem('devwisp-token', 'qa-token')
      sessionStorage.removeItem('devwisp.active-workgroup')
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0], selectedPaneIndex: 0,
        threadIdsByPane: { 0: 'qa-worker' }, enginesByPane: { 0: 'codex' },
        panes: [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0' }))
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    })
    let group = { id: 'qa-group', name: '集成验证群', revision: 1, leaderId: 'qa-lead', members: [
      { threadId: 'qa-lead', name: '负责人', engine: 'codex', cwd: '/qa', model: 'qa-alpha' },
      { threadId: 'qa-worker', name: 'Codex', engine: 'codex', cwd: '/qa', model: 'qa-alpha' },
      { threadId: 'qa-worker-2', name: 'Codex 2 很长的成员昵称需要完整查看', engine: 'codex', cwd: '/qa', model: 'qa-alpha', effort: 'high' },
      { threadId: 'qa-claude', name: 'Claude 测试', engine: 'claude-code', cwd: '/qa', model: 'sonnet' },
    ] }
    const rounds = [{ id: 'qa-blocked', groupId: group.id, mode: 'develop', text: '原有待验收任务', revision: 1,
      createdAt: new Date().toISOString(), status: 'blocked', leader: 1, target: 0, members: group.members, jobs: [
        { id: 'qa-plan', stage: 'plan', member: 1, status: 'done', attempt: 1, title: '分工', feedback: '', brief: '分两路执行' },
        { id: 'qa-work', stage: 'work', member: 2, status: 'done', attempt: 1, title: '输入框', feedback: '', brief: '组件已交付' },
        { id: 'qa-work-2', stage: 'work', member: 3, status: 'blocked', attempt: 3, title: '调用方接线', feedback: '', brief: '调用方未接入' },
      ] }]
    const writes = [], messages = []
    let failures = 2
    let nextSaveStatus = 0
    let delaySave = false
    await page.routeWebSocket('**', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await page.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path.startsWith('/api/')) {
        let json = {}
        if (path === '/api/v1/workgroups') json = [group]
        else if (path === '/api/v1/workgroups/qa-group' && request.method() === 'PUT') {
          const body = request.postDataJSON()
          if (nextSaveStatus) {
            const status = nextSaveStatus
            nextSaveStatus = 0
            return route.fulfill({ status, json: { detail: status === 409 ? '群设置版本已变化' : '保存失败' } })
          }
          if (delaySave) { delaySave = false; await new Promise(resolve => setTimeout(resolve, 350)) }
          assert.equal(body.revision, group.revision)
          writes.push(body)
          group = { ...group, ...body, revision: group.revision + 1,
            members: body.members.map(member => ({ ...group.members.find(current => current.threadId === member.threadId), ...member })) }
          json = group
        } else if (path === '/api/v1/workgroups/qa-group/overview') json = {
          group, requirements: [], teams: [],
          totalReview: { coordinator: group.leaderId, status: 'idle', pending: 0, accepted: 0 },
          resources: { concurrency: 3, running: 0, memberCount: group.members.length },
        }
        else if (path === '/api/v1/workgroups/qa-group') json = { group, rounds, before: null }
        else if (path === '/api/v1/workgroups/qa-group/messages') {
          const body = request.postDataJSON()
          messages.push(body)
          if (failures-- > 0) return route.abort('failed')
          json = { ...body, groupId: group.id, members: group.members, leader: 1, target: 1, status: 'queued',
            createdAt: new Date().toISOString(), attachments: [...body.images.map(item => ({ kind: 'image', name: item.name })),
              ...body.documents.map(item => ({ kind: 'document', name: item.name }))],
            jobs: [{ id: body.id, stage: 'chat', member: 1, status: 'pending', attempt: 1, title: '', feedback: '' }] }
          rounds.push(json)
        } else if (path.endsWith('/workbench/context')) return route.fulfill({ status: 404, json: { detail: 'No workbench in this fixture' } })
        else if (path.endsWith('/threads')) json = group.members.map(member => ({ id: member.threadId, name: member.name, engine: member.engine, cwd: '/qa', status: { type: 'idle' }, turns: [] }))
        else if (path.endsWith('/translation/config')) json = { providers: {} }
        else if (path.endsWith('/translated-inputs')) json = { messages: [] }
        else if (path.includes('/queue/')) json = { queue: [], thread_ids: [] }
        else if (/\/threads\/qa-/.test(path)) json = { id: path.split('/').at(-1), cwd: '/qa', status: { type: 'idle' }, turns: [] }
        else if (path === '/api/v1/claude/models') json = [{ value: 'sonnet', label: 'Claude Sonnet' }, { value: 'opus', label: 'Claude Opus' }]
        else if (path.endsWith('/models')) json = models
        else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
        else if (path.endsWith('/claude/status')) json = { available: true, error: null }
        else if (path.endsWith('/deepseek/status') || path.endsWith('/antigravity/status')) json = { available: false, models: [] }
        else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
        else if (path.endsWith('/pins')) json = { thread_ids: [] }
        else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
        else if (path === '/api/v1/watchdog') json = {
          revision: 1, settings: { instanceId: null, paused: false, until: null, timezone: 'UTC', briefingTime: '08:00', targets: [] },
          lastCheckAt: Math.floor(Date.now() / 1000), nextCheckAt: null, lastSuccessAt: null, stale: false,
          attention: 0, error: null, observations: [], briefings: [], events: [], before: null,
        }
        else if (path.endsWith('/translated-inputs')) json = { messages: [] }
        else if (path.includes('/queue/')) json = { queue: [] }
        else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
        else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
        return route.fulfill({ json })
      }
      return route.continue()
    })
    await page.goto(appUrl)
    const sidebarGroup = page.locator('.wg-nav__group-select').filter({ hasText: '集成验证群' })
    await sidebarGroup.waitFor()
    const openSidebar = page.getByRole('button', { name: '打开对话列表' })
    if (await openSidebar.isVisible()) await openSidebar.click()
    if (mixed) {
      await sidebarGroup.click({ button: 'right' })
      await page.getByRole('menuitem', { name: '并发打开' }).click()
    } else await sidebarGroup.click()
    const groupPane = page.locator('.remote-pane-slot .wg-chat').first()
    const chat = page.locator('.shared-workspace-composer__content')
    await chat.getByRole('textbox', { name: '发送群消息', exact: true }).waitFor()
    if (mixed) {
      if (width > 1000) await page.locator('.remote-workspace--mixed').waitFor()
      else await page.waitForFunction(() => {
        const layout = JSON.parse(sessionStorage.getItem('devwisp.pane-layout') || '{}')
        return layout.concurrentEnabled && layout.panes?.some(pane => pane.kind === 'chat') && layout.panes?.some(pane => pane.kind === 'group')
      })
    }
    await chat.getByRole('button', { name: '派任务', exact: true }).click()
    await chat.locator('textarea').evaluate(node => { node.dataset.fontCheckIdentity = 'retained' })
    for (const adjustment of [-3, 6]) {
      if (await openSidebar.isVisible()) await openSidebar.click()
      await page.getByRole('link', { name: '设置', exact: true }).click()
      await page.locator('.theme-settings-panel__nav').getByRole('button', { name: '显示', exact: true }).click()
      const slider = page.getByRole('slider', { name: '全局字体大小', exact: true })
      await slider.press(adjustment === -3 ? 'Home' : 'End')
      assert.equal(Number(await slider.inputValue()), adjustment)
      assert.equal(await chat.locator('textarea').getAttribute('data-font-check-identity'), 'retained', 'global size updates the existing composer immediately')
      await page.getByRole('button', { name: '返回对话', exact: true }).click()
      const measured = await chat.locator('.wg-shared-composer-adapter').evaluate(root => {
        const selectors = ['.wg-modes button:first-child', '.wg-modes button:last-child', '.wg-recipient-select .translation-select__value', '.wg-preferences-label']
        return { input: parseFloat(getComputedStyle(root.querySelector('textarea')).fontSize), controls: selectors.map(selector => {
          const element = root.querySelector(selector)
          return { text: element.textContent, size: parseFloat(getComputedStyle(element).fontSize), visible: element.getClientRects().length > 0,
            clipped: element.scrollWidth > element.clientWidth + 1 }
        }) }
      })
      fontChecks.push({ width, mixed, adjustment, ...measured })
      console.log('composer-fonts', JSON.stringify(fontChecks.at(-1)))
      for (const control of measured.controls) {
        assert.equal(control.size, measured.input, `${control.text} uses the global reading size`)
        assert(control.visible && !control.clipped, `${control.text} stays fully readable`)
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'large fonts do not overflow the viewport')
      const layout = await chat.locator('.message-composer').evaluate(form => {
        const bounds = form.getBoundingClientRect()
        const controls = [...form.querySelectorAll('.wg-modes button, .wg-recipient-select .translation-select__trigger, .wg-preferences-toggle, .attach-button, .send-button')].map(node => {
          const box = node.getBoundingClientRect()
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, label: node.textContent || node.getAttribute('aria-label') }
        })
        return { left: bounds.left, right: bounds.right, controls }
      })
      for (let index = 0; index < layout.controls.length; index++) {
        const control = layout.controls[index]
        assert(control.right > control.left && control.left >= layout.left - 1 && control.right <= layout.right + 1, `${control.label} remains inside the composer`)
        for (const other of layout.controls.slice(index + 1)) assert(!(Math.min(control.right, other.right) - Math.max(control.left, other.left) > 1 && Math.min(control.bottom, other.bottom) - Math.max(control.top, other.top) > 1), `${control.label} does not overlap ${other.label}`)
      }
      await chat.getByRole('button', { name: '成员模型设置' }).click()
      await chat.locator('.wg-preferences-panel').waitFor()
      await page.keyboard.press('Escape')
      await chat.locator('.wg-recipient-select .translation-select__trigger').click()
      await page.getByRole('option', { name: '负责人分工', exact: true }).waitFor()
      await page.keyboard.press('Escape')
    }
    // Restore standard size for the existing model/menu and save regression cases.
    if (await openSidebar.isVisible()) await openSidebar.click()
    await page.getByRole('link', { name: '设置', exact: true }).click()
    const fontSlider = page.getByRole('slider', { name: '全局字体大小', exact: true })
    await fontSlider.press('Home')
    for (let step = 0; step < 3; step++) await fontSlider.press('ArrowRight')
    await page.getByRole('button', { name: '返回对话', exact: true }).click()
    await chat.getByRole('button', { name: '群聊', exact: true }).click()
    if (process.env.DEVWISP_QA_SCREENSHOTS) {
      const evidenceDir = join(repo, 'src/features/workgroups/qa-evidence')
      await mkdir(evidenceDir, { recursive: true })
      await page.screenshot({ path: join(evidenceDir, `composer-${width}.png`) })
    }
    // Some shared hosts are detached from the group pane: verify the controls
    // still receive their styles without relying on a surrounding .wg-chat.
    await chat.locator('.wg-shared-composer-adapter').evaluate(el => el.classList.remove('wg-chat'))
    assert.equal(await chat.locator('.message-composer').count(), 1, 'group mode uses the shared message composer')
    assert.equal(await page.locator('.remote-pane-slot .wg-composer').count(), 0, 'group panes do not mount a second editor')
    const recipient = chat.locator('.wg-recipient-select .translation-select__trigger')
    const triggerStyle = await recipient.evaluate(el => ({ background: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).borderTopWidth }))
    assert.equal(triggerStyle.background, 'rgba(0, 0, 0, 0)', 'shared recipient trigger matches the transparent single-chat control')
    assert.equal(triggerStyle.border, '0px')
    await recipient.focus()
    await recipient.press('Enter')
    const recipientMenu = chat.locator('.wg-recipient-select .translation-select__menu')
    assert((await recipientMenu.evaluate(el => getComputedStyle(el).backdropFilter)).includes('blur'), 'shared recipient menu uses glass blur')
    if (process.env.DEVWISP_QA_SCREENSHOTS && width === 1440) await page.screenshot({ path: join(repo, 'src/features/workgroups/qa-evidence/recipient-menu-fixture.png') })
    await page.getByRole('option', { name: '@Codex 2 很长的成员昵称需要完整查看', exact: true }).click()
    assert.equal(await recipient.getAttribute('title'), '@Codex 2 很长的成员昵称需要完整查看')
    assert.equal(await recipient.locator('.translation-select__value').evaluate(el => el.scrollWidth > el.clientWidth), true, 'long recipient name is truncated visually')
    await recipient.press('Enter')
    await page.getByRole('option', { name: '@负责人', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(await recipient.evaluate(el => el === document.activeElement), true, 'Escape restores recipient focus')
    const recipientBox = await recipient.boundingBox()
    assert(recipientBox.width <= 145, 'recipient remains compact')
    await chat.getByRole('button', { name: /^成员模型/ }).click()
    const panel = chat.locator('.wg-preferences-panel')
    await panel.waitFor()
    if (process.env.DEVWISP_QA_SCREENSHOTS) await page.screenshot({ path: join(repo, `src/features/workgroups/qa-evidence/member-models-${width}.png`) })
    if (width <= 450) {
      const rowLayout = await panel.locator('.wg-preferences-row').first().evaluate(row => {
        const model = row.querySelector('.wg-preferences-model')?.getBoundingClientRect()
        const effort = row.querySelector('.wg-preferences-effort')?.getBoundingClientRect()
        return model && effort ? { model: { top: model.top, bottom: model.bottom, left: model.left },
          effort: { top: effort.top, bottom: effort.bottom, left: effort.left } } : null
      })
      assert(rowLayout && Math.abs(rowLayout.model.top - rowLayout.effort.top) < 1
        && Math.abs(rowLayout.model.bottom - rowLayout.effort.bottom) < 1
        && rowLayout.model.left < rowLayout.effort.left, 'Mobile member model and reasoning controls share one row')
    }
    const choose = async (name, option) => {
      await panel.getByRole('button', { name: new RegExp(name) }).click()
      await page.getByRole('option', { name: option, exact: true }).click()
    }
    await choose('Codex 2 很长的成员昵称需要完整查看 的模型', 'qa-beta')
    await page.waitForFunction(() => document.querySelector('.wg-preferences-status')?.dataset.status === 'saved')
    assert.equal(writes.at(-1).members[2].model, 'qa-beta')
    assert.equal(writes.at(-1).members[2].effort, 'low', 'The actual caller supplies model-specific reasoning capabilities')
    const autoEffort = panel.locator('.wg-preferences-effort .translation-select__menu:popover-open')
    await autoEffort.waitFor()
    if (process.env.DEVWISP_QA_SCREENSHOTS && width === 1440) await page.screenshot({ path: join(repo, 'src/features/workgroups/qa-evidence/auto-effort-fixture.png') })
    assert((await autoEffort.getAttribute('aria-label')).includes('Codex 2 很长的成员昵称需要完整查看'), 'reasoning menu targets the chosen member')
    assert.equal(await panel.locator('.wg-preferences-field > span').count(), 0, 'rows do not repeat field headings')
    const autoRect = await autoEffort.boundingBox()
    assert(autoRect.x >= 0 && autoRect.x + autoRect.width <= width + 1, 'automatic reasoning menu remains within viewport')
    const effortButton = await panel.locator('.wg-preferences-effort .translation-select__trigger').nth(2).boundingBox()
    if (effortButton.x + effortButton.width + 6 + autoRect.width <= width - 8) {
      assert(autoRect.x >= effortButton.x + effortButton.width, 'reasoning menu opens on the right when there is room')
    }
    const autoOption = autoEffort.getByRole('option', { name: 'low', exact: true })
    await autoOption.focus()
    await page.keyboard.press('ArrowDown')
    assert.equal(await autoEffort.locator(':focus').count(), 1, 'keyboard arrows remain inside the reasoning menu')
    await page.keyboard.press('Escape')
    await choose('Codex 的思考等级', 'high')
    await page.waitForFunction(() => document.querySelector('.wg-preferences-status')?.dataset.status === 'saved')
    assert.equal(writes.at(-1).members[1].effort, 'high')
    await choose('Claude 测试 的模型', 'Claude Opus')
    await page.waitForFunction(() => document.querySelector('.wg-preferences-status')?.dataset.status === 'saved')
    assert.equal(writes.at(-1).members[3].model, 'opus', 'Claude model is saved to its own member')
    const claudeEffort = panel.locator('.wg-preferences-effort .translation-select__menu:popover-open')
    await claudeEffort.waitFor()
    assert((await claudeEffort.getAttribute('aria-label')).includes('Claude 测试'))
    await page.keyboard.press('Escape')
    await choose('Codex 的模型', 'qa-empty')
    await page.waitForFunction(() => document.querySelector('.wg-preferences-status')?.dataset.status === 'saved')
    assert.equal(await panel.getByRole('button', { name: /Codex 的思考等级/ }).isDisabled(), true, 'model without effort options disables reasoning selector')
    assert.equal(await panel.locator('.wg-preferences-effort .translation-select__menu:popover-open').count(), 0)
    for (const status of [500, 409]) {
      nextSaveStatus = status
      await choose('Codex 的模型', 'qa-alpha')
      await page.waitForFunction(() => document.querySelector('.wg-preferences-status')?.dataset.status === 'failed')
      assert.equal(group.members[1].model, 'qa-empty', 'failed save does not modify server member')
      assert.equal(await panel.getByRole('button', { name: /Codex 的模型/ }).getAttribute('title'), 'qa-empty', 'failed save restores previous selection')
      assert.equal(await panel.locator('.wg-preferences-effort .translation-select__menu:popover-open').count(), 0, 'failed save does not open effort menu')
    }
    delaySave = true
    await choose('Codex 的模型', 'qa-alpha')
    await page.waitForFunction(() => document.querySelector('.wg-preferences-status')?.dataset.status === 'saving')
    assert.equal(await panel.getByRole('button', { name: /Claude 测试 的模型/ }).isDisabled(), true, 'other changes are disabled during an outstanding save')
    await page.waitForFunction(() => document.querySelector('.wg-preferences-status')?.dataset.status === 'saved')
    const reopenedEffort = panel.locator('.wg-preferences-effort .translation-select__menu:popover-open')
    await reopenedEffort.waitFor()
    assert((await reopenedEffort.getAttribute('aria-label')).includes('Codex 的思考等级'))
    await page.keyboard.press('Escape')
    const composerBox = await chat.locator('.message-composer').boundingBox()
    const panelBox = await panel.boundingBox()
    assert(panelBox.width <= composerBox.width + 1, 'member panel is no wider than composer')
    assert(Math.abs(panelBox.x + panelBox.width - composerBox.x - composerBox.width) <= 1, 'member panel aligns with composer right edge')
    for (const theme of ['remote-shell--theme-light', 'remote-shell--theme-dark']) {
      await page.locator('.remote-shell').evaluate((el, name) => { el.classList.remove('remote-shell--theme-light', 'remote-shell--theme-dark'); el.classList.add(name) }, theme)
      await panel.locator('.wg-preferences-model .translation-select__trigger').first().click()
      const modelMenu = panel.locator('.wg-preferences-model .translation-select__menu:popover-open')
      assert((await modelMenu.evaluate(el => getComputedStyle(el).backdropFilter)).includes('blur'), `model option menu uses glass blur for ${theme}`)
      await page.keyboard.press('Escape')
      const surface = await panel.evaluate(el => ({ background: getComputedStyle(el).backgroundColor, blur: getComputedStyle(el).backdropFilter }))
      assert(surface.background !== 'rgba(0, 0, 0, 0)', `visible menu surface for ${theme}`)
      assert(surface.blur.includes('blur'), `glass blur for ${theme}`)
    }
    await page.setViewportSize({ width: width - 30, height: width === 844 ? 320 : 700 })
    await page.evaluate(() => { window.visualViewport?.dispatchEvent(new Event('resize')); window.dispatchEvent(new Event('scroll')) })
    await page.waitForTimeout(100)
    const movedBox = await panel.boundingBox()
    const movedComposer = await chat.locator('.message-composer').boundingBox()
    assert(movedBox.width <= movedComposer.width + 1 && Math.abs(movedBox.x + movedBox.width - movedComposer.x - movedComposer.width) <= 1, 'viewport changes preserve alignment')
    const rect = await panel.boundingBox()
    const overlayMetrics = await panel.evaluate(element => ({
      left: getComputedStyle(element).left, position: getComputedStyle(element).position,
      offsetParent: element.offsetParent?.className ?? null,
      innerWidth, visualViewportWidth: window.visualViewport?.width ?? null,
      visualViewportLeft: window.visualViewport?.offsetLeft ?? null,
    }))
    if (!(rect && rect.x >= 0 && rect.x + rect.width <= width - 29)) {
      viewportFailures.push(`Member settings remain within the viewport at ${width}px: ${JSON.stringify({ rect, overlayMetrics })}`)
    }
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'detached' })
    checks.push({ width, height: width === 844 ? 390 : 950, keyboard: true, saved: true, alignment: true, themes: true })
    await context.close()
  }
  // Exercise a member with neither a model nor an effort in the session.
  const fixtureDir = await mkdtemp(join(tmpdir(), 'devwisp-member-defaults-'))
  let fixtureServer
  try {
    await symlink(join(repo, 'node_modules'), join(fixtureDir, 'node_modules'), 'dir')
    await writeFile(join(fixtureDir, 'index.html'), '<div id="root"></div><script type="module" src="/fixture.tsx"></script>')
    await writeFile(join(fixtureDir, 'fixture.tsx'), `
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { MemberPreferences } from '${join(repo, 'src/features/workgroups/MemberPreferences.tsx')}'
      import '${join(repo, 'src/styles.css')}'
      import '${join(repo, 'src/features/workgroups/GroupComposer.css')}'
      const member = { threadId: 'defaults', name: '默认成员', engine: 'codex', cwd: '/qa' }
      const engines = ['codex', 'claude-code', 'deepseek-harness', 'antigravity']
      const models = Object.fromEntries(engines.map(engine => [engine, [{ value: 'qa-default', label: '默认模型名称' }]]))
      const reasoning = Object.fromEntries(engines.map(engine => [engine, { defaultModel: 'qa-default', models: {
        'qa-default': { defaultEffort: 'high', options: [{ value: 'low', label: 'low' }, { value: 'high', label: 'high' }] },
      } }]))
      createRoot(document.getElementById('root')).render(<div className="remote-shell remote-shell--theme-dark"><div className="composer-dock"><div className="message-composer"><div className="wg-shared-composer-controls"><MemberPreferences
        group={{ id: 'defaults-group', name: '默认群', revision: 1, members: [member], leaderId: 'defaults' }} token="qa"
        settings={() => ({})} models={models} reasoning={reasoning} onSaved={() => {}} /></div></div></div></div>)
    `)
    fixtureServer = await createServer({ root: fixtureDir, configFile: false, plugins: [react()],
      server: { host: '127.0.0.1', port: 0, fs: { allow: [fixtureDir, repo, '/mnt/data/code/node_modules'] } } })
    await fixtureServer.listen()
    const fixturePage = await browser.newPage({ viewport: { width: 1000, height: 700 } })
    await fixturePage.goto(`http://127.0.0.1:${fixtureServer.httpServer.address().port}/`)
    await fixturePage.getByRole('button', { name: '成员模型设置' }).click()
    const modelButton = fixturePage.getByRole('button', { name: /默认成员 的模型/ })
    const effortButton = fixturePage.getByRole('button', { name: /默认成员 的思考等级/ })
    assert.equal(await modelButton.locator('.translation-select__value').innerText(), '默认模型名称', 'catalog default model is displayed when session has no model')
    assert.equal(await effortButton.locator('.translation-select__value').innerText(), 'high', 'catalog default effort is displayed when session has no effort')
    await modelButton.click()
    await fixturePage.getByRole('option', { name: /跟随会话/ }).waitFor()
    await fixturePage.close()
  } finally {
    await fixtureServer?.close()
    await rm(fixtureDir, { recursive: true, force: true })
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(viewportFailures, [], viewportFailures.join('\n'))
  console.log(JSON.stringify({ checks, fontChecks, pageErrors: errors }))
} catch (error) {
  console.error(JSON.stringify({ checks, errors, consoleErrors, body: await activePage?.locator('body').innerText().catch(() => '') }))
  throw error
} finally {
  await browser?.close()
  await appServer.close()
  await rm(appFixture, { recursive: true, force: true })
}
