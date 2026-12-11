import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const reportDir = process.env.DEVWISP_BROWSER_REPORT_DIR
const errors = [], checks = []
let server, browser
try {
  if (reportDir) await mkdir(reportDir, { recursive: true })
  server = await preview({ configFile: false, root: repo, build: { outDir: process.env.DEVWISP_BROWSER_DIST_ROOT || join(repo, 'dist') }, preview: { host: '127.0.0.1', port: 0 } })
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  for (const scenario of [
    { name: 'desktop', width: 1440 },
    { name: 'mobile', width: 390 },
    { name: 'unlocked Agent', width: 1440, unlockedAgent: true },
    { name: 'minimal', width: 1440, preset: 'minimal' },
    { name: 'running', width: 1440, running: true },
    { name: 'old backend', width: 1440, available: false },
    { name: 'server saved selection', width: 1440, saved: true },
    { name: 'concurrent conversations', width: 1440, saved: true, second: true },
    { name: 'Codex', width: 1440, engine: 'codex' },
    { name: 'Claude', width: 1440, engine: 'claude-code' },
    { name: 'Antigravity', width: 1440, engine: 'antigravity' },
    { name: 'light theme', width: 1440, theme: 'light' },
    { name: 'custom theme', width: 1440, theme: 'custom' },
    { name: 'narrow landscape', width: 700, height: 390 },
    { name: 'queued message settings', width: 1440, queue: true },
  ]) {
    const context = await browser.newContext({ viewport: { width: scenario.width, height: scenario.height || 900 }, reducedMotion: 'reduce' })
    const page = await context.newPage(), writes = []
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => errors.push(error.stack || error.message))
    const engine = scenario.engine || 'deepseek-harness'
    let queued = { id: 'queued-settings', text: 'Queued settings fixture', requestText: 'Queued settings fixture',
      images: [], documents: [], createdAt: '2026-12-08T02:00:00Z', model: 'fixture', effort: 'default', deliveryState: 'pending', editing: false }
    const choices = Array.from({ length: 30 }, (_, index) => ({ id: 'fixture-' + index, model: index === 0 ? 'fixture' : 'fixture-' + index,
      displayName: index === 0 ? 'Fixture Model' : 'Fixture Model ' + index, isDefault: index === 0,
      defaultReasoningEffort: 'default', supportedReasoningEfforts: [{ reasoningEffort: 'default' }, { reasoningEffort: 'high' }, { reasoningEffort: 'max' }], inputModalities: ['text', 'image'] }))
    const thread = { id: engine === 'deepseek-harness' ? 'deepseek:qa-team' : engine + ':qa-settings', engine, name: 'Agent Team QA', cwd: '/qa',
      status: { type: scenario.running ? 'active' : 'idle' }, deepseekAgentPreset: scenario.preset || 'standard',
      deepseekAgentPresetLocked: !scenario.unlockedAgent, deepseekTeamEnabled: scenario.saved || false,
      turns: [{ id: 'saved-turn', status: scenario.running ? 'inProgress' : 'completed', items: [
        { id: 'saved-reply', type: 'agentMessage', text: 'Team fixture history' },
      ] }] }
    const threads = [thread, ...(scenario.second ? [{ ...thread, id: 'deepseek:qa-other', name: 'Other Team QA',
      deepseekTeamEnabled: false, turns: [{ id: 'other-turn', status: 'completed', items: [
        { id: 'other-reply', type: 'agentMessage', text: 'Other conversation history' },
      ] }] }] : [])]
    await context.addInitScript(({ thread, threads, theme }) => {
      localStorage.setItem('devwisp-token', 'team-qa')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme: theme || 'dark', customBackgroundColor: '#5b5255', customTextColor: '#f5ece9' }))
      if (!sessionStorage.getItem('devwisp.pane-layout')) sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({
        openPaneIndexes: threads.map((_, index) => index), selectedPaneIndex: 0,
        threadIdsByPane: Object.fromEntries(threads.map((entry, index) => [index, entry.id])),
        enginesByPane: Object.fromEntries(threads.map((entry, index) => [index, entry.engine])),
        panes: threads.map((_, index) => ({ kind: 'chat', index })), selectedWorkspacePane: 'chat:0',
      }))
    }, { thread, threads, theme: scenario.theme })
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({
        type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true,
      }))
    }))
    await context.route('**/api/**', async route => {
      const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
      if (request.method() !== 'GET') writes.push({ path, body: request.postDataJSON() })
      let json = {}
      if (path.endsWith('/workbench/context')) json = { ownerId: 'team-owner', machineId: 'fixture', connectionId: 'local', workspace: '/qa' }
      else if (path.endsWith('/workbench/target')) json = { ...request.postDataJSON(), machineId: 'fixture', connectionId: 'local', targetVersion: 'v1' }
      else if (path.endsWith('/threads')) json = threads
      else if (threads.some(entry => path.endsWith('/threads/' + entry.id))) json = threads.find(entry => path.endsWith('/threads/' + entry.id))
      else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/deepseek/status')) json = { available: true, hasApiKey: true, model: 'fixture',
        models: choices.map(choice => ({ model: choice.model, displayName: choice.displayName })),
        agentPresets: ['standard', 'ptc', 'minimal', 'cordis'], agentTeams: scenario.available !== false }
      else if (path.endsWith('/claude/status')) json = { available: true }
      else if (path.endsWith('/antigravity/status')) json = { available: true, authenticated: true, models: choices }
      else if (path.endsWith('/claude/models')) json = choices.map(choice => ({ value: choice.model, label: choice.displayName }))
      else if (path.endsWith('/models')) json = choices
      else if (path.endsWith('/web-tools/capabilities')) json = { engines: { antigravity: { search: true, fetch: true } } }
      else if (path.endsWith('/web-tools/settings')) json = { provider: 'none', endpoint: '', configured: false, hasApiKey: false, allowPrivateNetwork: false }
      else if (path.endsWith('/translated-inputs')) json = { messages: [] }
      else if (path.endsWith('/pins') || path.endsWith('/scheduled-thread-ids')) json = { thread_ids: [] }
      else if (scenario.queue && path.endsWith('/edit/begin')) { queued = { ...queued, editing: true }; json = { queue: [queued] } }
      else if (scenario.queue && path.endsWith('/edit/update')) { queued = { ...queued, ...request.postDataJSON(), editing: true }; json = { queue: [queued] } }
      else if (scenario.queue && path.endsWith('/edit/end')) { queued = { ...queued, editing: false }; json = { queue: [queued] } }
      else if (scenario.queue && path.endsWith('/edit/renew')) json = { renewed: true }
      else if (scenario.queue && path.includes('/queue/')) json = { queue: [queued] }
      else if (path.includes('/queue/')) json = { accepted: true, turn_id: 'sent-turn', queue: [] }
      else if (path.endsWith('/turns') || path.endsWith('/steer')) json = { turn_id: 'sent-turn' }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
      else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
      else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json })
    })
    async function toggle() {
      await page.getByRole('button', { name: /^对话设置，模型：/ }).click()
      return page.getByRole('switch', { name: '启用智能体团队协作', exact: true })
    }
    try {
      await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
      await page.getByText('Team fixture history', { exact: true }).waitFor()
      const settings = page.getByRole('button', { name: /^对话设置，模型：/ })
      assert.equal(await settings.count(), 1, 'one settings trigger for every engine and viewport')
      assert.equal(await page.locator('.message-composer__footer [aria-haspopup="listbox"]').count(), 0)
      if (scenario.queue) {
        const draft = page.locator('.message-composer textarea')
        await draft.fill('Unsent ordinary draft')
        await page.locator('.composer-queue__heading').click()
        await page.locator('.composer-queue__edit').click()
        await page.getByRole('button', { name: '确定编辑消息', exact: true }).waitFor()
        await settings.click()
        assert.equal(await page.getByRole('switch', { name: '启用智能体团队协作', exact: true }).isDisabled(), true)
        await page.getByRole('tabpanel', { name: /^模型/ }).getByRole('button', { name: 'Fixture Model 1', exact: true }).click()
        await page.getByRole('tabpanel', { name: /^思考/ }).waitFor()
        await page.getByRole('tabpanel', { name: /^思考/ }).getByRole('button', { name: 'high', exact: true }).click()
        assert.equal(await page.getByRole('tab', { name: /^思考/ }).getAttribute('aria-selected'), 'true', 'skip unavailable queue settings and stay on the last editable category')
        await page.getByRole('tab', { name: /^授权/ }).hover()
        assert.equal(await page.getByRole('tabpanel', { name: /^授权/ }).locator('button:enabled').count(), 0)
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: '确定编辑消息', exact: true }).click()
        const deadline = Date.now() + 10000
        while (!writes.some(entry => entry.path.endsWith('/edit/update')) && Date.now() < deadline) await page.waitForTimeout(50)
        const update = writes.find(entry => entry.path.endsWith('/edit/update'))
        assert.equal(update?.body?.model, 'fixture-1', JSON.stringify(writes))
        assert.equal(update?.body?.effort, 'high', JSON.stringify(writes))
        await page.waitForFunction(() => document.querySelector('.message-composer textarea')?.value === 'Unsent ordinary draft')
        assert(!(await settings.innerText()).includes('Fixture Model 1'), 'editing a queued message must not change the ordinary composer model')
      } else if (engine !== 'deepseek-harness') {
        assert.equal(await page.getByRole('switch', { name: '启用智能体团队协作', exact: true }).count(), 0)
        await settings.click()
        await page.getByRole('tabpanel', { name: /^模型/ }).getByRole('button', { name: 'Fixture Model', exact: true }).click()
        await page.getByRole('tabpanel', { name: /^思考/ }).waitFor()
        await page.getByRole('tabpanel', { name: /^思考/ }).locator('button:enabled').first().click()
        await page.getByRole('tabpanel', { name: /^授权/ }).waitFor()
        await page.getByRole('tabpanel', { name: /^授权/ }).locator('button:enabled').first().click()
        assert.equal(await page.getByRole('tab', { name: /Agent/ }).count(), 0)
        if (engine === 'antigravity') {
          await page.getByRole('tabpanel', { name: '网页工具', exact: true }).waitFor()
          await page.getByRole('tab', { name: /^模型/ }).click()
          await page.getByRole('tabpanel', { name: /^模型/ }).getByRole('button', { name: 'CLI 默认模型', exact: true }).click()
          await page.getByRole('tabpanel', { name: /^授权/ }).waitFor()
          await page.getByRole('tabpanel', { name: /^授权/ }).locator('button:enabled').first().click()
          await page.getByRole('tabpanel', { name: '网页工具', exact: true }).waitFor()
          const fetch = page.getByRole('switch', { name: '网页读取', exact: true })
          await fetch.click()
          assert.equal(await fetch.getAttribute('aria-checked'), 'true')
          assert.equal(await page.locator('.message-composer__footer .composer-web-tools').count(), 0)
        } else assert.equal(await page.getByRole('tab', { name: /^授权/ }).getAttribute('aria-selected'), 'true')
        await page.keyboard.press('Escape')
        if (engine === 'antigravity') {
          await page.reload({ waitUntil: 'domcontentloaded' })
          await page.getByText('Team fixture history', { exact: true }).waitFor()
          await page.locator('.message-composer textarea').fill('Keep shared web tools available while the menu is closed')
          await page.getByRole('button', { name: '发送消息', exact: true }).click()
          const deadline = Date.now() + 10000
          while (!writes.some(entry => entry.body?.webTools?.fetch === true || entry.body?.message?.webTools?.fetch === true || entry.body?.web_tools?.fetch === true) && Date.now() < deadline) await page.waitForTimeout(50)
          assert(writes.some(entry => entry.body?.webTools?.fetch === true || entry.body?.message?.webTools?.fetch === true || entry.body?.web_tools?.fetch === true), JSON.stringify(writes))
        }
      } else {
        const control = await toggle()
        await control.waitFor({ state: 'visible' })
        assert.equal(await control.getAttribute('aria-checked'), String(scenario.saved || false))
        assert.equal(await page.getByRole('tab', { name: /团队/ }).count(), 0, 'team is a direct switch, without a submenu')
        const draft = page.locator('.message-composer textarea')
        if (['desktop', 'mobile', 'unlocked Agent', 'narrow landscape'].includes(scenario.name)) {
          await page.getByRole('tabpanel', { name: /^模型/ }).getByRole('button', { name: 'Fixture Model 1', exact: true }).click()
          await page.getByRole('tabpanel', { name: /^思考/ }).waitFor()
          assert.equal(await page.evaluate(() => document.activeElement?.closest('[role="tabpanel"]')?.getAttribute('aria-labelledby') !== undefined), true, 'keyboard focus follows the automatic advance')
          await page.keyboard.press('Enter')
          await page.getByRole('tabpanel', { name: /^授权/ }).waitFor()
          await page.getByRole('tabpanel', { name: /^授权/ }).locator('button:enabled').first().click()
          if (scenario.unlockedAgent) {
            await page.getByRole('tabpanel', { name: /^Agent/ }).waitFor()
            await page.getByRole('tabpanel', { name: /^Agent/ }).locator('button:enabled').first().click()
            assert.equal(await page.getByRole('tab', { name: /^Agent/ }).getAttribute('aria-selected'), 'true')
          } else assert.equal(await page.getByRole('tab', { name: /^授权/ }).getAttribute('aria-selected'), 'true', 'skip the locked Agent category')
          assert.equal(await control.getAttribute('aria-checked'), 'false', 'advancing categories must not toggle teams')
        }
        if (scenario.name === 'desktop') {
          await page.getByRole('tab', { name: /^思考/ }).hover()
          const effort = page.getByRole('tabpanel', { name: /^思考/ })
          await effort.getByRole('button', { name: 'high', exact: true }).click()
          assert((await settings.innerText()).includes('high'))
          await page.getByRole('tab', { name: /^模型/ }).hover()
          const model = page.getByRole('tabpanel', { name: /^模型/ })
          await model.getByRole('button', { name: 'Fixture Model 1', exact: true }).click()
          assert((await settings.innerText()).includes('Fixture Model 1'))
          assert.equal(await page.getByRole('dialog', { name: '对话设置', exact: true }).count(), 1)
          await page.getByRole('tab', { name: /^Agent/ }).hover()
          await page.getByText('此对话的 Agent 模式已锁定，请新建对话后切换。', { exact: true }).waitFor()
          await page.getByRole('tab', { name: /^思考/ }).focus()
          await page.getByRole('tabpanel', { name: /^思考/ }).waitFor()
          await page.keyboard.press('ArrowRight')
          assert.equal(await page.evaluate(() => document.activeElement?.closest('[role="tabpanel"]')?.getAttribute('aria-labelledby') !== undefined), true,
            await page.evaluate(() => JSON.stringify({ focus: document.activeElement?.outerHTML, tabs: [...document.querySelectorAll('[role="tab"]')].map(el => ({ text: el.textContent, selected: el.getAttribute('aria-selected') })), panels: [...document.querySelectorAll('[role="tabpanel"]')].map(el => ({ name: el.textContent?.slice(0, 35), hidden: el.hidden, inert: el.inert })) })))
          await page.keyboard.press('ArrowLeft')
          assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'tab')
          await page.keyboard.press('Escape')
          await draft.fill('Keep this unsent draft')
          await settings.click()
          await page.getByRole('tab', { name: /^授权/ }).hover()
          await page.getByRole('tab', { name: /^模型/ }).hover()
          await page.keyboard.press('Escape')
          assert.equal(await draft.inputValue(), 'Keep this unsent draft')
          await settings.click()
        }
        const bounds = await page.getByRole('dialog', { name: '对话设置', exact: true }).boundingBox()
        assert(bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= scenario.width + 1 && bounds.y + bounds.height <= (scenario.height || 900) + 1, JSON.stringify(bounds))
        if (reportDir) await page.screenshot({ path: join(reportDir, scenario.name.replaceAll(' ', '-') + '-control.png') })
        if (scenario.preset === 'minimal' || scenario.running || scenario.available === false) {
          assert.equal(await control.isDisabled(), true)
        } else if (scenario.second) {
          await page.getByText('Other conversation history', { exact: true }).click()
          await page.getByRole('button', { name: /^对话设置，模型：/ }).click()
          await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="启用智能体团队协作"]')?.getAttribute('aria-checked') === 'false')
          await page.getByText('Team fixture history', { exact: true }).click()
          await page.getByRole('button', { name: /^对话设置，模型：/ }).click()
          await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="启用智能体团队协作"]')?.getAttribute('aria-checked') === 'true')
        } else if (scenario.saved) {
          await control.click()
          assert.equal(await control.getAttribute('aria-checked'), 'false')
          await page.locator('.message-composer textarea').fill('Verify disabled team delivery')
          await page.locator('.message-composer textarea').press('Enter')
          const deadline = Date.now() + 10000
          while (!writes.some(entry => entry.body?.message?.deepseekTeamEnabled === false || entry.body?.deepseekTeamEnabled === false || entry.body?.deepseek_team_enabled === false) && Date.now() < deadline) await page.waitForTimeout(50)
          assert(writes.some(entry => entry.body?.message?.deepseekTeamEnabled === false || entry.body?.deepseekTeamEnabled === false || entry.body?.deepseek_team_enabled === false), JSON.stringify(writes))
        } else {
          await control.click()
          assert.equal(await control.getAttribute('aria-checked'), 'true')
          assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('devwisp.thread-composer-preferences'))['deepseek:qa-team'].deepseekTeamEnabled), true)
          await page.reload({ waitUntil: 'domcontentloaded' })
          await page.getByText('Team fixture history', { exact: true }).waitFor()
          const restored = await toggle()
          await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="启用智能体团队协作"]')?.getAttribute('aria-checked') === 'true')
          assert.equal(await restored.getAttribute('aria-checked'), 'true')
          await page.keyboard.press('Escape')
          await page.locator('.message-composer textarea').fill('Verify enabled team delivery')
          await page.getByRole('button', { name: '发送消息', exact: true }).click()
          await page.waitForFunction(() => document.querySelector('.message-composer textarea')?.value === '')
          const deadline = Date.now() + 10000
          while (!writes.some(entry => entry.body?.message?.deepseekTeamEnabled === true || entry.body?.deepseekTeamEnabled === true || entry.body?.deepseek_team_enabled === true) && Date.now() < deadline) await page.waitForTimeout(50)
          assert(writes.some(entry => entry.body?.message?.deepseekTeamEnabled === true || entry.body?.deepseekTeamEnabled === true || entry.body?.deepseek_team_enabled === true), JSON.stringify(writes))
        }
        if (reportDir) await page.screenshot({ path: join(reportDir, scenario.name.replaceAll(' ', '-') + '.png') })
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
      }
      checks.push(scenario.name)
    } catch (error) {
      console.error(scenario.name, await page.locator('.composer-settings__popup').innerText().catch(() => 'menu unavailable'))
      throw error
    } finally {
      await context.close()
    }
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ checks, errors }, null, 2))
} finally {
  await browser?.close()
  await server?.close()
}
