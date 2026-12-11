import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-merged-tables-'))
const errors = []
let browser, server, page

const mixed = '<table><tr><td rowspan="2">地区</td><td colspan="2">收入</td><td>说明</td></tr><tr><td>一月</td><td>二月</td><td>月报</td></tr><tr><td rowspan="2">华东</td><td colspan="2">300</td><td>A</td></tr><tr><td>100</td><td>200</td><td>B</td></tr></table>'

try {
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await symlink(join(repo, 'src'), join(qa, 'src'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'index.html'), '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>')
  // Keep the production table/composer rules without requiring optional theme tooling.
  await writeFile(join(qa, 'styles.css'), (await readFile(join(repo, 'src/styles.css'), 'utf8')).replace(/^@import .*;\r?$/gm, ''))
  await writeFile(join(qa, 'fixture.tsx'), `
    import React, { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { clipboardTableToMarkdown } from '/@fs/${repo}/src/lib/clipboardTable.ts'
    import { readPastedTables, serializePastedTables } from '/@fs/${repo}/src/lib/pastedTable.ts'
    import { PastedTablePreview } from '/@fs/${repo}/src/components/PastedTablePreview.tsx'
    import { OverlayComposer } from '/@fs/${repo}/tests/browser/fixtures/overlayComposer.tsx'
    import './styles.css'
    window.tableApi = { clipboardTableToMarkdown, readPastedTables, serializePastedTables }
    function App() {
      const [content, setContent] = useState('')
      const [maxRows, setMaxRows] = useState(200)
      window.previewTable = (value, limit = 200) => { setContent(value); setMaxRows(limit) }
      return <div className="remote-shell remote-shell--theme-light" style={{ display: 'block' }}>
        <div id="readonly" style={{ width: 'min(900px, 100%)' }}><PastedTablePreview content={content} maxRows={maxRows} /></div>
        <OverlayComposer theme="light" themeStyle={{}} />
      </div>
    }
    createRoot(document.getElementById('root')).render(<App />)
  `)
  server = await createServer({ configFile: false, root: qa, cacheDir: join(qa, '.vite'), plugins: [react()],
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, repo] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
  await page.waitForFunction(() => window.tableApi && window.previewTable)

  const parse = (html, text = '') => page.evaluate(({ html, text }) => {
    const content = window.tableApi.clipboardTableToMarkdown(html, text)
    return { content, tables: content && window.tableApi.readPastedTables(content) }
  }, { html, text })
  const merged = await parse(mixed)
  assert.deepEqual(merged.tables[0].headers, ['地区', '收入', '', '说明'])
  assert.deepEqual(merged.tables[0].rows, [['', '一月', '二月', '月报'], ['华东', '300', '', 'A'], ['', '100', '200', 'B']])
  assert.deepEqual(merged.tables[0].spans[0], [{ rowSpan: 2, colSpan: 1 }, { rowSpan: 1, colSpan: 2 }, null, { rowSpan: 1, colSpan: 1 }])
  assert.deepEqual(merged.tables[0].spans[2][0], { rowSpan: 2, colSpan: 1 })
  assert.match(merged.content, /rowspan="2"/)
  assert.match(merged.content, /colspan="2"/)
  const cleared = await page.evaluate(content => {
    const tables = window.tableApi.readPastedTables(content)
    for (const table of tables) {
      table.headers.fill('')
      table.rows.forEach(row => row.fill(''))
    }
    return window.tableApi.readPastedTables(window.tableApi.serializePastedTables(tables))
  }, merged.content)
  assert.deepEqual(cleared[0].spans, merged.tables[0].spans, 'clearing all text must retain the merged grid')

  // Degenerate grids and rows fully covered by a merge must keep their geometry.
  assert.deepEqual((await parse('<table><tr><td colspan="3">总计</td></tr></table>')).tables[0].headers, ['总计', '', ''])
  assert.deepEqual((await parse('<table><tr><td rowspan="3">一组</td></tr><tr></tr><tr></tr></table>')).tables[0].rows, [[''], ['']])
  assert.deepEqual((await parse('<table><tr><td rowspan="2" colspan="2">A</td><td>B</td></tr><tr><td>C</td></tr></table>')).tables[0].rows, [['', '', 'C']])
  assert.deepEqual((await parse('<table><tbody><tr><td rowspan="0">A</td><td>B</td></tr><tr><td>C</td></tr></tbody><tbody><tr><td>D</td><td>E</td></tr></tbody></table>')).tables[0].spans[0][0], { rowSpan: 2, colSpan: 1 })
  const ordinary = await parse('<table><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>')
  assert.equal(ordinary.content, '| A | B |\n| --- | --- |\n| C | D |')
  assert.equal((await parse('', 'A\tB\nC\tD')).content, ordinary.content)
  assert.equal((await parse('', '| A | B |\n| :---: | ---: |\n| a\\|b | c |')).tables[0].rows[0][0], 'a|b')
  assert.equal((await parse('')).content, null)
  assert.equal((await parse(mixed + '<table><tr><td>X</td><td>Y</td></tr><tr><td>Z</td><td>W</td></tr></table>')).tables.length, 2)
  const unsafe = await parse('<table onclick="alert(1)"><tr><td colspan="2">&lt;img src=x onerror=alert(1)&gt;<script>throw Error("unsafe")</script></td></tr><tr><td>&amp;</td><td>\"hi\"</td></tr></table>')
  assert(!unsafe.content.includes('<script'))
  assert(!unsafe.content.includes('<img'))
  assert(!unsafe.content.includes('onclick='))
  assert.equal(unsafe.tables[0].headers[0], '<img src=x onerror=alert(1)>')
  assert.equal(unsafe.tables[0].rows[0][0], '&')

  const readonly = page.locator('#readonly')
  const covered = await parse('<table><tr><td rowspan="3">一组</td></tr><tr></tr><tr></tr></table>')
  await page.evaluate(content => window.previewTable(content), covered.content)
  await readonly.locator('th[rowspan="3"]').waitFor()
  assert(await readonly.locator('tr').evaluateAll(rows => rows.every(row => row.getBoundingClientRect().height >= 30)), 'fully covered rows must retain their height')
  const rightMerge = await parse('<table><tr><td>A</td><td rowspan="2">右侧</td></tr><tr><td>B</td></tr></table>')
  await page.evaluate(content => window.previewTable(content), rightMerge.content)
  await readonly.getByText('B', { exact: true }).waitFor()
  assert.equal(await readonly.locator('td').evaluate(cell => getComputedStyle(cell).borderRightWidth), '1px', 'a following rowspan must retain the interior border')

  // Use the actual composer paste handler, then edit an anchor and an adjacent cell.
  const input = page.locator('.composer-editor textarea').last()
  await input.evaluate((element, html) => {
    const data = new DataTransfer()
    data.setData('text/html', html)
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, mixed)
  const card = page.locator('.composer-tables .pasted-table-preview')
  await card.getByRole('button', { name: '展开表格', exact: true }).click()
  assert.equal(await card.locator('tr').count(), 4)
  assert.equal(await card.locator('th, td').count(), 12)
  assert.equal(await card.locator('th').first().getAttribute('rowspan'), '2')
  const rows = card.locator('tr')
  const january = await rows.nth(1).locator('td').first().boundingBox()
  const income = await rows.nth(0).locator('th').nth(1).boundingBox()
  assert(Math.abs(january.x - income.x) < 2, 'rowspan must not shift January into the first column')
  assert((await rows.nth(0).locator('th').first().boundingBox()).height > january.height * 1.8)
  await card.getByRole('button', { name: '编辑表格', exact: true }).click()
  await card.getByRole('textbox', { name: '第 1 张表第 1 行第 2 列', exact: true }).fill('一月已改')
  await card.getByRole('textbox', { name: '第 1 张表第 2 行第 1 列', exact: true }).fill('华东已改')
  await card.getByRole('button', { name: '完成表格编辑', exact: true }).click()
  assert.equal(await card.locator('td[rowspan="2"]').innerText(), '华东已改')
  await page.waitForFunction(() => localStorage.getItem('devwisp.composer-table-draft.' + encodeURIComponent('placement-composer'))?.includes('华东已改'))
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('devwisp.composer-table-draft.' + encodeURIComponent('placement-composer')))[0].content)
  await page.reload()
  await page.locator('.composer-tables').getByRole('button', { name: '展开表格', exact: true }).click()
  assert.equal(await card.locator('td[rowspan="2"]').innerText(), '华东已改')
  assert((await card.innerText()).includes('一月已改'))

  // The sent-message viewer uses the same component; clip only the visible span.
  await page.evaluate(content => window.previewTable(content, 2), saved)
  await readonly.locator('td[rowspan="1"]').first().waitFor()
  assert.equal(await readonly.locator('tr').count(), 3)
  assert.equal(await readonly.locator('td').filter({ hasText: '华东已改' }).getAttribute('rowspan'), '1')
  assert(saved.includes('rowspan="2"'), 'preview limit must not mutate the stored merge')
  await page.evaluate(content => window.previewTable(content), saved)
  await readonly.locator('td[rowspan="2"]').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  assert(await readonly.locator('.pasted-table-preview__scroll').evaluate(el => el.scrollWidth > el.clientWidth))
  assert.deepEqual(errors, [])
  console.log('PASS: merged clipboard grids, safe serialization, composer editing, draft reload, sent preview and mobile scrolling')
} catch (error) {
  console.error({ errors, body: await page?.locator('body').innerText().catch(() => '') })
  throw error
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
