import assert from 'node:assert/strict'
import { readFile, readdir, mkdir } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

// Real production page with isolated analytics responses, no backend or credentials.
// DEVWISP_USAGE_BUILD_DIR can point to dist; DEVWISP_USAGE_SCREENSHOT_DIR saves QA views.
// Reuse Playwright/Chromium via DEVWISP_PLAYWRIGHT_MODULE and DEVWISP_CHROMIUM.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const assets = new Map()
if (process.env.DEVWISP_USAGE_BUILD_DIR) {
  async function readAssets(folder, prefix = '') {
    for (const item of await readdir(folder, { withFileTypes: true })) {
      const file = join(folder, item.name), path = prefix + '/' + item.name
      if (item.isDirectory()) await readAssets(file, path)
      else assets.set(path, await readFile(file))
    }
  }
  await readAssets(resolve(process.env.DEVWISP_USAGE_BUILD_DIR))
} else {
  const bundle = await build({ root: repo, logLevel: 'error', build: { write: false } })
  const output = Array.isArray(bundle) ? bundle.flatMap(item => item.output) : bundle.output
  for (const item of output) assets.set('/' + item.fileName, item.type === 'chunk' ? item.code : item.source)
}

const usage = (() => {
  const counters = (inputTokens, outputTokens, cacheReadTokens = 0, cacheWriteTokens = 0, reasoningTokens = 0) => ({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens, totalTokens: inputTokens == null || outputTokens == null ? null : inputTokens + outputTokens })
  return {
    enabledAt: Date.parse('2026-12-01T08:00:00Z'), offset: 0, limit: 50,
    totals: { ...counters(1856420, 456830, 982140, 124650, 218400), turns: 55, reportedTurns: 51, missingTurns: 3, partialTurns: 1, activeTurns: 1 },
    engines: [ { ...counters(1237400, 310500), engine: 'codex', turns: 32 }, { ...counters(414800, 98150), engine: 'claude-code', turns: 16 }, { ...counters(204220, 48180), engine: 'deepseek-harness', turns: 7 } ],
    models: [ { ...counters(1237400, 310500), model: 'gpt-5.4', turns: 32 }, { ...counters(414800, 98150), model: 'claude-opus-4-6', turns: 16 }, { ...counters(204220, 48180), model: 'deepseek-v3.2', turns: 7 } ],
    modelOptions: ['gpt-5.4', 'claude-opus-4-6', 'deepseek-v3.2'],
    daily: [240000, 380000, 192000, null, 348000, 542000, 611250].map((n, i) => ({ ...counters(n, n == null ? null : Math.round(n * .24)), day: `2026-12-${String(i + 5).padStart(2, '0')}`, turns: 8 })),
    turns: Array.from({ length: 55 }, (_, i) => ({ ...counters(i === 1 ? null : 12540 + i * 1023, i === 1 ? null : 2840 + i * 54, i % 3 ? 0 : 6200, null, i % 2 ? null : 1240), engine: ['codex', 'claude-code', 'deepseek-harness'][i % 3], threadId: `qa-thread-${i}`, turnId: `turn-${i}`, model: ['gpt-5.4', 'claude-opus-4-6', 'deepseek-v3.2'][i % 3], models: null, startedAt: Date.parse('2026-12-11T17:36:00Z') - i * 600000, finishedAt: i === 0 ? null : Date.now(), status: ['inProgress', 'completed', 'failed', 'stopped', 'completed'][i % 5], samples: 1, partial: i === 4 ? 1 : 0 }))
  }
})()

const mime = { '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.html': 'text/html' }
const errors = [], checks = [], requests = [], providerRequests = []
let usageMode = 'data', releaseUsage, newAPICache = false
const screenshotDir = process.env.DEVWISP_USAGE_SCREENSHOT_DIR
if (screenshotDir) await mkdir(screenshotDir, { recursive: true })
let browser, page
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--enable-automation'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, timezoneId: 'UTC' })
  page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error' && message.text().includes('页面恢复边界')) errors.push(message.text()) })
  await page.addInitScript(() => {
    if (sessionStorage.getItem('qa:seeded')) return
    sessionStorage.setItem('qa:seeded', 'yes')
    localStorage.setItem('devwisp-token', 'qa-settings-token')
    localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    localStorage.setItem('devwisp.settings-active-section.v1', 'theme')
    localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme: 'dark' }))
    localStorage.setItem('devwisp.cpa-usage-settings', JSON.stringify({ source: 'cpamp', baseUrl: 'http://usage-provider.localhost', managementKey: 'qa', codexProxyBaseUrl: 'http://proxy.localhost', codexProxyApiKey: 'qa', newAPIBaseUrl: 'http://newapi.localhost', newAPIAccessToken: 'qa', newAPIUserId: '' }))
    sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0], selectedPaneIndex: 0,
      threadIdsByPane: { 0: 'settings-thread' }, enginesByPane: { 0: 'codex' }, panes: [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0' }))
  })
  await page.routeWebSocket('**', socket => socket.onMessage(raw => {
    const { type } = JSON.parse(String(raw))
    if (type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    if (type === 'terminal.connect') socket.send(JSON.stringify({ type: 'ready', cwd: '/qa', shell: 'qa-shell' }))
  }))
  await page.route('http://usage-provider.localhost/**', async route => {
    const body = route.request().postDataJSON()
    providerRequests.push(body)
    return route.fulfill({ json: body.include?.filter_options ? { filter_options: { api_key_hashes: ['qa-key-hash-123'] } } : {
      generated_at_ms: Date.now(), summary: { total_calls: 55, success_calls: 53, failure_calls: 2, input_tokens: 1856420, output_tokens: 456830, total_tokens: 2313250, cached_tokens: 982140, reasoning_tokens: 218400, total_cost: 4.72, cache_hit_rate: .529, success_rate: .96 },
      timeline: usage.daily.map((day, i) => ({ bucket_ms: Date.now() - (6-i)*3600000, label: String(i), calls: 8, total_tokens: day.totalTokens, input_tokens: day.inputTokens, output_tokens: day.outputTokens })),
      model_stats: usage.models.map(row => ({ model: row.model, calls: row.turns, total_tokens: row.totalTokens, cost: 1.57 })),
      account_stats: [{ id: 'qa-account', auth_label_snapshot: 'Development account', auth_provider_snapshot: 'OpenAI', calls: 55, total_tokens: 2313250 }],
    } })
  })
  await page.route('http://usage-stats.localhost/**', async route => {
    const request = route.request(), path = decodeURIComponent(new URL(request.url()).pathname)
    if (path.startsWith('/api/')) {
      let json = {}
      const thread = { id: 'settings-thread', engine: 'codex', name: 'Settings QA', cwd: '/qa', status: { type: 'idle' }, turns: [] }
      if (path.endsWith('/workbench/context')) json = { ownerId: 'settings-owner', machineId: 'qa-machine', connectionId: 'qa-connection', workspace: '/qa', label: 'QA' }
      else if (path.endsWith('/workbench/target')) {
        const body = request.postDataJSON()
        json = { connectionId: 'qa-connection', machineId: 'qa-machine', workspaceId: 'qa-workspace', cwd: body.cwd,
          targetVersion: body.threadId + ':' + body.windowId, threadId: body.threadId, windowId: body.windowId }
      }
      else if (path.endsWith('/threads')) json = [thread]
      else if (path.endsWith('/threads/settings-thread')) json = thread
      else if (path.endsWith('/models')) json = []
      else if (path.endsWith('/codex/status')) json = { available: true, connected: true, ready: true, workspace: '/qa' }
      else if (path.endsWith('/antigravity/status')) json = { installed: true, available: true, authenticated: false, models: [] }
      else if (path.endsWith('/claude/status') || path.endsWith('/deepseek/status')) json = { available: false }
      else if (path.endsWith('/pins')) json = { thread_ids: [] }
      else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
      else if (path.endsWith('/permissions') || path.endsWith('/questions')) json = { requests: [] }
      else if (path.endsWith('/translated-inputs')) json = { messages: [] }
      else if (path.endsWith('/translation/config')) json = { providers: {} }
      else if (path.includes('/queue/')) json = { queue: [] }
      else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [], total: 0, hasMore: false }
      else if (path.endsWith('/usage/local')) {
        const query = Object.fromEntries(new URL(request.url()).searchParams)
        requests.push(query)
        const mode = query.model === 'claude-opus-4-6' ? usageMode : 'data'
        if (mode === 'loading') await new Promise(resolve => { releaseUsage = resolve })
        if (mode === 'error') return route.fulfill({ status: 500, json: { detail: 'Usage unavailable for QA' } })
        const offset = Number(query.offset || 0)
        json = mode === 'empty' ? { ...usage, totals: { ...usage.totals, turns: 0, totalTokens: 0, missingTurns: 0, partialTurns: 0, activeTurns: 0 }, daily: [], turns: [], engines: [], models: [] }
          : { ...usage, offset, turns: usage.turns.slice(offset, offset + 50) }
      }
      else if (path.endsWith('/usage/codex-proxy/summary')) json = { total_request_count: 55, total_accounts: 3, active_accounts: 2 }
      else if (path.endsWith('/usage/codex-proxy/history')) json = { data_points: [{ timestamp: new Date(Math.floor(Date.now() / 3600000) * 3600000).toISOString(), input_tokens: 10000, output_tokens: 3000, cached_tokens: 5000, image_input_tokens: 100, image_output_tokens: 200, image_request_count: 1, image_request_failed_count: 0, estimated_cost_usd: .25, request_count: 12 }] }
      else if (path.endsWith('/usage/codex-proxy/client-keys')) json = { keys: [{ id: 'qa-client-key', name: 'Development key', used_tokens: 56000, used_cost_usd: 1.2, request_count: 12, last_used_at: new Date().toISOString() }] }
      else if (path.endsWith('/usage/new-api')) json = { quota_per_unit: 500000, rows: [{ created_at: Math.floor(Date.now() / 3600000) * 3600, model_name: 'gpt-5.4', count: 12, token_used: 12000, quota: 500000, ...(newAPICache ? { cache_read_tokens: 500, cache_creation_tokens: 100 } : {}) }] }
      return route.fulfill({ json })
    }
    const file = path === '/' || path === '/usage-stats' ? '/index.html' : path
    const body = assets.get(file) ?? await readFile(join(repo, 'public', file)).catch(() => null)
    return route.fulfill(body === null ? { status: 404, body: 'Not found' } : { body, contentType: mime[extname(file)] || 'application/octet-stream' })
  })
  await page.goto('http://usage-stats.localhost/usage-stats')


  const ready = async () => {
    await page.locator('.usage-stats__overview').waitFor()
    await page.waitForFunction(() => document.querySelector('.usage-stats__actions button')?.disabled === false)
  }
  const perform = async (action, path = '/usage/local?') => {
    await Promise.all([page.waitForResponse(response => response.url().includes(path)), action()])
    await ready()
  }
  const screenshot = async name => {
    if (!screenshotDir) return
    await page.evaluate(async () => { await document.fonts.ready })
    await page.screenshot({ path: join(screenshotDir, name + '.png') })
  }
  const content = page.locator('.usage-stats__content')
  const checkLayout = async name => {
    const result = await page.evaluate(() => {
      const main = document.querySelector('.usage-stats'), content = document.querySelector('.usage-stats__content')
      const outside = [...main.querySelectorAll('article, .usage-stats__toolbar, .usage-stats__range, .usage-section, .translation-select')].filter(el => {
        const rect = el.getBoundingClientRect(), parent = main.getBoundingClientRect()
        return rect.left < parent.left - 1 || rect.right > parent.right + 1
      }).map(el => el.className)
      return { width: innerWidth, pageWidth: document.documentElement.scrollWidth, contentWidth: content.scrollWidth, viewportWidth: content.clientWidth, mainHeight: main.clientHeight, contentHeight: content.clientHeight, outside }
    })
    assert(result.pageWidth <= result.width + 1 && result.contentWidth <= result.viewportWidth + 1, name + ': only tables scroll horizontally')
    assert.equal(result.outside.length, 0, name + ': controls and panels fit')
    assert(result.mainHeight > 250 && result.contentHeight > 150, name + ': full-height scroll viewport')
  }
  await ready()
  assert.equal(await page.getByRole('article', { name: '已记录 Token', exact: true }).locator('strong').textContent(), '2,313,250')
  assert.equal(await page.getByRole('region', { name: '轮次明细', exact: true }).locator('tbody tr').count(), 50)
  await screenshot('dark-desktop')
  await checkLayout('Desktop')

  // Gaps remain missing in the graph and tooltip; keyboard users can inspect them.
  assert.equal((await page.locator('.usage-trend__line').getAttribute('d')).match(/M/g).length, 2)
  await page.locator('.usage-trend__target').first().focus()
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight')
  assert((await page.getByRole('tooltip').innerText()).includes('—'))
  await page.keyboard.press('End')
  assert((await page.getByRole('tooltip').innerText()).includes('757,950'))
  await page.getByRole('button', { name: '刷新统计', exact: true }).focus()
  assert.equal(await page.getByRole('tooltip').count(), 0)
  await content.evaluate(el => { el.scrollTop = 0 })
  checks.push('keyboard chart inspection and missing-value gaps')

  await perform(() => page.getByRole('button', { name: '近 7 天', exact: true }).click())
  assert(Number(requests.at(-1).since) < Math.max(...requests.slice(0, -1).map(query => Number(query.since))), 'week preset expands the requested period')
  await page.getByRole('button', { name: '引擎 全部', exact: true }).click()
  await perform(() => page.getByRole('option', { name: 'Claude Code', exact: true }).click())
  assert.equal(requests.at(-1).engine, 'claude-code')
  await page.getByRole('button', { name: '模型 全部', exact: true }).click()
  await perform(() => page.getByRole('option', { name: 'claude-opus-4-6', exact: true }).click())
  assert.equal(requests.at(-1).model, 'claude-opus-4-6')
  const beforeRefresh = requests.length
  await perform(() => page.getByRole('button', { name: '刷新统计', exact: true }).click())
  assert(requests.length > beforeRefresh)
  await perform(() => page.getByRole('button', { name: '下一页', exact: true }).click())
  assert.equal(requests.at(-1).offset, '50')
  assert.equal(await page.getByRole('region', { name: '轮次明细', exact: true }).locator('tbody tr').count(), 5)
  assert(await page.getByRole('button', { name: '下一页', exact: true }).isDisabled())
  await perform(() => page.getByRole('button', { name: '上一页', exact: true }).click())
  assert.equal(requests.at(-1).offset, '0')
  await page.evaluate(() => { window.DevWispOpenThread = id => { window.qaOpenedThread = id } })
  await page.locator('.usage-stats__thread').first().click()
  assert.equal(await page.evaluate(() => window.qaOpenedThread), 'qa-thread-0')
  await content.evaluate(el => { el.scrollTop = 650 })
  await screenshot('local-details')
  checks.push('range, engine, model, refresh, pagination and thread links')

  usageMode = 'loading'
  await page.getByRole('button', { name: '刷新统计', exact: true }).click()
  await page.locator('.usage-stats').getByText('正在读取统计…', { exact: true }).waitFor()
  usageMode = 'data'; releaseUsage(); await ready()
  usageMode = 'error'
  await page.getByRole('button', { name: '刷新统计', exact: true }).click()
  await page.getByRole('alert').waitFor()
  usageMode = 'data'
  await perform(() => page.getByRole('button', { name: '重试', exact: true }).click())
  usageMode = 'empty'
  await page.getByRole('button', { name: '刷新统计', exact: true }).click()
  await page.getByRole('heading', { name: '暂无用量记录', exact: true }).waitFor()
  assert.equal(await page.locator('.usage-stats__overview').count(), 0)
  usageMode = 'data'
  await perform(() => page.getByRole('button', { name: '刷新统计', exact: true }).click())
  checks.push('loading, error, retry and empty states')

  // Keep all seven visual themes and the user's typography preferences functional.
  const applyPreferences = async (theme, fontSizeAdjustment = 0, language = 'zh-CN', extra = {}) => {
    await page.evaluate(({ theme, fontSizeAdjustment, language, extra }) => {
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme, fontSizeAdjustment, ...extra }))
      localStorage.setItem('devwisp-ui-language', language)
    }, { theme, fontSizeAdjustment, language, extra })
    await page.reload(); await ready()
  }
  const fontSizes = () => page.evaluate(() => Object.fromEntries(['h1', '.usage-stats__nav button', '.usage-metric__value', '.usage-metric__hint', '.usage-stats__table th'].map(selector => [selector, parseFloat(getComputedStyle(document.querySelector(selector)).fontSize)])))
  await applyPreferences('dark')
  const normalFonts = await fontSizes()
  await applyPreferences('dark', 4)
  const largerFonts = await fontSizes()
  for (const key of Object.keys(normalFonts)) assert.equal(largerFonts[key] - normalFonts[key], 4, key + ' follows global font size')
  for (const theme of ['dark', 'light', 'warm', 'retro', 'pixel', 'chinese-retro', 'custom']) {
    await applyPreferences(theme)
    await checkLayout(theme)
    const colors = await page.evaluate(() => ({
      text: getComputedStyle(document.querySelector('.usage-metric__value')).color,
      hint: getComputedStyle(document.querySelector('.usage-metric__hint')).color,
      background: getComputedStyle(document.querySelector('.usage-stats__overview')).backgroundColor,
      icon: getComputedStyle(document.querySelector('.usage-stats__page-icon')).color,
    }))
    assert.notEqual(colors.text, colors.hint, theme + ': secondary copy has its own foreground')
    assert.notEqual(colors.text, colors.background, theme + ': values remain visible')
    await screenshot(theme + '-desktop')
  }
  await applyPreferences('custom', 0, 'en', { customBackgroundColor: '#f2f4f7', customModuleColor: '#ffffff', customTextColor: '#263744', customModuleTransparency: 0 })
  await checkLayout('Light custom theme')
  await screenshot('custom-light-desktop')
  checks.push('seven themes, light custom theme and global font size')

  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 900 })
    await applyPreferences('light', 6, 'en')
    await checkLayout('English maximum font at ' + width)
    const wrappedNumbers = await page.locator('.usage-stats__metrics .usage-metric__value').evaluateAll(elements => elements.filter(el => el.getBoundingClientRect().height > parseFloat(getComputedStyle(el).lineHeight) + 1).map(el => el.textContent))
    assert.deepEqual(wrappedNumbers, [], 'complete Token values stay on one line at ' + width)
    const copy = await page.locator('.usage-stats').innerText()
    assert(!/[\u4e00-\u9fff]/u.test(copy), 'untranslated usage copy: ' + copy.split('\n').filter(line => /[\u4e00-\u9fff]/u.test(line)).join(' | '))
    await page.getByRole('button', { name: 'Engine All', exact: true }).click()
    await perform(() => page.getByRole('option', { name: 'DeepSeek Harness', exact: true }).click())
    await content.evaluate(el => { el.scrollTop = 0 })
    await screenshot('light-english-large-' + width)
    const table = page.getByRole('region', { name: 'Turn details', exact: true })
    await table.scrollIntoViewIfNeeded()
    assert(await table.evaluate(el => el.scrollWidth > el.clientWidth), 'detailed table scrolls without overflowing the page')
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await applyPreferences('dark')
  await screenshot('dark-mobile')
  checks.push('320/390/768px, English, maximum font and horizontal tables')

  await page.setViewportSize({ width: 1440, height: 900 })
  await perform(() => page.getByRole('button', { name: '平台用量', exact: true }).click(), '/monitoring/analytics')
  await screenshot('platform-cpamp')
  await page.getByRole('button', { name: '调用方密钥 全部调用方密钥', exact: true }).click()
  await perform(() => page.getByRole('option', { name: '密钥 · qa-key-h', exact: true }).click(), '/monitoring/analytics')
  assert(providerRequests.some(body => body.filters?.api_key_hashes?.[0] === 'qa-key-hash-123'))
  await perform(() => page.getByRole('button', { name: 'Codex Proxy', exact: true }).click(), '/usage/codex-proxy/history')
  await page.getByRole('region', { name: '各 Client Key 累计用量', exact: true }).waitFor()
  assert((await page.getByRole('article', { name: '估算金额', exact: true }).innerText()).includes('估算值'))
  await screenshot('platform-proxy')
  await perform(() => page.getByRole('button', { name: 'New API', exact: true }).click(), '/usage/new-api')
  assert.equal(await page.getByRole('article', { name: '缓存', exact: true }).locator('strong').innerText(), '—')
  newAPICache = true
  await perform(() => page.getByRole('button', { name: '刷新统计', exact: true }).click(), '/usage/new-api')
  assert.equal(await page.getByRole('article', { name: '缓存', exact: true }).locator('strong').innerText(), '600')
  await screenshot('platform-newapi')
  await page.setViewportSize({ width: 390, height: 844 })
  await checkLayout('Platform mobile')
  await screenshot('platform-mobile')
  await page.evaluate(() => localStorage.removeItem('devwisp.cpa-usage-settings'))
  await page.reload(); await ready()
  await page.getByRole('button', { name: '平台用量', exact: true }).click()
  await page.getByRole('heading', { name: '先连接 Manager Server', exact: true }).waitFor()
  assert(await page.getByRole('button', { name: '刷新统计', exact: true }).isDisabled())
  await page.getByRole('button', { name: '前往设置', exact: true }).click()
  await page.locator('.theme-settings-panel--navigation').waitFor()
  checks.push('CPAMP key filter, Proxy estimates/keys, New API missing-cache semantics, connection prompt')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: checks }, null, 2))
} catch (error) {
  if (screenshotDir && page) await page.screenshot({ path: join(screenshotDir, 'failure.png') }).catch(() => {})
  throw error
} finally { releaseUsage?.(); await browser?.close() }
