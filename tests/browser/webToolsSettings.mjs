import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceRoot = resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo)
const qa = await mkdtemp(join(tmpdir(), 'devwisp-web-tools-settings-'))
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const errors = []

let browser, server

// Mock server state mirrors web_tools_settings.py.
let serverState = { provider: 'none', endpoint: '', allowPrivateNetwork: false, apiKey: '' }
let capsFail = false
let settingsFail = false
let saveFail = false
let testSourceCount = 3
// Controlled gate for the settings GET: when set, the next `holdGetsLeft`
// settings requests are held until the provided resolver is called (used to
// prove late old responses cannot overwrite a newer instance).
let holdSettings = false
let holdGetsLeft = 0
let releaseSettings = null
// Token-scoped config override: when a request's bearer token matches a key,
// GET returns that snapshot instead of serverState. Used to prove a token
// change on the same mounted card loads an entirely new view.
const tokenOverrides = {}
// Token-scoped failure controls: schema token → HTTP status (or 0 for success).
// These let a NEW token's config/capabilities fetch fail independently of the
// old token's, so tests can prove old data is not shown after a failed refresh.
const settingsFailByToken = {}
const capsFailByToken = {}
// Token-scoped capabilities matrix so old vs new results are distinguishable.
const capsByToken = {}
// Gates for in-flight PUT / test / capabilities responses (token-change scenarios).
let holdPut = false
let releasePut = null
let holdTest = false
let releaseTest = null
let holdCaps = false
let releaseCaps = null

const bearerToken = (request) => {
  const auth = request.headers()['authorization'] || ''
  return auth.replace(/^Bearer\s+/i, '').trim()
}

const publicSettings = (token) => {
  if (token && tokenOverrides[token]) return { ...tokenOverrides[token] }
  return {
    provider: serverState.provider,
    endpoint: serverState.endpoint,
    allowPrivateNetwork: serverState.allowPrivateNetwork,
    hasApiKey: Boolean(serverState.apiKey),
    configured: serverState.provider !== 'none' && Boolean(serverState.endpoint)
      && (!['tavily', 'deepseek'].includes(serverState.provider) || Boolean(serverState.apiKey)),
  }
}

const defaultCaps = {
  engines: { codex: { search: false, fetch: false }, 'claude-code': { search: true, fetch: true },
    'deepseek-harness': { search: true, fetch: true }, antigravity: { search: false, fetch: false } },
  group: { search: false, fetch: false },
}

const resetMock = () => {
  serverState = { provider: 'none', endpoint: '', allowPrivateNetwork: false, apiKey: '' }
  capsFail = false
  settingsFail = false
  saveFail = false
  testSourceCount = 3
  holdSettings = false
  holdGetsLeft = 0
  releaseSettings = null
  Object.keys(tokenOverrides).forEach((k) => delete tokenOverrides[k])
  Object.keys(settingsFailByToken).forEach((k) => delete settingsFailByToken[k])
  Object.keys(capsFailByToken).forEach((k) => delete capsFailByToken[k])
  Object.keys(capsByToken).forEach((k) => delete capsByToken[k])
  holdPut = false
  releasePut = null
  holdTest = false
  releaseTest = null
  holdCaps = false
  releaseCaps = null
}

const putBodies = []

try {
  await cp(join(sourceRoot, 'src'), join(qa, 'src'), { recursive: true })
  await cp(join(sourceRoot, 'public'), join(qa, 'public'), { recursive: true })
  await cp(new URL('./webToolsSettings.fixture.tsx', import.meta.url), join(qa, 'app.tsx'))
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })

  async function installMockApi(page) {
    await page.route('**/api/**', async (route) => {
      const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname)
      let json = {}
      if (path.endsWith('/web-tools/capabilities')) {
        const token = bearerToken(request)
        if (capsFail) return route.fulfill({ status: 500, json: { detail: 'Temporarily unavailable' } })
        if (capsFailByToken[token]) return route.fulfill({ status: capsFailByToken[token], json: { detail: 'Temporarily unavailable' } })
        if (holdCaps) {
          holdCaps = false
          await new Promise((resolve) => { releaseCaps = resolve })
        }
        json = capsByToken[token] || defaultCaps
      } else if (path.endsWith('/web-tools/settings')) {
        const token = bearerToken(request)
        if (request.method() === 'GET') {
          if (settingsFail) return route.fulfill({ status: 401, json: { detail: 'Unauthorized' } })
          if (settingsFailByToken[token]) return route.fulfill({ status: settingsFailByToken[token], json: { detail: settingsFailByToken[token] === 401 ? 'Unauthorized' : 'Service unavailable' } })
          if (holdSettings && holdGetsLeft > 0) {
            holdGetsLeft--
            await new Promise((resolve) => { releaseSettings = resolve })
          }
          json = publicSettings(token)
        } else {
          if (holdPut) {
            holdPut = false
            await new Promise((resolve) => { releasePut = resolve })
          }
          putBodies.push({ ...request.postDataJSON(), token })
          if (saveFail) return route.fulfill({ status: 400, json: { detail: '保存网页工具配置失败，请检查服务地址。' } })
          const fields = putBodies.at(-1)
          const candidate = { ...serverState }
          for (const key of ['provider', 'endpoint', 'allowPrivateNetwork']) {
            if (key in fields) candidate[key] = fields[key]
          }
          if ('apiKey' in fields) {
            const value = fields.apiKey
            candidate.apiKey = (value === null || value === '') ? '' : String(value)
          } else {
            // A key must never silently follow a change to its destination.
            if (candidate.provider !== serverState.provider || candidate.endpoint !== serverState.endpoint) candidate.apiKey = ''
          }
          if (candidate.provider !== 'none' && !candidate.endpoint) {
            return route.fulfill({ status: 400, json: { detail: '请填写搜索服务地址。' } })
          }
          serverState = candidate
          json = publicSettings(token)
        }
      } else if (path.endsWith('/web-tools/test')) {
        if (holdTest) {
          holdTest = false
          await new Promise((resolve) => { releaseTest = resolve })
        }
        json = { ok: true, sourceCount: testSourceCount }
      } else if (path.endsWith('/workspace/tree')) json = { cwd: '/qa', path: '', entries: [] }
      else if (path.endsWith('/workspace/file')) json = { path: url.searchParams.get('path'), content: '', size: 0, revision: 'qa-1' }
      else if (path.endsWith('/workspace/search')) json = { files: [], fileCount: 0, matchCount: 0, truncated: false }
      else if (path.endsWith('/threads') || path.endsWith('/models')) json = []
      else if (path.endsWith('/claude/status')) json = { available: true }
      else if (path.endsWith('/deepseek/status')) json = { available: true, models: [] }
      else if (path.endsWith('/antigravity/status')) json = { installed: true, available: false, authenticated: null, models: [], error: null }
      else if (path.endsWith('/codex/status')) json = { available: true, connected: true, workspace: '/qa' }
      else if (path.endsWith('/pins')) json = { thread_ids: [] }
      else if (path.endsWith('/mcp/approvals')) json = { approvals: [] }
      else if (path.endsWith('/translation/config')) json = { providers: {} }
      else if (path.endsWith('/usage/local')) json = { totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] }
      return route.fulfill({ json })
    })
  }

  async function open(width) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 701 })
    page.setDefaultTimeout(12000)
    page.on('pageerror', (error) => { errors.push(error.message); console.log('Browser error:', error.message, error.stack) })
    await page.addInitScript(() => {
      window.qaTasks = []
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    })
    await page.routeWebSocket('**', (socket) => socket.onMessage((raw) => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
    }))
    await installMockApi(page)
    await page.goto(`${server.resolvedUrls.local[0]}settings`, { timeout: 60000 })
    await page.locator('.theme-settings-panel').waitFor()
    await page.getByRole('button', { name: /共享网页工具/ }).click()
    await page.locator('#settings-section-web-tools .web-tools-card').waitFor()
    return page
  }

  async function openSection(page) {
    await page.getByRole('button', { name: /共享网页工具/ }).click()
    const card = page.locator('#settings-section-web-tools .web-tools-card')
    await card.locator('.web-tools-form').waitFor()
    return card
  }

  // ---- Desktop ----
  const page = await open(1280)
  let card = page.locator('#settings-section-web-tools .web-tools-card')
  await card.locator('.web-tools-form').waitFor()
  const providerTrigger = () => card.locator('.web-tools-form .translation-select__trigger')
  const endpointInput = () => card.locator('label:has-text("服务地址") input')
  const keyInput = () => card.locator('label:has-text("API 密钥") input[type="password"]')
  const privateToggle = () => card.locator('button.theme-notification-toggle--switch')
  const saveButton = () => card.locator('.web-tools-actions button[type="submit"]')
  const testButton = () => card.locator('.web-tools-actions button[type="button"]')

  const selectProvider = async (label) => {
    await providerTrigger().click()
    await card.locator('.translation-select__menu [role="option"]').filter({ hasText: label }).click()
  }
  const messageText = async () => card.locator('.native-config__message').innerText()

  // A1. First load with no saved config: provider none, endpoint disabled, key empty,
  //     capabilities rendered from the server (not hardcoded engine names).
  assert.equal(await card.locator('.native-config__message').count(), 0)
  assert.equal((await providerTrigger().innerText()).includes('不启用搜索'), true)
  assert.equal(await endpointInput().isDisabled(), true)
  assert.equal(await privateToggle().getAttribute('aria-pressed'), 'false')
  assert.equal(await keyInput().getAttribute('placeholder'), '输入所属服务的 API 密钥（可选）')
  const capRows = card.locator('.web-tools-capability')
  await capRows.first().waitFor()
  const capText = await card.locator('.web-tools-capabilities').innerText()
  assert.equal(capText.includes('Claude Code'), true)
  assert.equal(capText.includes('DeepSeek Harness'), true)
  assert.equal(capText.includes('搜索支持'), true)
  assert.equal(capText.includes('搜索不支持'), true)

  await selectProvider('DeepSeek')
  assert.equal(await endpointInput().inputValue(), 'https://api.deepseek.com/v1/tools/search')
  assert.equal(await endpointInput().isDisabled(), true)
  await keyInput().fill('draft-key')
  await selectProvider('Tavily')
  assert.equal(await keyInput().inputValue(), '')
  assert.equal(await endpointInput().inputValue(), '')
  await selectProvider('DeepSeek')
  await keyInput().fill('test-deepseek-key')
  await saveButton().click()
  await card.locator('.native-config__message').waitFor()
  assert.equal(putBodies.at(-1).provider, 'deepseek')
  assert.equal(await keyInput().inputValue(), '')
  await testButton().click()
  await card.locator('.native-config__message').waitFor()
  assert.equal(await messageText(), '测试通过：获取 3 条来源。')

  // A2. Save a new config (searxng + endpoint + private + key).
  await selectProvider('SearXNG')
  await endpointInput().fill('https://search.example.com')
  await privateToggle().click()
  await keyInput().fill('sk-test-1')
  assert.equal(await endpointInput().isDisabled(), false)
  assert.equal(await card.locator('.web-tools-dirty-hint').count(), 1)
  // Test is gated: only saved config is exercised.
  assert.equal(await testButton().isDisabled(), true)

  await saveButton().click()
  await card.locator('.native-config__message').waitFor()
  assert.equal(await messageText(), '共享网页工具配置已保存。')
  assert.equal(putBodies.at(-1).provider, 'searxng')
  assert.equal(putBodies.at(-1).endpoint, 'https://search.example.com')
  assert.equal(putBodies.at(-1).allowPrivateNetwork, true)
  assert.equal(putBodies.at(-1).apiKey, 'sk-test-1')
  // Key input cleared after save; saved-key placeholder + clear action shown.
  assert.equal(await keyInput().inputValue(), '')
  assert.equal(await keyInput().getAttribute('placeholder'), '已保存，留空保持不变')
  assert.equal(await card.locator('.web-tools-key-actions button').innerText(), '清除密钥')
  // Now not dirty => test allowed, and it uses the saved config.
  assert.equal(await testButton().isDisabled(), false)
  await testButton().click()
  await card.locator('.native-config__message').waitFor()
  assert.equal(await messageText(), '测试通过：获取 3 条来源。')

  // A3. Reopen (cold reload) preserves the saved config including the key state.
  await page.reload()
  card = await openSection(page)
  assert.equal((await card.locator('.web-tools-form .translation-select__trigger').innerText()).includes('SearXNG'), true)
  assert.equal(await card.locator('label:has-text("服务地址") input').inputValue(), 'https://search.example.com')
  assert.equal(await card.locator('button.theme-notification-toggle--switch').getAttribute('aria-pressed'), 'true')
  assert.equal(await card.locator('label:has-text("API 密钥") input[type="password"]').getAttribute('placeholder'), '已保存，留空保持不变')

  // B. Key retain: changing only a non-destination setting (allowPrivateNetwork)
  //    keeps the saved key — the PUT body omits apiKey and the server retains it.
  await card.locator('button.theme-notification-toggle--switch').click()
  await saveButton().click()
  await card.locator('.native-config__message').waitFor()
  assert.equal('apiKey' in putBodies.at(-1), false, 'omitted key must be absent from the PUT body')
  assert.equal(putBodies.at(-1).allowPrivateNetwork, false, 'same-destination save sends the toggled private-network value')
  assert.equal(await card.locator('label:has-text("API 密钥") input[type="password"]').getAttribute('placeholder'), '已保存，留空保持不变', 'saved key is retained on a same-destination save')
  // Save leaves the input empty and storage holds no test key.
  assert.equal(await card.locator('label:has-text("API 密钥") input[type="password"]').inputValue(), '')
  const storage = await page.evaluate(() => Object.keys(localStorage))
  assert.equal(storage.some((k) => k.toLowerCase().includes('key') && localStorage.getItem(k).includes('sk-test')), false, 'no test key persisted to local storage')

  // C. Key replace: a typed key replaces the stored one.
  await card.locator('label:has-text("API 密钥") input[type="password"]').fill('sk-test-2')
  await saveButton().click()
  await card.locator('.native-config__message').waitFor()
  assert.equal(putBodies.at(-1).apiKey, 'sk-test-2')
  assert.equal(await card.locator('label:has-text("API 密钥") input[type="password"]').getAttribute('placeholder'), '已保存，留空保持不变')

  // D. Key clear: the explicit clear action sends apiKey null.
  await card.locator('.web-tools-key-actions button').click()
  assert.equal(await card.locator('.web-tools-key-hint').innerText(), '保存时将清除已保存的密钥。')
  await saveButton().click()
  await card.locator('.native-config__message').waitFor()
  assert.equal(putBodies.at(-1).apiKey, null, 'clear action must send apiKey null')
  assert.equal(await card.locator('label:has-text("API 密钥") input[type="password"]').getAttribute('placeholder'), '输入所属服务的 API 密钥（可选）')

  // E. Destination-change warning when the key is saved but being moved.
  await card.locator('label:has-text("API 密钥") input[type="password"]').fill('sk-test-3')
  await saveButton().click()
  await card.locator('.native-config__message').waitFor()
  await card.locator('label:has-text("服务地址") input').fill('https://search3.example.com')
  assert.equal(await card.locator('.web-tools-key-hint--warn').innerText(), '更改供应商或服务地址会清除已保存的密钥。')
  // Saving a key with a moved destination sends no key and the server clears it.
  await saveButton().click()
  await card.locator('.native-config__message').waitFor()
  assert.equal('apiKey' in putBodies.at(-1), false)
  assert.equal(await card.locator('label:has-text("API 密钥") input[type="password"]').getAttribute('placeholder'), '输入所属服务的 API 密钥（可选）')

  // F. Failure preserves edits: a rejected save keeps the in-progress values.
  saveFail = true
  await card.locator('label:has-text("服务地址") input').fill('https://keep.example.com')
  await saveButton().click()
  await card.locator('.native-config__message--error').waitFor()
  assert.equal((await messageText()).includes('保存网页工具配置失败'), true)
  assert.equal(await card.locator('label:has-text("服务地址") input').inputValue(), 'https://keep.example.com')
  saveFail = false
  await saveButton().click()
  await card.locator('.native-config__message').waitFor()
  assert.equal(await messageText(), '共享网页工具配置已保存。')

  // G. Capability fetch failure surfaces a retry that recovers (fail flag cleared
  //    before retry, so the retry itself succeeds).
  capsFail = true
  await page.reload()
  card = await page.locator('#settings-section-web-tools .web-tools-card')
  await card.getByRole('button', { name: /重试读取能力/ }).waitFor()
  capsFail = false
  await card.getByRole('button', { name: /重试读取能力/ }).click()
  await card.locator('.web-tools-capability').first().waitFor()

  // H. Config load failure (auth) shows an error and retry OUTSIDE the form, so the
  //    page has a visible message and a working retry even with no form.
  settingsFail = true
  await page.reload()
  await page.getByRole('button', { name: /共享网页工具/ }).click()
  const card4 = page.locator('#settings-section-web-tools .web-tools-card')
  await card4.locator('.web-tools-load-error').waitFor()
  assert.equal(await card4.locator('.native-config__message--error').innerText(), 'Unauthorized')
  assert.equal(await card4.locator('.web-tools-form').count(), 0, 'no form when config load failed')
  assert.equal(await card4.getByRole('button', { name: /重试读取配置/ }).count(), 1, 'retry button present outside the form')
  settingsFail = false
  await card4.getByRole('button', { name: /重试读取配置/ }).click()
  await card4.locator('.web-tools-form').waitFor()
  assert.equal(await card4.locator('.web-tools-load-error').count(), 0)

  // I. Out-of-order/unmount: leave the section while the settings fetch is
  //     pending, then re-enter. The held (old) response must not overwrite the
  //     new instance's loaded state, and nothing crashes.
  holdSettings = true
  holdGetsLeft = 1
  await page.reload()
  await page.getByRole('button', { name: /共享网页工具/ }).click()
  await page.getByRole('button', { name: /主题/ }).click() // unmount mid-load
  await page.locator('#settings-section-theme').waitFor()
  // Release the gate only now, AFTER re-entering; the late response targets the
  // old request and must be ignored by the new instance.
  await page.getByRole('button', { name: /共享网页工具/ }).click()
  const cardI = page.locator('#settings-section-web-tools .web-tools-card')
  await cardI.locator('.web-tools-form').waitFor({ timeout: 10000 })
  releaseSettings?.()
  await page.waitForTimeout(200)
  // New instance still intact, no stale overwrite / no crash.
  assert.equal(await cardI.locator('.web-tools-form').count(), 1)
  holdSettings = false
  holdGetsLeft = 0
  assert.deepEqual(errors, [])

  console.log('web tools settings desktop flow passed (load/save/reopen/key retain/replace/clear/destination-change/failure/retry/auth/out-of-order)')
  await page.close()

  // ---- Token change on the SAME mounted card ----
  // The card must reset in-flight save/test and draft-key state when the token
  // prop changes, so a stale (held) response that resolves late never leaves the
  // save button disabled or an old key in the input.
  async function openDirectCard() {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    page.setDefaultTimeout(12000)
    page.on('pageerror', (error) => { errors.push(error.message); console.log('Browser error:', error.message, error.stack) })
    await page.addInitScript(() => {
      window.qaTasks = []
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
    })
    await installMockApi(page)
    await page.goto(`${server.resolvedUrls.local[0]}?mode=card`, { timeout: 60000 })
    const card = page.locator('.direct-card .web-tools-card')
    await card.locator('.web-tools-form').waitFor()
    return { page, card }
  }

  // J. Pending save + token change: hold a PUT under the old token, switch the
  //     token (new GET), then release the old PUT. The stale success must not
  //     write into the new view; the button must be usable and the old key gone.
  resetMock()
  tokenOverrides['qa-new'] = {
    provider: 'searxng', endpoint: 'https://new.example.com', allowPrivateNetwork: false,
    hasApiKey: true, configured: true,
  }
  {
    const { page: pageJ, card: cardJ } = await openDirectCard()
    const providerTriggerJ = () => cardJ.locator('.web-tools-form .translation-select__trigger')
    const endpointInputJ = () => cardJ.locator('label:has-text("服务地址") input')
    const keyInputJ = () => cardJ.locator('label:has-text("API 密钥") input[type="password"]')
    const saveButtonJ = () => cardJ.locator('.web-tools-actions button[type="submit"]')
    const selectProviderJ = async (label) => {
      await providerTriggerJ().click()
      await cardJ.locator('.translation-select__menu [role="option"]').filter({ hasText: label }).click()
    }
    // Old-token config, start a save and hold its PUT.
    await selectProviderJ('SearXNG')
    await endpointInputJ().fill('https://old.example.com')
    await keyInputJ().fill('sk-old-key')
    holdPut = true
    await saveButtonJ().click()
    // Switch token: a fresh GET for qa-new runs and loads the new view.
    await pageJ.evaluate(() => window.qaSetToken('qa-new'))
    await endpointInputJ().waitFor()
    // Wait until the new endpoint is reflected (new GET resolved).
    await pageJ.waitForFunction(() => {
      const input = document.querySelector('.direct-card input[placeholder="https://"]')
      return input && input.value === 'https://new.example.com'
    })
    // Release the old PUT; its success must be ignored by the new view.
    releasePut?.()
    await pageJ.waitForTimeout(200)
    assert.equal(await endpointInputJ().inputValue(), 'https://new.example.com', 'new endpoint preserved after stale PUT resolves')
    assert.equal(await cardJ.locator('.native-config__message').count(), 0, 'no stale save message appears on the new view')
    assert.equal(await saveButtonJ().isDisabled(), false, 'save button is usable again after token change')
    assert.equal(await keyInputJ().inputValue(), '', 'old key draft cleared on token change')
    assert.equal(await keyInputJ().getAttribute('placeholder'), '已保存，留空保持不变', 'new view reflects the new (hasApiKey) config')
    assert.deepEqual(errors, [])
    await pageJ.close()
  }

  // K. Pending test + token change: hold a test response under the old token,
  //     switch token, then release. The stale test result must not surface on
  //     the new view and the test button must be reusable.
  resetMock()
  tokenOverrides['qa-new'] = {
    provider: 'searxng', endpoint: 'https://new.example.com', allowPrivateNetwork: false,
    hasApiKey: true, configured: true,
  }
  {
    const { page: pageK, card: cardK } = await openDirectCard()
    const providerTriggerK = () => cardK.locator('.web-tools-form .translation-select__trigger')
    const endpointInputK = () => cardK.locator('label:has-text("服务地址") input')
    const testButtonK = () => cardK.locator('.web-tools-actions button[type="button"]')
    const selectProviderK = async (label) => {
      await providerTriggerK().click()
      await cardK.locator('.translation-select__menu [role="option"]').filter({ hasText: label }).click()
    }
    // Save a clean config so test is enabled, then hold the test response.
    await selectProviderK('SearXNG')
    await endpointInputK().fill('https://old.example.com')
    await cardK.locator('.web-tools-actions button[type="submit"]').click()
    await cardK.locator('.native-config__message').waitFor()
    holdTest = true
    await testButtonK().click()
    // Switch token → new view loads; release old test response.
    await pageK.evaluate(() => window.qaSetToken('qa-new'))
    await pageK.waitForFunction(() => {
      const input = document.querySelector('.direct-card input[placeholder="https://"]')
      return input && input.value === 'https://new.example.com'
    })
    releaseTest?.()
    await pageK.waitForTimeout(200)
    assert.equal(await endpointInputK().inputValue(), 'https://new.example.com', 'new endpoint preserved after stale test resolves')
    assert.equal(await cardK.locator('.native-config__message').count(), 0, 'no stale test message appears on the new view')
    assert.equal(await testButtonK().isDisabled(), false, 'test button usable again after token change')
    assert.deepEqual(errors, [])
    await pageK.close()
  }

  // L. Stale capability retry after token change: hold a caps retry under the
  //     old token, switch token, then release. The old retry result must not
  //     write into the new view.
  resetMock()
  tokenOverrides['qa-new'] = {
    provider: 'searxng', endpoint: 'https://new.example.com', allowPrivateNetwork: false,
    hasApiKey: true, configured: true,
  }
  {
    capsFail = true
    const { page: pageL, card: cardL } = await openDirectCard()
    await cardL.getByRole('button', { name: /重试读取能力/ }).waitFor()
    capsFail = false
    holdCaps = true
    await cardL.getByRole('button', { name: /重试读取能力/ }).click()
    // Switch token → new effect reloads settings + capabilities for qa-new.
    await pageL.evaluate(() => window.qaSetToken('qa-new'))
    await pageL.waitForFunction(() => {
      const input = document.querySelector('.direct-card input[placeholder="https://"]')
      return input && input.value === 'https://new.example.com'
    })
    releaseCaps?.()
    await cardL.locator('.web-tools-capability').first().waitFor({ timeout: 10000 })
    assert.equal(await cardL.locator('.web-tools-capability').count() > 0, true, 'new view has capabilities loaded')
    assert.equal(await cardL.locator('.native-config__message--error').count(), 0, 'no stale retry error surfaces')
    assert.deepEqual(errors, [])
    await pageL.close()
  }

  // M. Stale save FAILURE after token change: a rejected old PUT must not show
  //     an error on the new view or clobber its state.
  resetMock()
  tokenOverrides['qa-new'] = {
    provider: 'searxng', endpoint: 'https://new.example.com', allowPrivateNetwork: false,
    hasApiKey: true, configured: true,
  }
  {
    const { page: pageM, card: cardM } = await openDirectCard()
    const providerTriggerM = () => cardM.locator('.web-tools-form .translation-select__trigger')
    const endpointInputM = () => cardM.locator('label:has-text("服务地址") input')
    const keyInputM = () => cardM.locator('label:has-text("API 密钥") input[type="password"]')
    const saveButtonM = () => cardM.locator('.web-tools-actions button[type="submit"]')
    const selectProviderM = async (label) => {
      await providerTriggerM().click()
      await cardM.locator('.translation-select__menu [role="option"]').filter({ hasText: label }).click()
    }
    await selectProviderM('SearXNG')
    await endpointInputM().fill('https://old.example.com')
    await keyInputM().fill('sk-old-key')
    holdPut = true
    await saveButtonM().click()
    await pageM.evaluate(() => window.qaSetToken('qa-new'))
    await pageM.waitForFunction(() => {
      const input = document.querySelector('.direct-card input[placeholder="https://"]')
      return input && input.value === 'https://new.example.com'
    })
    // Release the old PUT as a failure.
    saveFail = true
    releasePut?.()
    await pageM.waitForTimeout(200)
    saveFail = false
    assert.equal(await endpointInputM().inputValue(), 'https://new.example.com', 'new endpoint preserved after stale save failure')
    assert.equal(await cardM.locator('.native-config__message--error').count(), 0, 'no stale save error surfaces on the new view')
    assert.equal(await saveButtonM().isDisabled(), false, 'save button usable after stale failure')
    assert.deepEqual(errors, [])
    await pageM.close()
  }

  // N. New config GET 401: switch token, the new config load fails → old config
  //     must NOT be shown or savable; a visible load error + retry appears, and
  //     retry recovers to the new config.
  resetMock()
  serverState = { provider: 'searxng', endpoint: 'https://old.example.com', allowPrivateNetwork: false, apiKey: 'sk-old' }
  tokenOverrides['qa-new'] = {
    provider: 'searxng', endpoint: 'https://new.example.com', allowPrivateNetwork: false,
    hasApiKey: true, configured: true,
  }
  settingsFailByToken['qa-new'] = 401
  {
    const { page: pageN, card: cardN } = await openDirectCard()
    // Old token shows the old config.
    assert.equal(await cardN.locator('label:has-text("服务地址") input').inputValue(), 'https://old.example.com')
    await pageN.evaluate(() => window.qaSetToken('qa-new'))
    await cardN.locator('.web-tools-load-error').waitFor()
    assert.equal(await cardN.locator('.web-tools-form').count(), 0, 'no form when new config load failed')
    assert.equal(await cardN.locator('.web-tools-load-error .native-config__message--error').innerText(), 'Unauthorized')
    assert.equal(await cardN.getByRole('button', { name: /重试读取配置/ }).count(), 1, 'config retry present')
    // Capabilities still load independently even though config failed.
    assert.equal(await cardN.locator('.web-tools-capability').count() > 0, true, 'capabilities unaffected by config failure')
    delete settingsFailByToken['qa-new']
    await cardN.getByRole('button', { name: /重试读取配置/ }).click()
    await cardN.locator('.web-tools-form').waitFor()
    assert.equal(await cardN.locator('label:has-text("服务地址") input').inputValue(), 'https://new.example.com', 'retry loads the new config')
    assert.equal(await cardN.locator('.web-tools-load-error').count(), 0)
    assert.equal(await cardN.locator('.web-tools-actions button[type="submit"]').isDisabled(), false, 'save enabled on the new config')
    assert.deepEqual(errors, [])
    await pageN.close()
  }

  // O. New config GET 500 (ordinary service error): same isolation + retry.
  resetMock()
  serverState = { provider: 'searxng', endpoint: 'https://old.example.com', allowPrivateNetwork: false, apiKey: 'sk-old' }
  tokenOverrides['qa-new'] = {
    provider: 'searxng', endpoint: 'https://new.example.com', allowPrivateNetwork: false,
    hasApiKey: true, configured: true,
  }
  settingsFailByToken['qa-new'] = 500
  {
    const { page: pageO, card: cardO } = await openDirectCard()
    assert.equal(await cardO.locator('label:has-text("服务地址") input').inputValue(), 'https://old.example.com')
    await pageO.evaluate(() => window.qaSetToken('qa-new'))
    await cardO.locator('.web-tools-load-error').waitFor()
    assert.equal(await cardO.locator('.web-tools-form').count(), 0, 'no form when new config 500')
    assert.equal(await cardO.getByRole('button', { name: /重试读取配置/ }).count(), 1)
    delete settingsFailByToken['qa-new']
    await cardO.getByRole('button', { name: /重试读取配置/ }).click()
    await cardO.locator('.web-tools-form').waitFor()
    assert.equal(await cardO.locator('label:has-text("服务地址") input').inputValue(), 'https://new.example.com', '500 retry recovers')
    assert.deepEqual(errors, [])
    await pageO.close()
  }

  // P. New config succeeds but new caps 500: old matrix must not be shown as the
  //     new result; caps error + retry standalone, config stays usable.
  resetMock()
  serverState = { provider: 'searxng', endpoint: 'https://old.example.com', allowPrivateNetwork: false, apiKey: 'sk-old' }
  tokenOverrides['qa-new'] = {
    provider: 'searxng', endpoint: 'https://new.example.com', allowPrivateNetwork: false,
    hasApiKey: true, configured: true,
  }
  capsByToken['qa-new'] = {
    engines: { codex: { search: true, fetch: false }, 'claude-code': { search: false, fetch: true },
      'deepseek-harness': { search: true, fetch: false }, antigravity: { search: false, fetch: true } },
    group: { search: true, fetch: false },
  }
  capsFailByToken['qa-new'] = 500
  {
    const { page: pageP, card: cardP } = await openDirectCard()
    assert.equal(await cardP.locator('label:has-text("服务地址") input').inputValue(), 'https://old.example.com')
    await pageP.evaluate(() => window.qaSetToken('qa-new'))
    await cardP.locator('.web-tools-form').waitFor()
    assert.equal(await cardP.locator('label:has-text("服务地址") input').inputValue(), 'https://new.example.com', 'config still loads when caps fail')
    await cardP.getByRole('button', { name: /重试读取能力/ }).waitFor()
    assert.equal(await cardP.locator('.web-tools-capability').count(), 0, 'old matrix is not shown as the new result')
    assert.equal(await cardP.locator('.web-tools-actions button[type="submit"]').isDisabled(), false, 'config save remains usable')
    delete capsFailByToken['qa-new']
    await cardP.getByRole('button', { name: /重试读取能力/ }).click()
    await cardP.locator('.web-tools-capability').first().waitFor()
    // New matrix is distinguishable: codex now supports search in the retained matrix.
    const codexSupport = await cardP.evaluate(() => {
      const rows = [...document.querySelectorAll('.web-tools-capability')]
      const row = rows.find((r) => r.querySelector('strong')?.textContent.includes('Codex'))
      return row ? row.textContent.includes('搜索支持') : null
    })
    assert.equal(codexSupport, true, 'new capability matrix is distinguishable from old')
    assert.deepEqual(errors, [])
    await pageP.close()
  }

  // Q. Both new reads fail: config AND capabilities each show an independent
  //     error + retry, and each recovers independently.
  resetMock()
  serverState = { provider: 'searxng', endpoint: 'https://old.example.com', allowPrivateNetwork: false, apiKey: 'sk-old' }
  tokenOverrides['qa-new'] = {
    provider: 'searxng', endpoint: 'https://new.example.com', allowPrivateNetwork: false,
    hasApiKey: true, configured: true,
  }
  capsByToken['qa-new'] = {
    engines: { codex: { search: true, fetch: false }, 'claude-code': { search: false, fetch: true },
      'deepseek-harness': { search: true, fetch: false }, antigravity: { search: false, fetch: true } },
    group: { search: true, fetch: false },
  }
  settingsFailByToken['qa-new'] = 401
  capsFailByToken['qa-new'] = 500
  {
    const { page: pageQ, card: cardQ } = await openDirectCard()
    await pageQ.evaluate(() => window.qaSetToken('qa-new'))
    await cardQ.locator('.web-tools-load-error').waitFor()
    await cardQ.getByRole('button', { name: /重试读取能力/ }).waitFor()
    assert.equal(await cardQ.locator('.web-tools-form').count(), 0)
    assert.equal(await cardQ.locator('.web-tools-capability').count(), 0, 'no matrix shown while caps failed')
    // Recover config first; caps stays error.
    delete settingsFailByToken['qa-new']
    await cardQ.getByRole('button', { name: /重试读取配置/ }).click()
    await cardQ.locator('.web-tools-form').waitFor()
    assert.equal(await cardQ.locator('label:has-text("服务地址") input').inputValue(), 'https://new.example.com')
    assert.equal(await cardQ.locator('.web-tools-capability').count(), 0, 'caps still error during config recovery')
    await cardQ.getByRole('button', { name: /重试读取能力/ }).waitFor()
    // Recover caps; both present now.
    delete capsFailByToken['qa-new']
    await cardQ.getByRole('button', { name: /重试读取能力/ }).click()
    await cardQ.locator('.web-tools-capability').first().waitFor()
    assert.equal(await cardQ.locator('.web-tools-capability').count(), Object.keys(capsByToken['qa-new'].engines).length, 'new matrix loaded')
    assert.equal(await cardQ.locator('.web-tools-load-error').count(), 0)
    assert.deepEqual(errors, [])
    await pageQ.close()
  }

  console.log('web tools settings token-change flows passed (pending save/pending test/stale caps/stale failure/config 401/500/caps 500/both-fail independent recovery)')

  // ---- Mobile + keyboard + theme ----
  resetMock()
  const mobile = await open(390)
  const mcard = mobile.locator('#settings-section-web-tools .web-tools-card')
  await mcard.locator('.web-tools-form .translation-select__trigger').click()
  await mcard.locator('.translation-select__menu [role="option"]').filter({ hasText: 'SearXNG' }).click()
  await mcard.locator('label:has-text("服务地址") input').fill('https://mobile.example.com')
  // Keyboard: Enter in an input submits the surrounding form.
  await mcard.locator('label:has-text("服务地址") input').press('Enter')
  await mcard.locator('.native-config__message').waitFor()
  assert.equal(await mcard.locator('.native-config__message').innerText(), '共享网页工具配置已保存。')
  // Theme switch keeps the card functional and its shared classes applied.
  await mobile.evaluate(() => window.qaSetTheme('dark'))
  await mcard.locator('.web-tools-form').waitFor()
  await mobile.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await mcard.locator('.web-tools-form').count(), 1)
  const mobileCardClasses = await mcard.evaluate((el) => el.className)
  assert.equal(mobileCardClasses.includes('theme-settings-card--page'), true, 'shared theme card classes apply on mobile')
  assert.equal(mobileCardClasses.includes('web-tools-card'), true)
  assert.deepEqual(errors, [])
  await mobile.close()

  console.log('web tools settings mobile/keyboard/theme flow passed')
} finally {
  releaseSettings?.()
  releasePut?.()
  releaseTest?.()
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
