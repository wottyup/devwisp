import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { groupSidebarWorkgroupMembers, ungroupedSidebarThreads } from '../../src/lib/sidebarThreadGroups.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const engines = ['codex', 'claude-code', 'deepseek-harness', 'antigravity']
const members = Array.from({ length: 100 }, (_, index) => ({
  threadId: `thread-${index}`,
  name: `${engines[index % engines.length]} member ${index}`,
  engine: engines[index % engines.length],
  cwd: `/workspace/${index % 5}`,
}))
const threads = members.map((member, index) => ({
  id: member.threadId,
  name: `Conversation ${index}`,
  engine: member.engine,
  updatedAt: 1_800_000_000_000 - index,
}))
const group = { id: 'group-a', name: 'Large workgroup', revision: 1, members, leaderId: members[0].threadId }

const complete = groupSidebarWorkgroupMembers([group], threads)
assert.equal(complete.memberCount, 100, 'Member count reflects the full group roster')
assert.equal(complete.conversationCount, 100, 'Each distinct thread is counted once')
assert.equal(complete.groups[0].members.length, 100, 'A 100-member group keeps its member rows available')
assert.deepEqual(new Set(complete.groups[0].members.map(item => item.member.engine)), new Set(engines), 'All four engines are retained')
assert.equal(ungroupedSidebarThreads(threads, [group]).length, 0, 'Grouped conversations stay folded out of the ordinary thread list')

const engineResults = engines.map(engine => groupSidebarWorkgroupMembers([group], threads, { engineFilter: engine }))
assert.deepEqual(engineResults.map(result => result.groups[0].members.length), [25, 25, 25, 25], 'Engine filters locate each engine roster')

const memberSearch = groupSidebarWorkgroupMembers([group], threads, { search: 'member 37' })
assert.deepEqual(memberSearch.groups[0].members.map(item => item.member.threadId), ['thread-37'], 'Member-name search opens the matching member')
const conversationSearch = groupSidebarWorkgroupMembers([group], threads, { search: 'Conversation 64' })
assert.deepEqual(conversationSearch.groups[0].members.map(item => item.member.threadId), ['thread-64'], 'Conversation-title search locates its member')
const groupSearch = groupSidebarWorkgroupMembers([group], threads, { search: 'Large workgroup' })
assert.equal(groupSearch.groups[0].members.length, 100, 'Searching by group title preserves that group roster')

const secondGroup = { id: 'group-b', name: 'Another group', revision: 1, members: [members[0], members[1]], leaderId: null }
const crossGroup = groupSidebarWorkgroupMembers([group, secondGroup], threads)
assert.equal(crossGroup.memberCount, 102, 'Cross-group membership counts as two memberships')
assert.equal(crossGroup.conversationCount, 100, 'Cross-group conversations remain deduplicated')

const removedFromOneGroup = groupSidebarWorkgroupMembers([{ ...group, members: members.slice(1) }, secondGroup], threads)
assert.equal(removedFromOneGroup.threadIds.includes(members[0].threadId), true, 'A still-member conversation remains folded')
assert.equal(ungroupedSidebarThreads(threads, [{ ...group, members: members.slice(1) }, secondGroup]).some(thread => thread.id === members[0].threadId), false, 'Cross-group membership keeps the conversation folded')
const removedFromAllGroups = groupSidebarWorkgroupMembers([{ ...group, members: members.slice(1) }], threads)
assert.equal(removedFromAllGroups.threadIds.includes(members[0].threadId), false, 'A removed conversation is restored to the ordinary sidebar list')
assert.equal(ungroupedSidebarThreads(threads, [{ ...group, members: members.slice(1) }]).some(thread => thread.id === members[0].threadId), true, 'Removing the last membership restores its normal thread row')

const pinned = groupSidebarWorkgroupMembers([group], threads, { pinnedThreadIds: new Set(['thread-70']) })
assert.equal(pinned.groups[0].members[0].member.threadId, 'thread-70', 'Pinned member threads sort to the top of the folded list')

const styles = await readFile(resolve(root, 'src/features/workgroups/GroupMembers.css'), 'utf8')
assert.match(styles, /@media \(max-width: 700px\), \(pointer: coarse\)/, 'Member drawer has a touch and phone layout')
assert.match(styles, /width: calc\(100vw - 16px\)/, 'Phone drawer fits the viewport width with an 8px edge inset')
assert.match(styles, /max\(8px, env\(safe-area-inset-bottom\)\)/, 'Phone drawer respects the bottom safe area')

const drawerSource = await readFile(resolve(root, 'src/features/workgroups/GroupMemberDrawer.tsx'), 'utf8')
assert.match(drawerSource, /devwispClient\.readThread\(token, member\.threadId\)/, 'The selected member history loads only when the drawer mounts')
assert.match(drawerSource, /onOpenInPane\(member\)/, 'The drawer exposes the continue-in-pane action')
assert.match(drawerSource, /placement="right"/, 'Member history opens in the right-side drawer')

const browserMembers = [
  { threadId: 'qa-codex', name: 'Codex 负责人', engine: 'codex', cwd: '/workspace' },
  { threadId: 'qa-claude', name: 'Claude 成员', engine: 'claude-code', cwd: '/workspace' },
  { threadId: 'qa-deepseek', name: 'DeepSeek 成员', engine: 'deepseek-harness', cwd: '/workspace' },
  { threadId: 'qa-antigravity', name: 'Antigravity 成员', engine: 'antigravity', cwd: '/workspace' },
]
const browserGroups = [
  { id: 'qa-group-a', name: '协作组 Alpha', revision: 1, leaderId: 'qa-codex', members: browserMembers },
  { id: 'qa-group-b', name: '协作组 Beta', revision: 1, leaderId: null,
    members: [{ ...browserMembers[0], name: 'Codex 重复成员' }] },
]
const browserHistoricalMembers = [
  { threadId: 'qa-past-codex', name: 'Codex 2', engine: 'codex', cwd: '/workspace' },
  { threadId: 'deepseek:qa-past', name: 'DeepSeek 4', engine: 'deepseek-harness', cwd: '/workspace' },
  { threadId: 'claude:qa-past', name: 'Claude 1', engine: 'claude-code', cwd: '/workspace' },
]
const generatedPrompt = number => `你在 DevWisp 开发群中，身份为成员 ${number}。只处理本轮用户授权的目标，遵守本会话的权限和审批。`
const browserThreads = [...browserMembers.map((member, index) => ({
  id: member.threadId,
  engine: member.engine,
  cwd: member.cwd,
  name: `${member.engine} conversation`,
  updatedAt: Date.now() - index * 1_000,
  status: { type: member.engine === 'codex' ? 'active' : 'idle' },
})),
  { id: 'qa-past-codex', preview: generatedPrompt(2), cwd: '/workspace', updatedAt: Date.now() },
  { id: 'deepseek:qa-past', name: '历史验收记录', preview: generatedPrompt(4), cwd: '/workspace', updatedAt: Date.now() },
  { id: 'claude:qa-past', name: '你是协同群聊成员 Claude 1，ID=88816ee4-5bf3-444c-861a-4d3ccbbc68ae，经理 ID=0366c4a6', updatedAt: Date.now() },
  { id: 'qa-ordinary', name: '普通单聊', updatedAt: Date.now() },
  { id: 'qa-group-question', name: '你是协同群聊成员是什么意思？', updatedAt: Date.now() },
]
const threadRecords = Object.fromEntries([...browserMembers, ...browserHistoricalMembers].map(member => [member.threadId, {
  ...browserThreads.find(thread => thread.id === member.threadId),
  turns: [{ id: `${member.engine}-turn`, status: 'completed', items: [
    { id: `${member.engine}-user`, type: 'userMessage', content: `用户请求：${member.engine}` },
    { id: `${member.engine}-change`, type: 'fileChange', status: 'completed', changes: [{
      path: `src/${member.engine}.tsx`, kind: 'update', diff: `@@ -1 +1 @@\n-old ${member.engine}\n+new ${member.engine}`,
    }] },
    { id: `${member.engine}-assistant`, type: 'agentMessage', status: 'completed', text: `开发记录：${member.engine}` },
  ] }],
}]))

const temp = await mkdtemp(join(tmpdir(), 'devwisp-member-fold-'))
const appSource = `
  import React, { useMemo, useRef, useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import '${join(root, 'src/styles.css')}'
  import { ConversationSidebar } from '${join(root, 'src/components/ConversationSidebar.tsx')}'
  import { GroupMemberDrawer } from '${join(root, 'src/features/workgroups/GroupMemberDrawer.tsx')}'
  import { groupSidebarThreads } from '${join(root, 'src/lib/sidebarThreadGroups.mjs')}'

  const groups = ${JSON.stringify(browserGroups)}
  const allThreads = ${JSON.stringify(browserThreads)}
  const pins = new Set()
  const noOperation = () => {}
  const shortcuts = {
    previous: { key: 'ArrowUp', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false },
    next: { key: 'ArrowDown', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false },
  }
  function App() {
    const [search, setSearch] = useState('')
    const [engineFilter, setEngineFilter] = useState(null)
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
    const [sidebarSelectionMode, setSidebarSelectionMode] = useState(false)
    const [sidebarPinnedCollapsed, setSidebarPinnedCollapsed] = useState(false)
    const [sidebarFiltersExpanded, setSidebarFiltersExpanded] = useState(false)
    const [sidebarStatusesExpanded, setSidebarStatusesExpanded] = useState(false)
    const [selectedIds, setSelectedIds] = useState(new Set())
    const [selectedMember, setSelectedMember] = useState(null)
    const [continuedThread, setContinuedThread] = useState('')
    const sidebarPanel = useRef(null)
    const sidebarSearchInput = useRef(null)
    const sidebarWidthRef = useRef(null)
    const threadLongPress = useRef(null)
    const normalizedSearch = search.trim().toLocaleLowerCase()
    const visibleThreads = useMemo(() => allThreads.filter(thread => {
      if (engineFilter && thread.engine !== engineFilter) return false
      return !normalizedSearch || [thread.name, thread.preview, thread.cwd, thread.engine].filter(Boolean).join(' ').toLocaleLowerCase().includes(normalizedSearch)
    }), [engineFilter, normalizedSearch])
    const groupedThreads = useMemo(() => groupSidebarThreads(visibleThreads, pins, new Date(), true), [visibleThreads])
    const selectedThreads = visibleThreads.filter(thread => selectedIds.has(thread.id))
    const props = {
      groups,
      allSidebarThreads: allThreads,
      onPreviewGroupMember: setSelectedMember,
      pinnedThreadIds: pins,
      groupCount: 0,
      activeRemote: { handedOff: false, connection: 'connected', loadingHistory: false },
      androidEndpointBridgeAvailable: false,
      attentionEngineStatus: undefined,
      clearThreadLongPress: noOperation,
      createThread: async () => {},
      createThreadDisabled: false,
      createThreadUnavailable: {},
      claudeCodeAvailable: true,
      finishSidebarResize: noOperation,
      groupedSidebarThreads: groupedThreads,
      handleSidebarSelectionKeyDown: noOperation,
      handleThreadTouchMove: noOperation,
      handleThreadTouchStart: noOperation,
      mobileSinglePane: false,
      moveSidebarResize: noOperation,
      normalizedSidebarSearch: normalizedSearch,
      openSettingsPanel: noOperation,
      openThreadContextMenu: noOperation,
      openUsageStatsPanel: noOperation,
      openProjectAddressesPanel: noOperation,
      projectAddressesOpen: false,
      paneIndexForThread: () => undefined,
      panelRouteHref: () => '#',
      pinSelectedSidebarThreads: async () => {},
      readyEngineCount: 4,
      remote0: { loadingHistory: false },
      completedThreadIds: new Set(),
      remotes: [],
      scheduledThreadIds: new Set(),
      selectThread: async thread => { setContinuedThread(thread.id) },
      selectableSidebarThreads: visibleThreads,
      selectedPaneIndex: 0,
      selectedSidebarThreadIds: selectedIds,
      selectedSidebarThreads: selectedThreads,
      setSelectedSidebarThreadIds: setSelectedIds,
      setSidebarCollapsed,
      setSidebarEngineFilter: updater => setEngineFilter(current => typeof updater === 'function' ? updater(current) : updater),
      setSidebarFiltersExpanded,
      setSidebarOpen: noOperation,
      setSidebarPinnedCollapsed,
      setSidebarSearch: setSearch,
      setSidebarSelectionMode,
      setSidebarStatusesExpanded,
      setSidebarWidthValue: value => value,
      setThreadContextMenu: noOperation,
      settingsOpen: false,
      sidebarChatShortcuts: shortcuts,
      sidebarCollapsed,
      sidebarDefaultWidth: 284,
      sidebarDragging: false,
      sidebarEngineFilter: engineFilter,
      sidebarEngineStatuses: [
        { label: 'Codex', state: 'ready' }, { label: 'Claude', state: 'ready' },
        { label: 'DeepSeek', state: 'ready' }, { label: 'Antigravity', state: 'ready' },
      ],
      sidebarFiltersExpanded,
      sidebarHasActiveFilter: Boolean(normalizedSearch || engineFilter),
      sidebarHasFilter: Boolean(engineFilter),
      sidebarMinWidth: 180,
      sidebarOpen: true,
      sidebarPanel,
      sidebarSearch: search,
      sidebarSearchInput,
      sidebarSelectionBusy: false,
      sidebarSelectionMode,
      sidebarStatusesExpanded,
      sidebarWidth: null,
      sidebarWidthLimit: () => 420,
      sidebarWidthRef,
      startBulkThreadDelete: noOperation,
      startSidebarResize: noOperation,
      themePreferences: { theme: 'dark' },
      threadContextMenu: null,
      threadLongPress,
      timeOf: () => '刚刚',
      toggleSidebarEngineFilter: engine => setEngineFilter(current => current === engine ? null : engine),
      toggleSidebarSelectionMode: () => setSidebarSelectionMode(value => !value),
      toggleSidebarThreadSelection: id => setSelectedIds(current => new Set(current.has(id) ? [...current].filter(value => value !== id) : [...current, id])),
      usageStatsOpen: false,
      visibleSidebarThreads: visibleThreads,
    }
    return <div className="app-root"><div className="remote-shell remote-shell--theme-dark" style={{ '--app-viewport-height': '100dvh' }}>
      <ConversationSidebar {...props} />
      {selectedMember && <GroupMemberDrawer token="qa-token" member={selectedMember} onClose={() => setSelectedMember(null)}
        onOpenInPane={member => { setContinuedThread(member.threadId); setSelectedMember(null) }} />}
      <output data-testid="continued-thread">{continuedThread}</output>
    </div></div>
  }
  createRoot(document.getElementById('root')).render(<App />)
`
let vite, browser, activePage
const browserErrors = []
const interactionChecks = []
try {
  await writeFile(join(temp, 'app.tsx'), appSource)
  await writeFile(join(temp, 'package.json'), '{"type":"module"}')
  await writeFile(join(temp, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.tsx"></script></body></html>')
  await symlink(join(root, 'node_modules'), join(temp, 'node_modules'), 'dir')
  vite = await createServer({
    root: temp,
    configFile: false,
    cacheDir: join(temp, '.vite'),
    plugins: [react(), tailwindcss()],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react', '@animate-ui/react/primitives/base-ui/drawer'] },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [temp, root, '/mnt/data/code/node_modules'] } },
  })
  await vite.listen()
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  const address = vite.httpServer.address()
  assert(address && typeof address === 'object')
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 700, hasTouch: width < 700 })
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(20_000)
    page.on('pageerror', error => browserErrors.push(error.message))
    const reads = []
    await page.route('**/api/v1/codex/threads/**', async route => {
      const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1))
      reads.push(id)
      const record = threadRecords[id]
      return record ? route.fulfill({ json: record }) : route.fulfill({ status: 404, json: { detail: `Unknown test thread: ${id}` } })
    })
    await page.goto(`http://127.0.0.1:${address.port}/`)
    const fold = page.locator('.sidebar-workgroup-members__summary')
    await fold.waitFor()
    assert.match(await fold.innerText(), /8 位成员 · 7 个单聊/)
    assert.equal(await fold.getAttribute('aria-expanded'), 'false', 'Member details start folded')
    assert.equal(await page.locator('.thread-row').count(), 2, 'Current and past members stay out of the ordinary conversation list')
    await page.locator('.thread-row').getByText('普通单聊', { exact: true }).waitFor()
    await page.locator('.thread-row').getByText('你是协同群聊成员是什么意思？', { exact: true }).waitFor()
    assert.equal(reads.length, 0, 'Opening the sidebar does not fetch any member history')
    await fold.click()
    await page.locator('.sidebar-workgroup-member').first().waitFor()
    assert.equal(await page.locator('.sidebar-workgroup-member').count(), 8, 'One fold includes current and past members, preserving cross-group membership')
    assert.equal(await page.locator('[data-thread-id="qa-codex"]').count(), 2, 'A conversation in two groups appears in both groups')

    const search = page.locator('.sidebar-search input')
    await search.fill('Claude 成员')
    assert.equal(await page.locator('.sidebar-workgroup-member').count(), 1, 'Search locates the member alias even when its thread title differs')
    assert.equal(await page.locator('.sidebar-workgroup-member').getAttribute('data-thread-id'), 'qa-claude')
    assert.equal(reads.length, 0, 'Searching members does not eagerly fetch their histories')
    await search.fill('')

    await search.fill('历史验收记录')
    assert.equal(await page.locator('.sidebar-workgroup-member').count(), 1)
    assert.equal(await page.locator('.sidebar-workgroup-member').getAttribute('data-thread-id'), 'deepseek:qa-past')
    assert.equal(await page.locator('.thread-row').count(), 0, 'A historical search result stays inside the member collection')
    await search.fill('Codex 2')
    assert.equal(await page.locator('.sidebar-workgroup-member').getAttribute('data-thread-id'), 'qa-past-codex', 'Search finds an inferred past-member name')
    await search.fill('协作组 Alpha')
    assert.equal(await page.locator('.sidebar-workgroup-member').count(), 4, 'Group-name search retains its roster')
    await search.fill('')

    await page.getByRole('button', { name: '筛选对话', exact: true }).click()
    await page.locator('.sidebar-engine-filter--deepseek-harness').click()
    assert.equal(await page.locator('.sidebar-workgroup-member').count(), 2, 'Engine filtering includes native IDs without an explicit engine')
    assert.equal(await page.locator('.thread-row').count(), 0)
    await page.locator('.sidebar-engine-filter--deepseek-harness').click()
    await page.locator('.thread-list-heading__select').click()
    assert.equal(await page.locator('.thread-row').count(), 9, 'Bulk management retains every original native conversation')
    assert.equal(await page.locator('.sidebar-workgroup-members').count(), 0)
    await page.locator('.sidebar-selection-bar__cancel').click()

    for (const member of [...browserMembers, ...browserHistoricalMembers]) {
      await page.locator(`.sidebar-workgroup-member[data-thread-id="${member.threadId}"]`).first().click()
      const drawer = page.locator('.group-member-drawer')
      await drawer.waitFor()
      await drawer.locator('.chat-message--user').getByText(`用户请求：${member.engine}`, { exact: true }).waitFor()
      await drawer.locator('.chat-message--assistant').getByText(`开发记录：${member.engine}`, { exact: true }).waitFor()
      const operationLog = drawer.locator('.operation-log summary').first()
      await operationLog.click()
      await drawer.locator('.operation-log__item').getByText(/修改文件/).first().waitFor()
      await drawer.locator('.file-change-card__toggle').last().click()
      await drawer.getByText(`src/${member.engine}.tsx`, { exact: true }).first().waitFor()
      assert.equal(reads.at(-1), member.threadId, 'Only the selected engine thread is read')
      const bounds = await drawer.boundingBox()
      assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, 'The member drawer stays within the viewport')
      if (member.threadId === 'qa-codex') assert.equal(await drawer.locator('.group-member-drawer__status').getAttribute('data-running'), 'true')
      await drawer.getByRole('button', { name: '在并窗继续单聊', exact: true }).click()
      await page.waitForFunction(id => document.querySelector('[data-testid="continued-thread"]')?.textContent === id, member.threadId)
      await page.locator('.group-member-drawer').waitFor({ state: 'detached' })
    }
    const readsBeforeReload = reads.length
    await page.reload()
    await fold.waitFor()
    assert.equal(await fold.getAttribute('aria-expanded'), 'false', 'Refresh restores the compact default')
    assert.equal(await page.locator('.thread-row').count(), 2, 'Past group messages remain folded after refresh')
    assert.equal(reads.length, readsBeforeReload, 'Refreshing does not read member histories eagerly')
    interactionChecks.push({ width, folded: true, historical: true, search: true, engineFilter: true, bulkManagement: true, refresh: true, engines: browserMembers.map(member => member.engine), continued: true })
    await context.close()
  }
  assert.deepEqual(browserErrors, [])
  console.log(JSON.stringify({
    logic: '100-member counts, search, pinning, duplicate and removal recovery passed',
    interactions: interactionChecks,
    pageErrors: browserErrors,
  }))
} catch (error) {
  console.error(JSON.stringify({ interactions: interactionChecks, pageErrors: browserErrors,
    body: await activePage?.locator('body').innerText().catch(() => '') }))
  throw error
} finally {
  await browser?.close()
  await vite?.close()
  await rm(temp, { recursive: true, force: true })
}
