import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { startAnnotationApiMock } from '../composer/annotationApiMock.mjs'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const root = resolve(import.meta.dirname, '../../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-diagram-app-'))
const errors = [], requests = [], results = []
let api, service, vite, browser, activePage, output = ''
const graph = 'flowchart LR\n  A["准备工作"] --> B["验收通过"]'
const source = '开始说明\n\n' + '~~~mermaid\n' + graph + '\n~~~\n\n结束说明'
const fence = String.fromCharCode(96).repeat(3)
async function until(fn, label) {
  const end = Date.now() + 30_000
  while (Date.now() < end) { if (await fn()) return; await delay(40) }
  throw new Error('Timed out: ' + label + '\n' + output)
}
try {
  const project = join(temp, 'project'); await mkdir(project)
  api = await startAnnotationApiMock({ translation: true })
  for (const thread of api.state.threads) thread.cwd = project
  api.state.threads[0].turns[0].items[1].text = source
  const initialThreads = structuredClone(api.state.threads)
  await writeFile(join(temp, 'threads.json'), JSON.stringify(initialThreads))
  service = spawn(process.env.DEVWISP_PYTHON || 'python3', [join(root, 'tests/features/workbench/server_fixture.py'), temp], {
    env: { ...process.env, PYTHONPATH: join(root, 'server'), PYTHONDONTWRITEBYTECODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  service.stdout.on('data', value => output += value)
  service.stderr.on('data', value => output += value)
  let endpoints
  await until(() => { try { endpoints = JSON.parse(output.split('\n').find(line => line.startsWith('{"api"'))); return true } catch { return false } }, 'API startup')
  await until(async () => { try { return (await fetch(endpoints.api + '/api/v1/workbench/context', { headers: { Authorization: 'Bearer s0-test' } })).ok } catch { return false } }, 'API ready')
  const productionRoot = process.env.DEVWISP_DIAGRAM_BUILD_DIR
  vite = await createServer({
    root: productionRoot || root, configFile: false, cacheDir: join(temp, 'vite'), plugins: productionRoot ? [] : [react()],
    server: { host: '127.0.0.1', port: 0, watch: null, proxy: { '/api/v1/codex/workspace': endpoints.api, '/api/v1/workbench': endpoints.api, '/qa': endpoints.api, '/api': api.origin } },
    optimizeDeps: { noDiscovery: true, include: productionRoot ? [] : ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
  })
  await vite.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--no-proxy-server'] })
  const url = vite.resolvedUrls.local[0] + (productionRoot ? '' : 'tests/features/artifacts/app.html')
  async function updateThreads(threads) {
    api.state.threads = structuredClone(threads)
    const response = await fetch(endpoints.api + '/qa/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threads }) })
    assert.equal(response.ok, true)
  }
  async function pageFor({ width = 1440, theme = 'light', english = false, translation = false } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width < 600 })
    await context.addInitScript(({ theme, english, translation }) => {
      if (window.top !== window) return
      localStorage.setItem('devwisp-token', 's0-test')
      localStorage.setItem('devwisp.workspace-explorer-collapsed', 'true')
      localStorage.setItem('devwisp.theme-preferences', JSON.stringify({ theme }))
      localStorage.setItem('devwisp-ui-language', english ? 'en' : 'zh-CN')
      localStorage.setItem('devwisp.translation-preferences', JSON.stringify({ enabled: translation, showTranslated: translation, provider: 'microsoft', profileIds: {}, style: 'natural' }))
      sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0], selectedPaneIndex: 0, threadIdsByPane: { 0: 'annotation-alpha' }, enginesByPane: { 0: 'codex' }, panes: [{ kind: 'chat', index: 0 }], selectedWorkspacePane: 'chat:0' }))
      window.DevWispAndroid = { copyToClipboard: text => { window.qaCopied = text; return true } }
    }, { theme, english, translation })
    const sockets = new Set()
    await context.routeWebSocket('**/api/v1/codex/ws*', socket => {
      sockets.add(socket); socket.onClose(() => sockets.delete(socket))
      socket.onMessage(raw => { if (JSON.parse(String(raw)).type === 'codex.client.hello') socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: project, threadSubscriptions: true })) })
    })
    const page = await context.newPage(); activePage = page; page.setDefaultTimeout(20_000)
    page.on('pageerror', error => errors.push(error.message))
    page.on('request', request => requests.push(request.url()))
    await page.goto(url, { timeout: 60_000 })
    await page.locator('.message-composer textarea:visible').waitFor()
    await page.locator('.chat-message--assistant').first().waitFor()
    return { page, context, emit: event => sockets.forEach(socket => socket.send(JSON.stringify(event))) }
  }
  for (const [width, theme] of [[1440, 'light'], [390, 'dark']]) {
    const { page, context } = await pageFor({ width, theme })
    const diagram = page.locator('article[data-message-id="alpha-reply"] .mermaid-diagram')
    await diagram.locator('.mermaid-diagram__viewport iframe').waitFor()
    const frame = diagram.frameLocator('iframe')
    await frame.locator('svg').waitFor()
    assert.match(await frame.locator('svg').textContent(), /准备工作/)
    assert.match(await frame.locator('svg').textContent(), /验收通过/)
    assert.equal(await diagram.locator('iframe').getAttribute('sandbox'), '')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    await diagram.getByRole('button', { name: '查看源码' }).click()
    assert.equal(await diagram.locator('pre').innerText(), graph)
    await diagram.getByRole('button', { name: '复制源码' }).click()
    assert.equal(await page.evaluate(() => window.qaCopied), graph)
    await diagram.getByRole('button', { name: '查看图表' }).click()
    await diagram.locator('.mermaid-diagram__viewport iframe').waitFor()
    if (width === 1440) {
      const oldContent = await diagram.locator('iframe').getAttribute('srcdoc')
      await page.evaluate(() => {
        const shell = document.querySelector('.remote-shell')
        shell.classList.replace('remote-shell--theme-light', 'remote-shell--theme-dark')
      })
      await until(async () => (await diagram.locator('iframe').getAttribute('srcdoc').catch(() => '')) !== oldContent, 'live theme change')
      await diagram.frameLocator('iframe').locator('svg').waitFor()
    }
    await page.reload(); await diagram.locator('.mermaid-diagram__viewport iframe').waitFor()
    results.push(width + '/' + theme + ': actual App history, source, copy, reload and layout')
    await context.close()
  }
  const { page, context, emit } = await pageFor({ english: true })
  const params = { threadId: 'annotation-alpha', turnId: 'diagram-live-turn' }
  const partial = 'Before\n\n' + fence + 'mermaid\nflowchart LR\nA --> B'
  const complete = partial + '\n' + fence + '\nAfter'
  emit({ type: 'notification', method: 'turn/started', params: { ...params, turn: { id: params.turnId, status: 'inProgress', startedAt: new Date().toISOString() } } })
  emit({ type: 'notification', method: 'item/started', params: { ...params, item: { id: 'diagram-live-reply', type: 'agentMessage', text: '' } } })
  emit({ type: 'notification', method: 'item/agentMessage/delta', params: { ...params, itemId: 'diagram-live-reply', delta: partial } })
  await until(async () => (await page.locator('.chat-message--assistant').last().innerText()).includes('A --> B'), 'partial stream')
  assert.equal(await page.locator('.chat-message--assistant .mermaid-diagram').count(), 1)
  emit({ type: 'notification', method: 'item/agentMessage/delta', params: { ...params, itemId: 'diagram-live-reply', delta: complete.slice(partial.length) } })
  emit({ type: 'notification', method: 'item/completed', params: { ...params, item: { id: 'diagram-live-reply', type: 'agentMessage', text: complete } } })
  await page.locator('.chat-message--assistant .mermaid-diagram').last().locator('.mermaid-diagram__viewport iframe').waitFor()
  assert.equal(await page.locator('.chat-message--assistant .mermaid-diagram').last().getByRole('button', { name: 'Copy source' }).count(), 1)
  results.push('actual App streaming: no render before closure; complete graph and English actions')
  await context.close()

  {
    await updateThreads(initialThreads)
    const { page: translatedPage, context: translatedContext } = await pageFor({ translation: true })
    const message = translatedPage.locator('article[data-message-id="alpha-reply"]')
    await message.locator('.assistant-translation__result .mermaid-diagram__viewport iframe').waitFor()
    await message.locator('.assistant-translation__original summary').click()
    await message.locator('.assistant-translation__original .mermaid-diagram__viewport iframe').waitFor()
    await translatedContext.close()
    results.push('translated and original replies both retain the diagram')
  }

  {
    const types = [
      ['sequence', 'sequenceDiagram\nAlice->>Bob: Hello', 'Alice'],
      ['class', 'classDiagram\nAnimal <|-- Cat', 'Animal'],
      ['state', 'stateDiagram-v2\n[*] --> Open\nOpen --> [*]', 'Open'],
      ['entity relationship', 'erDiagram\nCUSTOMER ||--o{ ORDER : places', 'CUSTOMER'],
      ['pie', 'pie title Counts\n"Open" : 3\n"Done" : 5', 'Open'],
    ]
    const threads = structuredClone(initialThreads)
    threads[0].turns[0].items[1].text = types.map(([, text]) => fence + 'mermaid\n' + text + '\n' + fence).join('\n\n')
    await updateThreads(threads)
    const { page: typesPage, context: typesContext } = await pageFor()
    const diagrams = typesPage.locator('article[data-message-id="alpha-reply"] .mermaid-diagram')
    assert.equal(await diagrams.count(), types.length)
    for (let index = 0; index < types.length; index += 1) {
      const diagram = diagrams.nth(index)
      await diagram.scrollIntoViewIfNeeded()
      await diagram.locator('.mermaid-diagram__viewport iframe').waitFor({ timeout: 30_000 })
      await diagram.frameLocator('iframe').locator('svg').waitFor()
      assert.ok((await diagram.frameLocator('iframe').locator('svg').textContent()).includes(types[index][2]), types[index][0] + ' label retained')
    }
    await typesContext.close()
    results.push('sequence, class, state, entity relationship and pie diagrams render')
  }

  for (const [label, body] of [
    ['invalid', 'flowchart LR\nA -->'],
    ['active link', 'flowchart LR\nA --> B\nclick A "https://invalid.test/steal"'],
    ['oversized', 'flowchart LR\n' + 'A --> B\n'.repeat(2000)],
  ]) {
    const threads = structuredClone(initialThreads)
    threads[0].turns[0].items[1].text = fence + 'mermaid\n' + body + '\n' + fence
    await updateThreads(threads)
    const { page: testPage, context: testContext } = await pageFor()
    const diagram = testPage.locator('article[data-message-id="alpha-reply"] .mermaid-diagram')
    await diagram.locator('.mermaid-diagram__source').waitFor({ timeout: 30_000 })
    assert.equal(await diagram.locator('.mermaid-diagram__source').innerText(), body)
    assert.equal(await diagram.locator('iframe').count(), 0)
    await testContext.close()
    results.push(label + ': readable source fallback')
  }
  {
    const threads = structuredClone(initialThreads)
    threads[0].turns[0].items[1].text = [
      'Untrusted diagram:', fence + 'mermaid', 'flowchart LR',
      'A["<img src=/diagram-exfil onerror=parent.diagramEscaped=1>"] --> B',
      fence,
    ].join('\n')
    await updateThreads(threads)
    const { page: attackPage, context: attackContext } = await pageFor()
    const diagram = attackPage.locator('article[data-message-id="alpha-reply"] .mermaid-diagram')
    await until(async () => await diagram.locator('.mermaid-diagram__source, .mermaid-diagram__viewport iframe').count() > 0, 'untrusted diagram settled')
    assert.equal(await attackPage.evaluate(() => window.diagramEscaped), undefined)
    assert.equal(requests.some(request => request.includes('/diagram-exfil')), false)
    await attackContext.close()
    results.push('untrusted HTML cannot execute or fetch resources')
  }
  {
    const threads = structuredClone(initialThreads)
    const inlineCode = String.fromCharCode(96) + '$notMath$' + String.fromCharCode(96)
    const formula = '\\frac{a}{b} = c'
    threads[0].turns[0].items[1].text = [
      '能量 $E=mc^2$；价格 $5 和 $10；代码 ' + inlineCode,
      '',
      '$$',
      formula,
      '$$',
      '',
      '无效公式 $\\notARealCommand{x}$ 和 $\\href{javascript:alert(1)}{bad}$。',
      '',
      fence + 'js', "const price = '$notMath$'", fence,
    ].join('\n')
    await updateThreads(threads)
    const { page: mathPage, context: mathContext } = await pageFor({ width: 390, theme: 'dark' })
    const message = mathPage.locator('article[data-message-id="alpha-reply"]')
    await message.locator('.math-inline[data-math-source="E=mc^2"] .katex').waitFor()
    await message.locator('.math-block .katex-display').waitFor()
    await message.locator('.math-inline--source').filter({ hasText: '\\notARealCommand' }).waitFor()
    assert.ok((await message.innerText()).includes('价格 $5 和 $10'))
    assert.equal(await message.locator('code').filter({ hasText: '$notMath$' }).count(), 2)
    assert.equal(await message.locator('code .katex').count(), 0)
    assert.equal(await message.locator('a[href^="javascript:"]').count(), 0)
    assert.equal(await mathPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    await message.getByRole('button', { name: '复制公式' }).click()
    assert.equal(await mathPage.evaluate(() => window.qaCopied), formula)
    await mathPage.reload()
    await message.locator('.math-inline[data-math-source="E=mc^2"] .katex').waitFor()
    await message.locator('.math-block .katex-display').waitFor()
    await mathContext.close()
    results.push('actual App: inline/block math, currency and code preserved, invalid source, copy and mobile reload')
  }
  {
    const threads = structuredClone(initialThreads)
    threads[0].turns[0].items[1].text = '未闭合公式\n$$\na + $x$'
    await updateThreads(threads)
    const { page: rawPage, context: rawContext } = await pageFor()
    const message = rawPage.locator('article[data-message-id="alpha-reply"]')
    assert.ok((await message.innerText()).includes('$$\na + $x$'))
    assert.equal(await message.locator('.katex').count(), 0)
    await rawContext.close()

    threads[0].turns[0].items[1].text = fence + 'markdown\nThe literal $x$'
    await updateThreads(threads)
    const { page: codePage, context: codeContext } = await pageFor()
    const codeMessage = codePage.locator('article[data-message-id="alpha-reply"]')
    assert.ok((await codeMessage.innerText()).includes('The literal $x$'))
    assert.equal(await codeMessage.locator('.katex').count(), 0)
    await codeContext.close()
    results.push('unfinished display formulas and code fences preserve all original dollars')
  }
  {
    const threads = structuredClone(initialThreads)
    threads[0].turns[0].items[1].text = 'Formula $x^2$'
    await updateThreads(threads)
    const { page: translatedPage, context: translatedContext } = await pageFor({ translation: true })
    const message = translatedPage.locator('article[data-message-id="alpha-reply"]')
    await message.locator('.assistant-translation__result .math-inline .katex').waitFor()
    await message.locator('.assistant-translation__original summary').click()
    await message.locator('.assistant-translation__original .math-inline .katex').waitFor()
    await translatedContext.close()
    results.push('translated and original replies preserve math')
  }
  {
    await updateThreads(initialThreads)
    const { page: livePage, context: liveContext, emit: liveEmit } = await pageFor()
    const turn = { threadId: 'annotation-alpha', turnId: 'formula-live-turn' }
    liveEmit({ type: 'notification', method: 'turn/started', params: { ...turn, turn: { id: turn.turnId, status: 'inProgress', startedAt: new Date().toISOString() } } })
    liveEmit({ type: 'notification', method: 'item/started', params: { ...turn, item: { id: 'formula-live-reply', type: 'agentMessage', text: '' } } })
    liveEmit({ type: 'notification', method: 'item/agentMessage/delta', params: { ...turn, itemId: 'formula-live-reply', delta: '面积 $x^' } })
    const message = livePage.locator('.chat-message--assistant').last()
    await until(async () => (await message.innerText()).includes('$x^'), 'incomplete formula stream')
    assert.equal(await message.locator('.katex').count(), 0)
    liveEmit({ type: 'notification', method: 'item/agentMessage/delta', params: { ...turn, itemId: 'formula-live-reply', delta: '2$' } })
    liveEmit({ type: 'notification', method: 'item/completed', params: { ...turn, item: { id: 'formula-live-reply', type: 'agentMessage', text: '面积 $x^2$' } } })
    await message.locator('.math-inline .katex').waitFor()
    await liveContext.close()
    results.push('streaming math preserves incomplete source and renders after the closing delimiter')
  }
  assert.equal(requests.some(request => request.includes('invalid.test')), false)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: results, pageErrors: errors }, null, 2))
} catch (error) {
  if (activePage && !activePage.isClosed()) console.error({ body: (await activePage.locator('body').innerText()).slice(-5000), pageErrors: errors })
  throw error
} finally {
  await browser?.close(); await vite?.close(); await api?.close()
  if (service?.exitCode === null) {
    service.kill('SIGTERM')
    await until(() => service.exitCode !== null || service.signalCode !== null, 'fixture exit').catch(() => service.kill('SIGKILL'))
  }
  await rm(temp, { recursive: true, force: true })
}
