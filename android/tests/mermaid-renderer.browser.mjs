import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../app/src/main/assets/mermaid')
const assets = new Map(await Promise.all(['index.html', 'renderer.js', 'mermaid.min.js'].map(async name => [name, await readFile(path.join(base, name))])))
const unexpected = []
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    const file = url.hostname === 'devwisp-mermaid.invalid' ? url.pathname.slice(1) : ''
    if (!assets.has(file)) { unexpected.push(url.href); return route.abort() }
    return route.fulfill({ status: 200, contentType: file.endsWith('.html') ? 'text/html' : 'text/javascript', body: assets.get(file) })
  })
  await page.goto('https://devwisp-mermaid.invalid/index.html')
  await page.waitForFunction(() => window.devwispMermaidResult?.status === 'ready')
  async function render(source, background = '#14161b', foreground = '#eeeeee') {
    await page.evaluate(args => { window.devwispRenderMermaid(args) }, { source, background, foreground })
    await page.waitForFunction(() => ['success', 'error'].includes(window.devwispMermaidResult?.status), null, { timeout: 20000 })
    return page.evaluate(() => ({ ...window.devwispMermaidResult, svg: document.querySelector('#mount svg')?.outerHTML || '', text: document.querySelector('#mount')?.textContent || '' }))
  }
  const flow = await render('flowchart LR\n  A[选择附件] --> B{处理成功?}\n  B -->|成功| C[完成]\n  B -->|失败| D[重试]')
  assert.equal(flow.status, 'success'); assert.ok(flow.width > 0 && flow.height > 0); assert.match(flow.text, /选择附件/)
  assert.match(flow.svg, /#eeeeee/i)
  const wide = await render('flowchart LR\n' + Array.from({ length: 12 }, (_, index) => `N${index}[节点 ${index} 很长的说明文字]`).join(' --> '))
  assert.equal(wide.status, 'success')
  const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, width: document.documentElement.scrollWidth, left: document.querySelector('#mount svg').getBoundingClientRect().left }))
  assert.ok(dimensions.width > dimensions.viewport, 'wide charts remain scrollable')
  assert.ok(dimensions.left >= 0, 'the start of a wide chart remains reachable')
  await page.evaluate(() => window.scrollTo(document.documentElement.scrollWidth, 0))
  assert.ok(await page.evaluate(() => window.scrollX) > 0, 'wide charts can be panned')
  const hostileLabel = await render('flowchart LR\n A["<img src=x onerror=alert(1)>"] --> B')
  assert.equal(hostileLabel.status, 'success')
  assert.equal(await page.locator('#mount script, #mount img, #mount foreignObject').count(), 0)
  for (const source of [
    'sequenceDiagram\n Alice->>Bob: Hello\n Bob-->>Alice: Hi',
    'classDiagram\n class Animal { +String name }',
    'stateDiagram-v2\n [*] --> Open\n Open --> Closed',
    'erDiagram\n CUSTOMER ||--o{ ORDER : places',
    'pie\n "A" : 30\n "B" : 70',
  ]) assert.equal((await render(source, '#ffffff', '#111111')).status, 'success', source)
  for (const source of [
    'flowchart LR\nA-->',
    'flowchart LR\nclick A "https://example.com"',
    '%%{init: {"securityLevel":"loose"}}%%\nflowchart LR\nA-->B',
    'flowchart LR\nA[<img src=x onerror=alert(1)>] --> B\nstyle A fill:url(https://example.com/a)',
    'flowchart LR\n' + 'A'.repeat(12001),
  ]) {
    const result = await render(source)
    assert.equal(result.status, 'error', source.slice(0, 80)); assert.equal(result.svg, '')
  }
  const recovered = await render('graph TD\nA-->B')
  assert.equal(recovered.status, 'success', 'a failed diagram must not break the next render')
  assert.deepEqual(unexpected, [], 'renderer must not request external resources')
  console.log('PASS Mermaid flowchart, diagram types, themes, source rejection, recovery and offline isolation')
} finally {
  await browser.close()
}
