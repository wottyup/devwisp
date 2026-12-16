import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const qa = await mkdtemp(join(tmpdir(), 'devwisp-workgroup-queue-edit-'))
const source = process.env.DEVWISP_BROWSER_SOURCE_ROOT ? resolve(process.env.DEVWISP_BROWSER_SOURCE_ROOT) : repo
const groupId = '31f8be8c-b6d9-4d76-9456-48e4fb0538d5'
const memberIds = ['codex:member-0001', 'claude:member-0002', 'deepseek:member-0003', 'antigravity:member-0004']
const members = [
  { threadId: memberIds[0], name: 'Codex', engine: 'codex', cwd: '/qa', model: 'codex-model', effort: 'high' },
  { threadId: memberIds[1], name: 'Claude', engine: 'claude-code', cwd: '/qa', model: 'claude-model', effort: 'max' },
  { threadId: memberIds[2], name: 'DeepSeek', engine: 'deepseek-harness', cwd: '/qa', model: 'deepseek-model', effort: 'medium' },
  { threadId: memberIds[3], name: 'Antigravity', engine: 'antigravity', cwd: '/qa', model: 'antigravity-model', effort: 'low' },
]
const round = {
  id: '7f3a7faa-32a8-430b-9d6b-60f4d9c6c1af', groupId, revision: 1, mode: 'chat', text: '最初消息', targetId: null,
  createdAt: '2026-12-13T00:00:00Z', members, leader: 1, target: 0, status: 'queued', jobs: members.map((member, index) => ({
    id: `job-${index + 1}`, member: index + 1, stage: 'chat', status: 'pending', attempt: 1, title: '', feedback: '',
  })),
}
const originalImages = await Promise.all(['devwisp.png', 'devwisp-mark.png'].map(async file => ({
  name: 'same.png', mediaType: 'image/png', data: await readFile(join(repo, 'public', file), 'base64'),
})))
let current = {
  ...round,
  settings: {
    [memberIds[0]]: { model: 'codex-model', effort: 'high', approvalPolicy: 'on-request', webTools: { search: true, fetch: false } },
    [memberIds[1]]: { claudeModel: 'claude-model', claudeEffort: 'max', claudePermissionMode: 'acceptEdits' },
    [memberIds[2]]: { model: 'deepseek-model', effort: 'medium', deepseekAgentPreset: 'ptc', deepseekTeamEnabled: true, deepseekPermissionMode: 'workspace-write' },
    [memberIds[3]]: { model: 'antigravity-model', effort: 'low' },
  },
  images: originalImages, documents: [{ name: 'keep.md', content: 'preserved file' }],
}
const editPath = `/api/v1/workgroups/${groupId}/rounds/${round.id}/queued-message`
let browser, server
let patchCount = 0
let getCount = 0
let lostFirstSaveResponse = false
let nextFailure = false
const received = []
const receipts = new Map()
const fixture = `
  import React from 'react'
  import { createRoot } from 'react-dom/client'
  import { GroupQueue } from '/src/features/workgroups/GroupQueue.tsx'
  import '/src/styles.css'
  import '/src/features/workgroups/workgroups.css'
  import '/src/features/workgroups/GroupComposer.css'
  const initialRound = ${JSON.stringify(round)}
  function App() {
    const [activeRound, setActiveRound] = React.useState(initialRound)
    React.useEffect(() => { window.qaAdvanceRound = (revision, status = 'queued') => setActiveRound(value => ({ ...value, revision, status })) }, [])
    return <div className="app-root"><main className="remote-shell remote-shell--theme-light"><GroupQueue token="qa" rounds={[activeRound]} /></main></div>
  }
  createRoot(document.getElementById('root')).render(<App />)
`

try {
  await cp(join(source, 'src'), join(qa, 'src'), { recursive: true })
  await symlink(join(repo, 'node_modules'), join(qa, 'node_modules'), 'dir')
  await writeFile(join(qa, 'package.json'), '{"type":"module"}')
  await writeFile(join(qa, 'qa.html'), '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/qa.tsx"></script></body></html>')
  await writeFile(join(qa, 'qa.tsx'), fixture)
  server = await createServer({ configFile: false, root: qa, publicDir: join(repo, 'public'), cacheDir: join(qa, '.vite'), plugins: [react()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', '@animate-ui/react/primitives/base-ui/drawer', 'js-tiktoken/lite', 'js-tiktoken/ranks/o200k_base'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [qa, dirname(repo)] } } })
  await server.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEVWISP_CHROMIUM_EXECUTABLE } : {}) })
  const page = await browser.newPage({ viewport: { width: 980, height: 900 } })
  page.setDefaultTimeout(10000)
  page.setDefaultNavigationTimeout(60000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
  await page.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path !== editPath) return route.fulfill({ json: {} })
    if (request.method() === 'GET') {
      getCount += 1
      return route.fulfill({ json: structuredClone(current) })
    }
    if (request.method() === 'PATCH') {
      patchCount += 1
      const body = request.postDataJSON()
      received.push(body)
      if (nextFailure) { nextFailure = false; return route.fulfill({ status: 500, json: { detail: '保存失败，草稿仍保留。' } }) }
      if (current.status !== 'queued') return route.fulfill({ status: 409, json: { detail: '消息已开始，草稿仍保留。' } })
      const receipt = receipts.get(body.requestId)
      if (receipt) return route.fulfill({ json: structuredClone(receipt) })
      if (body.revision !== current.revision) return route.fulfill({ status: 409, json: { detail: '群消息版本已变化，草稿仍保留。' } })
      current = { ...current, ...body, revision: current.revision + 1 }
      delete current.requestId
      receipts.set(body.requestId, structuredClone(current))
      if (!lostFirstSaveResponse) {
        lostFirstSaveResponse = true
        return route.abort('failed')
      }
      return route.fulfill({ json: structuredClone(current) })
    }
    return route.fulfill({ json: {} })
  })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/qa.html`)
  const edit = page.getByRole('button', { name: '编辑排队消息' })
  await edit.waitFor().catch(async error => {
    console.error('QA page text:', await page.locator('body').innerText())
    console.error('QA page errors:', errors)
    throw error
  })
  const queueStyle = await page.locator('.wg-queue__message .composer-queue__copy strong').evaluate(el => { const s = getComputedStyle(el); return { size: s.fontSize, weight: s.fontWeight, overflow: s.textOverflow, nowrap: s.whiteSpace } })
  assert.deepEqual(queueStyle, { size: '11px', weight: '520', overflow: 'ellipsis', nowrap: 'nowrap' }, 'group summary reuses single-chat queue typography')
  await edit.click()
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  await dialog.getByLabel('消息正文').waitFor()
  const drawerMetrics = await dialog.evaluate(root => Object.fromEntries(['.app-drawer__header','.app-drawer__title','.app-drawer__expand','.app-drawer__close','.app-drawer__body','.wg-queued-editor-body','.app-drawer__footer','textarea'].map(selector => { const node = root.querySelector(selector), rect = node.getBoundingClientRect(), style = getComputedStyle(node); return [selector, { x:rect.x, y:rect.y, width:rect.width, height:rect.height, display:style.display, flexDirection:style.flexDirection, flex:style.flex, minHeight:style.minHeight, position:style.position, overflow:style.overflow }] })))
  const afterImage = await page.screenshot()
  if (process.env.DEVWISP_QUEUE_AFTER_SCREENSHOT) await writeFile(process.env.DEVWISP_QUEUE_AFTER_SCREENSHOT, afterImage)
  assert(drawerMetrics['.app-drawer__header'].height <= 65 && drawerMetrics['.app-drawer__title'].width > 100, 'drawer title stays horizontal and compact')
  assert(drawerMetrics['textarea'].height >= 120 && drawerMetrics['textarea'].y < 400, 'editor is visible without being pushed off screen')
  assert.equal(drawerMetrics['.app-drawer__footer'].display, 'flex', 'save and cancel remain in a reachable footer')
  console.log('after-drawer', JSON.stringify(drawerMetrics), 'screenshot-sha256', createHash('sha256').update(afterImage).digest('hex'))
  assert.equal(await dialog.getByRole('button', { name: '查看图片：same.png' }).count(), 2, 'same-name images have independent previews')
  await dialog.getByLabel('消息正文').fill('取消操作不应保存')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(current.text, '最初消息')

  await edit.click()
  const reopened = page.getByRole('dialog')
  await reopened.waitFor()
  const body = reopened.getByLabel('消息正文')
  await body.waitFor()
  assert.equal(await body.inputValue(), '最初消息')
  await body.fill('我的未保存草稿')
  await reopened.getByLabel('接收成员').selectOption(memberIds[2])
  const modelField = reopened.locator('.wg-queued-member-settings fieldset').nth(0).locator('input').first()
  await modelField.fill('codex-draft')
  await reopened.locator('.wg-queued-member-settings fieldset').nth(0).locator('select').first().selectOption('max')

  await reopened.getByRole('button', { name: '移除 keep.md' }).click()
  const file = Buffer.from('new file contents')
  await reopened.getByLabel('添加附件').setInputFiles({ name: 'local-draft.md', mimeType: 'text/markdown', buffer: file })
  await reopened.getByText('local-draft.md').waitFor()

  current = {
    ...current, revision: 2, text: '远端已经保存', targetId: memberIds[1],
    settings: { ...current.settings, [memberIds[0]]: { ...current.settings[memberIds[0]], model: 'remote-model', effort: 'low' } },
    documents: [{ name: 'remote.md', content: 'remote file' }],
  }
  await page.evaluate(() => window.qaAdvanceRound(2))
  await reopened.getByRole('alert').filter({ hasText: '版本 2' }).waitFor()
  assert.equal(await body.inputValue(), '我的未保存草稿')
  assert.equal(await reopened.getByLabel('接收成员').inputValue(), memberIds[2])
  assert.equal(await modelField.inputValue(), 'codex-draft')
  assert.equal(await reopened.locator('.wg-queued-member-settings fieldset').nth(0).locator('select').first().inputValue(), 'max')
  await reopened.getByRole('button', { name: '移除 local-draft.md' }).waitFor()
  assert.equal(await reopened.getByRole('button', { name: '移除 remote.md' }).count(), 0)
  assert.equal(getCount, 2, 'a round revision update must not refetch and replace the active draft')
  await reopened.getByRole('button', { name: '保存修改' }).click()
  await reopened.getByRole('alert').filter({ hasText: '版本已变化' }).waitFor()
  assert.equal(received[0].revision, 1, 'save retains the revision used to load this local draft')
  assert.equal(await body.inputValue(), '我的未保存草稿')
  assert.equal(await modelField.inputValue(), 'codex-draft')
  await reopened.getByRole('button', { name: '移除 local-draft.md' }).waitFor()
  await reopened.getByRole('button', { name: '取消', exact: true }).click()
  await reopened.waitFor({ state: 'hidden' })

  await edit.click()
  const latest = page.getByRole('dialog')
  await latest.waitFor()
  const latestBody = latest.getByLabel('消息正文')
  await latestBody.waitFor()
  assert.equal(await latestBody.inputValue(), '远端已经保存')
  await latestBody.fill('已编辑后自动重试')
  await latest.getByLabel('接收成员').selectOption(memberIds[2])
  const latestModelField = latest.locator('.wg-queued-member-settings fieldset').nth(0).locator('input').first()
  await latestModelField.fill('codex-edited')

  await latest.getByRole('button', { name: '移除 remote.md' }).click()
  await latest.getByLabel('添加附件').setInputFiles({ name: 'added.md', mimeType: 'text/markdown', buffer: file })
  await latest.getByText('added.md').waitFor()
  await latest.getByRole('button', { name: '移除 added.md' }).click()
  await latest.getByLabel('添加附件').setInputFiles({ name: 'final.md', mimeType: 'text/markdown', buffer: file })
  await latest.getByText('final.md').waitFor()
  await latest.getByRole('button', { name: '保存修改' }).click()
  await latest.waitFor({ state: 'hidden' })

  assert.equal(patchCount, 3, 'a lost response retries the same idempotent edit after the stale draft conflict')
  assert.equal(received[1].requestId, received[2].requestId)
  assert.equal(received[1].text, '已编辑后自动重试')
  assert.equal(received[1].targetId, memberIds[2])
  assert.deepEqual(received[1].documents.map(document => document.name), ['final.md'])
  assert.deepEqual(received[1].images, originalImages, 'same-name images keep their order and bytes')
  assert.equal(received[1].settings[memberIds[0]].model, 'codex-edited')
  assert.equal(received[1].settings[memberIds[1]].claudePermissionMode, 'acceptEdits')
  assert.equal(received[1].settings[memberIds[2]].deepseekAgentPreset, 'ptc')
  assert.equal(received[1].settings[memberIds[3]].model, 'antigravity-model')
  assert.equal(current.revision, 3)
  await page.evaluate(() => window.qaAdvanceRound(3))
  await edit.click()
  const verify = page.getByRole('dialog')
  await verify.getByLabel('消息正文').waitFor()
  assert.equal(await verify.getByLabel('消息正文').inputValue(), '已编辑后自动重试', 'saved text survives reopening')
  assert.equal(await verify.getByRole('button', { name: '查看图片：same.png' }).count(), 2)
  await verify.getByLabel('消息正文').fill('失败后的本地草稿')
  nextFailure = true
  await verify.getByRole('button', { name: '保存修改' }).click()
  await verify.getByRole('alert').filter({ hasText: '保存失败' }).waitFor()
  assert.equal(await verify.getByLabel('消息正文').inputValue(), '失败后的本地草稿')
  current.status = 'active'
  // The server can start execution before the client receives the new status.
  await verify.getByRole('button', { name: '保存修改' }).click()
  await verify.getByRole('alert').filter({ hasText: '消息已开始' }).waitFor()
  await page.evaluate(() => window.qaAdvanceRound(3, 'active'))
  await verify.locator('.wg-queued-conflict').filter({ hasText: '已开始' }).waitFor()
  assert.equal(await verify.getByRole('alert').filter({ hasText: '消息已开始' }).count(), 1)
  assert(await verify.getByRole('button', { name: '保存修改' }).isDisabled())
  assert.equal(await verify.getByLabel('消息正文').inputValue(), '失败后的本地草稿')
  assert.deepEqual(current.images, originalImages)
  await verify.getByRole('button', { name: '取消', exact: true }).click()
  current.status = 'queued'
  await page.evaluate(() => window.qaAdvanceRound(3, 'queued'))
  await page.setViewportSize({ width: 390, height: 844 })
  await edit.click()
  const mobile = page.getByRole('dialog')
  const mobileBody = mobile.getByLabel('消息正文')
  await mobileBody.waitFor()
  const geometry = await mobile.evaluate(root => {
    const rect = selector => { const r = root.querySelector(selector).getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height, bottom:r.bottom } }
    return { drawer:rect('.app-drawer__header'), title:rect('.app-drawer__title'), body:rect('textarea'), footer:rect('.app-drawer__footer') }
  })
  assert(geometry.drawer.height <= 70 && geometry.title.width > 100, 'phone title is horizontal and compact')
  assert(geometry.body.width > 200 && geometry.body.height >= 120 && geometry.footer.bottom <= 844, 'phone editor and footer fit the viewport')
  await mobileBody.focus()
  await mobileBody.evaluate(element => {
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles:true, data:'' }))
    element.dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, key:'Escape', isComposing:true, keyCode:229 }))
    element.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles:true, data:'中文' }))
  })
  assert.equal(await mobile.isVisible(), true, 'IME Escape does not close editor during composition')
  await page.keyboard.insertText('中文输入')
  await mobileBody.evaluate(element => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles:true, data:'中文输入' })))
  assert((await mobileBody.inputValue()).includes('中文输入'), 'IME committed text reaches the editor')
  await mobile.getByRole('button', { name:'取消', exact:true }).click()
  assert.deepEqual(errors, [])
  console.log('Queued group edit preserves text, parameters, attachments and base revision on remote conflict; cancel, attachment edits and idempotent retry passed')
} finally {
  await browser?.close()
  await server?.close()
  await rm(qa, { recursive: true, force: true })
}
