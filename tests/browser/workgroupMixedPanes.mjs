import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const temp = await mkdtemp(join(tmpdir(), 'devwisp-workgroup-mixed-panes-'))
const groupId = 'mixed-panes-qa'
const groupWorkspaceCwd = '/qa/group-project'
const member = { threadId: 'member-thread', name: '开发成员甲', engine: 'codex', cwd: '/qa', model: 'codex-latest' }
const members = [
  { threadId: 'lead-thread', name: '总负责人', engine: 'codex', cwd: groupWorkspaceCwd, model: 'codex-latest' },
  member,
]
const group = { id: groupId, name: '并窗验收群', revision: 1, members, leaderId: members[0].threadId, status: 'active' }
const job = (id, stage, memberIndex, status, extra = {}) => ({
  id, stage, member: memberIndex, status, title: `${id} 标题`, feedback: '', attempt: 1, ...extra,
})
const queuedRound = {
  id: 'queued-round', groupId, revision: 1, mode: 'chat', text: '待编辑消息', targetId: null,
  createdAt: new Date().toISOString(), members, leader: 1, target: 0, status: 'queued',
  jobs: members.map((_, index) => job(`queued-${index}`, 'chat', index + 1, 'pending')),
  paused: false,
}
const executingQueueRound = { ...queuedRound, status: 'active', jobs: queuedRound.jobs.map(item => ({ ...item, status: 'running', phase: 'agentMessage' })) }
const failedQueueRound = { ...queuedRound, status: 'blocked', jobs: queuedRound.jobs.map(item => ({ ...item, status: 'blocked' })) }
const devRound = {
  id: 'active-round', groupId, revision: 1, mode: 'develop', text: '并行开发的群需求', targetId: null,
  createdAt: new Date().toISOString(), members, leader: 1, target: 0, status: 'active',
  jobs: [
    job('plan-job', 'plan', 1, 'done', { brief: '任务已拆分' }),
    job('work-job', 'work', 2, 'running', { phase: 'fileChange', progress: '正在完成布局', turnId: 'group-file-turn',
      changedFiles: ['src/group-only.ts'], workspace: { kind: 'paths', cwd: '/qa/group-worktree', sourceCwd: '/qa' } }),
    job('review-job', 'review', 1, 'pending'),
  ],
}
const oldTaskRound = {
  ...devRound, id: 'older-active-round', text: '第 31 条历史里的活动任务', createdAt: new Date(0).toISOString(),
  jobs: [
    job('older-plan-job', 'plan', 1, 'done', { brief: '旧需求已拆分' }),
    job('older-work-job', 'work', 2, 'running', { phase: 'fileChange', progress: '旧需求仍在执行' }),
    job('older-review-job', 'review', 1, 'pending'),
  ],
}
const historyFillers = Array.from({ length: 28 }, (_, index) => ({
  ...queuedRound, id: `history-${index + 1}`, text: `近期历史消息 ${index + 1}`,
  createdAt: new Date(index + 1).toISOString(), status: 'complete',
}))
let pageData = { group, rounds: [queuedRound, devRound, ...historyFillers], before: 1 }
let postedGroupMessage
const queueControlActions = []
function updateQueuedRound(round) {
  pageData = { ...pageData, rounds: pageData.rounds.map(item => item.id === queuedRound.id ? round : item) }
}
const overviewData = rounds => ({
  group,
  requirements: [oldTaskRound, ...rounds.filter(round => round.status !== 'complete')],
  teams: [],
  totalReview: { coordinator: members[0].threadId, status: 'active', pending: 1, accepted: 0 },
  resources: { concurrency: 2, running: 1, memberCount: 2 },
})
let vite
let browser
let releaseColdReads = () => {}
let oldRoundReads = 0
const errors = []

const fixture = `
  import React, { useEffect, useMemo, useRef, useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import '${join(repo, 'src/styles.css')}'
  import '${join(repo, 'src/features/workgroups/workgroups.css')}'
  import { ConcurrentChatTabs } from '${join(repo, 'src/components/ConcurrentChatTabs.tsx')}'
  import { ConcurrentChatWindows } from '${join(repo, 'src/components/ConcurrentChatWindows.tsx')}'
  import { GroupChat } from '${join(repo, 'src/features/workgroups/GroupChat.tsx')}'
  import { GroupMemberDrawer } from '${join(repo, 'src/features/workgroups/GroupMemberDrawer.tsx')}'
  import { moveWorkspacePane, readPersistedPaneLayout, resolveDisplayedWorkspacePanes, restoreWorkspacePanes, savePersistedPaneLayout, workspacePaneKey } from '${join(repo, 'src/lib/paneLayout.ts')}'
  const groupId = '${groupId}'
  const group = ${JSON.stringify(group)}
  const member = ${JSON.stringify(member)}
  const engines = ['codex', 'claude-code', 'deepseek-harness', 'antigravity']
  const emptyModels = Object.fromEntries(engines.map(engine => [engine, []]))
  const emptyReasoning = Object.fromEntries(engines.map(engine => [engine, { models: {} }]))
  const settings = () => ({ model: 'codex-latest', effort: 'medium' })
  function ChatPane({ index, draft, setDraft, sent, setSent }) {
    const [files, setFiles] = useState([])
    return <section className="remote-chat qa-single-pane" aria-label={index === 0 ? '单聊窗口' : '成员单聊窗口'}>
      <header>单聊 {index === 0 ? '独立窗口' : '成员对话'}</header>
      <div className="qa-chat-history">{sent.map((text, i) => <p key={i}>{text}</p>)}</div>
      <label>单聊草稿 {index}<textarea aria-label={'单聊草稿 ' + index} value={draft} onChange={event => setDraft(event.target.value)} /></label>
      <label>单聊附件 {index}<input aria-label={'单聊附件 ' + index} type="file" multiple onChange={event => setFiles([...files, ...[...(event.currentTarget.files ?? [])].map(file => file.name)])} /></label>
      <ul aria-label={'单聊附件列表 ' + index}>{files.map(file => <li key={file}>{file}</li>)}</ul>
      <button type="button" onClick={() => { setSent([...sent, draft]); setDraft('') }}>发送单聊消息</button>
    </section>
  }
  function App() {
    const initial = readPersistedPaneLayout()
    const [panes, setPanes] = useState(() => restoreWorkspacePanes(initial))
    const [activeKey, setActiveKey] = useState(initial?.selectedWorkspacePane ?? 'chat:0')
    const [singlePane, setSinglePane] = useState(matchMedia('(max-width: 700px)').matches)
    const [chatDrafts, setChatDrafts] = useState(() => { try { return JSON.parse(sessionStorage.getItem('qa-chat-drafts') || '{}') } catch { return {} } })
    const [chatSent, setChatSent] = useState({})
    const [previewMember, setPreviewMember] = useState(null)
    const paneGrid = useRef(null)
    const remotes = useMemo(() => Array.from({ length: 10 }, (_, index) => ({
      activeThread: { id: 'chat-' + index, name: index === 0 ? '独立单聊' : '成员单聊' }, activeEngine: 'codex',
      messages: [], queuedMessages: [], isRunning: false, runningTurnId: null,
    })), [])
    const activePane = panes.find(pane => workspacePaneKey(pane) === activeKey) ?? { kind: 'chat', index: 0 }
    const displayed = resolveDisplayedWorkspacePanes(panes, activePane, singlePane)
    const multi = !singlePane && panes.length > 1
    useEffect(() => {
      const sync = () => setSinglePane(matchMedia('(max-width: 700px)').matches)
      addEventListener('resize', sync)
      return () => removeEventListener('resize', sync)
    }, [])
    useEffect(() => {
      const openPaneIndexes = panes.filter(pane => pane.kind === 'chat').map(pane => pane.index)
      savePersistedPaneLayout({ openPaneIndexes, selectedPaneIndex: 0, threadIdsByPane: { 0: 'chat-0' }, enginesByPane: { 0: 'codex' }, panes, selectedWorkspacePane: activeKey })
      try { sessionStorage.setItem('qa-chat-drafts', JSON.stringify(chatDrafts)) } catch {}
    }, [panes, activeKey, chatDrafts])
    function activate(pane) { setActiveKey(workspacePaneKey(pane)) }
    function close(pane) {
      const rest = panes.filter(item => workspacePaneKey(item) !== workspacePaneKey(pane))
      const next = rest.length ? rest : [{ kind: 'chat', index: 0 }]
      setPanes(next)
      if (activeKey === workspacePaneKey(pane)) setActiveKey(workspacePaneKey(next[0]))
    }
    function openGroup() {
      const pane = { kind: 'group', groupId }
      setPanes(current => current.some(item => workspacePaneKey(item) === workspacePaneKey(pane)) ? current : [...current, pane])
      setActiveKey(workspacePaneKey(pane))
    }
    function openMemberInPane(item) {
      setPanes(current => current.some(pane => pane.kind === 'chat' && pane.index === 1) ? current : [...current, { kind: 'chat', index: 1 }])
      setActiveKey('chat:1')
      setPreviewMember(null)
    }
    return <main className="remote-shell remote-shell--theme-dark" style={{ width: '100vw', height: '100dvh' }}>
      <div className="qa-controls" style={{ position: 'fixed', zIndex: 100, top: 4, left: 6, display: 'flex', gap: 5 }}>
        <button type="button" onClick={openGroup}>打开群聊</button>
        <button type="button" onClick={() => setPreviewMember(member)}>预览群成员</button>
      </div>
      <section className={'remote-workspace remote-workspace--multi-pane' + (multi && displayed.some(item => item.kind === 'group') && displayed.some(item => item.kind === 'chat') ? ' remote-workspace--mixed' : '')}
        style={{ '--pane-count': displayed.length }}>
        {multi && <ConcurrentChatTabs panes={displayed} activePaneKey={activeKey} groups={[group]} remotes={remotes}
          completedThreadIds={new Set()} gridRef={paneGrid} onActivate={activate} onClose={close}
          onReorder={(source, target, position) => setPanes(current => moveWorkspacePane(current, source, target, position))} />}
        <ConcurrentChatWindows panes={displayed} gridRef={paneGrid} activePaneKey={activeKey} onActivate={activate}
          renderPane={pane => pane.kind === 'group'
            ? <GroupChat token="qa-token" groupId={groupId} settings={settings} models={emptyModels} reasoning={emptyReasoning}
                workflowFloating={multi} onOpenMember={() => {}} onEdit={() => {}} onSidebar={() => {}} onClose={() => close(pane)} />
            : <ChatPane index={pane.index} draft={chatDrafts[pane.index] ?? ''}
                setDraft={value => setChatDrafts(current => ({ ...current, [pane.index]: value }))}
                sent={chatSent[pane.index] ?? []} setSent={value => setChatSent(current => ({ ...current, [pane.index]: value }))} />
          } />
      </section>
      {previewMember && <GroupMemberDrawer token="qa-token" member={previewMember} onClose={() => setPreviewMember(null)} onOpenInPane={openMemberInPane} />}
    </main>
  }
  createRoot(document.getElementById('root')).render(<App />)
`

const realAppFixture = `
  import React, { useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import { DevWispPage } from '${join(repo, 'src/components/DevWispPage.tsx')}'
  import { readThemePreferences } from '${join(repo, 'src/lib/themePreferences.ts')}'
  import { setUiLanguage } from '${join(repo, 'src/lib/uiLanguage.ts')}'
  import { publishLocalUsage } from '${join(repo, 'src/lib/localUsage.ts')}'
  import '${join(repo, 'src/styles.css')}'
  setUiLanguage('zh-CN')
  window.qaSetUiLanguage = setUiLanguage
  window.qaPublishUsage = value => publishLocalUsage('real-qa', value)
  function App() {
    const [theme, setTheme] = useState(() => ({ ...readThemePreferences(), theme: 'dark' }))
    window.qaSetTheme = next => setTheme(current => ({ ...current, theme: next }))
    const noop = () => {}
    return <div className="app-root"><DevWispPage token="real-qa" visible onUnauthorized={noop}
      onUnpair={noop} themePreferences={theme} onThemePreferencesChange={setTheme} /></div>
  }
  createRoot(document.getElementById('root')).render(<App />)
`

try {
  await writeFile(join(temp, 'app.tsx'), fixture)
  await writeFile(join(temp, 'index.html'), '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await writeFile(join(temp, 'real-app.tsx'), realAppFixture)
  await writeFile(join(temp, 'real.html'), '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/real-app.tsx"></script></body></html>')
  await writeFile(join(temp, 'package.json'), '{"type":"module"}')
  const testModules = join(temp, 'node_modules')
  await mkdir(join(testModules, '@base-ui'), { recursive: true })
  await symlink(join(repo, 'node_modules/react'), join(testModules, 'react'), 'dir')
  await symlink(join(repo, 'node_modules/react-dom'), join(testModules, 'react-dom'), 'dir')
  await symlink(join(repo, 'node_modules/lucide-react'), join(testModules, 'lucide-react'), 'dir')
  await symlink(join(repo, 'node_modules/qrcode'), join(testModules, 'qrcode'), 'dir')
  await symlink(join(repo, 'node_modules/@base-ui/react'), join(testModules, '@base-ui/react'), 'dir')
  await symlink(join(repo, 'node_modules/.pnpm/use-sync-external-store@1.7.0_react@19.2.3/node_modules/use-sync-external-store'), join(testModules, 'use-sync-external-store'), 'dir')
  let builtRoot
  if (process.env.DEVWISP_BUILT_QA) {
    builtRoot = join(temp, 'built')
    await build({ root: temp, configFile: false, plugins: [react(), tailwindcss()], logLevel: 'error',
      build: { outDir: builtRoot, rollupOptions: { input: join(temp, 'real.html') } } })
    const assets = await readdir(join(builtRoot, 'assets'))
    const script = assets.find(name => name.startsWith('real-') && name.endsWith('.js'))
    assert(script, 'the isolated formal App build emits its entry bundle')
    console.log('isolated formal App build:', JSON.stringify({ script, sha256: createHash('sha256').update(await readFile(join(builtRoot, 'assets', script))).digest('hex') }))
  }
  vite = await createServer({ root: temp, configFile: false, cacheDir: join(temp, '.vite'), plugins: [react(), tailwindcss()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', 'qrcode', '@base-ui/react', 'use-sync-external-store/shim', 'use-sync-external-store/shim/with-selector'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [temp, repo, '/mnt/data/code/node_modules'] } },
  })
  await vite.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}),
  })
  const address = vite.httpServer.address()
  assert(address && typeof address !== 'string')
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(15000)
  page.setDefaultNavigationTimeout(60000)
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(({ groupId }) => {
    sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0], selectedPaneIndex: 0,
      threadIdsByPane: { 0: 'chat-0' }, enginesByPane: { 0: 'codex' },
      panes: [{ kind: 'chat', index: 0 }, { kind: 'group', groupId }], selectedWorkspacePane: 'chat:0' }))
  }, { groupId })
  await page.route('**/api/**', async route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (pathname === '/api/v1/workgroups' && request.method() === 'GET') return route.fulfill({ json: [group] })
    if (pathname === `/api/v1/workgroups/${groupId}/overview`) return route.fulfill({ json: overviewData(pageData.rounds) })
    if (pathname === `/api/v1/workgroups/${groupId}/rounds/${oldTaskRound.id}`) {
      oldRoundReads += 1
      return route.fulfill({ json: oldTaskRound })
    }
    if (pathname === `/api/v1/workgroups/${groupId}` && request.method() === 'GET') return route.fulfill({ json: pageData })
    if (pathname === `/api/v1/workgroups/${groupId}/rounds/${queuedRound.id}/control` && request.method() === 'POST') {
      const body = request.postDataJSON()
      queueControlActions.push(body)
      updateQueuedRound(executingQueueRound)
      return route.fulfill({ json: executingQueueRound })
    }
    if (pathname === `/api/v1/workgroups/${groupId}/messages` && request.method() === 'POST') {
      postedGroupMessage = request.postDataJSON()
      const round = { ...queuedRound, id: postedGroupMessage.id, revision: 1, text: postedGroupMessage.text, status: 'queued', createdAt: new Date().toISOString() }
      pageData = { ...pageData, rounds: [...pageData.rounds, round] }
      return route.fulfill({ json: round })
    }
    if (pathname === '/api/v1/codex/threads/member-thread' && request.method() === 'GET') {
      return route.fulfill({ json: { id: 'member-thread', engine: 'codex', cwd: '/qa', turns: [{ id: 'member-turn', items: [
        { type: 'userMessage', content: '单聊原始消息' }, { type: 'agentMessage', text: '单聊模型回复' },
      ] }], historySync: { revision: 'qa-rev-1' } } })
    }
    return route.fulfill({ status: 404, json: { detail: `Unhandled QA request ${request.method()} ${pathname}` } })
  })

  await page.goto(`http://127.0.0.1:${address.port}/`)
  await page.getByRole('tab', { name: '独立单聊' }).waitFor().catch(async error => {
    console.error('Browser page errors:', errors)
    console.error('Browser page content:', (await page.locator('body').innerText()).slice(0, 2500))
    throw error
  })
  await page.getByRole('tab', { name: '并窗验收群' }).waitFor()
  assert.equal(await page.locator('.remote-pane-slot').count(), 2, 'chat and group render in the same workspace')
  const assertComposerQueue = async (targetPage, composerSelector) => {
    const composer = targetPage.locator(composerSelector)
    const toggle = composer.locator('.wg-queue__toggle')
    await toggle.waitFor()
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
    const entries = composer.locator('.wg-queue__entry[data-queued="true"] .wg-queue__message')
    await entries.first().waitFor()
    const queuedIds = await entries.evaluateAll(nodes => nodes.map(node => node.dataset.roundId))
    const historyIds = await targetPage.locator('.wg-stream .wg-round').evaluateAll(nodes => nodes.map(node => node.dataset.roundId))
    assert(queuedIds.every(id => id && !historyIds.includes(id)), 'pending group messages stay out of the chat history')
    assert.equal(await targetPage.locator('.wg-conversation .wg-queue').count(), 0)
    const bounds = await composer.evaluate(root => {
      const rect = selector => {
        const box = root.querySelector(selector).getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height }
      }
      return {
        entry: rect('.wg-queue__entry[data-queued="true"] .wg-queue__message'),
        queue: rect('.wg-queue'), editor: rect('textarea'),
      }
    })
    assert(bounds.queue.bottom <= bounds.editor.top + 1, `queue and editor do not overlap (${JSON.stringify(bounds)})`)
    assert(bounds.entry.height > 0 && bounds.entry.left >= bounds.queue.left - 1 && bounds.entry.right <= bounds.queue.right + 1,
      `queued message stays inside the composer queue (${JSON.stringify(bounds)})`)
  }
  const assertQueuePlacement = () => assertComposerQueue(page, '.wg-composer .wg-compose-box')
  await assertQueuePlacement()
  await page.getByRole('tab', { name: '并窗验收群' }).press('Alt+Shift+ArrowLeft')
  await page.waitForFunction(expected => [...document.querySelectorAll('.workspace-pane-tab[data-pane-key]')].map(node => node.dataset.paneKey).join(',') === expected, `group:${groupId},chat:0`)
  await page.getByRole('tab', { name: '并窗验收群' }).press('Alt+Shift+ArrowRight')
  await page.waitForFunction(expected => [...document.querySelectorAll('.workspace-pane-tab[data-pane-key]')].map(node => node.dataset.paneKey).join(',') === expected, `chat:0,group:${groupId}`)

  await page.getByLabel('单聊草稿 0').fill('单聊草稿保留')
  await page.getByLabel('单聊附件 0').setInputFiles({ name: 'single.md', mimeType: 'text/markdown', buffer: Buffer.from('# single') })
  await page.getByRole('list', { name: '单聊附件列表 0' }).getByText('single.md', { exact: true }).waitFor()
  await page.getByLabel('群消息', { exact: true }).fill('群聊草稿保留')
  await page.locator('.wg-file-picker').setInputFiles({ name: 'group.md', mimeType: 'text/markdown', buffer: Buffer.from('# group') })
  await page.locator('.wg-attachment-name strong', { hasText: 'group.md' }).waitFor()
  await page.getByRole('button', { name: '编辑排队消息' }).waitFor()
  assert.equal(await page.getByLabel('单聊草稿 0').inputValue(), '单聊草稿保留')
  assert.equal(await page.getByLabel('群消息', { exact: true }).inputValue(), '群聊草稿保留')

  await page.getByRole('button', { name: '发送单聊消息' }).click()
  await page.getByText('单聊草稿保留', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('群消息', { exact: true }).inputValue(), '群聊草稿保留', 'sending in the chat pane does not clear the group draft')
  await page.getByRole('button', { name: '发送群消息' }).click()
  await page.locator('.wg-compose-box .wg-queue__message').getByText('群聊草稿保留', { exact: true }).waitFor()
  assert.equal(postedGroupMessage?.text, '群聊草稿保留', 'the group composer sends its own draft')
  assert.equal(postedGroupMessage?.documents?.[0]?.name, 'group.md', 'the group composer sends its own attachment')

  const launcher = page.getByRole('button', { name: '查看全部任务' })
  await launcher.click()
  const progress = page.getByRole('dialog', { name: '任务进展' })
  await progress.waitFor()
  const overview = progress.locator('.wg-overview')
  await overview.waitFor()
  await overview.locator('.wg-overview-root__copy strong').getByText('总负责人', { exact: true }).waitFor()
  const oldRequirement = overview.locator('[data-round-id="older-active-round"]')
  await oldRequirement.locator('.wg-overview-expand').click()
  await oldRequirement.locator('.wg-overview-person--action').filter({ hasText: '开发成员甲' }).click()
  const oldProgress = progress
  await oldProgress.waitFor()
  const oldRoundPanel = oldProgress.locator('.wg-progress-round[data-round-id="older-active-round"]')
  await oldRoundPanel.locator('.wg-node[aria-current="step"]').filter({ hasText: '开发成员甲' }).waitFor()
  assert(oldRoundReads >= 1, 'overview loads a requirement outside the latest 30 chat-history rounds')
  assert.equal(await oldRoundPanel.locator('.wg-node').count(), oldTaskRound.jobs.length, 'the old round detail contains its real jobs')
  await oldProgress.locator('.app-drawer__close').click()
  await oldProgress.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.classList.contains('wg-workflow-launcher'))
  await page.getByRole('button', { name: '查看全部任务' }).click()
  await progress.waitFor()
  await progress.locator('.wg-view-switch').getByRole('button', { name: '工作流', exact: true }).click()
  const unifiedCanvas = progress.locator('.wg-canvas:visible')
  await unifiedCanvas.locator('.wg-surface').waitFor()
  assert.equal(await progress.locator('.wg-surface:visible').count(), 1, 'the floating panel has one workflow surface')
  assert.equal(await progress.locator('.app-drawer__freeform-resize').count(), 8, 'workflow floating windows expose all resize edges and corners')
  const originalWindow = await progress.boundingBox()
  const corner = await progress.locator('[data-edge="bottom-right"]').boundingBox()
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
  await page.mouse.down()
  await page.mouse.move(corner.x + corner.width / 2 + 80, corner.y + corner.height / 2 + 40, { steps: 12 })
  await page.mouse.up()
  const resizedWindow = await progress.boundingBox()
  assert(Math.abs(resizedWindow.width - originalWindow.width - 80) < 1, 'dragging the workflow corner changes its width')
  assert(Math.abs(resizedWindow.height - originalWindow.height - 40) < 1, 'dragging the workflow corner changes its height')
  await progress.locator('[data-edge="right"]').press('ArrowLeft')
  await progress.locator('[data-edge="bottom"]').press('ArrowUp')
  const rememberedWindow = await progress.boundingBox()
  await progress.locator('.app-drawer__close').click()
  await progress.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.classList.contains('wg-workflow-launcher'))
  await page.getByRole('button', { name: '查看全部任务' }).click()
  await progress.waitFor()
  const reopenedWindow = await progress.boundingBox()
  assert(Math.abs(reopenedWindow.width - rememberedWindow.width) < 1 && Math.abs(reopenedWindow.height - rememberedWindow.height) < 1,
    'workflow width and height are restored on reopening')
  await progress.locator('.wg-view-switch').getByRole('button', { name: '工作流', exact: true }).click()
  await unifiedCanvas.locator('.wg-surface').waitFor()
  await progress.getByRole('button', { name: '铺满窗口', exact: true }).click()
  assert(Math.abs((await progress.boundingBox()).width - page.viewportSize().width + 16) < 1)
  const maximizedCanvas = await unifiedCanvas.boundingBox()
  assert(maximizedCanvas.width > rememberedWindow.width - 20 && maximizedCanvas.height > rememberedWindow.height - 110, 'the shared canvas fills the maximized panel')
  await unifiedCanvas.getByRole('button', { name: '适应画布' }).click()
  await unifiedCanvas.getByRole('button', { name: '放大画布' }).click()
  await progress.getByRole('button', { name: '还原浮窗', exact: true }).click()
  assert(Math.abs((await progress.boundingBox()).height - rememberedWindow.height) < 1, 'maximize and restore preserve the chosen workflow height')
  assert((await unifiedCanvas.boundingBox()).width < maximizedCanvas.width, 'the shared canvas follows the restored panel')
  await page.keyboard.press('Alt+a')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(180)
  assert(await progress.isVisible(), 'capture shortcut and its trailing Escape keep the workflow visible')
  await page.keyboard.press('Alt+Escape')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(180)
  assert(await progress.isVisible(), 'handing focus to the capture tool keeps the workflow visible')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.keyboard.press('Escape')
  await progress.waitFor({ state: 'detached' })

  // Keep fixture buttons clear of the real tab close target across font metrics.
  await page.locator('.qa-controls').evaluate(element => { element.style.top = 'auto'; element.style.bottom = '12px' })
  await page.getByRole('tab', { name: '并窗验收群' }).locator('xpath=..').getByRole('button', { name: '关闭窗口 并窗验收群' }).click()
  await page.getByRole('tab', { name: '并窗验收群' }).waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '打开群聊' }).click()
  await page.getByRole('tab', { name: '并窗验收群' }).waitFor()
  assert.equal(await page.getByLabel('群消息', { exact: true }).inputValue(), '', 'sent group draft is cleared after delivery')

  await page.reload()
  await page.locator('.qa-controls').evaluate(element => { element.style.top = 'auto'; element.style.bottom = '12px' })
  await page.getByRole('tab', { name: '并窗验收群' }).waitFor()
  assert.equal(await page.getByRole('tab').count(), 2, 'refresh restores the mixed pane layout')
  await page.getByRole('tab', { name: '并窗验收群' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByLabel('群消息', { exact: true }).waitFor()
  await page.waitForFunction(() => document.querySelector('.wg-chat')?.clientWidth < 760)
  await assertQueuePlacement()
  const phoneLauncher = page.getByRole('button', { name: '查看全部任务' })
  await phoneLauncher.click()
  await progress.waitFor()
  await progress.locator('.wg-overview').waitFor()
  const phoneOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert(phoneOverflow <= 1, `phone workflow overlay must not create horizontal page overflow (${phoneOverflow}px)`)
  await progress.locator('.app-drawer__close').click()
  await progress.waitFor({ state: 'detached' })
  await page.waitForFunction(() => document.activeElement?.classList.contains('wg-workflow-launcher'))

  await page.setViewportSize({ width: 844, height: 390 })
  await page.getByLabel('群消息', { exact: true }).waitFor()
  await page.getByRole('button', { name: '查看全部任务' }).click()
  await progress.waitFor()
  await progress.locator('.wg-overview').waitFor()
  const landscapeOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert(landscapeOverflow <= 1, `landscape workflow overlay must not create horizontal page overflow (${landscapeOverflow}px)`)
  await progress.locator('.app-drawer__close').click()
  await progress.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '预览群成员' }).click()
  const memberDrawer = page.getByRole('dialog', { name: '开发成员甲' })
  await memberDrawer.waitFor()
  await memberDrawer.getByText('单聊原始消息', { exact: true }).waitFor()
  await memberDrawer.getByRole('button', { name: '在并窗继续单聊' }).click()
  await page.getByRole('tab', { name: '成员单聊' }).waitFor()
  assert.equal(await page.locator('.remote-pane-slot').count(), 3, 'member preview can continue in a separate chat pane')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('tab', { name: '并窗验收群' }).click()
  await assertQueuePlacement()
  updateQueuedRound(executingQueueRound)
  await page.evaluate(group => window.dispatchEvent(new Event(`devwisp:workgroups.progress:${group}`)), groupId)
  const executingMessage = page.locator(`.wg-stream .wg-round[data-round-id="${queuedRound.id}"]`)
  await executingMessage.getByText('正在生成回复', { exact: true }).first().waitFor()
  updateQueuedRound(failedQueueRound)
  await page.evaluate(group => window.dispatchEvent(new Event(`devwisp:workgroups.progress:${group}`)), groupId)
  const failedMessage = page.locator(`.wg-stream .wg-round[data-round-id="${queuedRound.id}"]`)
  await failedMessage.getByRole('button', { name: '重试', exact: true }).waitFor()
  const retryResponse = page.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `/api/v1/workgroups/${groupId}/rounds/${queuedRound.id}/control`)
  await failedMessage.getByRole('button', { name: '重试', exact: true }).click()
  assert.equal((await retryResponse).status(), 200)
  await page.evaluate(group => window.dispatchEvent(new Event(`devwisp:workgroups.progress:${group}`)), groupId)
  await executingMessage.getByText('正在生成回复', { exact: true }).first().waitFor()
  assert.deepEqual(queueControlActions.map(item => item.action), ['retry'])
  await assertQueuePlacement()

  const realPage = await browser.newPage({ viewport: { width: 1800, height: 980 }, reducedMotion: 'reduce' })
  if (builtRoot) await realPage.route(/\/(?:real\.html|assets\/[^?]+)(?:\?.*)?$/, async route => {
    const path = new URL(route.request().url()).pathname
    const contentType = path.endsWith('.js') ? 'application/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.html') ? 'text/html' : 'application/octet-stream'
    await route.fulfill({ body: await readFile(join(builtRoot, path)), contentType })
  })
  realPage.setDefaultTimeout(20000)
  realPage.setDefaultNavigationTimeout(60000)
  async function restoreSinglePaneMode() {
    await realPage.evaluate(() => {
      const layout = JSON.parse(sessionStorage.getItem('devwisp.pane-layout'))
      sessionStorage.setItem('qa:legacy-concurrency-layout', JSON.stringify({ ...layout, concurrentEnabled: false }))
    })
    await realPage.reload()
  }
  const realErrors = []
  const realConsoleErrors = []
  let realOldRoundReads = 0
  let realGroupRounds = [queuedRound, devRound]
  let singleTaskOverview = false
  let groupFileRevision = 1
  const singleChatHistory = {
    id: 'real-chat-0', name: '真实单聊', engine: 'codex', cwd: '/qa', status: { type: 'idle' },
    turns: [{ id: 'single-file-turn', status: 'completed', items: [
      { id: 'single-user', type: 'userMessage', content: '完成单聊文件修改' },
      { id: 'single-files', type: 'fileChange', status: 'completed', changes: [{ path: 'src/single-only.ts', kind: 'update',
        additions: 2, deletions: 1, diff: '@@ -1 +1,2 @@\n-before\n+after\n+extra' }] },
      { id: 'single-reply', type: 'agentMessage', text: '单聊文件修改完成' },
    ] }], historySync: { revision: 'real-qa-rev' },
  }
  let realQueuedMessage = {
    ...queuedRound, settings: { [members[1].threadId]: { model: 'codex-latest', effort: 'high' } },
    images: [], documents: [{ name: 'queue-note.md', content: 'queued attachment survives editing' }],
  }
  const queuedEditSubmissions = []
  const realGroupPosts = []
  const acceptedGroupSubmissions = new Map()
  const realChatRequests = []
  const usageReads = []
  const workspaceReads = []
  const workspaceFileReads = []
  const groupTerminalConnections = []
  let usageRevision = 1, memberExtraTokens = 0
  let coldGroupResult = 'failed'
  let releaseColdList, releaseColdHistory, releaseColdThreads
  const coldListGate = new Promise(resolve => { releaseColdList = resolve })
  const coldHistoryGate = new Promise(resolve => { releaseColdHistory = resolve })
  const coldThreadsGate = new Promise(resolve => { releaseColdThreads = resolve })
  releaseColdReads = () => { releaseColdList(); releaseColdHistory(); releaseColdThreads() }
  let notifyFirstGroupPost
  const firstGroupPostStarted = new Promise(resolve => { notifyFirstGroupPost = resolve })
  let releaseFirstGroupPost
  let notifySecondGroupPost
  const secondGroupPostStarted = new Promise(resolve => { notifySecondGroupPost = resolve })
  let releaseSecondGroupPost
  let notifyThirdGroupPost
  const thirdGroupPostStarted = new Promise(resolve => { notifyThirdGroupPost = resolve })
  let releaseThirdGroupPost
  let notifyFourthGroupPost
  const fourthGroupPostStarted = new Promise(resolve => { notifyFourthGroupPost = resolve })
  let releaseFourthGroupPost
  let notifyPdfUploadStarted
  const pdfUploadStarted = new Promise(resolve => { notifyPdfUploadStarted = resolve })
  let releasePdfUpload
  let notifyChatRequestStarted
  const chatRequestStarted = new Promise(resolve => { notifyChatRequestStarted = resolve })
  let releaseChatRequest
  realPage.on('pageerror', error => realErrors.push(error.stack || error.message))
  realPage.on('console', message => { if (message.type() === 'error') realConsoleErrors.push(message.text()) })
  await realPage.addInitScript(({ groupId }) => {
    const legacyLayout = sessionStorage.getItem('qa:legacy-concurrency-layout')
    if (legacyLayout) {
      sessionStorage.removeItem('qa:legacy-concurrency-layout')
      for (const store of [sessionStorage, localStorage]) store.setItem('devwisp.pane-layout', legacyLayout)
    }
    if (sessionStorage.getItem('qa:real-page-seeded')) return
    sessionStorage.setItem('qa:real-page-seeded', 'yes')
    sessionStorage.setItem('devwisp.active-workgroup', groupId)
    sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({ openPaneIndexes: [0, 1, 2], selectedPaneIndex: 0,
      threadIdsByPane: { 0: 'real-chat-0', 1: 'real-chat-1', 2: 'real-chat-2' }, enginesByPane: { 0: 'codex', 1: 'codex', 2: 'codex' },
      panes: [{ kind: 'group', groupId }, { kind: 'chat', index: 0 }, { kind: 'chat', index: 1 }, { kind: 'chat', index: 2 }],
      selectedWorkspacePane: `group:${groupId}` }))
  }, { groupId })
  realPage.routeWebSocket('**', socket => {
    socket.onMessage(message => {
      const request = JSON.parse(String(message))
      if (request.type === 'codex.client.hello') {
        socket.send(JSON.stringify({ type: 'connection', available: true, connected: true, workspace: '/qa' }))
      } else if (request.type === 'terminal.connect') {
        groupTerminalConnections.push(request)
        socket.send(JSON.stringify({ type: 'ready', cwd: request.cwd, shell: 'bash' }))
      } else if (request.type === 'codex.subscribe') {
        socket.send(JSON.stringify({ type: 'subscribed', thread_id: request.thread_id || request.threadId }))
      }
    })
  })
  realPage.route('**/api/**', async route => {
    const request = route.request()
    const path = decodeURIComponent(new URL(request.url()).pathname)
    if (path === '/api/v1/workgroups' && request.method() === 'GET') {
      await coldListGate
      return route.fulfill(coldGroupResult === 'failed' ? { status: 503, json: { detail: 'QA delayed group list failed' } }
        : { json: [group] }).catch(() => {})
    }
    if (path === `/api/v1/workgroups/${groupId}/overview`) return route.fulfill({ json: singleTaskOverview
      ? { ...overviewData(realGroupRounds), requirements: [devRound] } : overviewData(realGroupRounds) })
    if (path === `/api/v1/workgroups/${groupId}` && request.method() === 'GET') {
      await coldHistoryGate
      return route.fulfill({ json: { group, rounds: realGroupRounds, before: null } }).catch(() => {})
    }
    if (path === `/api/v1/workgroups/${groupId}/rounds/${queuedRound.id}/queued-message` && request.method() === 'GET') {
      return route.fulfill({ json: structuredClone(realQueuedMessage) })
    }
    if (path === `/api/v1/workgroups/${groupId}/rounds/${queuedRound.id}/queued-message` && request.method() === 'PATCH') {
      const body = request.postDataJSON()
      queuedEditSubmissions.push(body)
      if (body.revision !== realQueuedMessage.revision) return route.fulfill({ status: 409, json: { detail: '队列消息版本已变化' } })
      realQueuedMessage = { ...realQueuedMessage, ...body, revision: realQueuedMessage.revision + 1 }
      delete realQueuedMessage.requestId
      realGroupRounds = realGroupRounds.map(round => round.id === realQueuedMessage.id ? realQueuedMessage : round)
      return route.fulfill({ json: structuredClone(realQueuedMessage) })
    }
    if (path === `/api/v1/workgroups/${groupId}/messages` && request.method() === 'POST') {
      const submission = request.postDataJSON()
      realGroupPosts.push(submission)
      let accepted = acceptedGroupSubmissions.get(submission.id)
      if (!accepted) {
        accepted = { ...queuedRound, id: submission.id, text: submission.text, mode: submission.mode,
          targetId: submission.targetId, status: 'queued', createdAt: new Date().toISOString() }
        acceptedGroupSubmissions.set(submission.id, accepted)
        realGroupRounds = [...realGroupRounds, accepted]
      }
      if (realGroupPosts.length === 1) {
        notifyFirstGroupPost(submission)
        await new Promise(resolve => { releaseFirstGroupPost = resolve })
        return route.fulfill({ status: 503, json: { detail: 'QA response lost after server acceptance' } })
      }
      if (realGroupPosts.length === 2) {
        notifySecondGroupPost(submission)
        await new Promise(resolve => { releaseSecondGroupPost = resolve })
      }
      if (realGroupPosts.length === 3) {
        notifyThirdGroupPost(submission)
        await new Promise(resolve => { releaseThirdGroupPost = resolve })
        return route.fulfill({ status: 503, json: { detail: 'QA response lost after server acceptance' } })
      }
      if (realGroupPosts.length === 4) {
        notifyFourthGroupPost(submission)
        await new Promise(resolve => { releaseFourthGroupPost = resolve })
      }
      return route.fulfill({ json: accepted })
    }
    if (/^\/api\/v1\/codex\/pdf-attachments\/receipts\/[^/]+$/.test(path) && request.method() === 'GET') {
      const requestId = path.split('/').at(-1)
      return route.fulfill({ json: { request_id: requestId, server_instance: 'qa-instance', state: 'missing' } })
    }
    if (path === '/api/v1/codex/pdf-attachments' && request.method() === 'POST') {
      notifyPdfUploadStarted()
      await new Promise(resolve => { releasePdfUpload = resolve })
      const requestId = new URL(request.url()).searchParams.get('request_id')
      return route.fulfill({ json: { request_id: requestId, attachment_id: 'qa-group-pdf', name: 'group-attachment.pdf', size: request.postDataBuffer()?.length ?? 17 } })
    }
    if (path === `/api/v1/workgroups/${groupId}/rounds/${oldTaskRound.id}`) {
      realOldRoundReads += 1
      return route.fulfill({ json: oldTaskRound })
    }
    if (path.startsWith(`/api/v1/workgroups/${groupId}/rounds/`) && path.includes('/jobs/')) {
      const id = path.split('/').at(-1)
      const selectedJob = oldTaskRound.jobs.find(item => item.id === id) ?? devRound.jobs.find(item => item.id === id)
      return route.fulfill({ json: { job: { ...selectedJob, instruction: singleTaskOverview ? '长记录内容与路径 /qa/project/path\n'.repeat(500) : '真实单聊入口任务详情', scope: [], reason: '' },
        thread: id === 'work-job' ? { id: 'member-thread', turns: [{ id: 'group-file-turn', status: 'inProgress', items: [
          { id: 'group-files', type: 'fileChange', status: 'inProgress', changes: [{ path: 'src/group-only.ts', kind: 'update',
            additions: groupFileRevision, deletions: 1, diff: groupFileRevision === 1
              ? '@@ -1 +1 @@\n-old-group\n+new-group' : '@@ -1 +1,2 @@\n-old-group\n+new-group\n+live-update' }] },
        ] }] } : null } })
    }
    if (path === '/api/v1/watchdog') return route.fulfill({ json: {
      revision: 0, settings: { instanceId: null, paused: true, until: null, timezone: 'UTC', briefingTime: '08:00', targets: [] },
      events: [], before: null, lastCheckAt: null, nextCheckAt: null, lastSuccessAt: null, stale: true, attention: 0,
      error: null, observations: [], briefings: [],
    } })
    if (path === '/api/v1/codex/threads' && request.method() === 'GET') return route.fulfill({ json: [
      { id: 'real-chat-0', name: '真实单聊', engine: 'codex', cwd: '/qa', updatedAt: new Date().toISOString() },
      { id: 'real-chat-1', name: '右键并窗单聊', engine: 'codex', cwd: '/qa', updatedAt: new Date().toISOString() },
    ] })
    if (path === '/api/v1/codex/threads/real-chat-0' || path === '/api/v1/codex/threads/real-chat-0/resume') {
      await coldThreadsGate
      return route.fulfill({ json: singleChatHistory }).catch(() => {})
    }
    if (path === '/api/v1/codex/threads/lead-thread' || path === '/api/v1/codex/threads/lead-thread/resume') {
      return route.fulfill({ json: { id: 'lead-thread', name: '总负责人', engine: 'codex',
        cwd: groupWorkspaceCwd, status: { type: 'idle' }, turns: [], historySync: { revision: 'group-lead' } } })
    }
    if (/^\/api\/v1\/codex\/threads\/real-chat-[1-8](\/resume)?$/.test(path)) {
      await coldThreadsGate
      const id = path.split('/')[5]
      return route.fulfill({ json: { id, name: id === 'real-chat-1' ? '右键并窗单聊' : '加载中的第三单聊', engine: 'codex',
        cwd: '/qa', status: { type: 'idle' }, turns: [], historySync: { revision: 'real-qa-rev-extra' } } }).catch(() => {})
    }
    if (path === '/api/v1/codex/threads/real-chat-0/turns' && request.method() === 'POST') {
      realChatRequests.push({ path, body: request.postDataJSON() })
      notifyChatRequestStarted(realChatRequests.at(-1))
      await new Promise(resolve => { releaseChatRequest = resolve })
      return route.fulfill({ json: { turn_id: `real-turn-${realChatRequests.length}` } })
    }
    if (path === '/api/v1/codex/queue/real-chat-0/submit' && request.method() === 'POST') {
      realChatRequests.push({ path, body: request.postDataJSON() })
      notifyChatRequestStarted(realChatRequests.at(-1))
      await new Promise(resolve => { releaseChatRequest = resolve })
      return route.fulfill({ json: { queue: [], sent: true } })
    }
    if (path === '/api/v1/codex/status') return route.fulfill({ json: { available: true, connected: true, workspace: '/qa' } })
    if (path.endsWith('/models')) return route.fulfill({ json: [] })
    if (path.endsWith('/questions') || path.endsWith('/permissions') || path.endsWith('/mcp/approvals')) return route.fulfill({ json: { requests: [], approvals: [] } })
    if (path.endsWith('/pins')) return route.fulfill({ json: { thread_ids: [] } })
    if (path.includes('/queue/')) return route.fulfill({ json: { queue: [], thread_ids: [] } })
    if (path.endsWith('/translated-inputs')) return route.fulfill({ json: { messages: [] } })
    if (path.endsWith('/translation/config')) return route.fulfill({ json: { providers: {} } })
    if (path.endsWith('/workspace/tree')) {
      const query = new URL(request.url()).searchParams
      const cwd = query.get('cwd')
      const directory = query.get('path') || ''
      workspaceReads.push(cwd)
      return route.fulfill({ json: { cwd, path: directory, truncated: false, nextOffset: null,
        entries: cwd === groupWorkspaceCwd ? directory === 'tools' ? [
          { name: 'build.sh', path: 'tools/build.sh', kind: 'file', size: 18 },
        ] : [
          { name: 'group-note.md', path: 'group-note.md', kind: 'file', size: 18 },
          { name: 'tools', path: 'tools', kind: 'directory' },
        ] : [] } })
    }
    if (path.endsWith('/workspace/file')) {
      const query = new URL(request.url()).searchParams
      workspaceFileReads.push({ cwd: query.get('cwd'), path: query.get('path') })
      return route.fulfill({ json: { path: query.get('path'), content: 'Group workspace note.', size: 21, revision: 'group-file-1' } })
    }
    if (path.endsWith('/usage/local')) {
      const query = new URL(request.url()).searchParams
      const threadId = query.get('thread_id') || undefined
      const totalTokens = threadId === 'lead-thread' ? 1200 : threadId === 'member-thread' ? 2300 + memberExtraTokens
        : threadId ? 71 : Number(query.get('since')) > 0 ? 2222 : 99999
      const totals = { turns: 1, reportedTurns: 1, missingTurns: 0, partialTurns: 0, activeTurns: 0,
        inputTokens: totalTokens - 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, totalTokens }
      usageReads.push({ threadId, engine: query.get('engine') })
      return route.fulfill({ json: { enabledAt: 1, revision: usageRevision, threadId, totals, turns: [],
        models: [{ model: 'qa-model', ...totals }], engines: [{ engine: 'codex', ...totals }], daily: [], modelOptions: ['qa-model'], offset: 0, limit: 50 } })
    }
    if (path.includes('/status') || path.includes('/runtime')) return route.fulfill({ json: { available: false, connected: false, installed: false, hasApiKey: false } })
    return route.fulfill({ json: {} })
  })
  await realPage.goto(`http://127.0.0.1:${address.port}/real.html`)
  const coldInput = realPage.locator('.wg-shared-composer-adapter textarea')
  const coldSend = realPage.locator('.wg-shared-composer-adapter .send-button')
  const assertColdDockVisible = async () => {
    await coldInput.waitFor()
    const box = await coldInput.boundingBox()
    assert(box && box.height > 0 && box.y >= 0 && box.y + box.height <= realPage.viewportSize().height,
      'the shared input remains inside the viewport while four restored panes are loading')
    assert.equal(await realPage.locator('.remote-pane-slot').count(), 4)
    assert.equal(await realPage.locator('.shared-workspace-composer textarea:visible').count(), 1)
  }
  await assertColdDockVisible()
  await coldInput.fill('四窗刷新期间保留群草稿')
  await realPage.waitForFunction(() => document.querySelector('.wg-shared-composer-adapter .image-input')?.disabled === false)
  await coldInput.evaluate(editor => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 2
    const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), char => char.charCodeAt(0))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([bytes], 'refresh.png', { type: 'image/png' }))
    editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  })
  await realPage.locator('.wg-shared-composer-adapter .composer-image').waitFor()
  assert.equal(await coldSend.isDisabled(), true, 'pending group metadata cannot dispatch to an unconfirmed recipient')
  await coldInput.press('Control+Enter')
  assert.equal(realGroupPosts.length, 0)
  assert.equal(realChatRequests.length, 0)
  await realPage.reload()
  await assertColdDockVisible()
  await realPage.waitForFunction(() => document.querySelector('.wg-shared-composer-adapter textarea')?.value === '四窗刷新期间保留群草稿')
  await realPage.locator('.wg-shared-composer-adapter .composer-image').waitFor()
  await coldInput.evaluate(editor => { editor.dataset.qaRefreshIdentity = 'retained' })
  releaseColdList()
  await realPage.getByText('群聊加载失败，草稿已保留，请重新加载。', { exact: true }).waitFor()
  await assertColdDockVisible()
  assert.equal(await coldInput.inputValue(), '四窗刷新期间保留群草稿')
  assert.equal(await coldSend.isDisabled(), true)
  coldGroupResult = 'ready'
  await realPage.getByRole('button', { name: '重新加载', exact: true }).click()
  await realPage.waitForFunction(() => document.querySelector('.wg-shared-composer-adapter .send-button')?.disabled === false)
  assert.equal(await coldInput.getAttribute('data-qa-refresh-identity'), 'retained', 'loading group metadata does not remount the input')
  assert.equal(await coldInput.inputValue(), '四窗刷新期间保留群草稿')
  assert.equal(await realPage.locator('.wg-shared-composer-adapter .composer-image').count(), 1)
  await assertColdDockVisible()
  releaseColdHistory()
  releaseColdThreads()
  await realPage.locator('.workspace-pane-tab[data-pane-key="chat:1"] .workspace-pane-tab__close').click()
  await realPage.locator('.workspace-pane-tab[data-pane-key="chat:2"] .workspace-pane-tab__close').click()
  await realPage.getByRole('tab', { name: '并窗验收群' }).press('Alt+Shift+ArrowRight')
  await coldInput.fill('')
  await realPage.locator('.wg-shared-composer-adapter .composer-image__remove').click()
  await realPage.getByRole('tab', { name: '真实单聊' }).waitFor().catch(async error => {
    console.error('Real DevWispPage errors:', realErrors)
    console.error('Real DevWispPage console:', realConsoleErrors.slice(0, 20))
    console.error('Real DevWispPage content:', (await realPage.locator('body').innerText()).slice(0, 2500))
    throw error
  })
  await realPage.getByRole('tab', { name: '并窗验收群' }).waitFor()
  assert.equal(await realPage.locator('.remote-pane-slot').count(), 2, 'the real DevWispPage keeps its native chat and group pane side by side')
  await realPage.locator('.remote-pane-slot .wg-chat').waitFor()
  await realPage.locator('.remote-pane-slot .remote-chat').waitFor()
  const assertRealQueueLayout = () => assertComposerQueue(realPage, '.shared-workspace-composer__content .composer-input-stack__body')
  await realPage.setViewportSize({ width: 1440, height: 950 })
  await assertRealQueueLayout()
  const queuedEditPath = `/api/v1/workgroups/${groupId}/rounds/${queuedRound.id}/queued-message`
  const queuedEditor = realPage.locator('.shared-workspace-composer__content')
  const queuedText = queuedEditor.getByRole('textbox', { name: '编辑排队消息', exact: true })
  const firstQueueRead = realPage.waitForResponse(response => response.request().method() === 'GET'
    && new URL(response.url()).pathname === queuedEditPath)
  await realPage.getByRole('button', { name: '编辑排队消息' }).first().click()
  assert.equal((await firstQueueRead).status(), 200, 'the real DevWispPage queue editor reads through the registered queued-message route')
  await queuedText.waitFor()
  assert.equal(await realPage.getByRole('dialog', { name: '编辑排队消息' }).count(), 0)
  assert.equal(await queuedText.inputValue(), '待编辑消息')
  await queuedText.fill('真实页面已保存的排队消息')
  // Simulate a target change from workspace navigation while the editor is open.
  const switchPane = key => realPage.locator(`.workspace-pane-tab[data-pane-key="${key}"]`).getByRole('tab').evaluate(tab => tab.click())
  await switchPane('chat:0')
  await realPage.locator('.shared-workspace-composer[data-target-pane="chat:0"]').waitFor()
  await switchPane(`group:${groupId}`)
  await realPage.locator(`.shared-workspace-composer[data-target-pane="group:${groupId}"]`).waitFor()
  await queuedText.waitFor()
  assert.equal(await queuedText.inputValue(), '真实页面已保存的排队消息', 'switching targets preserves the unsaved queue edit')
  const firstQueueSave = realPage.waitForResponse(response => response.request().method() === 'PATCH'
    && new URL(response.url()).pathname === queuedEditPath)
  await queuedText.press('Enter')
  assert.equal((await firstQueueSave).status(), 200, 'the real DevWispPage queue editor saves through the application route')
  assert.equal(queuedEditSubmissions.length, 1)
  assert.equal(queuedEditSubmissions[0].text, '真实页面已保存的排队消息')
  assert.equal(realQueuedMessage.id, queuedRound.id, 'editing preserves the original queue position identity')
  assert.equal(realQueuedMessage.revision, 2)
  assert.deepEqual(realQueuedMessage.documents.map(item => item.name), ['queue-note.md'])
  await queuedText.waitFor({ state: 'detached' })
  if (await realPage.locator('.wg-queue__toggle[aria-expanded="false"]:visible').count()) await realPage.locator('.wg-queue__toggle[aria-expanded="false"]:visible').click()
  const secondQueueRead = realPage.waitForResponse(response => response.request().method() === 'GET'
    && new URL(response.url()).pathname === queuedEditPath)
  await realPage.getByRole('button', { name: '编辑排队消息' }).first().click()
  assert.equal((await secondQueueRead).status(), 200)
  await queuedText.waitFor()
  assert.equal(await queuedText.inputValue(), '真实页面已保存的排队消息',
    'reopening the editor reloads the saved server response instead of showing Not Found or stale text')
  await queuedEditor.getByRole('button', { name: '取消修改排队消息' }).click()
  await queuedText.waitFor({ state: 'detached' })
  const sharedContent = realPage.locator('.shared-workspace-composer__content')
  await sharedContent.locator('.wg-queue__toggle[aria-expanded="true"]').click()
  const assertSharedTarget = async (paneKey, label) => {
    await realPage.waitForFunction(({ paneKey, label }) => document.querySelector('.shared-workspace-composer')?.getAttribute('data-target-pane') === paneKey
      && [...document.querySelectorAll('.shared-workspace-composer__content .composer-target-pill strong')].some(node => node.getClientRects().length && node.textContent === label), { paneKey, label })
    const inputs = sharedContent.locator('textarea:visible')
    assert.equal(await inputs.count(), 1, `${paneKey} exposes exactly one visible composer`)
    assert.equal(await sharedContent.locator('.composer-target-pill:visible').count(), 1, 'the shared input shows one sending target')
    assert.equal(await sharedContent.locator('.composer-target-pill:visible strong').innerText(), label)
    assert.equal(await sharedContent.locator('.shared-workspace-composer__target').count(), 0, 'the redundant target heading is removed')
    await realPage.waitForFunction(expected => {
      const frames = [...document.querySelectorAll('.remote-pane-slot .conversation-pane--active > .conversation-pane__breath')]
      const panes = document.querySelectorAll('.remote-pane-slot')
      return panes.length === 1 ? frames.length === 0 : frames.length === 1
        && frames[0].closest('.remote-pane-slot')?.getAttribute('data-pane-key') === expected
    }, paneKey)
  }
  const assertGroupFooterRow = async () => {
    const layout = await sharedContent.locator('.message-composer--group .message-composer__footer').evaluate(footer => {
      const selectors = ['.wg-modes', '.wg-recipient-select', '.wg-preferences-toggle', '.attach-button', '.send-button']
      const boxes = selectors.map(selector => {
        const box = footer.querySelector(selector).getBoundingClientRect()
        return { selector, center: box.top + box.height / 2, top: box.top, bottom: box.bottom, left: box.left, right: box.right, width: box.width }
      })
      const bounds = footer.getBoundingClientRect()
      return { boxes, left: bounds.left, right: bounds.right }
    })
    const sendControls = layout.boxes.filter(box => ['.attach-button', '.send-button'].includes(box.selector))
    assert(Math.abs(sendControls[0].center - sendControls[1].center) < 2,
      `attachments and send stay aligned when global font sizing wraps the group preferences: ${JSON.stringify(layout)}`)
    assert(layout.boxes.every(box => box.width > 0 && box.left >= layout.left - 1 && box.right <= layout.right + 1),
      'all group footer controls remain reachable inside the composer')
    for (const [index, first] of layout.boxes.entries()) for (const second of layout.boxes.slice(index + 1)) {
      assert(Math.min(first.right, second.right) - Math.max(first.left, second.left) <= 1
        || Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top) <= 1,
      `footer controls do not overlap: ${first.selector}, ${second.selector}`)
    }
  }
  await assertSharedTarget(`group:${groupId}`, group.name)
  const groupUsage = sharedContent.getByRole('button', { name: '当前群聊 Token：3,500', exact: true })
  await groupUsage.waitFor()
  assert.equal(await sharedContent.locator('.composer-token-usage').isVisible(), true, 'group mode exposes the common usage and speed footer')
  await sharedContent.getByRole('button', { name: '今日全部对话 Token 用量：2,222', exact: true }).waitFor()
  await sharedContent.getByRole('button', { name: '全部对话 Token 总用量：99,999', exact: true }).waitFor()
  assert.equal(await sharedContent.locator('.composer-token-usage__speed').count(), 1)
  assert(['lead-thread', 'member-thread'].every(id => usageReads.some(read => read.threadId === id)), 'group totals read each member native session')
  await groupUsage.press('Enter')
  const groupUsageDetails = realPage.getByRole('dialog', { name: '按模型统计', exact: true })
  await groupUsageDetails.waitFor()
  await groupUsageDetails.getByText('qa-model', { exact: true }).waitFor()
  assert((await groupUsageDetails.innerText()).includes('3,500'), 'group model details use the same aggregate as the footer')
  await groupUsageDetails.getByText('当前群聊 Token · 按模型统计', { exact: true }).waitFor()
  const publishUsage = (threadId, revision, totalTokens) => realPage.evaluate(({ threadId, revision, totalTokens }) => {
    window.qaPublishUsage({ engine: 'codex', threadId, revision, totals: {
      turns: 1, reportedTurns: 1, missingTurns: 0, partialTurns: 0, activeTurns: 0,
      inputTokens: totalTokens - 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, totalTokens,
    } })
  }, { threadId, revision, totalTokens })
  await publishUsage('real-chat-0', 999, 999000)
  usageRevision = 2
  memberExtraTokens = 20
  await publishUsage('member-thread', 2, 2320)
  await groupUsageDetails.getByText('3,520', { exact: true }).waitFor()
  await sharedContent.getByRole('button', { name: '当前群聊 Token：3,520', exact: true }).waitFor()
  usageRevision = 3
  memberExtraTokens = 0
  await publishUsage('member-thread', 3, 2300)
  await groupUsageDetails.getByText('3,500', { exact: true }).waitFor()
  await groupUsage.waitFor()
  await realPage.keyboard.press('Escape')
  await groupUsageDetails.waitFor({ state: 'hidden' })
  for (const width of [1440, 1180, 1000, 850]) {
    await realPage.setViewportSize({ width, height: 950 })
    await assertGroupFooterRow()
  }
  await realPage.setViewportSize({ width: 1440, height: 950 })
  const sharedGeometry = () => sharedContent.evaluate(root => {
    const box = selector => {
      const rect = [...root.querySelectorAll(selector)].find(node => node.getClientRects().length).getBoundingClientRect()
      return { top: rect.top, height: rect.height, bottom: rect.bottom }
    }
    const body = '.composer-input-stack__body'
    return { editor: box(body + ' .composer-editor'), form: box('.message-composer'), stack: box(body),
      input: box(body + ' textarea'), handle: box(body + ' .composer-resize'),
      queued: [...root.querySelectorAll(body + ' .composer-queue')].some(node => node.getBoundingClientRect().height),
      dockTop: root.getBoundingClientRect().top, paneBottom: document.querySelector('.remote-pane-grid').getBoundingClientRect().bottom }
  })
  const resizeSharedInput = async delta => {
    const handle = await sharedContent.locator('.composer-input-stack__body .composer-resize:visible').boundingBox()
    await realPage.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await realPage.mouse.down()
    await realPage.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 - delta, { steps: 20 })
    await realPage.mouse.up()
  }
  const assertSharedGeometry = async expected => {
    const actual = await sharedGeometry()
    for (const dimension of ['height', 'top', 'bottom']) {
      assert(Math.abs(actual.form[dimension] - expected.form[dimension]) < 1,
        `switching group/chat preserves form.${dimension}: ${JSON.stringify({ expected, actual })}`)
    }
    assert(Math.abs(actual.editor.bottom - expected.editor.bottom) < 1)
    assert.deepEqual(actual.input, actual.editor, 'the textarea spans the editor')
    if (!actual.queued) {
      assert.deepEqual(actual.editor, actual.stack, 'empty queues give all available space to editing')
      assert(Math.abs(actual.handle.top - actual.stack.top - 4) < 1)
    }
    assert(Math.abs(actual.dockTop - expected.dockTop) < 1, 'the shared dock keeps its top edge while switching targets')
    assert(Math.abs(actual.paneBottom - expected.paneBottom) < 1, 'switching targets does not push the conversation area up or down')
  }
  const groupInitialGeometry = await sharedGeometry()
  assert(groupInitialGeometry.queued)
  const withQueue = realGroupRounds
  realGroupRounds = realGroupRounds.filter(round => round.status !== 'queued')
  const refreshGroup = () => realPage.evaluate(() => window.dispatchEvent(new Event('devwisp:workgroups-changed')))
  await refreshGroup()
  await sharedContent.locator('.wg-queue__toggle').waitFor({ state: 'detached' })
  await assertSharedGeometry(groupInitialGeometry)
  const emptyGroupGeometry = await sharedGeometry()
  assert(!emptyGroupGeometry.queued && emptyGroupGeometry.input.height > groupInitialGeometry.input.height)
  realGroupRounds = withQueue
  await refreshGroup()
  await sharedContent.locator('.wg-queue__toggle[aria-expanded="false"]').waitFor()
  await assertSharedGeometry(groupInitialGeometry)
  await resizeSharedInput(80)
  const groupResizedGeometry = await sharedGeometry()
  assert.equal(groupResizedGeometry.editor.height, groupInitialGeometry.editor.height + 80)
  await realPage.locator('.workspace-pane-tab[data-pane-key="chat:0"]').getByRole('tab').click()
  await assertSharedTarget('chat:0', '真实单聊')
  await sharedContent.getByRole('button', { name: '当前对话 Token 用量：71', exact: true }).waitFor()
  assert.equal(await sharedContent.getByRole('button', { name: /当前群聊 Token/ }).count(), 0, 'single-chat usage never inherits the group total')
  await assertSharedGeometry(groupResizedGeometry)
  const singleInitialGeometry = await sharedGeometry()
  assert(!singleInitialGeometry.queued && singleInitialGeometry.input.height > groupResizedGeometry.input.height)
  await resizeSharedInput(-40)
  const singleResizedGeometry = await sharedGeometry()
  assert.equal(singleResizedGeometry.editor.height, singleInitialGeometry.editor.height - 40)
  for (let index = 0; index < 3; index++) {
    await realPage.locator(`.workspace-pane-tab[data-pane-key="group:${groupId}"]`).getByRole('tab').click()
    await assertSharedTarget(`group:${groupId}`, group.name)
    await assertSharedGeometry(singleResizedGeometry)
    await realPage.locator('.workspace-pane-tab[data-pane-key="chat:0"]').getByRole('tab').click()
    await assertSharedTarget('chat:0', '真实单聊')
    await assertSharedGeometry(singleResizedGeometry)
  }
  await resizeSharedInput(-40)
  await realPage.locator(`.workspace-pane-tab[data-pane-key="group:${groupId}"]`).getByRole('tab').click()
  await assertSharedTarget(`group:${groupId}`, group.name)
  const fileToggle = sharedContent.locator('.composer-file-change-summary__toggle')
  await fileToggle.getByText('1 个文件已更改', { exact: true }).waitFor()
  await fileToggle.click()
  const groupFiles = realPage.getByRole('dialog', { name: '本次已编辑 1 个文件', exact: true })
  await groupFiles.waitFor()
  await groupFiles.getByRole('button', { name: '预览文件 src/group-only.ts', exact: true }).click()
  const groupPreview = realPage.getByRole('dialog', { name: 'src/group-only.ts', exact: true })
  await groupPreview.waitFor()
  assert((await groupPreview.innerText()).includes('+new-group'), 'group file previews use the member turn diff')
  await realPage.keyboard.press('Escape')
  await groupPreview.waitFor({ state: 'hidden' })
  await assertSharedTarget(`group:${groupId}`, group.name)
  groupFileRevision = 2
  await realPage.evaluate(() => window.dispatchEvent(new Event('devwisp:workgroups.detail:work-job')))
  await fileToggle.getByText('+2', { exact: true }).waitFor()
  await restoreSinglePaneMode()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 1)
  assert.equal(await realPage.locator('.remote-pane-slot .wg-chat').count(), 1, 'exiting concurrency with the group selected leaves only the group')
  await assertSharedTarget(`group:${groupId}`, group.name)
  await realPage.waitForFunction(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout') || '{}').concurrentEnabled === false)
  await realPage.reload()
  await realPage.getByRole('button', { name: '开启并发模式' }).waitFor()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 1)
  assert.equal(await realPage.locator('.remote-pane-slot .wg-chat').count(), 1, 'refresh preserves group-only mode')
  await assertSharedTarget(`group:${groupId}`, group.name)

  await realPage.getByRole('tab', { name: '真实单聊' }).click()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 1
    && Boolean(document.querySelector('.remote-pane-slot .remote-chat')))
  await assertSharedTarget('chat:0', '真实单聊')
  await fileToggle.getByText('1 个文件已更改', { exact: true }).waitFor()
  await fileToggle.click()
  const singleFiles = realPage.getByRole('dialog', { name: '本次已编辑 1 个文件', exact: true })
  await singleFiles.waitFor()
  assert.equal(await singleFiles.getByRole('button', { name: '预览文件 src/single-only.ts', exact: true }).count(), 1,
    'the latest completed single-chat turn keeps its edited-file module')
  assert.equal(await singleFiles.getByRole('button', { name: '预览文件 src/group-only.ts', exact: true }).count(), 0,
    'switching to single chat does not expose the group file list')
  await realPage.keyboard.press('Escape')
  await singleFiles.waitFor({ state: 'hidden' })
  await realPage.waitForFunction(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout') || '{}').selectedWorkspacePane === 'chat:0')
  await realPage.reload()
  await realPage.getByRole('button', { name: '开启并发模式' }).waitFor()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 1
    && Boolean(document.querySelector('.remote-pane-slot .remote-chat')))
  await assertSharedTarget('chat:0', '真实单聊')
  await realPage.getByRole('button', { name: '开启并发模式' }).click()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 2)
  await assertSharedTarget('chat:0', '真实单聊')
  await restoreSinglePaneMode()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 1
    && Boolean(document.querySelector('.remote-pane-slot .remote-chat')))
  assert.equal(await realPage.locator('.remote-pane-slot .remote-chat').count(), 1, 'exiting concurrency with the chat selected leaves only that chat')
  assert.equal(await realPage.locator('.remote-pane-slot .wg-chat').count(), 0, 'exiting concurrency with the chat selected hides the group pane')
  await assertSharedTarget('chat:0', '真实单聊')
  await realPage.waitForFunction(() => JSON.parse(sessionStorage.getItem('devwisp.pane-layout') || '{}').concurrentEnabled === false)
  await realPage.reload()
  await realPage.getByRole('button', { name: '开启并发模式' }).waitFor()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 1
    && Boolean(document.querySelector('.remote-pane-slot .remote-chat')))
  assert.equal(await realPage.locator('.remote-pane-slot .wg-chat').count(), 0, 'refresh does not restore the group beside the exited chat')
  await assertSharedTarget('chat:0', '真实单聊')
  await realPage.getByRole('button', { name: '开启并发模式' }).click()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 2)
  await assertSharedTarget('chat:0', '真实单聊')
  await realPage.getByRole('tab', { name: '并窗验收群' }).click()
  await assertSharedTarget(`group:${groupId}`, group.name)

  await realPage.evaluate(() => window.qaSetUiLanguage('en'))
  await sharedContent.locator('.composer-target-pill:visible').getByText('Send to', { exact: true }).waitFor()
  await realPage.evaluate(() => window.qaSetTheme('light'))
  await realPage.locator('.remote-shell.remote-shell--theme-light').waitFor()
  const groupComposer = sharedContent.locator('.wg-shared-composer-adapter')
  const groupInput = groupComposer.locator('textarea')
  const chatComposer = sharedContent.locator('.message-composer:visible')
  const chatInput = chatComposer.locator('textarea')
  const groupTab = realPage.getByRole('tab', { name: '并窗验收群' })
  const chatTab = realPage.getByRole('tab', { name: '真实单聊' })

  const pdfUploadResponse = realPage.waitForResponse(response => {
    const url = new URL(response.url())
    return response.request().method() === 'POST' && url.pathname === '/api/v1/codex/pdf-attachments'
  })
  await groupComposer.locator('.image-input').setInputFiles({
    name: 'group-attachment.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nQA attachment'),
  })
  await pdfUploadStarted
  await chatTab.click()
  await assertSharedTarget('chat:0', '真实单聊')
  releasePdfUpload()
  await pdfUploadResponse
  await groupTab.click()
  await assertSharedTarget(`group:${groupId}`, group.name)
  await groupComposer.locator('.composer-document strong').getByText('group-attachment.pdf', { exact: true }).waitFor()
  assert.equal(await realPage.locator('.wg-round[data-round-id="active-round"]').count(), 1, 'the active group task remains present after leaving the group pane')
  assert((await realPage.locator('.wg-round[data-round-id="active-round"] .wg-progress-summary').innerText()).includes('成员甲'))

  await groupInput.fill('群草稿在切换时保留')
  await chatTab.click()
  await chatInput.fill('单聊草稿与群聊目标隔离')
  await groupTab.click()
  assert.equal(await groupInput.inputValue(), '群草稿在切换时保留')
  await groupComposer.locator('.composer-document strong').getByText('group-attachment.pdf', { exact: true }).waitFor()
  await chatTab.click()
  assert.equal(await chatInput.inputValue(), '单聊草稿与群聊目标隔离')
  await groupTab.click()
  await assertSharedTarget(`group:${groupId}`, group.name)
  const groupModes = groupComposer.locator('.wg-shared-composer-controls > .wg-modes')
  const assignMode = groupModes.getByRole('button', { name: 'Assign', exact: true })
  const recipientTrigger = groupComposer.locator('.wg-recipient-select .translation-select__trigger')
  await assignMode.click()
  await recipientTrigger.click()
  await realPage.getByRole('option', { name: '@开发成员甲', exact: true }).click()
  assert.equal(await assignMode.getAttribute('aria-pressed'), 'true', 'task assignment mode is selected before sending')
  assert.equal(await recipientTrigger.locator('.translation-select__value').innerText(), '@开发成员甲', 'a specific member is selected before sending')

  const firstGroupResponse = realPage.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `/api/v1/workgroups/${groupId}/messages`)
  const firstSendClick = groupComposer.locator('.send-button').click()
  const firstSubmission = await firstGroupPostStarted
  assert.equal(firstSubmission.mode, 'develop', 'the first request uses task assignment mode')
  assert.equal(firstSubmission.targetId, 'member-thread', 'the first request is assigned to the selected member')
  await firstSendClick
  await chatTab.click()
  await assertSharedTarget('chat:0', '真实单聊')
  await chatInput.fill('单聊草稿在群请求失败时保留')
  releaseFirstGroupPost()
  assert.equal((await firstGroupResponse).status(), 503)
  await groupTab.click()
  await assertSharedTarget(`group:${groupId}`, group.name)
  await realPage.waitForFunction(expected => document.querySelector('.shared-workspace-composer[data-target-pane^="group:"] .wg-shared-composer-adapter textarea')?.value === expected,
    firstSubmission.text)
  assert.equal(await assignMode.getAttribute('aria-pressed'), 'true', 'switching to a chat and back preserves task assignment mode')
  assert.equal(await recipientTrigger.locator('.translation-select__value').innerText(), '@开发成员甲', 'switching to a chat and back preserves the selected recipient')
  assert.equal(await groupInput.inputValue(), firstSubmission.text, 'a delayed group failure restores the original group draft')
  await groupComposer.locator('.composer-document strong').getByText('group-attachment.pdf', { exact: true }).waitFor()

  const secondGroupResponse = realPage.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `/api/v1/workgroups/${groupId}/messages`)
  const secondSendClick = groupComposer.locator('.send-button').click()
  const secondSubmission = await secondGroupPostStarted
  await secondSendClick
  assert.equal(realGroupPosts.length, 2, 'retry sends one further group request')
  assert.equal(secondSubmission.mode, 'develop', 'the retry remains a task assignment')
  assert.equal(secondSubmission.targetId, 'member-thread', 'the retry keeps the selected member recipient')
  assert.equal(secondSubmission.documents[0].name, 'group-attachment.pdf', 'the original uploaded attachment reaches the group request')
  assert.equal(secondSubmission.documents[0].sourceFileId, 'qa-group-pdf')
  await chatTab.click()
  await assertSharedTarget('chat:0', '真实单聊')
  assert.equal(await chatInput.inputValue(), '单聊草稿在群请求失败时保留', 'group retry does not replace the active single-chat draft')
  releaseSecondGroupPost()
  assert.equal((await secondGroupResponse).status(), 200)
  assert.equal(firstSubmission.id, secondSubmission.id, 'retry after switching targets keeps the original idempotency key')
  assert.equal(realGroupRounds.at(-1).id, secondSubmission.id, 'the retried message is accepted once by the group')
  assert.equal(realGroupRounds.filter(round => round.id === secondSubmission.id).length, 1, 'the lost response and retry produce one queued group round')
  assert.equal(acceptedGroupSubmissions.size, 1, 'the retried request does not enqueue a duplicate server-side message')
  assert.equal(await realPage.locator('.wg-round[data-round-id="active-round"]').count(), 1, 'switching composers leaves the background group task running')

  const chatTurnResponse = realPage.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === '/api/v1/codex/threads/real-chat-0/turns')
  await chatInput.press('Control+Enter')
  const chatSubmission = await chatRequestStarted
  assert.equal(chatSubmission.path, '/api/v1/codex/threads/real-chat-0/turns', 'single-chat submission keeps its original thread target')
  assert.equal(chatSubmission.body.prompt, '单聊草稿在群请求失败时保留')
  await groupTab.click()
  await assertSharedTarget(`group:${groupId}`, group.name)
  releaseChatRequest()
  assert.equal((await chatTurnResponse).status(), 200)
  assert.equal(realChatRequests.length, 1, 'the single-chat message is submitted only once')

  const chatMode = groupModes.getByRole('button', { name: 'Chat', exact: true })
  await chatMode.click()
  await recipientTrigger.click()
  await realPage.getByRole('option', { name: '@Everyone', exact: true }).click()
  assert.equal(await recipientTrigger.locator('.translation-select__value').innerText(), '@Everyone', 'explicitly selecting everyone keeps the group-wide recipient')
  await groupInput.fill('全体消息在切窗重试时保留')
  const thirdGroupResponse = realPage.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `/api/v1/workgroups/${groupId}/messages`)
  const thirdSendClick = groupComposer.locator('.send-button').click()
  const thirdSubmission = await thirdGroupPostStarted
  assert.equal(thirdSubmission.mode, 'chat', 'the all-members request stays in chat mode')
  assert.equal(thirdSubmission.targetId, null, 'the first all-members request has a null target')
  await thirdSendClick
  await chatTab.click()
  await assertSharedTarget('chat:0', '真实单聊')
  await chatInput.fill('单聊草稿在全体目标重试期间保留')
  releaseThirdGroupPost()
  assert.equal((await thirdGroupResponse).status(), 503)
  await groupTab.click()
  await assertSharedTarget(`group:${groupId}`, group.name)
  await realPage.waitForFunction(expected => document.querySelector('.shared-workspace-composer[data-target-pane^="group:"] .wg-shared-composer-adapter textarea')?.value === expected,
    thirdSubmission.text)
  assert.equal(await recipientTrigger.locator('.translation-select__value').innerText(), '@Everyone', 'switching to single chat and back restores explicit all-members selection')
  assert.equal(await groupInput.inputValue(), thirdSubmission.text, 'switching targets restores the all-members message after a lost response')

  const fourthGroupResponse = realPage.waitForResponse(response => response.request().method() === 'POST'
    && new URL(response.url()).pathname === `/api/v1/workgroups/${groupId}/messages`)
  const fourthSendClick = groupComposer.locator('.send-button').click()
  const fourthSubmission = await fourthGroupPostStarted
  await fourthSendClick
  assert.equal(realGroupPosts.length, 4, 'all-members retry sends exactly one further request')
  assert.equal(fourthSubmission.mode, 'chat', 'the all-members retry remains a group chat message')
  assert.equal(fourthSubmission.targetId, null, 'the retry still targets all members')
  assert.equal(thirdSubmission.id, fourthSubmission.id, 'all-members retry keeps the original idempotency key')
  releaseFourthGroupPost()
  assert.equal((await fourthGroupResponse).status(), 200)
  assert.equal(realGroupRounds.filter(round => round.id === fourthSubmission.id).length, 1, 'the all-members retry creates only one queued round')
  assert.equal(acceptedGroupSubmissions.size, 2, 'the server records one queued request for each of the two distinct group messages')
  await chatTab.click()
  assert.equal(await chatInput.inputValue(), '单聊草稿在全体目标重试期间保留', 'all-members retry does not replace the single-chat draft')
  await groupTab.click()

  await realPage.setViewportSize({ width: 390, height: 844 })
  await realPage.waitForFunction(() => document.querySelector('.wg-chat')?.clientWidth < 760)
  await assertRealQueueLayout()
  await assertSharedTarget(`group:${groupId}`, group.name)
  await realPage.evaluate(() => window.qaSetUiLanguage('zh-CN'))
  await realPage.evaluate(() => window.qaSetTheme('dark'))
  await realPage.locator('.remote-shell.remote-shell--theme-dark').waitFor()
  await sharedContent.locator('.composer-target-pill:visible').getByText('发送到', { exact: true }).waitFor()
  await chatTab.click()
  await assertSharedTarget('chat:0', '真实单聊')
  await realPage.evaluate(() => window.qaSetUiLanguage('en'))
  await sharedContent.locator('.composer-target-pill:visible').getByText('Send to', { exact: true }).waitFor()
  await assertSharedTarget('chat:0', '真实单聊')
  await realPage.evaluate(() => window.qaSetUiLanguage('zh-CN'))
  await groupTab.click()
  await assertSharedTarget(`group:${groupId}`, group.name)

  assert.equal(await realPage.getByRole('button', { name: '查看全部任务' }).count(), 1, 'a wide real group pane can open the full task overview')
  await realPage.getByRole('button', { name: '查看全部任务' }).click()
  const realProgress = realPage.getByRole('dialog', { name: '任务进展' })
  await realProgress.waitFor()
  const realOverview = realProgress.locator('.wg-overview')
  await realOverview.waitFor()
  const realOldRequirement = realOverview.locator('[data-round-id="older-active-round"]')
  await realOldRequirement.locator('.wg-overview-expand').click()
  await realOldRequirement.locator('.wg-overview-person--action').filter({ hasText: '开发成员甲' }).click()
  const realOldProgress = realProgress
  await realOldProgress.waitFor()
  await realPage.waitForTimeout(350)
  const realOldNodeCount = await realOldProgress.locator('.wg-progress-round[data-round-id="older-active-round"] .wg-node').count()
  const realDialogState = await realPage.locator('[role="dialog"]').evaluateAll(nodes => nodes.map(node => ({
    label: node.getAttribute('aria-label') || node.getAttribute('aria-labelledby'), text: node.innerText.slice(0, 400),
  })))
  assert.equal(realOldNodeCount, oldTaskRound.jobs.length,
    `the real DevWispPage resolves out-of-page tasks into full details (reads=${realOldRoundReads}, dialogs=${JSON.stringify(realDialogState)}, errors=${JSON.stringify(realErrors)})`)

  await realPage.keyboard.press('Escape')
  await realPage.setViewportSize({ width: 1440, height: 950 })
  await realPage.getByRole('tab', { name: '并窗验收群' }).click()
  await restoreSinglePaneMode()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 1
    && Boolean(document.querySelector('.remote-pane-slot .wg-chat')))
  const contextThread = realPage.locator('.thread-row').filter({ hasText: '右键并窗单聊' })
  await contextThread.click({ button: 'right' })
  const threadMenu = realPage.getByRole('menu')
  await threadMenu.getByRole('menuitem', { name: '并发打开' }).waitFor()
  for (const label of [/置顶/, /导出/, /引用/, /重命名/, /删除聊天/]) {
    await threadMenu.getByRole('menuitem', { name: label }).waitFor()
  }
  await threadMenu.getByRole('menuitem', { name: '并发打开' }).click()
  await realPage.getByRole('tab', { name: '右键并窗单聊' }).waitFor()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 3,
    null, { timeout: 1500 }).catch(() => {})
  assert.equal(await realPage.locator('.remote-pane-slot').count(), 3,
    'the sidebar concurrent-open action creates a visible second pane even after concurrency mode was disabled')
  await assertSharedTarget('chat:1', '右键并窗单聊')
  await resizeSharedInput(50)
  const multiChatGeometry = await sharedGeometry()
  for (const [key, label] of [[`group:${groupId}`, group.name], ['chat:0', '真实单聊'], ['chat:1', '右键并窗单聊']]) {
    await realPage.locator(`.workspace-pane-tab[data-pane-key="${key}"]`).getByRole('tab').click()
    await assertSharedTarget(key, label)
    await assertSharedGeometry(multiChatGeometry)
  }
  await realPage.locator('.workspace-pane-tab[data-pane-key="chat:0"] .workspace-pane-tab__close').click()
  await realPage.locator('.workspace-pane-tab[data-pane-key="chat:1"] .workspace-pane-tab__close').click()
  await assertSharedTarget(`group:${groupId}`, group.name)
  await groupUsage.waitFor()
  assert.equal(await sharedContent.locator('.composer-token-usage').isVisible(), true, 'a group-only workspace still provides its usage footer')
  {
    // The group browser follows its lead's local directory and the shared file preference.
    await contextThread.click({ button: 'right' })
    await threadMenu.getByRole('menuitem', { name: '并发打开', exact: true }).click()
    await realPage.locator('.shared-workspace-composer[data-target-pane^="chat:"]').waitFor()
    const fileChatPaneKey = await realPage.locator('.shared-workspace-composer').getAttribute('data-target-pane')
    await realPage.locator('.workspace-explorer:visible').waitFor()
    await realPage.waitForFunction(() => localStorage.getItem('devwisp.workspace-explorer-collapsed') === 'false')
    await realPage.getByRole('tab', { name: group.name }).click()
    await realPage.locator(`.workspace-pane-tab[data-pane-key="${fileChatPaneKey}"] .workspace-pane-tab__close`).click()
    assert.equal(await realPage.locator('.remote-pane-slot').count(), 1, 'the width regression uses a single open group')
    const groupBrowser = realPage.locator('.workspace-explorer:visible')
    await groupBrowser.getByRole('button', { name: 'group-note.md', exact: true }).waitFor()
    assert(workspaceReads.includes(groupWorkspaceCwd), 'the group reads its own directory')
    const groupFiles = realPage.locator('.wg-heading .workspace-panel-toggle')
    assert.equal(await groupFiles.isVisible(), true, 'a standalone group keeps its folder button visible even with the file sidebar open')
    await groupFiles.click()
    await groupBrowser.waitFor({ state: 'hidden' })
    await groupFiles.click()
    await groupBrowser.waitFor()
    await groupBrowser.getByRole('button', { name: 'tools', exact: true }).click()
    await groupBrowser.getByRole('button', { name: 'build.sh', exact: true }).waitFor()
    await groupBrowser.getByRole('button', { name: 'group-note.md', exact: true }).click()
    const groupPreview = realPage.locator('.workspace-file-preview-panel')
    const groupFileEditor = groupPreview.locator('.workspace-file-preview__editor')
    await groupFileEditor.waitFor()
    assert.equal(await groupFileEditor.inputValue(), 'Group workspace note.')
    assert.equal(workspaceFileReads.at(-1).cwd, groupWorkspaceCwd, 'group previews use the group work directory')
    await groupFileEditor.selectText()
    await groupFileEditor.click({ button: 'right', position: { x: 30, y: 12 } })
    await realPage.getByRole('menuitem', { name: '添加到对话', exact: true }).click()
    await realPage.keyboard.press('Escape')
    await groupPreview.waitFor({ state: 'hidden' })
    await groupComposer.getByRole('button', { name: /移除文档.*group-note/ }).click()
    await groupInput.fill('群文件草稿')
    await groupBrowser.getByRole('button', { name: 'group-note.md', exact: true }).click({ button: 'right' })
    await realPage.getByRole('menuitem').filter({ hasText: '加入输入框' }).click()
    assert((await groupInput.inputValue()).includes(groupWorkspaceCwd + '/group-note.md'), 'file paths enter the group composer')
    await groupBrowser.getByRole('button', { name: 'group-note.md', exact: true }).click({ button: 'right' })
    assert.equal(await realPage.getByRole('menuitem').filter({ hasText: '加入输入框' }).count(), 0, 'an existing group draft path is not offered twice')
    await realPage.keyboard.press('Escape')
    await groupBrowser.getByRole('button', { name: '收起文件树侧栏', exact: true }).click()
    for (const width of [1440, 1636, 1920]) {
      await realPage.setViewportSize({ width, height: 950 })
      const geometry = await realPage.evaluate(() => {
        const right = selector => document.querySelector(selector).getBoundingClientRect().right
        return { shell: right('.remote-shell'), workspace: right('.remote-shell > .remote-workspace'),
          heading: right('.wg-heading'), composer: right('.shared-workspace-composer'),
          savedCollapsed: localStorage.getItem('devwisp.workspace-explorer-collapsed') }
      })
      assert.equal(geometry.savedCollapsed, 'true', 'the file sidebar is collapsed for full-width group layout')
      for (const region of ['workspace', 'heading', 'composer']) {
        assert(Math.abs(geometry.shell - geometry[region]) <= 1, `${width}px: ${region} fills the available right edge: ${JSON.stringify(geometry)}`)
      }
    }
    await groupFiles.click()
    await groupBrowser.getByRole('button', { name: 'group-note.md', exact: true }).waitFor()
    await contextThread.click({ button: 'right' })
    await threadMenu.getByRole('menuitem', { name: '并发打开', exact: true }).click()
    await realPage.locator('.workspace-explorer:visible').waitFor()
    assert.equal(await realPage.evaluate(() => localStorage.getItem('devwisp.workspace-explorer-collapsed')), 'false')
    assert.equal(await realPage.locator('.workspace-explorer:visible').getByRole('button', { name: 'group-note.md', exact: true }).count(), 0, 'single-chat files stay in the single-chat directory')
    assert.equal(workspaceReads.at(-1), '/qa', 'switching to single chat follows that session directory')
    await realPage.getByRole('tab', { name: group.name }).click()
    assert.equal(await groupFiles.isVisible(), true, 'mixed panes keep the active group folder entry in its header')
    await groupFiles.click()
    await groupBrowser.waitFor({ state: 'hidden' })
    await groupFiles.click()
    await groupBrowser.getByRole('button', { name: 'group-note.md', exact: true }).waitFor()
    for (const standalone of [false, true]) {
      if (standalone) {
        await realPage.setViewportSize({ width: 1440, height: 950 })
        await realPage.locator(`.workspace-pane-tab[data-pane-key="${fileChatPaneKey}"] .workspace-pane-tab__close`).click()
      }
      await realPage.setViewportSize({ width: 390, height: 844 })
      assert.equal(await groupFiles.isVisible(), true, `${standalone ? 'standalone' : 'mixed'} mobile group exposes a folder button`)
      assert.equal(await realPage.locator('.workspace-panel-toggle:visible').count(), 1, 'the group has one visible file opener')
      await groupFiles.click()
      const mobileBrowser = realPage.locator('.workspace-explorer--mobile-open')
      await mobileBrowser.getByRole('button', { name: 'group-note.md', exact: true }).waitFor()
      assert.equal(workspaceReads.at(-1), groupWorkspaceCwd, 'the mobile browser follows the group lead directory')
      if (await mobileBrowser.getByRole('button', { name: 'build.sh', exact: true }).isVisible()) {
        await mobileBrowser.getByRole('button', { name: 'tools', exact: true }).click()
      }
      await mobileBrowser.getByRole('button', { name: 'tools', exact: true }).click()
      await mobileBrowser.getByRole('button', { name: 'build.sh', exact: true }).waitFor()
      await mobileBrowser.getByRole('button', { name: '关闭文件窗口', exact: true }).click()
      await mobileBrowser.waitFor({ state: 'hidden' })
      await groupFiles.click()
      await mobileBrowser.getByRole('button', { name: 'group-note.md', exact: true }).waitFor()
      await mobileBrowser.getByRole('button', { name: '关闭文件窗口', exact: true }).click()
      await mobileBrowser.waitFor({ state: 'hidden' })
      assert((await groupInput.inputValue()).includes('群文件草稿'), 'closing and reopening mobile files preserves the group draft')
    }
    await realPage.setViewportSize({ width: 1440, height: 950 })
    assert((await groupInput.inputValue()).includes('群文件草稿'), 'the group file draft survives switching to a single chat')
    await groupBrowser.getByRole('button', { name: 'tools', exact: true }).click({ button: 'right' })
    assert.equal(await realPage.getByRole('menuitem').filter({ hasText: '绑定当前聊天到此目录' }).count(), 0)
    await realPage.getByRole('menuitem').filter({ hasText: '添加到终端' }).click()
    const memberTerminal = realPage.getByRole('dialog', { name: '本机终端', exact: true })
    await memberTerminal.locator('.terminal-dialog__status--connected').waitFor()
    assert.equal(groupTerminalConnections.at(-1).threadId, 'lead-thread', 'group terminal actions use the group lead')
    const terminalPaneKey = await realPage.locator('.shared-workspace-composer').getAttribute('data-target-pane')
    await memberTerminal.getByRole('button', { name: '关闭本机终端', exact: true }).click()
    await realPage.getByRole('tab', { name: group.name }).click()
    await realPage.locator(`.workspace-pane-tab[data-pane-key="${terminalPaneKey}"] .workspace-pane-tab__close`).click()
    await groupInput.fill('')
  }
  await realPage.addInitScript(groupId => {
    const indexes = Array.from({ length: 9 }, (_, index) => index)
    sessionStorage.setItem('devwisp.pane-layout', JSON.stringify({
      openPaneIndexes: indexes, selectedPaneIndex: 0, concurrentEnabled: true,
      threadIdsByPane: Object.fromEntries(indexes.map(index => [index, 'real-chat-' + index])),
      enginesByPane: Object.fromEntries(indexes.map(index => [index, 'codex'])),
      panes: [{ kind: 'group', groupId }, ...indexes.map(index => ({ kind: 'chat', index }))],
      selectedWorkspacePane: 'group:' + groupId,
    }))
  }, groupId)
  await realPage.reload()
  await realPage.waitForFunction(() => document.querySelectorAll('.remote-pane-slot').length === 10)
  await assertSharedTarget(`group:${groupId}`, group.name)
  await sharedContent.locator('.wg-queue__toggle[aria-expanded="false"]').waitFor()
  const tenPaneGeometry = await sharedGeometry()
  await realPage.locator('.workspace-pane-tab[data-pane-key="chat:0"]').getByRole('tab').click()
  await assertSharedTarget('chat:0', '真实单聊')
  await assertSharedGeometry(tenPaneGeometry)
  await groupTab.click()
  await assertSharedTarget(`group:${groupId}`, group.name)
  await assertRealQueueLayout()
  singleTaskOverview = true
  const heightMeasurements = []
  for (const viewport of [{ width: 1777, height: 1098 }, { width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await realPage.setViewportSize(viewport)
    await realPage.getByRole('button', { name: '查看全部任务' }).click()
    const panel = realPage.locator('.wg-progress:visible')
    await panel.waitFor()
    await panel.locator('.wg-view-switch').getByRole('button', { name: '工作流', exact: true }).click()
    const canvas = panel.locator('.wg-canvas:visible')
    await canvas.locator('.wg-surface').waitFor()
    await canvas.locator('.wg-graph-group[data-round-id="active-round"]').waitFor()
    assert.equal(await canvas.locator('.wg-graph-group').count(), 1, 'the height fixture contains one development task')
    const measure = async phase => {
      const data = await panel.evaluate(element => {
        const rect = selector => { const r = element.querySelector(selector)?.getBoundingClientRect(); return r && { top: r.top, bottom: r.bottom, height: r.height, width: r.width } }
        const p = element.getBoundingClientRect()
        return { panel: { top: p.top, bottom: p.bottom, height: p.height, width: p.width }, body: rect('.app-drawer__body'), tasks: rect('.wg-progress-rounds'), canvas: rect('.wg-canvas'), controls: rect('.wg-zoom') }
      })
      assert(data.body && data.tasks && data.canvas && data.controls, `${phase}: all task panel regions exist`)
      assert(Math.abs(data.body.bottom - data.canvas.bottom) <= 2, `${phase}: canvas reaches the bottom of the drawer body: ${JSON.stringify(data)}`)
      assert(Math.abs(data.tasks.bottom - data.canvas.bottom) <= 2 && data.canvas.height > 80, `${phase}: canvas fills the task region: ${JSON.stringify(data)}`)
      assert(data.controls.top >= data.canvas.top && data.controls.bottom <= data.canvas.bottom + 1, `${phase}: zoom controls stay inside the canvas`)
      heightMeasurements.push({ viewport, phase, ...data })
    }
    const measureBoth = async phase => {
      await measure(phase)
      await panel.locator('.wg-view-switch').getByRole('button', { name: '操作记录', exact: true }).click()
      const record = panel.locator('.wg-progress-round:not([hidden]) .wg-record')
      await record.waitFor()
      await record.locator('p').filter({ hasText: '长记录内容与路径' }).waitFor()
      const data = await panel.evaluate(element => {
        const box = selector => { const r = element.querySelector(selector).getBoundingClientRect(); return { top:r.top, bottom:r.bottom, height:r.height } }
        return { body:box('.app-drawer__body'), tasks:box('.wg-progress-rounds'), section:box('.wg-progress-round:not([hidden])'), flow:box('.wg-progress-round:not([hidden]) .wg-flow'), record:box('.wg-progress-round:not([hidden]) .wg-record') }
      })
      assert(Math.abs(data.body.bottom-data.record.bottom)<=2, `${phase}: record fills drawer body: ${JSON.stringify(data)}`)
      assert(Math.abs(data.flow.bottom-data.record.bottom)<=2, `${phase}: record fills its inner area: ${JSON.stringify(data)}`)
      heightMeasurements.push({viewport,phase:phase+'-records',...data})
      await record.evaluate(el=>{el.scrollTop=el.scrollHeight})
      assert(await record.evaluate(el=>el.scrollHeight>el.clientHeight && el.scrollTop>0), 'long records scroll inside their full-height area')
      await panel.locator('.wg-view-switch').getByRole('button', { name: '工作流', exact: true }).click()
      await canvas.locator('.wg-surface').waitFor()
    }
    await measureBoth('opened')
    await canvas.getByRole('button', { name: '适应画布' }).click()
    await canvas.getByRole('button', { name: '放大画布' }).click()
    await panel.locator('.wg-view-switch').getByRole('button', { name: '操作记录', exact: true }).click()
    await panel.locator('.wg-view-switch').getByRole('button', { name: '工作流', exact: true }).click()
    await canvas.locator('.wg-surface').waitFor()
    await measureBoth('view-switch')
    if (viewport.width > 700) {
      const corner = await panel.locator('[data-edge="bottom-right"]').boundingBox()
      await realPage.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
      await realPage.mouse.down()
      await realPage.mouse.move(corner.x + corner.width / 2 - 60, corner.y + corner.height / 2 - 50, { steps: 5 })
      await realPage.mouse.up()
      await measureBoth('resized')
      await panel.getByRole('button', { name: '铺满窗口', exact: true }).click()
      await measureBoth('maximized')
      await panel.getByRole('button', { name: '还原浮窗', exact: true }).click()
      await measureBoth('restored')
    }
    await panel.getByRole('button', { name: '关闭任务进展', exact: true }).click()
    await panel.waitFor({ state: 'detached' })
    await realPage.getByRole('button', { name: '查看全部任务' }).click()
    await panel.waitFor()
    await panel.locator('.wg-view-switch').getByRole('button', { name: '工作流', exact: true }).click()
    await canvas.locator('.wg-surface').waitFor()
    await measureBoth('reopened')
    await panel.getByRole('button', { name: '关闭任务进展', exact: true }).click()
  }
  console.log('workgroup canvas geometry:', JSON.stringify(heightMeasurements))
  assert.deepEqual(realErrors, [], `real DevWispPage browser exceptions: ${realErrors.join('; ')}`)
  await realPage.close()

  assert.deepEqual(errors, [], `browser console exceptions: ${errors.join('; ')}`)
  console.log('workgroupMixedPanes: mixed chat/group panes, independent drafts and files, task progress drawer, close/reopen, refresh restoration, phone fit/focus, member drawer continuation, old-task lookup, and real DevWispPage integration passed')
} finally {
  releaseColdReads()
  await browser?.close()
  await vite?.close()
  await rm(temp, { recursive: true, force: true })
}
