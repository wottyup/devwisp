import assert from 'node:assert/strict'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { cp, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { originalImage, startAnnotationApiMock } from './annotationApiMock.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(import.meta.dirname, '../../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-text-send-browser-'))
const errors = [], passed = []
let api, vite, browser
try {
  api = await startAnnotationApiMock({ translation: true })
  const production = process.env.DEVWISP_TEXT_SEND_BUILD_DIR
  if (!production) {
    await cp(join(process.env.DEVWISP_BROWSER_SOURCE_ROOT || repo, 'src'), join(temp, 'src'), { recursive: true })
    await cp(join(repo, 'package.json'), join(temp, 'package.json'))
    await symlink(join(repo, 'node_modules'), join(temp, 'node_modules'), 'dir')
    await writeFile(join(temp, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
    await writeFile(join(temp, 'qa.tsx'), `
      import { createRoot } from 'react-dom/client'
      import App from './src/App'
      import './src/styles.css'
      createRoot(document.getElementById('root')!).render(<App />)
    `)
  }
  vite = await createServer({ root: production || temp, configFile: false, cacheDir: join(temp, 'vite'), plugins: production ? [] : [react()],
    server: { host: '127.0.0.1', port: 0, watch: null, fs: { allow: [temp, repo, await realpath(join(repo, 'node_modules')), ...(production ? [production] : [])] }, proxy: { '/api': api.origin } },
    optimizeDeps: { noDiscovery: true, include: production ? [] : ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base', '@animate-ui/react/primitives/base-ui/drawer'] } })
  await vite.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server'] })
  async function scenario(name, run, { holdHydration = false, holdTarget = false, failTarget = 0, targetFailureStatus = 503 } = {}) {
    if (process.env.DEVWISP_TEXT_SEND_SCENARIO && !name.includes(process.env.DEVWISP_TEXT_SEND_SCENARIO)) return
    api.reset()
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    await context.addInitScript(({ holdHydration }) => {
      localStorage.setItem('devwisp-token', 'text-send-fixture')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.translation-preferences', JSON.stringify({ enabled: false, showTranslated: false, provider: 'microsoft', profileIds: {}, style: 'formal' }))
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0], selectedPaneIndex: 0,
        threadIdsByPane: { 0: 'annotation-alpha' }, enginesByPane: { 0: 'codex' }, panes: [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0' }))
      if (holdHydration) {
        const transaction = IDBDatabase.prototype.transaction
        let released = false
        const pending = []
        IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
          const tx = transaction.call(this, stores, mode, ...args)
          if (released || this.name !== 'devwisp-composer-drafts' || mode !== 'readonly') return tx
          const store = tx.objectStore(stores), get = store.get.bind(store)
          store.get = key => {
            const request = get(key)
            return new Proxy(request, {
              get: (target, property) => Reflect.get(target, property, target),
              set(target, property, value) {
                if (property === 'onsuccess') {
                  target.onsuccess = event => {
                    pending.push(() => value.call(target, event))
                    window.releaseTextImageRead = () => { released = true; pending.splice(0).forEach(read => read()) }
                  }
                  return true
                }
                return Reflect.set(target, property, value, target)
              },
            })
          }
          return new Proxy(tx, {
            get: (target, property) => property === 'objectStore' ? () => store : typeof target[property] === 'function' ? target[property].bind(target) : Reflect.get(target, property, target),
            set: (target, property, value) => Reflect.set(target, property, value, target),
          })
        }
      }
    }, { holdHydration })
    let releaseTarget
    const targetReady = new Promise(resolve => { releaseTarget = resolve })
    const targetReads = []
    if (!holdTarget) releaseTarget()
    await context.route('**/api/v1/workbench/context', route => route.fulfill({ json: {
      ownerId: 'text-send-fixture', machineId: 'fixture-machine', connectionId: 'fixture-connection', workspace: '/qa', label: 'Local text test',
    } }))
    await context.route('**/api/v1/codex/models', route => route.fulfill({ json: [{
      id: 'codex-model', model: 'codex-model', displayName: 'Codex Model', isDefault: true,
      supportedReasoningEfforts: [{ reasoningEffort: 'high' }], inputModalities: ['text', 'image'],
    }] }))
    await context.route('**/api/v1/workbench/target', async route => {
      targetReads.push(route.request().postDataJSON())
      await targetReady
      if (failTarget-- > 0) return route.fulfill({ status: targetFailureStatus, json: { detail: 'Temporary target connection failure' } })
      await route.fulfill({ json: { ...route.request().postDataJSON(), machineId: 'fixture-machine', connectionId: 'fixture-connection', targetVersion: 'v1' } })
    })
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa', threadSubscriptions: true }))
    }))
    const page = await context.newPage(); page.setDefaultTimeout(12_000)
    page.on('pageerror', error => errors.push(error.message))
    const writes = () => api.state.writes.filter(write => /\/(?:submit|turns)$/.test(write.path))
    try {
      await page.goto(vite.resolvedUrls.local[0], { waitUntil: 'domcontentloaded', timeout: 60_000 })
      await page.locator('article[data-message-id="alpha-reply"]').waitFor({ timeout: 60_000 })
      await page.locator('.composer-preferences button').filter({ hasText: 'Codex Model' }).waitFor()
      await run(page, page.locator('.message-composer textarea:visible'), writes, { releaseTarget, targetReads, recoverTarget: () => { failTarget = 0 } })
      assert.deepEqual(errors, [])
      passed.push(name); console.log('PASS ' + name)
    } catch (error) {
      console.error({ scenario: name, error: error.message, errors, writes: writes(),
        input: await page.locator('.message-composer textarea:visible').inputValue({ timeout: 1000 }).catch(() => 'unavailable'),
        alerts: await page.getByRole('alert').allTextContents(), body: (await page.locator('body').innerText()).slice(-1600) })
      throw error
    } finally { releaseTarget(); await context.close() }
  }

  const workingTexts = page => page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('devwisp-saved-drafts', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result, transaction = db.transaction('working'), request = transaction.objectStore('working').getAll()
      transaction.oncomplete = () => { db.close(); resolve(request.result.flatMap(row => row.payload ? [row.payload.text] : [])) }
      transaction.onerror = () => { db.close(); reject(transaction.error) }
    }
  }))

  await scenario('a successful send stays cleared after switching away during delivery and reloading', async (page, input, writes) => {
    await input.fill('Do not restore this sent message')
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    let release
    const held = new Promise(resolve => { release = resolve })
    await page.route('**/api/v1/codex/queue/*/submit', async route => { await held; const response = await route.fetch(); await route.fulfill({ response }) })
    const request = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/submit'))
    const response = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/submit'))
    await input.press('Enter'); await request
    assert.equal(await input.inputValue(), '')
    await page.getByText('Beta history', { exact: true }).click()
    await page.locator('article[data-message-id="beta-reply"]').waitFor()
    release(); assert.equal((await response).status(), 200)
    assert.ok(!(await workingTexts(page)).includes('Do not restore this sent message'))
    await page.getByText('Alpha history', { exact: true }).click()
    await page.getByText('Local API mock reply', { exact: true }).waitFor()
    assert.equal(await input.inputValue(), '')
    await page.reload(); await page.getByText('Local API mock reply', { exact: true }).waitFor()
    assert.equal(await input.inputValue(), '')
    assert.equal(writes().length, 1)
  })

  await scenario('text typed during delivery remains the next draft after switching conversations', async (page, input, writes) => {
    await input.fill('First sent text')
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    let release
    const held = new Promise(resolve => { release = resolve })
    await page.route('**/api/v1/codex/queue/*/submit', async route => { await held; const response = await route.fetch(); await route.fulfill({ response }) })
    const request = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/submit'))
    const response = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/submit'))
    await input.press('Enter'); await request
    await input.fill('Keep the next unsent draft')
    await page.getByText('Beta history', { exact: true }).click()
    await page.locator('article[data-message-id="beta-reply"]').waitFor()
    release(); await response
    assert.ok((await workingTexts(page)).includes('Keep the next unsent draft'))
    await page.getByText('Alpha history', { exact: true }).click()
    await page.getByText('Local API mock reply', { exact: true }).waitFor()
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    assert.equal(await input.inputValue(), 'Keep the next unsent draft')
    assert.equal(writes().length, 1)
  })

  await scenario('a failed send recovers its original and newer draft after the composer was unmounted', async (page, input, writes) => {
    await input.fill('Recover this failed message')
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    let release
    const held = new Promise(resolve => { release = resolve })
    const reject = async route => { await held; await route.fulfill({ status: 400, json: { detail: 'Local send rejected' } }) }
    await page.route('**/api/v1/codex/queue/*/submit', reject)
    const request = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/submit'))
    const response = page.waitForResponse(response => response.status() === 400 && response.url().endsWith('/submit'))
    await input.press('Enter'); await request
    await input.fill('Keep the newer draft too')
    await page.getByText('Beta history', { exact: true }).click()
    await page.locator('article[data-message-id="beta-reply"]').waitFor()
    release(); await response
    await page.getByText('Alpha history', { exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === 'Recover this failed message\nKeep the newer draft too' && !document.querySelector('.send-button').disabled)
    await page.unroute('**/api/v1/codex/queue/*/submit', reject)
    const retry = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/submit'))
    await input.press('Enter'); assert.equal((await retry).status(), 200)
    assert.equal(writes().length, 1)
    assert.equal(writes()[0].body.text, 'Recover this failed message\nKeep the newer draft too')
  })

  await scenario('Enter waits for the original draft target instead of sending before late recovery', async (page, input, writes, { releaseTarget }) => {
    await input.fill('Send only after the draft target is ready')
    assert.equal(await page.locator('.send-button').isDisabled(), true)
    await input.press('Enter')
    assert.equal(writes().length, 0)
    assert.equal(await input.inputValue(), 'Send only after the draft target is ready')
    releaseTarget()
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === '')
    assert.equal(writes().length, 1)
  }, { holdTarget: true })

  await scenario('a temporary draft target failure recovers without trapping plain text behind a disabled send button', async (page, input, writes, { recoverTarget }) => {
    await input.fill('Send after target recovery')
    // Let the thread title/model startup settle while every target read fails.
    // Recovery must not depend on another conversation or title change.
    await page.waitForTimeout(300)
    assert.equal(await page.locator('.send-button').isDisabled(), true)
    await input.press('Enter')
    recoverTarget()
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === '')
    assert.equal(writes().length, 1)
    assert.equal(writes()[0].body.text, 'Send after target recovery')
  }, { failTarget: Infinity })

  await scenario('a permanent target error explains the blocked send and a mouse retry preserves the original draft', async (page, input, writes, { recoverTarget, targetReads }) => {
    await input.fill('Preserve this draft through a failed connection')
    const warning = page.getByRole('alert').filter({ hasText: '暂时无法确认对话连接' })
    await warning.waitFor()
    assert.equal(await page.locator('.send-button').isDisabled(), true)
    await input.press('Enter')
    const before = targetReads.length
    await page.waitForTimeout(800)
    assert.equal(targetReads.length, before, 'a permanent error must wait for explicit retry')
    assert.equal(writes().length, 0)
    assert.equal(await input.inputValue(), 'Preserve this draft through a failed connection')
    recoverTarget()
    await warning.getByRole('button', { name: '重试连接', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === '')
    assert.equal(writes().length, 1)
    assert.equal(writes()[0].body.text, 'Preserve this draft through a failed connection')
    await warning.waitFor({ state: 'hidden' })
  }, { failTarget: Infinity, targetFailureStatus: 409 })

  await scenario('a hung target request times out and late responses do not duplicate a deferred send', async (page, input, writes, { releaseTarget, targetReads }) => {
    await input.fill('Send once after a stalled connection')
    await input.press('Enter')
    await page.getByRole('alert').filter({ hasText: '确认对话连接超时' }).waitFor()
    assert.equal(writes().length, 0)
    releaseTarget()
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === '')
    assert.ok(targetReads.length >= 2)
    await page.waitForTimeout(200)
    assert.equal(writes().length, 1)
    assert.equal(writes()[0].body.text, 'Send once after a stalled connection')
  }, { holdTarget: true })

  await scenario('switching conversations during a target failure cancels the pending send without losing its draft', async (page, input, writes, { recoverTarget }) => {
    await input.fill('Alpha must stay in Alpha')
    await page.getByRole('alert').filter({ hasText: '暂时无法确认对话连接' }).waitFor()
    await input.press('Enter')
    await page.getByText('Beta history', { exact: true }).click()
    await page.locator('article[data-message-id="beta-reply"]').waitFor()
    recoverTarget()
    await page.getByRole('button', { name: '重试连接', exact: true }).click()
    await page.waitForFunction(() => !document.querySelector('.message-composer input[type="file"]').disabled)
    assert.equal(await input.inputValue(), '')
    assert.equal(writes().length, 0)
    await input.fill('Only send Beta')
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    await input.press('Enter')
    await page.getByText('Local API mock reply', { exact: true }).waitFor()
    assert.equal(writes().length, 1)
    assert.ok(writes()[0].path.includes('annotation-beta'))
    assert.equal(writes()[0].body.text, 'Only send Beta')
    await page.getByText('Alpha history', { exact: true }).click()
    await page.locator('article[data-message-id="alpha-reply"]').waitFor()
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    assert.equal(await input.inputValue(), 'Alpha must stay in Alpha')
    assert.equal(writes().length, 1)
  }, { failTarget: Infinity })

  await scenario('plain text sends on the first Enter and consecutive messages do not wait for image storage', async (page, input, writes) => {
    await input.fill('Ready')
    await page.getByRole('button', { name: '发送消息', exact: true }).waitFor()
    await page.waitForFunction(() => !document.querySelector('button[aria-label="发送消息"]').disabled)
    await page.evaluate(() => {
      const transaction = IDBDatabase.prototype.transaction
      window.textImageWrites = 0
      window.releaseTextImageWrites = []
      IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
        const tx = transaction.call(this, stores, mode, ...args)
        if (this.name !== 'devwisp-composer-drafts' || mode !== 'readwrite') return tx
        window.textImageWrites++
        return new Proxy(tx, {
          get: (target, property) => { const value = Reflect.get(target, property, target); return typeof value === 'function' ? value.bind(target) : value },
          set(target, property, value) {
            if (property === 'oncomplete') { target.oncomplete = event => window.releaseTextImageWrites.push(() => value.call(target, event)); return true }
            return Reflect.set(target, property, value, target)
          },
        })
      }
    })
    await input.fill(''); await input.pressSequentially('First plain message')
    const firstResponse = page.waitForResponse(response => response.request().method() === 'POST' && /\/(?:submit|turns)$/.test(new URL(response.url()).pathname))
    await input.press('Enter')
    assert.equal((await firstResponse).status(), 200)
    await page.waitForFunction(() => !document.querySelector('.send-button .spin'), null, { timeout: 1500 })
    await input.fill('第二条纯文本')
    const secondResponse = page.waitForResponse(response => response.request().method() === 'POST' && /\/(?:submit|turns)$/.test(new URL(response.url()).pathname))
    await input.press('Enter')
    assert.equal((await secondResponse).status(), 200)
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === '', null, { timeout: 1500 })
    assert.deepEqual(writes().map(write => write.body.text || write.body.prompt), ['First plain message', '第二条纯文本'])
    assert.equal(await page.evaluate(() => window.textImageWrites), 0, 'Plain text must not write or clear image storage')
  })
  await scenario('the first Enter during draft initialization is retained and sends exactly once when ready', async (page, input, writes) => {
    await page.waitForFunction(() => window.releaseTextImageRead)
    await input.fill('Send the first Enter after recovery')
    assert.equal(await page.locator('.send-button').isDisabled(), true)
    await input.press('Enter')
    assert.equal(await input.inputValue(), 'Send the first Enter after recovery')
    assert.equal(writes().length, 0)
    await page.evaluate(() => window.releaseTextImageRead())
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === '')
    assert.equal(writes().length, 1)
  }, { holdHydration: true })
  await scenario('switching conversations cancels a deferred Enter without sending to either destination', async (page, input, writes) => {
    await page.waitForFunction(() => window.releaseTextImageRead)
    await input.fill('Alpha stays in Alpha'); await input.press('Enter')
    await page.getByText('Beta history', { exact: true }).click()
    await page.locator('article[data-message-id="beta-reply"]').waitFor()
    await page.evaluate(() => window.releaseTextImageRead())
    await input.fill('Beta stays unsent')
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    assert.equal(writes().length, 0)
    assert.equal(await input.inputValue(), 'Beta stays unsent')
    await page.getByText('Alpha history', { exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === 'Alpha stays in Alpha')
    assert.equal(writes().length, 0)
  }, { holdHydration: true })
  await scenario('editing after a deferred Enter cancels the old send intent', async (page, input, writes) => {
    await page.waitForFunction(() => window.releaseTextImageRead)
    await input.fill('Old text'); await input.press('Enter')
    await input.fill('Edited draft stays unsent')
    await page.evaluate(() => window.releaseTextImageRead())
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    assert.equal(writes().length, 0)
    assert.equal(await input.inputValue(), 'Edited draft stays unsent')
    await input.press('Enter')
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === '')
    assert.equal(writes().length, 1)
  }, { holdHydration: true })
  await scenario('Shift+Enter and IME confirmation retain text while one normal Enter sends once', async (page, input, writes) => {
    await input.fill('中文输入')
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    await input.dispatchEvent('compositionstart')
    await input.press('Enter')
    assert.equal(writes().length, 0)
    await input.dispatchEvent('compositionend')
    await input.press('Shift+Enter')
    assert.equal(writes().length, 0)
    await input.press('Enter')
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === '')
    assert.equal(writes().length, 1)
  })
  await scenario('failed text delivery restores the draft and retries without touching image storage', async (page, input, writes) => {
    await input.fill('Keep this failed message')
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    await page.evaluate(() => {
      const transaction = IDBDatabase.prototype.transaction
      window.failedTextImageWrites = 0
      IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
        if (this.name === 'devwisp-composer-drafts' && mode === 'readwrite') { window.failedTextImageWrites++; throw new Error('Image storage must not be used') }
        return transaction.call(this, stores, mode, ...args)
      }
    })
    const reject = route => route.fulfill({ status: 400, contentType: 'application/json', body: '{"detail":"QA rejected text"}' })
    await page.route('**/api/v1/codex/queue/*/submit', reject)
    const failed = page.waitForResponse(response => response.status() === 400 && response.url().endsWith('/submit'))
    await input.press('Enter'); await failed
    await page.waitForFunction(() => document.querySelector('.message-composer textarea').value === 'Keep this failed message' && !document.querySelector('.send-button .spin'))
    assert.equal(await page.evaluate(() => window.failedTextImageWrites), 0)
    assert.equal(writes().length, 0)
    await page.unroute('**/api/v1/codex/queue/*/submit', reject)
    const retried = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/submit'))
    await input.press('Enter'); assert.equal((await retried).status(), 200)
    assert.equal(writes().length, 1)
  })
  await scenario('text after sending an image does not wait for that image cleanup', async (page, input, writes) => {
    await input.fill('Image first')
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    await input.evaluate((element, image) => {
      const clipboard = new DataTransfer()
      clipboard.items.add(new File([Uint8Array.from(atob(image.data), c => c.charCodeAt(0))], 'before-text.png', { type: image.mediaType }))
      element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
    }, originalImage)
    await page.locator('.composer-image img').waitFor()
    await page.waitForFunction(() => !document.querySelector('.send-button').disabled)
    await page.evaluate(() => {
      const transaction = IDBDatabase.prototype.transaction
      IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
        const tx = transaction.call(this, stores, mode, ...args)
        if (this.name !== 'devwisp-composer-drafts' || mode !== 'readwrite') return tx
        return new Proxy(tx, {
          get: (target, property) => { const value = Reflect.get(target, property, target); return typeof value === 'function' ? value.bind(target) : value },
          set(target, property, value) {
            if (property === 'oncomplete') { target.oncomplete = event => { window.releaseSentImageCleanup = () => value.call(target, event) }; return true }
            return Reflect.set(target, property, value, target)
          },
        })
      }
    })
    const sentImage = page.waitForResponse(response => response.request().method() === 'POST' && /\/(?:submit|turns)$/.test(new URL(response.url()).pathname))
    await input.press('Enter'); await sentImage
    await page.waitForFunction(() => window.releaseSentImageCleanup && !document.querySelector('.send-button .spin'))
    await input.fill('Text after image')
    const sentText = page.waitForResponse(response => response.request().method() === 'POST' && /\/(?:submit|turns)$/.test(new URL(response.url()).pathname))
    await input.press('Enter'); await sentText
    assert.equal(writes().length, 2)
    assert.equal(writes()[0].body.images[0].data, originalImage.data)
    assert.deepEqual(writes()[1].body.images, [])
    await page.evaluate(() => window.releaseSentImageCleanup())
  })
  console.log(JSON.stringify({ scenarios: passed.length, passed, pageErrors: errors }))
} finally {
  await browser?.close(); await vite?.close(); await api?.close()
  await rm(temp, { recursive: true, force: true })
}
