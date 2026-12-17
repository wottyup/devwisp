import { BookOpen, CalendarClock, ChartNoAxesColumnIncreasing, Check, ChevronDown, ChevronLeft, ChevronRight, Link2, ListFilter, LoaderCircle, MoreHorizontal, Pin, Search, Settings2, Trash2, UsersRound, X } from './common/Icons'
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react'
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react'
import type { DevWispController } from '../hooks/useDevWisp'
import { threadIsRunning, type SelectThreadOptions } from '../hooks/useDevWisp'
import { type CodexThread } from '../lib/devwispClient'
import { type SettingsSectionId } from '../lib/settingsSectionState'
import type { SidebarChatShortcuts } from '../lib/sidebarChatShortcuts'
import { formatSidebarChatShortcut } from '../lib/sidebarChatShortcuts'
import { type ThemePreferences } from '../lib/themePreferences'
import { ui, uiFormat } from '../lib/uiLanguage'
import { groupSidebarWorkgroupMembers, sidebarThreadSection, sidebarWorkgroupMemberThreadIds } from '../lib/sidebarThreadGroups.mjs'
import { EngineBrandIcon, engineLabel, scheduleReplyBreatheSync, syncReplyBreatheOnMount, titleOf } from './chatShared'
import { type ChatEngine } from './chatTypes'
import { NewChatMenu } from './NewChatMenu'
import { AgentChatSidebar } from '../features/agent-chat/SingleAgentChat'
import { useAgentChats } from '../features/agent-chat/context'
import { agentChatUi } from '../features/agent-chat/strings'
import { ChatCompletionIndicator } from './ChatCompletionIndicator'
import { ConversationNavigation } from '../features/navigation/ConversationNavigation'
import type { NavigationHost } from '../features/navigation/CommandPalette'
import type { Group, Member } from '../features/workgroups/client'
import '../features/workgroups/GroupMembers.css'
import './ConversationSidebar.css'

export interface ConversationSidebarProps {
  navigation?: NavigationHost
  groupNavigation?: ReactNode
  watchdog?: ReactNode
  groups?: Group[]
  allSidebarThreads?: CodexThread[]
  onPreviewGroupMember?: (member: Member) => void
  pinnedThreadIds?: ReadonlySet<string>
  groupOpen?: boolean
  groupCount?: number

  activeRemote: Pick<DevWispController, 'handedOff' | 'connection' | 'loadingHistory'>
  androidEndpointBridgeAvailable: boolean
  attentionEngineStatus: { label: string; state: string; } | undefined
  clearThreadLongPress: () => void

  createThread: (engine?: ChatEngine) => Promise<void>
  createThreadDisabled: boolean
  createThreadUnavailable: Partial<Record<ChatEngine, string>>
  claudeCodeAvailable: boolean | null
  finishSidebarResize: (event: ReactPointerEvent<HTMLDivElement>) => void

  groupedSidebarThreads: Array<{ label: string; threads: CodexThread[]; count: number; collapsed: boolean }>
  handleSidebarSelectionKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  handleThreadTouchMove: (event: ReactTouchEvent<HTMLButtonElement>) => void
  handleThreadTouchStart: (event: ReactTouchEvent<HTMLButtonElement>, thread: CodexThread) => void
  mobileSinglePane: boolean
  moveSidebarResize: (event: ReactPointerEvent<HTMLDivElement>) => void
  normalizedSidebarSearch: string

  openSettingsPanel: (section?: SettingsSectionId) => void
  openThreadContextMenu: (thread: CodexThread, x: number, y: number) => void
  openUsageStatsPanel: () => void
  openProjectAddressesPanel: () => void
  projectAddressesOpen: boolean
  paneIndexForThread: (threadId: string) => number | undefined
  panelRouteHref: (panel: "settings" | "usage-stats" | "project-addresses" | null) => string
  pinSelectedSidebarThreads: () => Promise<void>
  readyEngineCount: number
  remote0: Pick<DevWispController, 'loadingHistory'>
  completedThreadIds: Set<string>
  remotes: Array<Pick<DevWispController, 'isRunning' | 'runningTurnId' | 'messages'>>
  scheduledThreadIds: Set<string>
  selectThread: (thread: CodexThread, options?: SelectThreadOptions, focusComposer?: boolean) => Promise<void>
  selectableSidebarThreads: CodexThread[]

  selectedPaneIndex: number
  selectedSidebarThreadIds: Set<string>
  selectedSidebarThreads: CodexThread[]

  setSelectedSidebarThreadIds: Dispatch<SetStateAction<Set<string>>>
  setSidebarCollapsed: Dispatch<SetStateAction<boolean>>

  setSidebarEngineFilter: Dispatch<SetStateAction<ChatEngine | null>>
  setSidebarFiltersExpanded: Dispatch<SetStateAction<boolean>>
  setSidebarOpen: Dispatch<SetStateAction<boolean>>
  setSidebarPinnedCollapsed: Dispatch<SetStateAction<boolean>>
  setSidebarSearch: Dispatch<SetStateAction<string>>
  setSidebarSelectionMode: Dispatch<SetStateAction<boolean>>
  setSidebarStatusesExpanded: Dispatch<SetStateAction<boolean>>
  setSidebarWidthValue: (value: number | null, persist?: boolean) => number | null
  setThreadContextMenu: Dispatch<SetStateAction<{ thread: CodexThread; x: number; y: number; } | null>>
  settingsOpen: boolean
  sidebarChatShortcuts: SidebarChatShortcuts
  sidebarCollapsed: boolean

  sidebarDefaultWidth: number
  sidebarDragging: boolean
  sidebarEngineFilter: ChatEngine | null
  sidebarEngineStatuses: { label: string; state: string; }[]
  sidebarFiltersExpanded: boolean
  sidebarHasActiveFilter: boolean
  sidebarHasFilter: boolean
  sidebarMinWidth: number
  sidebarOpen: boolean
  sidebarPanel: RefObject<HTMLElement | null>
  sidebarSearch: string
  sidebarSearchInput: RefObject<HTMLInputElement | null>
  sidebarSelectionBusy: boolean
  sidebarSelectionMode: boolean
  sidebarStatusesExpanded: boolean
  sidebarWidth: number | null
  sidebarWidthLimit: () => number
  sidebarWidthRef: RefObject<number | null>
  startBulkThreadDelete: () => void
  startSidebarResize: (event: ReactPointerEvent<HTMLDivElement>) => void
  themePreferences: ThemePreferences
  threadContextMenu: { thread: CodexThread; x: number; y: number; } | null
  threadLongPress: RefObject<{ threadId: string; x: number; y: number; timer: number; triggered: boolean; } | null>
  timeOf: (thread: CodexThread) => string
  toggleSidebarEngineFilter: (engine: ChatEngine) => void
  toggleSidebarSelectionMode: () => void
  toggleSidebarThreadSelection: (threadId: string) => void
  usageStatsOpen: boolean
  visibleSidebarThreads: CodexThread[]
}

export function ConversationSidebar({
  navigation,
  groupNavigation,
  watchdog,
  groups = [],
  allSidebarThreads,
  onPreviewGroupMember,
  pinnedThreadIds,
  groupOpen: nativeGroupOpen,
  groupCount = 0,
  activeRemote,
  androidEndpointBridgeAvailable,
  attentionEngineStatus,
  clearThreadLongPress,
  createThread: createNativeThread,
  createThreadDisabled,
  createThreadUnavailable,
  claudeCodeAvailable,
  finishSidebarResize,
  groupedSidebarThreads,
  handleSidebarSelectionKeyDown,
  handleThreadTouchMove,
  handleThreadTouchStart,
  mobileSinglePane,
  moveSidebarResize,
  normalizedSidebarSearch,
  openSettingsPanel,
  openThreadContextMenu,
  openUsageStatsPanel,
  openProjectAddressesPanel,
  projectAddressesOpen,
  paneIndexForThread,
  panelRouteHref,
  pinSelectedSidebarThreads,
  readyEngineCount,
  remote0,
  completedThreadIds,
  remotes,
  scheduledThreadIds,
  selectThread: selectNativeThread,
  selectableSidebarThreads,
  selectedPaneIndex,
  selectedSidebarThreadIds,
  selectedSidebarThreads,
  setSelectedSidebarThreadIds,
  setSidebarCollapsed,
  setSidebarEngineFilter,
  setSidebarFiltersExpanded,
  setSidebarOpen,
  setSidebarPinnedCollapsed,
  setSidebarSearch,
  setSidebarSelectionMode,
  setSidebarStatusesExpanded,
  setSidebarWidthValue,
  setThreadContextMenu,
  settingsOpen,
  sidebarChatShortcuts,
  sidebarCollapsed,
  sidebarDefaultWidth,
  sidebarDragging,
  sidebarEngineFilter,
  sidebarEngineStatuses,
  sidebarFiltersExpanded,
  sidebarHasActiveFilter,
  sidebarHasFilter,
  sidebarMinWidth,
  sidebarOpen,
  sidebarPanel,
  sidebarSearch,
  sidebarSearchInput,
  sidebarSelectionBusy,
  sidebarSelectionMode,
  sidebarStatusesExpanded,
  sidebarWidth,
  sidebarWidthLimit,
  sidebarWidthRef,
  startBulkThreadDelete,
  startSidebarResize,
  themePreferences,
  threadContextMenu,
  threadLongPress,
  timeOf,
  toggleSidebarEngineFilter,
  toggleSidebarSelectionMode,
  toggleSidebarThreadSelection,
  usageStatsOpen,
  visibleSidebarThreads,
}: ConversationSidebarProps) {
  const agentChats = useAgentChats()
  const groupOpen = nativeGroupOpen || Boolean(agentChats?.active)
  async function createThread(engine?: ChatEngine) { agentChats?.close();await createNativeThread(engine) }
  async function selectThread(thread: CodexThread, options?: SelectThreadOptions, focusComposer?: boolean) { agentChats?.close();await selectNativeThread(thread, options, focusComposer) }
  const [newChatModePickerOpen, setNewChatModePickerOpen] = useState(false)
  const [newChatModePickerCreating, setNewChatModePickerCreating] = useState(false)
  const [workgroupMembersExpanded, setWorkgroupMembersExpanded] = useState(false)
  const newChatModePickerPending = useRef(false)
  const newChatModePickerId = 'sidebar-new-chat-engine-options'
  const tooltipEnabled = sidebarCollapsed && !mobileSinglePane && themePreferences.theme !== 'retro' && !threadContextMenu
  const pinnedSection = groupedSidebarThreads.find(section => section.label === '置顶')
  const inferredPinnedThreads = pinnedSection?.threads.length
    ? pinnedSection.threads
    : visibleSidebarThreads.slice(0, pinnedSection?.count ?? 0)
  const effectivePinnedThreadIds = pinnedThreadIds ?? new Set(inferredPinnedThreads.map(thread => thread.id))
  const memberThreads = allSidebarThreads ?? visibleSidebarThreads
  const workgroupMembers = groupSidebarWorkgroupMembers(groups, memberThreads, {
    search: normalizedSidebarSearch,
    engineFilter: sidebarEngineFilter,
    pinnedThreadIds: effectivePinnedThreadIds,
  })
  const workgroupMemberThreadIds = sidebarWorkgroupMemberThreadIds(groups, memberThreads)
  const sidebarThreadSections = groupedSidebarThreads.map(section => {
    const hiddenCount = sidebarSelectionMode ? 0 : visibleSidebarThreads.filter(thread => workgroupMemberThreadIds.has(thread.id)
      && sidebarThreadSection(thread, effectivePinnedThreadIds) === section.label).length
    return {
      ...section,
      count: Math.max(0, section.count - hiddenCount),
      threads: sidebarSelectionMode ? section.threads : section.threads.filter(thread => !workgroupMemberThreadIds.has(thread.id)),
    }
  }).filter(section => section.count > 0)
  const expandedWorkgroupMembers = workgroupMembersExpanded || Boolean(normalizedSidebarSearch)
  const workgroupMemberIds = new Set(workgroupMembers.threadIds)
  const sidebarItemCount = new Set([
    ...visibleSidebarThreads.filter(thread => !workgroupMemberThreadIds.has(thread.id)).map(thread => thread.id),
    ...workgroupMemberIds,
  ]).size + groupCount

  useEffect(() => {
    if (sidebarCollapsed || mobileSinglePane && !sidebarOpen) setNewChatModePickerOpen(false)
  }, [mobileSinglePane, sidebarCollapsed, sidebarOpen])

  async function selectNewChatEngine(engine: ChatEngine) {
    if (newChatModePickerPending.current || createThreadDisabled || createThreadUnavailable[engine]) return
    newChatModePickerPending.current = true
    setNewChatModePickerCreating(true)
    setNewChatModePickerOpen(false)
    try { await createThread(engine) }
    finally {
      newChatModePickerPending.current = false
      setNewChatModePickerCreating(false)
    }
  }

  return (
    <aside ref={sidebarPanel} className={'remote-sidebar' + (themePreferences.theme !== 'retro' && themePreferences.theme !== 'pixel' ? ' remote-sidebar--floating' : '') + (sidebarOpen ? ' remote-sidebar--open' : '') + (sidebarDragging ? ' remote-sidebar--dragging' : '')} aria-label={ui("聊天记录")} onKeyDown={handleSidebarSelectionKeyDown} onTransitionEnd={(event) => { if (event.target === event.currentTarget && event.propertyName === 'transform' && !sidebarDragging) event.currentTarget.style.removeProperty('--sidebar-drag-offset') }}>
      <div className="remote-sidebar__heading">
        <div className="remote-brand"><img className="remote-brand__logo" src="/devwisp-mark.png" alt="" /><span className="remote-brand__copy"><strong>Dev Wisp</strong><small>{ui("远程开发工作台")}</small></span></div>
        <button className="icon-button remote-sidebar__collapse" type="button" aria-label={sidebarCollapsed ? ui('展开对话栏') : ui('收窄对话栏')} aria-expanded={!sidebarCollapsed} data-tooltip={sidebarCollapsed ? ui('展开对话栏') : ui('收窄对话栏')} onClick={() => { if (!sidebarCollapsed) { setSidebarSearch(''); setSidebarSelectionMode(false); setSelectedSidebarThreadIds(new Set()) } setSidebarCollapsed((collapsed) => !collapsed) }}>
          {sidebarCollapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
        </button>
        <button className="icon-button remote-sidebar__close" type="button" aria-label={ui("关闭对话列表")} onClick={() => setSidebarOpen(false)}><X size={18} /></button>
      </div>

      <div className="remote-sidebar__surface">
      <div className="sidebar-toolbar">
        <div className="sidebar-search">
          <Search size={15} aria-hidden="true" />
          <input ref={sidebarSearchInput} type="text" value={sidebarSearch} onChange={(event) => setSidebarSearch(event.currentTarget.value)} placeholder={ui("搜索聊天记录")} aria-label={ui("搜索聊天记录")} autoComplete="off" enterKeyHint="search" />
          {sidebarSearch ? <button type="button" aria-label={ui("清空搜索")} data-tooltip={ui("清空搜索")} onClick={() => setSidebarSearch('')}><X size={14} /></button> : null}
        </div>
        <button
          className="icon-button sidebar-collapsed-search"
          type="button"
          aria-label={ui('展开并搜索')}
          data-tooltip={ui('展开并搜索')}
          onClick={() => {
            setSidebarCollapsed(false)
            window.requestAnimationFrame(() => sidebarSearchInput.current?.focus())
          }}
        >
          <Search size={15} aria-hidden="true" />
        </button>
        {themePreferences.theme !== 'retro' ? (
          <button
            className={`icon-button sidebar-filter-toggle${sidebarFiltersExpanded ? ' sidebar-filter-toggle--open' : ''}${sidebarHasFilter ? ' sidebar-filter-toggle--filtered' : ''}`}
            type="button"
            aria-label={ui('筛选对话')}
            aria-expanded={sidebarFiltersExpanded}
            data-tooltip={sidebarHasFilter ? uiFormat('{0} · 已筛选', ui('筛选对话')) : ui('筛选对话')}
            onClick={() => setSidebarFiltersExpanded((value) => !value)}
          >
            <ListFilter size={15} aria-hidden="true" />
            {sidebarHasFilter ? <span className="sidebar-filter-toggle__dot" aria-hidden="true" /> : null}
          </button>
        ) : null}
        <NewChatMenu open={newChatModePickerOpen} onOpenChange={setNewChatModePickerOpen}
          disabled={createThreadDisabled || newChatModePickerCreating} controlsId={newChatModePickerId} />
      </div>
      {(sidebarFiltersExpanded || themePreferences.theme === 'retro' || newChatModePickerOpen) ? (
        <div className={`new-thread-control${newChatModePickerOpen ? ' new-thread-control--new-chat' : ''}`}>
          <div id={newChatModePickerId} className={`sidebar-engine-filters${newChatModePickerOpen ? ' sidebar-engine-filters--new-chat' : ''}`}
            role="group" aria-label={ui(newChatModePickerOpen ? '选择创建新会话的模式' : '按引擎筛选')}
            onKeyDown={event => {
              if (event.key !== 'Escape' || !newChatModePickerOpen) return
              event.preventDefault()
              event.stopPropagation()
              setNewChatModePickerOpen(false)
            }}>
            {(['codex', 'claude-code', 'deepseek-harness', 'antigravity'] as const).map((engine) => {
              const engineLabel = engine === 'antigravity' ? 'Antigravity' : engine === 'deepseek-harness' ? 'DeepSeek' : engine === 'claude-code' ? 'Claude' : 'Codex'
              const active = !newChatModePickerOpen && sidebarEngineFilter === engine
              const unavailable = newChatModePickerOpen ? createThreadUnavailable[engine] : undefined
              const createLabel = uiFormat('新建{0}对话', ` ${engineLabel}`)
              const filterLabel = active ? uiFormat('按引擎筛选：{0}（再次点击取消）', engineLabel) : uiFormat('按引擎筛选：{0}', engineLabel)
              return <button className={`sidebar-engine-filter sidebar-engine-filter--${engine}${newChatModePickerOpen ? ' sidebar-engine-filter--new-chat' : ''}`}
                type="button" key={engine} disabled={newChatModePickerOpen && (createThreadDisabled || newChatModePickerCreating || Boolean(unavailable))}
                onClick={() => newChatModePickerOpen ? void selectNewChatEngine(engine) : toggleSidebarEngineFilter(engine)}
                aria-label={newChatModePickerOpen ? createLabel : filterLabel} aria-description={newChatModePickerOpen ? unavailable : undefined}
                aria-pressed={active} data-tooltip={newChatModePickerOpen ? unavailable || createLabel : filterLabel}>
                <EngineBrandIcon engine={engine} size={16} />
              </button>
            })}
            {newChatModePickerOpen && agentChats && <button type="button" className="sidebar-engine-filter sidebar-engine-filter--new-chat"
              aria-label={agentChatUi('新建 Agent 单聊')} data-tooltip={agentChatUi('新建 Agent 单聊')}
              onClick={() => { setNewChatModePickerOpen(false);agentChats.open('new');setSidebarOpen(false) }}><EngineBrandIcon engine="external-agent" size={16} /></button>}
          </div>
          {newChatModePickerOpen ? <small className="sidebar-engine-picker-hint" role="status" aria-live="polite">{ui('选择创建新会话的模式')}</small> : null}
        </div>
      ) : null}
      <AgentChatSidebar onSelect={() => setSidebarOpen(false)} />
      {sidebarSelectionMode ? <div className="sidebar-selection-bar">
        <div className="sidebar-selection-bar__summary"><span>{ui("已选")} {selectedSidebarThreads.length} {ui("个聊天")}</span><button type="button" onClick={() => setSelectedSidebarThreadIds((current) => new Set([...current, ...selectableSidebarThreads.map((thread) => thread.id)]))} disabled={sidebarSelectionBusy || selectableSidebarThreads.length === 0}>{ui("全选")}</button><button type="button" onClick={() => setSelectedSidebarThreadIds(new Set())} disabled={sidebarSelectionBusy || selectedSidebarThreads.length === 0}>{ui("清空")}</button><button type="button" className="sidebar-selection-bar__cancel" onClick={toggleSidebarSelectionMode} disabled={sidebarSelectionBusy}>{ui("取消")}</button></div>
        <div className="sidebar-selection-bar__actions"><button type="button" onClick={() => void pinSelectedSidebarThreads()} disabled={sidebarSelectionBusy || selectedSidebarThreads.length === 0}>{sidebarSelectionBusy ? <LoaderCircle className="spin" size={14} /> : <Pin size={14} />}{ui("置顶")}</button><button className="sidebar-selection-bar__delete" type="button" onClick={startBulkThreadDelete} disabled={sidebarSelectionBusy || selectedSidebarThreads.length === 0}><Trash2 size={14} />{ui("删除")}</button></div>
      </div> : (
        <div className="thread-list-heading" data-tooltip={uiFormat("上一条：{0}；下一条：{1}", formatSidebarChatShortcut(sidebarChatShortcuts.previous), formatSidebarChatShortcut(sidebarChatShortcuts.next))}>
          <span>{normalizedSidebarSearch ? ui('搜索结果') : (ui('聊天记录'))}<small className="thread-list-heading__count">{sidebarItemCount}</small></span>
          <div className="thread-list-heading__actions">
            {sidebarHasFilter ? (
              <button
                className="thread-list-heading__reset"
                type="button"
                onClick={() => {

                  setSidebarEngineFilter(null)
                }}
              >
                {ui('清除筛选')}
              </button>
            ) : null}
            <button className="thread-list-heading__select" type="button" onClick={toggleSidebarSelectionMode} disabled={sidebarSelectionBusy || selectableSidebarThreads.length === 0} aria-pressed={sidebarSelectionMode} data-tooltip={ui('Ctrl/⌘＋单击多选聊天；Delete 删除，Esc 取消')}>{ui('选择')}</button>
          </div>
        </div>
      )}

      <nav className="thread-list">
        {!sidebarSelectionMode && groupNavigation}
        {!sidebarSelectionMode && workgroupMembers.groups.length > 0 ? <section className={'sidebar-workgroup-members' + (expandedWorkgroupMembers ? ' sidebar-workgroup-members--expanded' : '')}>
          <button className="sidebar-workgroup-members__summary" type="button" aria-expanded={expandedWorkgroupMembers}
            aria-label={uiFormat('群成员 {0} 人，对话 {1} 个', workgroupMembers.memberCount, workgroupMembers.conversationCount)}
            data-tooltip={sidebarCollapsed ? uiFormat('群成员 {0} 人 · 对话 {1} 个', workgroupMembers.memberCount, workgroupMembers.conversationCount) : undefined}
            onClick={() => {
              if (sidebarCollapsed) {
                setSidebarCollapsed(false)
                setWorkgroupMembersExpanded(true)
              } else setWorkgroupMembersExpanded(expanded => !expanded)
            }}>
            <UsersRound size={15} aria-hidden="true" />
            <span className="sidebar-workgroup-members__summary-copy"><strong>{ui('群聊成员')}</strong><small>{uiFormat('{0} 位成员 · {1} 个单聊', workgroupMembers.memberCount, workgroupMembers.conversationCount)}</small></span>
            <ChevronDown className="sidebar-workgroup-members__chevron" size={13} aria-hidden="true" />
          </button>
          {expandedWorkgroupMembers ? <div className="sidebar-workgroup-members__list">
            {workgroupMembers.groups.map(group => <section className="sidebar-workgroup-members__group" key={group.id}>
              <div className="sidebar-workgroup-members__group-heading">
                <strong title={group.historical ? ui(group.name) : group.name}>{group.historical ? ui(group.name) : group.name}</strong>
                <small>{uiFormat('{0} 位成员 · {1} 个单聊', group.memberCount, group.conversationCount)}</small>
              </div>
              {group.members.map(({ member, thread, pinned }) => {
                const paneIndex = paneIndexForThread(thread.id)
                const threadRemote = paneIndex === undefined ? null : remotes[paneIndex]
                const isReplying = threadRemote
                  ? threadRemote.isRunning || threadRemote.runningTurnId !== null || threadRemote.messages.at(-1)?.streaming === true
                  : threadIsRunning(thread)
                const isActive = !groupOpen && !sidebarSelectionMode && paneIndex === selectedPaneIndex
                return <button className={'sidebar-workgroup-member' + (isActive ? ' sidebar-workgroup-member--active' : '') + (isReplying ? ' sidebar-workgroup-member--replying' : '')}
                  type="button" key={`${group.id}:${member.threadId}`} data-thread-id={member.threadId}
                  aria-label={uiFormat('{0}，{1}', member.name, titleOf(thread))}
                  aria-current={isActive ? 'page' : undefined} aria-description={isReplying ? ui('正在回复') : undefined}
                  onClick={() => onPreviewGroupMember ? onPreviewGroupMember(member) : void selectThread(thread, { refreshHistory: true })}>
                  <span className="sidebar-workgroup-member__icon"><EngineBrandIcon engine={member.engine} size={14} /></span>
                  <span className="sidebar-workgroup-member__copy"><strong>{member.name}</strong><small>{titleOf(thread)}</small></span>
                  {pinned ? <Pin size={12} className="sidebar-workgroup-member__pin" aria-label={ui('已置顶')} /> : null}
                  {isReplying ? <i className="sidebar-workgroup-member__running" aria-label={ui('正在回复')} /> : null}
                </button>
              })}
            </section>)}
          </div> : null}
        </section> : null}
        {sidebarThreadSections.map((section) => <Fragment key={section.label}>
          {(section.label === '置顶')
            ? <button type="button" className="thread-list__section thread-list__section-toggle" aria-expanded={!section.collapsed}
              disabled={Boolean(normalizedSidebarSearch)}
              onClick={() => setSidebarPinnedCollapsed((collapsed) => !collapsed)}>
              {section.collapsed ? <ChevronRight size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
              <span>{ui(section.label)}</span><small>{section.count}</small>
            </button>
            : <div className="thread-list__section">{ui(section.label)}</div>}
          {section.threads.map((thread) => {
            const paneIndex = (paneIndexForThread(thread.id))
            const threadRemote = (paneIndex === undefined) ? null : remotes[paneIndex]
            const isReplying = (threadRemote
              ? threadRemote.isRunning || threadRemote.runningTurnId !== null || threadRemote.messages.at(-1)?.streaming === true
              : threadIsRunning(thread))
            const isActive = !groupOpen && !sidebarSelectionMode && (paneIndex === selectedPaneIndex)
            const isSelected = sidebarSelectionMode && selectedSidebarThreadIds.has(thread.id)
            const hasScheduledMessage = scheduledThreadIds.has(thread.id)
            const threadEngine = thread.engine ?? 'codex'
            const threadEngineLabel = engineLabel(threadEngine)
            return (
              <div className={'thread-row-item' + (isActive ? ' thread-row-item--active' : '') + (isSelected ? ' thread-row-item--selected' : '') + (isReplying ? ' thread-row-item--replying' : '')} key={thread.id}>
                <button className={'thread-row' + (isActive ? ' thread-row--active' : '') + (isSelected ? ' thread-row--selected' : '') + (paneIndex !== undefined ? ' thread-row--open' : '') + (isReplying ? ' thread-row--replying' : '')} type="button" ref={isReplying ? syncReplyBreatheOnMount : undefined} data-tooltip={tooltipEnabled ? thread.name || thread.preview || titleOf(thread) : sidebarCollapsed ? titleOf(thread) : undefined}
                  data-tooltip-description={tooltipEnabled ? threadEngineLabel : undefined}
                  data-tooltip-placement={tooltipEnabled ? 'right' : undefined}
                  aria-label={sidebarCollapsed ? thread.name || thread.preview || titleOf(thread) : undefined}
                  onAnimationStart={(event) => { if (event.animationName === 'composer-fill-breathe' || event.animationName === 'thread-row-reply-breathe') scheduleReplyBreatheSync() }} onClick={(event) => {
                  const pending = threadLongPress.current
                  if (pending?.threadId === thread.id && pending.triggered) {
                    event.preventDefault()
                    clearThreadLongPress()
                    return
                  }
                  clearThreadLongPress()
                  if ((event.ctrlKey || event.metaKey)) {
                    event.preventDefault()
                    setSidebarSelectionMode(true)
                    setThreadContextMenu(null)
                    toggleSidebarThreadSelection(thread.id)
                  } else if (sidebarSelectionMode) toggleSidebarThreadSelection(thread.id)
                  else void selectThread(thread)
                }} onContextMenu={(event) => { event.preventDefault(); if (!sidebarSelectionMode) openThreadContextMenu(thread, event.clientX, event.clientY) }} onTouchStart={(event) => { if (!sidebarSelectionMode) handleThreadTouchStart(event, thread) }} onTouchMove={(event) => { if (!sidebarSelectionMode) handleThreadTouchMove(event) }} onTouchEnd={() => { if (!threadLongPress.current?.triggered) clearThreadLongPress() }} onTouchCancel={clearThreadLongPress} disabled={(activeRemote.handedOff) || sidebarSelectionBusy || Boolean(false)} aria-current={isActive ? 'page' : undefined} aria-pressed={sidebarSelectionMode ? isSelected : undefined} aria-description={isReplying ? ui('正在回复') : undefined}>
                  <span className="thread-row__breath" data-reply-breath-layer aria-hidden="true" />

                  {(<span className="thread-row__icon" data-tooltip={sidebarSelectionMode || tooltipEnabled ? undefined : threadEngineLabel} role={sidebarSelectionMode ? undefined : 'img'} aria-label={sidebarSelectionMode ? undefined : threadEngineLabel}>{sidebarSelectionMode ? <span className={'thread-row__checkbox' + (isSelected ? ' thread-row__checkbox--checked' : '')} aria-hidden="true">{isSelected ? <Check size={13} /> : null}</span> : <EngineBrandIcon engine={threadEngine} size={15} />}</span>)}
                  <span className="thread-row__copy"><span className="thread-row__title-line"><strong>{titleOf(thread)}</strong></span><span className="thread-row__meta">{hasScheduledMessage ? <CalendarClock className="thread-row__scheduled" size={12} aria-label={ui("有定时发送")} /> : null}<ChatCompletionIndicator unread={completedThreadIds.has(thread.id)} /><small>{timeOf(thread)}</small></span></span>
                  {!mobileSinglePane && paneIndex !== undefined ? <span className="thread-row__pane-dot" data-tooltip={tooltipEnabled ? undefined : ui("已打开")} /> : null}
                </button>
                {!sidebarSelectionMode && !sidebarCollapsed && themePreferences.theme !== 'retro' ? (
                  <button
                    className="thread-row__more"
                    type="button"
                    aria-label={ui('更多操作')}
                    data-tooltip={ui('更多操作')}
                    onClick={(event) => {
                      event.stopPropagation()
                      const rect = event.currentTarget.getBoundingClientRect()
                      openThreadContextMenu(thread, rect.right, rect.bottom + 4)
                    }}
                  >
                    <MoreHorizontal size={14} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            )
          })}
        </Fragment>)}
        {sidebarItemCount === 0 && !remote0.loadingHistory ? <>
          <p className="thread-list__empty">{sidebarHasActiveFilter ? ui('没有找到匹配的对话') : ui('还没有聊天记录')}</p>
          </> : null}
        {remote0.loadingHistory && visibleSidebarThreads.length === 0 ? <p className="thread-list__empty"><LoaderCircle className="spin" size={14} />{ui("读取对话中")}</p> : null}
      </nav>
      <div className="remote-sidebar__actions">
        <div className="remote-sidebar__action-links">
        <ConversationNavigation host={navigation} threads={visibleSidebarThreads} root={sidebarPanel}
          blocked={sidebarSelectionBusy || sidebarSelectionMode || Boolean(threadContextMenu) || !navigation && (settingsOpen || usageStatsOpen || projectAddressesOpen)} connected={activeRemote.connection === 'connected'} handedOff={activeRemote.handedOff} loading={activeRemote.loadingHistory}
          claudeAvailable={claudeCodeAvailable} selectThread={selectThread} createThread={createThread}
          openSettings={openSettingsPanel} openUsage={openUsageStatsPanel} openAddresses={openProjectAddressesPanel} />
        <a aria-haspopup="dialog" aria-expanded={projectAddressesOpen} className={'sidebar-settings sidebar-project-addresses' + (projectAddressesOpen ? ' sidebar-settings--active' : '')} href={panelRouteHref('project-addresses')} aria-label={ui('项目地址')} data-tooltip={ui('项目地址')}
          onClick={event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault(); openProjectAddressesPanel()
          }}><BookOpen size={16} /><span>{ui('项目地址')}</span></a>
        <button className={'sidebar-settings' + (usageStatsOpen ? ' sidebar-settings--active' : '')} type="button" aria-label={ui("Token 用量统计")} data-tooltip={ui("Token 用量统计")} onClick={openUsageStatsPanel}><ChartNoAxesColumnIncreasing size={16} /><span>{ui("Token 用量")}</span></button>
        <a className={'sidebar-settings' + (settingsOpen ? ' sidebar-settings--active' : '')} href={panelRouteHref('settings')} aria-label={ui("设置")} data-tooltip={ui("设置")} onClick={(event) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          openSettingsPanel()
        }}><Settings2 size={16} /><span>{ui("设置")}</span></a>
        </div>
        {androidEndpointBridgeAvailable ? <button className="sidebar-settings sidebar-endpoint" type="button" aria-label={ui("切换电脑地址")} data-tooltip={ui("切换电脑地址")} onClick={() => window.DevWispAndroid?.changeEndpoint?.()}><Link2 size={16} /><span>{ui("切换电脑地址")}</span></button> : null}
      </div>
      <footer className="remote-sidebar__footer">
        {watchdog}
        {sidebarStatusesExpanded && !sidebarCollapsed ? (
          <div className="remote-sidebar__engine-statuses" role="group" aria-label={ui("引擎状态")}>
            {sidebarEngineStatuses.map((status) => (
              <span key={status.label} className="remote-sidebar__engine-status" role="img" aria-label={status.label} data-tooltip={status.label}>
                <i className={'status-dot status-dot--' + status.state} aria-hidden="true" />
                <span className="remote-sidebar__engine-status-label">{status.label}</span>
              </span>
            ))}
          </div>
        ) : null}
        <button
          type="button"
          className={'sidebar-status-summary' + (attentionEngineStatus ? ' sidebar-status-summary--attention' : '') + (!sidebarCollapsed && sidebarStatusesExpanded ? ' sidebar-status-summary--expanded' : '')}
          aria-expanded={!sidebarCollapsed && sidebarStatusesExpanded}
          aria-label={!sidebarCollapsed && sidebarStatusesExpanded ? ui('收起引擎状态') : ui('展开引擎状态')}
          data-tooltip={sidebarEngineStatuses.map((status) => status.label).join(' · ')}
          onClick={() => {
            if (sidebarCollapsed) {
              setSidebarCollapsed(false)
              setSidebarStatusesExpanded(true)
            } else {
              setSidebarStatusesExpanded((expanded) => !expanded)
            }
          }}
        >
          <span className="sidebar-status-dots" aria-hidden="true">
            {sidebarEngineStatuses.map((status) => (
              <i key={status.label} className={'status-dot status-dot--' + status.state} />
            ))}
          </span>
          <span className="sidebar-status-summary__text">
            {attentionEngineStatus ? attentionEngineStatus.label : uiFormat('{0}/{1} 引擎就绪', readyEngineCount, sidebarEngineStatuses.length)}
          </span>
          <ChevronDown size={13} className="sidebar-status-summary__chevron" aria-hidden="true" />
        </button>
      </footer>
      </div>
      {!sidebarCollapsed && themePreferences.theme !== 'retro' ? (
        <div
          className="sidebar-resize-handle"
          role="separator"
          aria-label={ui('调整左侧对话栏宽度')}
          aria-orientation="vertical"
          aria-valuemin={sidebarMinWidth}
          aria-valuemax={sidebarWidthLimit()}
          aria-valuenow={sidebarWidth ?? sidebarDefaultWidth}
          tabIndex={0}
          onPointerDown={startSidebarResize}
          onPointerMove={moveSidebarResize}
          onPointerUp={finishSidebarResize}
          onPointerCancel={finishSidebarResize}
          onLostPointerCapture={finishSidebarResize}
          onDoubleClick={() => setSidebarWidthValue(null, true)}
          onKeyDown={(event) => {
            const currentWidth = sidebarWidthRef.current ?? sidebarPanel.current?.getBoundingClientRect().width ?? sidebarDefaultWidth
            const nextWidth = event.key === 'ArrowRight'
              ? currentWidth + 24
              : event.key === 'ArrowLeft'
                ? currentWidth - 24
                : event.key === 'Home'
                  ? sidebarMinWidth
                  : event.key === 'End'
                    ? sidebarWidthLimit()
                    : null
            if (nextWidth === null) return
            event.preventDefault()
            setSidebarWidthValue(nextWidth, true)
          }}
        />
      ) : null}
    </aside>
  )
}
