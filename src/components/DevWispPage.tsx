import { WorkbenchProviders } from '../integration/WorkbenchProviders'
import { AgentChatOutlet } from '../features/agent-chat/SingleAgentChat'
import { useAgentChats } from '../features/agent-chat/context'
import { useWorkbenchHost } from '../integration/useWorkbenchHost'
import { useWorkbenchNavigation } from '../integration/useWorkbenchNavigation'
import { AlertTriangle, ChevronLeft, ChevronRight, Download, FolderOpen, LoaderCircle, MessagesSquare, Pencil, Pin, PinOff, Quote, Trash2, X } from './common/Icons'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from 'react'
import { useDevWisp, type CodexThreadCompletion, type SelectThreadOptions } from '../hooks/useDevWisp'
import { copyTextAndImagesToClipboard, copyTextToClipboard } from '../lib/clipboard'

import { createComposerHeightStore } from '../lib/composerHeight'
import { forgetComposerImageDraftTarget, saveComposerImageDraft } from '../lib/composerImageDrafts'
import { readCPAUsageSettings, saveCPAUsageSettings, type CPAUsageSettings } from '../lib/cpaUsageStats'
import { deepSeekModels } from '../lib/deepseekModels'
import { watchRemoteRead } from '../lib/watchRemoteRead'
import { deepSeekAgentPresets, deepSeekPermissionModes, devwispClient, messagesFromThread, RemoteApiError, type ClaudeCodePermissionMode, type CodexApprovalPolicy, type CodexDocumentAttachment, type CodexMessage, type CodexModel, type CodexThread, type DeepSeekAgentPreset, type DeepSeekPermissionMode } from '../lib/devwispClient'
import { recoverInterruptedContinuation, type InterruptedContinuation } from '../lib/interruptedContinuation'

import { isMobileLayout, isSinglePaneLayout, mobileLayoutChangedEvent, mobileLayoutMediaQuery } from '../lib/mobileLayout'
import { beginMobileGlobalBackGesture, beginMobilePanelGesture, mobileSidebarBackdropOpacity, mobileSidebarDragOffset, mobileWorkspaceDragOffset, resolveMobilePanelGesture, shouldOpenMobileSidebarAfterDrag, shouldOpenMobileWorkspaceAfterDrag, type MobilePanelGestureStart } from '../lib/mobilePanelGestures'
import { ensureWorkspacePaneInLayout, maxConcurrentPaneCount, moveWorkspacePane, readPersistedPaneLayout, removeWorkspacePaneFromLayout, resolveDisplayedWorkspacePanes, restoreWorkspacePanes, savePersistedPaneLayout, workspacePaneKey, type WorkspacePane } from '../lib/paneLayout'
import { saveActiveSettingsSection, type SettingsSectionId } from '../lib/settingsSectionState'
import { matchesSidebarChatShortcut, readSidebarChatShortcuts, saveSidebarChatShortcuts } from '../lib/sidebarChatShortcuts'
import { filterSidebarThreads } from '../lib/sidebarThreadFilter.mjs'
import { groupSidebarThreads } from '../lib/sidebarThreadGroups.mjs'
import { sendSystemNotification, type AndroidNotificationBridge } from '../lib/systemNotifications'
import { forgetOpenTerminalThread } from '../lib/terminalScreenMemory'
import { themeRootStyle, type ThemePreferences } from '../lib/themePreferences'
import { createThreadTranscript, threadTranscriptFilename } from '../lib/threadTranscript'
import { readTranslationPreferences, readTranslationPreferencesIfAvailable, saveTranslationPreferences, translationPreferencesStorageKey, type TranslationPreferences } from '../lib/translationPreferences'
import { getUiLanguage, ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { isWebToolsPolicy, readDraftWebToolsPolicies, sameWebToolsPolicy, saveDraftWebToolsPolicies, WEB_TOOLS_DEFAULT, type WebToolsPolicy } from '../lib/webToolsPolicy'
import { composerDraftScopeForThread, dateFormatters, deletedTableDraftScopes, desktopWorkspacePreviewAvailable, EngineBrandIcon, engineLabel, modelIdOf, modelLabelOf, readComposerDraft, readWorkspacePreference, saveComposerDraft, saveComposerTableDraft, saveWorkspacePreference, ShortcutContextMenuButton, titleOf, useContextMenuShortcuts } from './chatShared'
import { type ChatEngine, type ComposerHandle, type ComposerMenuOption, type ComposerPreferences, type ComposerSendInput, type MessageComposerProps, type ModelReasoningOptions, type TemporaryModelPreferences, type ThreadComposerPreferences, type WorkspacePreviewRequest, type WorkspaceTerminalRequest } from './chatTypes'

import { summarizeFileChanges } from './ChatStatusBar'
import { ConcurrentChatWindows } from './ConcurrentChatWindows'
import { ConversationSidebar } from './ConversationSidebar'
import { WatchdogPanel } from '../features/watchdog/WatchdogPanel'
import type { Source as WatchdogSource } from '../features/watchdog/client'
import { GroupEditor, GroupNavigation } from '../features/workgroups/GroupEditor'
import { GroupChat } from '../features/workgroups/GroupChat'
import { groupComposerScope } from '../features/workgroups/GroupComposerAdapter'
import { GroupMemberDrawer } from '../features/workgroups/GroupMemberDrawer'
import { useGroupListState, type Group, type Member, type MemberReasoningCatalog, type MemberReasoningCatalogs } from '../features/workgroups/client'
import { ConcurrentChatTabs } from './ConcurrentChatTabs'
import { SharedWorkspaceComposer } from './SharedWorkspaceComposer'
import { ProjectAddressesPanel } from './ProjectAddressesPanel'
import { GlobalRequests } from './GlobalRequests'
import { HarnessBridge } from './HarnessBridge'

import { useInlineQuestionHosts } from './InlineQuestionHost'
import { MessageComposer } from './MessageComposer'
import { RemoteChatPane } from './RemoteChatPane'
import { ThemeSettingsPanel } from './ThemeSettingsPanel'
import { UsageStatsPanel } from './UsageStatsPanel'
import { WorkspaceExplorer } from './WorkspaceExplorer'

interface Props {
  token: string
  visible?: boolean
  onUnauthorized: () => void
  onUnpair: () => void | Promise<void>
  themePreferences: ThemePreferences
  onThemePreferencesChange: (next: ThemePreferences) => void
}

declare global {
  interface Window {
    DevWispAndroid?: AndroidNotificationBridge
    DevWispOpenThread?: (threadId: string) => void
    __devwispPendingThreadId?: string
    DevWispHandleBack?: () => boolean
  }
}

function openSettingsSelectMenu() {
  if (typeof HTMLElement === 'undefined' || typeof HTMLElement.prototype.showPopover !== 'function') return null
  return document.querySelector<HTMLElement>('.theme-settings-panel .translation-select__menu:popover-open')
}

function shouldUseDarkStatusBarIcons(preferences: ThemePreferences) {
  if (preferences.theme === 'light' || preferences.theme === 'warm' || preferences.theme === 'retro' || preferences.theme === 'chinese-retro') return true
  if (preferences.theme === 'dark') return false

  const hex = preferences.customBackgroundColor.slice(1)
  const channels = [0, 2, 4].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
  const linearChannels = channels.map((channel) => channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4)
  const relativeLuminance = 0.2126 * linearChannels[0] + 0.7152 * linearChannels[1] + 0.0722 * linearChannels[2]
  return relativeLuminance >= 0.179
}

const workspaceTreeMaxEntries = 400

const sidebarWidthStorageKey = 'devwisp.sidebar-width'

const workspaceExplorerWidthStorageKey = 'devwisp.workspace-explorer-width'

const workspaceExplorerCollapsedStorageKey = 'devwisp.workspace-explorer-collapsed'

const retroSidePanelWidthStorageKey = 'devwisp.retro-side-panel-width'

const settingsHistoryStateKey = '__devwispSettingsOpen'

const legacyPanelRouteQueryKey = 'panel'

const panelRoutePaths: Record<PanelHistoryEntry, string> = {
  settings: '/settings',
  'usage-stats': '/usage-stats',
  'project-addresses': '/project-addresses',
}

const sidebarDefaultWidth = 248

const sidebarMinWidth = 180

const sidebarMaxWidth = 420

const workspaceExplorerDefaultWidth = 340

const workspaceExplorerMinWidth = 220

const workspaceExplorerMaxWidth = 2_400

const workspaceChatMinWidth = 240

const retroSidePanelMinWidth = 144

const retroSidePanelDefaultWidth = 174.4

const composerPreferencesStorageKey = 'devwisp.composer-preferences'

const threadComposerPreferencesStorageKey = 'devwisp.thread-composer-preferences'

const pinnedThreadIdsStorageKey = 'devwisp.pinned-thread-ids'

const sidebarPinnedCollapsedStorageKey = 'devwisp.sidebar-pinned-collapsed.v1'

function readPinnedThreadIds() {
  if (typeof window === 'undefined') return new Set<string>()
  try {
    const value = window.localStorage.getItem(pinnedThreadIdsStorageKey)
    if (!value) return new Set<string>()
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return new Set<string>()
    return new Set(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0 && item.length <= 512))
  } catch {
    return new Set<string>()
  }
}

type PanelHistoryEntry = 'settings' | 'usage-stats' | 'project-addresses'

function getPanelRouteEntry(href = window.location.href): PanelHistoryEntry | null {
  try {
    const url = new URL(href)
    const pathname = url.pathname.replace(/\/+$/, '') || '/'
    if (pathname === panelRoutePaths.settings) return 'settings'
    if (pathname === panelRoutePaths['usage-stats']) return 'usage-stats'
    if (pathname === panelRoutePaths['project-addresses']) return 'project-addresses'
    // Keep links created by the previous query-based build opening correctly.
    const legacyPanel = url.searchParams.get(legacyPanelRouteQueryKey)
    return legacyPanel === 'settings' || legacyPanel === 'usage-stats' || legacyPanel === 'project-addresses' ? legacyPanel : null
  } catch {
    return null
  }
}

function panelRouteHref(panel: PanelHistoryEntry | null) {
  const url = new URL(window.location.href)
  url.pathname = panel ? panelRoutePaths[panel] : '/'
  url.searchParams.delete(legacyPanelRouteQueryKey)
  return `${url.pathname}${url.search}${url.hash}`
}

function panelState(state: unknown, panel: PanelHistoryEntry | null) {
  const previousState = state && typeof state === 'object' && !Array.isArray(state)
    ? { ...(state as Record<string, unknown>) }
    : {}
  if (panel) previousState[settingsHistoryStateKey] = panel
  else delete previousState[settingsHistoryStateKey]
  return previousState
}

function getPanelHistoryEntry(state: unknown): PanelHistoryEntry | null {
  if (!state || typeof state !== 'object') return null
  const panel = (state as Record<string, unknown>)[settingsHistoryStateKey]
  if (panel === 'settings' || panel === 'usage-stats' || panel === 'project-addresses') return panel
  // Older builds stored `true` for both panels. Keep its original settings meaning.
  return panel === true ? 'settings' : null
}

function openPanelHistoryEntry(panel: PanelHistoryEntry) {
  const currentState = window.history.state
  const statePanel = getPanelHistoryEntry(currentState)
  const currentPanel = statePanel ?? getPanelRouteEntry()
  const nextState = panelState(currentState, panel)
  const nextUrl = panelRouteHref(panel)
  if (currentPanel === panel) {
    if (statePanel !== panel || `${window.location.pathname}${window.location.search}${window.location.hash}` !== nextUrl) {
      window.history.replaceState(nextState, '', nextUrl)
    }
    return
  }
  if (currentPanel) window.history.replaceState(nextState, '', nextUrl)
  else window.history.pushState(nextState, '', nextUrl)
}

function workspacePanelsWidthLimit() {
  if (typeof window !== 'undefined' && isMobileLayout()) {
    return workspaceExplorerMaxWidth
  }
  const viewportWidth = typeof window === 'undefined' ? 1_400 : window.innerWidth
  const sidebarWidth = Math.round(Math.max(180, Math.min(284, viewportWidth * 0.22)))
  const availableWorkspaceWidth = viewportWidth - sidebarWidth - 8
  const chatMinimumLimit = availableWorkspaceWidth - workspaceChatMinWidth
  return Math.max(0, Math.min(workspaceExplorerMaxWidth, chatMinimumLimit))
}

function workspaceExplorerMinimumWidth() {
  const viewportWidth = typeof window === 'undefined' ? 1_400 : window.innerWidth
  return viewportWidth <= 900 ? 160 : workspaceExplorerMinWidth
}

function workspaceExplorerWidthLimit() {
  return Math.max(workspaceExplorerMinimumWidth(), Math.min(workspaceExplorerMaxWidth, workspacePanelsWidthLimit()))
}

function clampWorkspaceExplorerWidth(value: number) {
  return Math.round(Math.max(workspaceExplorerMinimumWidth(), Math.min(workspaceExplorerWidthLimit(), value)))
}

function retroSidePanelWidthLimit() {
  const viewportWidth = typeof window === 'undefined' ? 1_400 : window.innerWidth
  return Math.max(retroSidePanelMinWidth, Math.min(viewportWidth * 0.4, (viewportWidth - 248) / 2))
}

function clampRetroSidePanelWidth(value: number) {
  return Math.round(Math.max(retroSidePanelMinWidth, Math.min(retroSidePanelWidthLimit(), value)))
}

function defaultRetroSidePanelWidth() {
  return clampRetroSidePanelWidth(retroSidePanelDefaultWidth)
}

function readRetroSidePanelWidth(): number | null {
  if (typeof window === 'undefined') return null
  try {
    const stored = Number(window.localStorage.getItem(retroSidePanelWidthStorageKey))
    return Number.isFinite(stored) && stored > 0 ? clampRetroSidePanelWidth(stored) : null
  } catch {
    return null
  }
}

function sidebarWidthLimit() {
  const viewportWidth = typeof window === 'undefined' ? 1_400 : window.innerWidth
  return Math.max(sidebarMinWidth, Math.min(sidebarMaxWidth, Math.round(viewportWidth * 0.36)))
}

function clampSidebarWidth(value: number) {
  return Math.round(Math.max(sidebarMinWidth, Math.min(sidebarWidthLimit(), value)))
}

function readSidebarWidth(): number | null {
  if (typeof window === 'undefined') return null
  try {
    const stored = Number(window.localStorage.getItem(sidebarWidthStorageKey))
    return Number.isFinite(stored) && stored > 0 ? clampSidebarWidth(stored) : null
  } catch {
    return null
  }
}

function readWorkspaceExplorerWidth() {
  if (typeof window === 'undefined') return workspaceExplorerDefaultWidth
  try {
    const stored = Number(window.localStorage.getItem(workspaceExplorerWidthStorageKey))
    return clampWorkspaceExplorerWidth(Number.isFinite(stored) && stored > 0 ? stored : workspaceExplorerDefaultWidth)
  } catch {
    return clampWorkspaceExplorerWidth(workspaceExplorerDefaultWidth)
  }
}

function readWorkspaceExplorerCollapsed() {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(workspaceExplorerCollapsedStorageKey) === 'true'
  } catch {
    return false
  }
}

function approvalPolicyOf(value: unknown): CodexApprovalPolicy | undefined {
  if (value === 'on-request' || value === 'untrusted' || value === 'never') return value
  // Migrate values saved by versions 0.0.20–0.0.24.
  if (value === 'onRequest') return 'on-request'
  if (value === 'unlessTrusted') return 'untrusted'
  return undefined
}

function claudePermissionModeOf(value: unknown): ClaudeCodePermissionMode | undefined {
  return value === 'default' || value === 'manual' || value === 'acceptEdits'
    || value === 'auto' || value === 'bypassPermissions' || value === 'dontAsk' || value === 'plan' ? value : undefined
}

function composerPreferencesFrom(value: unknown): ComposerPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const parsed = value as Record<string, unknown>
  const preferences: ComposerPreferences = {}
  if (typeof parsed.model === 'string' && parsed.model) preferences.model = parsed.model
  if (typeof parsed.effort === 'string' && parsed.effort) preferences.effort = parsed.effort
  if (deepSeekAgentPresets.includes(parsed.deepseekAgentPreset as DeepSeekAgentPreset)) preferences.deepseekAgentPreset = parsed.deepseekAgentPreset as DeepSeekAgentPreset
  if (deepSeekPermissionModes.includes(parsed.deepseekPermissionMode as DeepSeekPermissionMode)) preferences.deepseekPermissionMode = parsed.deepseekPermissionMode as DeepSeekPermissionMode
  if (typeof parsed.deepseekTeamEnabled === 'boolean') preferences.deepseekTeamEnabled = parsed.deepseekTeamEnabled
  const approvalPolicy = approvalPolicyOf(parsed.approvalPolicy)
  if (approvalPolicy) preferences.approvalPolicy = approvalPolicy
  if (typeof parsed.claudeModel === 'string' && parsed.claudeModel) preferences.claudeModel = parsed.claudeModel
  if (typeof parsed.claudeEffort === 'string' && parsed.claudeEffort) preferences.claudeEffort = parsed.claudeEffort
  const claudePermissionMode = claudePermissionModeOf(parsed.claudePermissionMode)
  if (claudePermissionMode) preferences.claudePermissionMode = claudePermissionMode
  if (isWebToolsPolicy(parsed.webTools)) preferences.webTools = parsed.webTools
  return preferences
}

function mergeComposerPreferences(current: ComposerPreferences, changes: Partial<ComposerPreferences>) {
  return composerPreferencesFrom({ ...current, ...changes })
}

function resolvedComposerPreferences(defaults: ComposerPreferences, threadPreferences?: ComposerPreferences): ComposerPreferences {
  return {
    model: threadPreferences?.model ?? defaults.model,
    effort: threadPreferences?.effort ?? defaults.effort,
    approvalPolicy: threadPreferences?.approvalPolicy ?? defaults.approvalPolicy,
    deepseekAgentPreset: threadPreferences?.deepseekAgentPreset ?? defaults.deepseekAgentPreset,
    deepseekTeamEnabled: threadPreferences?.deepseekTeamEnabled,
    deepseekPermissionMode: threadPreferences?.deepseekPermissionMode ?? defaults.deepseekPermissionMode,
    claudeModel: threadPreferences?.claudeModel ?? defaults.claudeModel,
    claudeEffort: threadPreferences?.claudeEffort ?? defaults.claudeEffort,
    claudePermissionMode: threadPreferences?.claudePermissionMode ?? defaults.claudePermissionMode,
    webTools: threadPreferences?.webTools,
  }
}

function readComposerPreferences(): ComposerPreferences {
  if (typeof window === 'undefined') return {}
  try {
    const value = window.localStorage.getItem(composerPreferencesStorageKey)
    if (!value) return {}
    return composerPreferencesFrom(JSON.parse(value))
  } catch {
    return {}
  }
}

function saveComposerPreferences(preferences: ComposerPreferences) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(composerPreferencesStorageKey, JSON.stringify(preferences))
  } catch {
    // Ignore storage restrictions; the composer still works for this session.
  }
}

function readThreadComposerPreferences(): ThreadComposerPreferences {
  if (typeof window === 'undefined') return {}
  try {
    const value = window.localStorage.getItem(threadComposerPreferencesStorageKey)
    if (!value) return {}
    const parsed = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const preferences: ThreadComposerPreferences = {}
    for (const [threadId, savedPreferences] of Object.entries(parsed as Record<string, unknown>)) {
      if (!threadId || threadId.length > 512) continue
      preferences[threadId] = composerPreferencesFrom(savedPreferences)
    }
    return preferences
  } catch {
    return {}
  }
}

function saveThreadComposerPreferences(preferences: ThreadComposerPreferences) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(threadComposerPreferencesStorageKey, JSON.stringify(preferences))
  } catch {
    // Ignore storage restrictions; the composer still works for this session.
  }
}

function forgetComposerTableDraft(scope: string) {
  deletedTableDraftScopes.add(scope)
  saveComposerTableDraft(scope, [])
}

const deepseekPermissionOptions: Array<{ value: DeepSeekPermissionMode; label: string }> = [
  { value: 'read-only', label: '只读（可申请写入）' },
  { value: 'workspace-write', label: '工作区写入（可申请越界）' },
  { value: 'full-access-ask', label: '完整访问（保留审批）' },
  { value: 'danger-full-access', label: '完全访问（不询问）' },
  { value: 'plan', label: '计划模式（审核后执行）' },
]

const approvalPolicyOptions: Array<{ value: CodexApprovalPolicy; label: string }> = [
  { value: 'on-request', get label() { return ui('请求批准') } },
  { value: 'untrusted', get label() { return ui('帮我批准') } },
  { value: 'never', get label() { return ui('完全访问') } },
]

function modelMenuOptions(models: CodexModel[]): ComposerMenuOption[] {
  return models.flatMap(model => {
    const id = modelIdOf(model)
    return id ? [{ value: id, label: modelLabelOf(model) }] : []
  })
}

function memberReasoningCatalog(models: CodexModel[], defaultModel?: string): MemberReasoningCatalog {
  const catalog: MemberReasoningCatalog['models'] = {}
  for (const model of models) {
    const id = modelIdOf(model)
    if (!id) continue
    catalog[id] = {
      options: (model.supportedReasoningEfforts ?? []).map(option => ({
        value: option.reasoningEffort,
        label: option.reasoningEffort,
      })),
      defaultEffort: model.defaultReasoningEffort,
    }
  }
  const selectedDefault = models.find(model => model.isDefault)
  return {
    models: catalog,
    defaultModel: defaultModel ?? (selectedDefault ? modelIdOf(selectedDefault) : undefined)
      ?? (models[0] ? modelIdOf(models[0]) : undefined),
  }
}

const defaultClaudeModelOptions = [
  { value: 'default', get label() { return ui('本机默认模型') } },
  { value: 'fable', label: 'Claude Fable' },
  { value: 'opus', label: 'Claude Opus' },
  { value: 'sonnet', label: 'Claude Sonnet' },
  { value: 'haiku', label: 'Claude Haiku' },
]

const claudeEffortOptions = [
  { value: 'default', label: 'default' },
  { value: 'low', label: 'low' },
  { value: 'medium', label: 'medium' },
  { value: 'high', label: 'high' },
  { value: 'xhigh', label: 'xhigh' },
  { value: 'max', label: 'max' },
]

const claudePermissionModeOptions: Array<{ value: ClaudeCodePermissionMode; label: string }> = [
  { value: 'default', get label() { return ui('本机默认权限') } },
  { value: 'manual', get label() { return ui('手动确认') } },
  { value: 'acceptEdits', get label() { return ui('自动接受编辑') } },
  { value: 'auto', get label() { return ui('自动模式') } },
  { value: 'bypassPermissions', get label() { return ui('绕过全部权限检查') } },
  { value: 'dontAsk', get label() { return ui('不询问（拒绝需授权操作）') } },
  { value: 'plan', get label() { return ui('计划模式') } },
]

function timeOf(thread: CodexThread) {
  const value = thread.updatedAt ?? thread.createdAt
  if (typeof value !== 'number' && typeof value !== 'string') return ''
  const date = typeof value === 'number'
    ? new Date(value > 10_000_000_000 ? value : value * 1000)
    : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const today = new Date()
  return date.toDateString() === today.toDateString()
    ? dateFormatters[getUiLanguage()].threadTime.format(date)
    : dateFormatters[getUiLanguage()].threadDate.format(date)
}

function concurrentPaneLimit() {
  if (typeof window === 'undefined') return maxConcurrentPaneCount
  return isSinglePaneLayout() ? 1 : maxConcurrentPaneCount
}

function shouldAutoFocusComposer() {
  return !isMobileLayout() && !window.DevWispAndroid?.changeEndpoint
}

export function DevWispPage({ token, visible = true, onUnauthorized, onUnpair, themePreferences, onThemePreferencesChange: setThemePreferences }: Props) {
  useUiLanguage()
  const agentChats = useAgentChats()
  const nativeChatVisible = visible && !agentChats?.active

  // Keep each conversation's composer mounted in one shared bottom dock so
  // switching between individual chats preserves drafts, attachments and edits.
  const [sharedComposerHost] = useState(() => {
    const host = document.createElement('div')
    host.className = 'shared-chat-composer-host'
    return host
  })

  const inlineQuestionHosts = useInlineQuestionHosts()

  const [mobileSinglePane, setMobileSinglePane] = useState(isSinglePaneLayout)
  useEffect(() => {
    const mediaQuery = window.matchMedia(mobileLayoutMediaQuery)
    const syncSinglePane = () => setMobileSinglePane(isSinglePaneLayout())
    syncSinglePane()
    if (typeof mediaQuery.addEventListener === 'function') mediaQuery.addEventListener('change', syncSinglePane)
    else mediaQuery.addListener(syncSinglePane)
    window.addEventListener('resize', syncSinglePane)
    window.addEventListener(mobileLayoutChangedEvent, syncSinglePane)
    return () => {
      window.removeEventListener('resize', syncSinglePane)
      window.removeEventListener(mobileLayoutChangedEvent, syncSinglePane)
      if (typeof mediaQuery.removeEventListener === 'function') mediaQuery.removeEventListener('change', syncSinglePane)
      else mediaQuery.removeListener(syncSinglePane)
    }
  }, [])
  const [initialPaneLayout] = useState(readPersistedPaneLayout)
  const [initialGroupId] = useState(() => {
    try { return sessionStorage.getItem('devwisp.active-workgroup') } catch { return null }
  })
  const [concurrentEnabled, setConcurrentEnabled] = useState(() => initialPaneLayout?.concurrentEnabled ?? true)
  const [groupId, setGroupId] = useState<string | null>(initialGroupId)
  const [workspacePanes, setWorkspacePanes] = useState<WorkspacePane[]>(() => restoreWorkspacePanes(initialPaneLayout, initialGroupId))
  const openPaneIndexes = useMemo(() => workspacePanes.flatMap((pane) => pane.kind === 'chat' ? [pane.index] : []), [workspacePanes])

  const [selectedPaneIndex, setSelectedPaneIndex] = useState(initialPaneLayout?.selectedPaneIndex ?? 0)
  const [activeWorkspacePaneKey, setActiveWorkspacePaneKey] = useState(() => initialPaneLayout?.selectedWorkspacePane
    ?? (initialGroupId ? workspacePaneKey({ kind: 'group', groupId: initialGroupId }) : `chat:${initialPaneLayout?.selectedPaneIndex ?? 0}`))
  const activeWorkspacePane = workspacePanes.find((pane) => workspacePaneKey(pane) === activeWorkspacePaneKey)
    ?? workspacePanes[0]
    ?? ({ kind: 'chat', index: selectedPaneIndex } as const)
  const singlePaneMode = mobileSinglePane || !concurrentEnabled
  const multiPaneActive = !singlePaneMode && workspacePanes.length > 1
  const showPaneToolbar = workspacePanes.length > 1 || !concurrentEnabled
  const displayedWorkspacePanes = useMemo(
    () => resolveDisplayedWorkspacePanes(workspacePanes, activeWorkspacePane, singlePaneMode),
    [workspacePanes, activeWorkspacePane, singlePaneMode],
  )
  const restoredWorkspaceSelection = useRef(false)
  useLayoutEffect(() => {
    if (restoredWorkspaceSelection.current) return
    restoredWorkspaceSelection.current = true
    const panes = restoreWorkspacePanes(initialPaneLayout)
    const selected = panes.find((pane) => workspacePaneKey(pane) === initialPaneLayout?.selectedWorkspacePane)
    if (selected) activateWorkspacePane(selected)
  }, [initialPaneLayout])
  const paneLayoutRef = useRef(initialPaneLayout)
  const [workspaceTerminalRequest, setWorkspaceTerminalRequest] = useState<WorkspaceTerminalRequest | null>(null)
  const workspaceTerminalRequestSequence = useRef(0)
  const [composerHeightStore] = useState(createComposerHeightStore)
  const viewedThreadId = useRef<string | null>(null)
  const viewedGroup = useRef<Group | undefined>(undefined)
  const isThreadViewed = useCallback((threadId: string) =>
    viewedThreadId.current === threadId || !!viewedGroup.current?.members.some(member => member.threadId === threadId), [])
  const remote0 = useDevWisp(token, onUnauthorized, { isThreadViewed, persistActiveThread: true, initialThreadId: initialPaneLayout ? initialPaneLayout.threadIdsByPane['0'] ?? null : undefined, initialEngine: initialPaneLayout?.enginesByPane['0'], enabled: true })
  const remote1 = useDevWisp(token, onUnauthorized, { isThreadViewed, persistActiveThread: false, initialThreadId: initialPaneLayout?.threadIdsByPane['1'], initialEngine: initialPaneLayout?.enginesByPane['1'], enabled: openPaneIndexes.includes(1), loadThreads: false, loadModels: false, prefetchHistory: false })
  const remote2 = useDevWisp(token, onUnauthorized, { isThreadViewed, persistActiveThread: false, initialThreadId: initialPaneLayout?.threadIdsByPane['2'], initialEngine: initialPaneLayout?.enginesByPane['2'], enabled: openPaneIndexes.includes(2), loadThreads: false, loadModels: false, prefetchHistory: false })
  const remote3 = useDevWisp(token, onUnauthorized, { isThreadViewed, persistActiveThread: false, initialThreadId: initialPaneLayout?.threadIdsByPane['3'], initialEngine: initialPaneLayout?.enginesByPane['3'], enabled: openPaneIndexes.includes(3), loadThreads: false, loadModels: false, prefetchHistory: false })
  const remote4 = useDevWisp(token, onUnauthorized, { isThreadViewed, persistActiveThread: false, initialThreadId: initialPaneLayout?.threadIdsByPane['4'], initialEngine: initialPaneLayout?.enginesByPane['4'], enabled: openPaneIndexes.includes(4), loadThreads: false, loadModels: false, prefetchHistory: false })
  // Keep a stable hook instance for every persisted pane slot, including closed slots.
  const remote5 = useDevWisp(token, onUnauthorized, { isThreadViewed, persistActiveThread: false, initialThreadId: initialPaneLayout?.threadIdsByPane['5'], initialEngine: initialPaneLayout?.enginesByPane['5'], enabled: openPaneIndexes.includes(5), loadThreads: false, loadModels: false, prefetchHistory: false })
  const remote6 = useDevWisp(token, onUnauthorized, { isThreadViewed, persistActiveThread: false, initialThreadId: initialPaneLayout?.threadIdsByPane['6'], initialEngine: initialPaneLayout?.enginesByPane['6'], enabled: openPaneIndexes.includes(6), loadThreads: false, loadModels: false, prefetchHistory: false })
  const remote7 = useDevWisp(token, onUnauthorized, { isThreadViewed, persistActiveThread: false, initialThreadId: initialPaneLayout?.threadIdsByPane['7'], initialEngine: initialPaneLayout?.enginesByPane['7'], enabled: openPaneIndexes.includes(7), loadThreads: false, loadModels: false, prefetchHistory: false })
  const remote8 = useDevWisp(token, onUnauthorized, { isThreadViewed, persistActiveThread: false, initialThreadId: initialPaneLayout?.threadIdsByPane['8'], initialEngine: initialPaneLayout?.enginesByPane['8'], enabled: openPaneIndexes.includes(8), loadThreads: false, loadModels: false, prefetchHistory: false })
  const remote9 = useDevWisp(token, onUnauthorized, { isThreadViewed, persistActiveThread: false, initialThreadId: initialPaneLayout?.threadIdsByPane['9'], initialEngine: initialPaneLayout?.enginesByPane['9'], enabled: openPaneIndexes.includes(9), loadThreads: false, loadModels: false, prefetchHistory: false })
  const remotes = [remote0, remote1, remote2, remote3, remote4, remote5, remote6, remote7, remote8, remote9]
  const requestThreads = useMemo(() => {
    const known = new Map(remote0.threads.map((thread) => [thread.id, thread]))
    for (const remote of remotes) {
      if (remote.activeThread) known.set(remote.activeThread.id, { ...known.get(remote.activeThread.id), ...remote.activeThread })
    }
    return [...known.values()]
  }, [remote0.threads, remote0.activeThread, remote1.activeThread, remote2.activeThread, remote3.activeThread, remote4.activeThread, remote5.activeThread, remote6.activeThread, remote7.activeThread, remote8.activeThread, remote9.activeThread])
  const remotesRef = useRef(remotes)
  remotesRef.current = remotes
  const activeRemote = remotes[selectedPaneIndex] ?? remote0
  const workbench = useWorkbenchHost(token, remotes, selectedPaneIndex, openPaneIndexes)
  const completedThreadIds = useMemo(() => new Set(remotes.flatMap((remote) => remote.completedThreadIds)), [remote0.completedThreadIds, remote1.completedThreadIds, remote2.completedThreadIds, remote3.completedThreadIds, remote4.completedThreadIds, remote5.completedThreadIds, remote6.completedThreadIds, remote7.completedThreadIds, remote8.completedThreadIds, remote9.completedThreadIds])
  const acknowledgeThreadCompletion = useCallback((threadId: string) => {
    for (const remote of remotesRef.current) remote.clearThreadCompletion(threadId)
  }, [])
  const isClaudeCodeThread = activeRemote.activeEngine === 'claude-code'
  const isAntigravityThread = activeRemote.activeEngine === 'antigravity'
  const [antigravityStatus, setAntigravityStatus] = useState<Awaited<ReturnType<typeof devwispClient.antigravityStatus>> | null>(null)
  const [antigravityStatusError, setAntigravityStatusError] = useState(false)
  useEffect(() => {
    const stop = watchRemoteRead(() => devwispClient.antigravityStatus(token), {
      onValue: value => { setAntigravityStatus(value); setAntigravityStatusError(false) },
      onError: () => setAntigravityStatusError(true),
    })
    const receive = (event: Event) => {
      setAntigravityStatus((event as CustomEvent<Awaited<ReturnType<typeof devwispClient.antigravityStatus>>>).detail)
      setAntigravityStatusError(false)
    }
    window.addEventListener('devwisp:antigravity-status', receive)
    return () => { stop(); window.removeEventListener('devwisp:antigravity-status', receive) }
  }, [token, activeRemote.connection])
  const isDeepSeekThread = activeRemote.activeEngine === 'deepseek-harness'
  const [deepseekDefaultModel, setDeepseekDefaultModel] = useState('deepseek-v4-flash')
  const [deepseekModelCatalog, setDeepseekModelCatalog] = useState<CodexModel[]>([])
  const [deepseekConfigLoaded, setDeepseekConfigLoaded] = useState(false)
  const [deepseekAgentPresetsAvailable, setDeepseekAgentPresetsAvailable] = useState(false)
  const [deepseekTeamsAvailable, setDeepseekTeamsAvailable] = useState(false)
  const [deepseekAvailability, setDeepseekAvailability] = useState<'checking' | 'available' | 'unconfigured' | 'unavailable' | 'error'>('checking')
  useEffect(() => {
    return watchRemoteRead(() => devwispClient.deepseekStatus(token), {
      onValue: status => {
        setDeepseekAvailability(!status.available ? 'unavailable' : status.hasApiKey ? 'available' : 'unconfigured')
        setDeepseekDefaultModel(status.model); setDeepseekConfigLoaded(true)
        setDeepseekModelCatalog(deepSeekModels(status))
        setDeepseekAgentPresetsAvailable(deepSeekAgentPresets.every((preset) => status.agentPresets?.includes(preset)))
        setDeepseekTeamsAvailable(status.agentTeams === true)
      },
      onError: () => setDeepseekAvailability('error'),
      events: ['devwisp:deepseek-config-changed'],
    })
  }, [token, activeRemote.connection])
  const [continuation, setContinuation] = useState<InterruptedContinuation | null>(null)
  const [dismissedContinuationTurns, setDismissedContinuationTurns] = useState<Record<string, string>>({})
  const recoveredContinuation = useMemo(() => recoverInterruptedContinuation(activeRemote.activeThread, {
    paneIndex: selectedPaneIndex,
    connection: activeRemote.connection,
    loadingHistory: activeRemote.loadingHistory,
    isRunning: activeRemote.isRunning,
    isInterrupting: activeRemote.isInterrupting,
    managed: false,
    handedOff: activeRemote.handedOff,
    dismissedTurnId: dismissedContinuationTurns[activeRemote.activeThread?.id ?? ''],
  }), [activeRemote.activeThread, activeRemote.connection, activeRemote.loadingHistory, activeRemote.isRunning, activeRemote.isInterrupting, activeRemote.handedOff, selectedPaneIndex, dismissedContinuationTurns])
  const activeContinuation = continuation?.paneIndex === selectedPaneIndex
    && continuation.threadId === activeRemote.activeThread?.id ? continuation : recoveredContinuation
  const continuationRef = useRef(continuation)
  continuationRef.current = continuation
  const activeContinuationRef = useRef(activeContinuation)
  activeContinuationRef.current = activeContinuation
  const canContinue = Boolean(activeContinuation?.phase === 'ready' && !activeRemote.isRunning && !activeRemote.isInterrupting
    && activeRemote.connection === 'connected' && !activeRemote.writerConflict)

  const updateContinuation = useCallback((next: typeof continuation) => {
    continuationRef.current = next
    setContinuation(next)
  }, [])

  const pauseCurrentReply = useCallback(() => {
    if (!activeRemote.isRunning || activeRemote.isInterrupting) return
    const threadId = activeRemote.activeThread?.id
    if (!threadId) {
      void activeRemote.interrupt()
      return
    }
    const next = { paneIndex: selectedPaneIndex, threadId, turnId: activeRemote.runningTurnId, phase: 'stopping' as const }
    updateContinuation(next)
    void activeRemote.interrupt().then((accepted) => {
      if (continuationRef.current !== next) return
      updateContinuation(accepted ? { ...next, phase: 'ready' } : null)
    })
  }, [activeRemote.isRunning, activeRemote.isInterrupting, activeRemote.activeThread?.id, activeRemote.runningTurnId, activeRemote.interrupt, selectedPaneIndex, updateContinuation])

  useEffect(() => {
    if (activeContinuation?.turnId && activeRemote.isRunning && activeRemote.runningTurnId
      && activeRemote.runningTurnId !== activeContinuation.turnId && !activeRemote.isInterrupting) {
      updateContinuation(null)
    }
  }, [activeContinuation, activeRemote.isInterrupting, activeRemote.isRunning, activeRemote.runningTurnId, updateContinuation])

  useLayoutEffect(() => {
    const threadIdsByPane = Object.fromEntries(openPaneIndexes.flatMap((paneIndex) => {
      const threadId = remotes[paneIndex]?.activeThread?.id
      return threadId ? [[String(paneIndex), threadId]] : []
    }))
    const enginesByPane = Object.fromEntries(openPaneIndexes.map((paneIndex) => [String(paneIndex), remotes[paneIndex].activeEngine]))
    const layout = { openPaneIndexes, selectedPaneIndex, threadIdsByPane, enginesByPane, panes: workspacePanes, selectedWorkspacePane: activeWorkspacePaneKey, concurrentEnabled }
    paneLayoutRef.current = layout
    savePersistedPaneLayout(layout)
  }, [workspacePanes, activeWorkspacePaneKey, concurrentEnabled, openPaneIndexes, selectedPaneIndex, remote0.activeThread?.id, remote1.activeThread?.id, remote2.activeThread?.id, remote3.activeThread?.id, remote4.activeThread?.id, remote5.activeThread?.id, remote6.activeThread?.id, remote7.activeThread?.id, remote8.activeThread?.id, remote9.activeThread?.id, remote0.activeEngine, remote1.activeEngine, remote2.activeEngine, remote3.activeEngine, remote4.activeEngine, remote5.activeEngine, remote6.activeEngine, remote7.activeEngine, remote8.activeEngine, remote9.activeEngine])

  useLayoutEffect(() => {
    const persistLayout = () => {
      if (paneLayoutRef.current) savePersistedPaneLayout(paneLayoutRef.current)
    }
    window.addEventListener('pagehide', persistLayout)
    return () => {
      window.removeEventListener('pagehide', persistLayout)
      persistLayout()
    }
  }, [])

  const hasFileChangesInOpenPanes = workspacePanes.some((pane) => {
    if (pane.kind !== 'chat') return false
    const remote = remotes[pane.index]
    return remote?.isRunning && remote.runningTurnId
      && remote.fileChangesByTurn[remote.runningTurnId]?.some((change) => change.changes.length > 0)
  })
  const composerFileChanges = useMemo(() => {
    let turnId = activeRemote.runningTurnId
    if (!turnId) {
      for (let index = activeRemote.messages.length - 1; index >= 0; index--) {
        if (activeRemote.messages[index].turnId) {
          turnId = activeRemote.messages[index].turnId!
          break
        }
      }
    }
    return {
      key: turnId ? `${activeRemote.activeThread?.id}:${turnId}` : null,
      summary: turnId ? summarizeFileChanges(activeRemote.fileChangesByTurn[turnId] ?? []) : null,
    }
  }, [activeRemote.activeThread?.id, activeRemote.fileChangesByTurn, activeRemote.messages, activeRemote.runningTurnId])
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const { groups, loading: groupsLoading, error: groupsError, reload: reloadGroups } = useGroupListState(token)
  const [watchdogLocation, setWatchdogLocation] = useState<(Omit<WatchdogSource, 'requestId'> & { requestId: number }) | null>(null)
  const [groupEditor, setGroupEditor] = useState<Group | 'new' | null>(null)
  const [groupMemberPreview, setGroupMemberPreview] = useState<Member | null>(null)
  useEffect(() => {
    try {
      if (groupId) sessionStorage.setItem('devwisp.active-workgroup', groupId)
      else sessionStorage.removeItem('devwisp.active-workgroup')
    } catch { /* The group selection also works without browser storage. */ }
  }, [groupId])
  function openGroup(id: string) {
    setGroupEditor(null)
    const groupPane = { kind: 'group' as const, groupId: id }
    activateWorkspacePane(groupPane)
    setCompletionToast(null)
    setSidebarOpen(false)
    setWorkspaceOpen(false)
    setThreadContextMenu(null)
  }
  function openConcurrentGroup(id: string) {
    setGroupEditor(null)
    const groupPane = { kind: 'group' as const, groupId: id }
    const alreadyOpen = workspacePanes.some(pane => workspacePaneKey(pane) === workspacePaneKey(groupPane))
    if (!alreadyOpen && workspacePanes.length >= maxConcurrentPaneCount) {
      showPaneNotice(`最多同时打开 ${maxConcurrentPaneCount} 个窗口`)
      return
    }
    setConcurrentEnabled(true)
    if (!alreadyOpen) setWorkspacePanes(current => current.some(pane => workspacePaneKey(pane) === workspacePaneKey(groupPane))
      ? current
      : [...current, groupPane])
    activateWorkspacePane(groupPane)
    setCompletionToast(null)
    setSidebarOpen(false)
    setWorkspaceOpen(false)
    setThreadContextMenu(null)
  }
  const [claudeCodeAvailable, setClaudeCodeAvailable] = useState<boolean | null>(null)
  const [claudeStatusError, setClaudeStatusError] = useState(false)
  const [claudeModelOptions, setClaudeModelOptions] = useState<ComposerMenuOption[]>(defaultClaudeModelOptions)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [sidebarSearch, setSidebarSearch] = useState('')
  const [sidebarStatusesExpanded, setSidebarStatusesExpanded] = useState(false)
  const [sidebarFiltersExpanded, setSidebarFiltersExpanded] = useState(false)

  const [sidebarEngineFilter, setSidebarEngineFilter] = useState<ChatEngine | null>(null)

  const sidebarHasFilter = Boolean(sidebarEngineFilter)
  const [sidebarPinnedCollapsed, setSidebarPinnedCollapsed] = useState(() => {
    try { return window.localStorage.getItem(sidebarPinnedCollapsedStorageKey) === 'true' }
    catch { return false }
  })
  useEffect(() => {
    try { window.localStorage.setItem(sidebarPinnedCollapsedStorageKey, String(sidebarPinnedCollapsed)) }
    catch { /* Keep the fold usable when browser storage is unavailable. */ }
  }, [sidebarPinnedCollapsed])
  const [sidebarChatShortcuts, setSidebarChatShortcuts] = useState(readSidebarChatShortcuts)
  useEffect(() => saveSidebarChatShortcuts(sidebarChatShortcuts), [sidebarChatShortcuts])
  const [sidebarSelectionMode, setSidebarSelectionMode] = useState(false)
  const [selectedSidebarThreadIds, setSelectedSidebarThreadIds] = useState<Set<string>>(() => new Set())
  const [sidebarSelectionBusy, setSidebarSelectionBusy] = useState(false)
  const [workspaceOpen, setWorkspaceOpen] = useState(false)
  const [workspaceCollapsed, setWorkspaceCollapsed] = useState(readWorkspaceExplorerCollapsed)
  const [workspacePresentation, setWorkspacePresentation] = useState<'sidebar' | 'floating'>(() => readWorkspacePreference('presentation', 'sidebar') === 'floating' ? 'floating' : 'sidebar')
  useEffect(() => saveWorkspacePreference('presentation', workspacePresentation), [workspacePresentation])
  useEffect(() => {
    try {
      window.localStorage.setItem(workspaceExplorerCollapsedStorageKey, String(workspaceCollapsed))
    } catch {
      // Keep the current layout even when browser storage is unavailable.
    }
  }, [workspaceCollapsed])
  const [workspaceDragging, setWorkspaceDragging] = useState(false)
  const [sidebarWidth, setSidebarWidth] = useState<number | null>(readSidebarWidth)
  const [sidebarResizing, setSidebarResizing] = useState(false)
  const [topFloatingHost, setTopFloatingHost] = useState<HTMLDivElement | null>(null)
  const [workspaceExplorerWidth, setWorkspaceExplorerWidth] = useState(readWorkspaceExplorerWidth)
  const [retroSidePanelWidth, setRetroSidePanelWidth] = useState(readRetroSidePanelWidth)
  const [workspaceResizing, setWorkspaceResizing] = useState(false)
  const [workspacePreviewRequest, setWorkspacePreviewRequest] = useState<WorkspacePreviewRequest | null>(null)
  const [sidebarDragging, setSidebarDragging] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(() => (getPanelRouteEntry() ?? getPanelHistoryEntry(window.history.state)) === 'settings')
  const [usageStatsOpen, setUsageStatsOpen] = useState(() => (getPanelRouteEntry() ?? getPanelHistoryEntry(window.history.state)) === 'usage-stats')
  const [projectAddressesOpen, setProjectAddressesOpen] = useState(() => (getPanelRouteEntry() ?? getPanelHistoryEntry(window.history.state)) === 'project-addresses')
  const globalPanelOpen = settingsOpen || usageStatsOpen
  viewedGroup.current = nativeChatVisible && !globalPanelOpen && !projectAddressesOpen ? groups.find(group => group.id === groupId) : undefined
  viewedThreadId.current = nativeChatVisible && !globalPanelOpen && !projectAddressesOpen && !groupId ? activeRemote.activeThread?.id ?? null : null
  useLayoutEffect(() => {
    const acknowledgeVisible = () => {
      const threadId = viewedThreadId.current
      if (threadId && document.visibilityState !== 'hidden' && !window.DevWispAndroid?.isAppInBackground?.()) acknowledgeThreadCompletion(threadId)
    }
    acknowledgeVisible()
    document.addEventListener('visibilitychange', acknowledgeVisible)
    window.addEventListener('focus', acknowledgeVisible)
    window.addEventListener('devwisp:resume', acknowledgeVisible)
    return () => {
      document.removeEventListener('visibilitychange', acknowledgeVisible)
      window.removeEventListener('focus', acknowledgeVisible)
      window.removeEventListener('devwisp:resume', acknowledgeVisible)
    }
  }, [acknowledgeThreadCompletion, completedThreadIds, activeRemote.activeThread?.id, nativeChatVisible, settingsOpen, usageStatsOpen, projectAddressesOpen, groupId])
  const [cpaUsageSettings, setCpaUsageSettings] = useState<CPAUsageSettings>(readCPAUsageSettings)
  const [translationPreferences, setTranslationPreferences] = useState<TranslationPreferences>(readTranslationPreferences)
  const [translationRevision, setTranslationRevision] = useState(0)
  const translationConfigSaved = useCallback(() => setTranslationRevision((value) => value + 1), [])
  const updateTranslationPreferences = useCallback((next: TranslationPreferences) => {
    saveTranslationPreferences(next)
    setTranslationPreferences(next)
  }, [])
  useEffect(() => {
    const syncTranslationPreferences = () => {
      const stored = readTranslationPreferencesIfAvailable()
      if (!stored) return
      setTranslationPreferences((current) => JSON.stringify(current) === JSON.stringify(stored) ? current : stored)
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === translationPreferencesStorageKey) syncTranslationPreferences()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') syncTranslationPreferences()
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('focus', syncTranslationPreferences)
    window.addEventListener('pageshow', syncTranslationPreferences)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('focus', syncTranslationPreferences)
      window.removeEventListener('pageshow', syncTranslationPreferences)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])
  const [defaultComposerPreferences, setDefaultComposerPreferences] = useState<ComposerPreferences>(readComposerPreferences)
  const [threadComposerPreferences, setThreadComposerPreferences] = useState<ThreadComposerPreferences>(readThreadComposerPreferences)
  const threadComposerPreferencesRef = useRef(threadComposerPreferences)
  threadComposerPreferencesRef.current = threadComposerPreferences
  const updateThreadComposerPreferences = useCallback((update: (current: ThreadComposerPreferences) => ThreadComposerPreferences) => {
    let current = threadComposerPreferencesRef.current
    try {
      // Read the latest shared map before changing a single thread, so another
      // tab's unrelated updates are not replaced by this tab's stale copy.
      window.localStorage.getItem(threadComposerPreferencesStorageKey)
      current = readThreadComposerPreferences()
    } catch { /* Continue with this tab's in-memory preferences. */ }
    const next = update(current)
    threadComposerPreferencesRef.current = next
    saveThreadComposerPreferences(next)
    setThreadComposerPreferences(next)
  }, [])
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== threadComposerPreferencesStorageKey) return
      const next = readThreadComposerPreferences()
      threadComposerPreferencesRef.current = next
      setThreadComposerPreferences(next)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const [copyFeedback, setCopyFeedback] = useState<{ id: string; label: string } | null>(null)
  const [completionToast, setCompletionToast] = useState<CodexThreadCompletion | null>(null)
  const lastCompletionToastAt = useRef(0)
  const [paneNotice, setPaneNotice] = useState<string | null>(null)
  const [threadContextMenu, setThreadContextMenu] = useState<{ thread: CodexThread; x: number; y: number } | null>(null)
  const [harnessBridgeThreadId, setHarnessBridgeThreadId] = useState<string | null>(null)
  const harnessBridgeRemote = harnessBridgeThreadId ? remotes.find((remote) => remote.activeThread?.id === harnessBridgeThreadId) : undefined
  const harnessBridgeRunning = harnessBridgeRemote?.isRunning ?? (remote0.threads.find((thread) => thread.id === harnessBridgeThreadId)?.status?.type === 'active')
  const threadContextMenuElement = useRef<HTMLDivElement>(null)
  useContextMenuShortcuts(threadContextMenuElement, threadContextMenu)
  const [pinnedThreadIds, setPinnedThreadIds] = useState<Set<string>>(readPinnedThreadIds)
  const [scheduledThreadIds, setScheduledThreadIds] = useState<Set<string>>(() => new Set())
  const [threadContextAction, setThreadContextAction] = useState<{ threadId: string; type: 'export' | 'quote' } | null>(null)
  const [threadRenameTarget, setThreadRenameTarget] = useState<CodexThread | null>(null)
  const [threadRenameDraft, setThreadRenameDraft] = useState('')
  const [threadRenameError, setThreadRenameError] = useState<string | null>(null)
  const [threadRenameSaving, setThreadRenameSaving] = useState(false)
  const [threadDeleteTargets, setThreadDeleteTargets] = useState<CodexThread[] | null>(null)
  const [threadDeleteError, setThreadDeleteError] = useState<string | null>(null)
  const [threadDeleteSaving, setThreadDeleteSaving] = useState(false)
  const [threadDeleteProgress, setThreadDeleteProgress] = useState(0)

  const [workspaceDraftSnapshot, setWorkspaceDraftSnapshot] = useState<{ scope: string; draft: string } | null>(null)

  useEffect(() => {
    const routePanel = getPanelRouteEntry()
    const statePanel = getPanelHistoryEntry(window.history.state)
    if (!routePanel) {
      if (statePanel) {
        window.history.replaceState(panelState(window.history.state, statePanel), '', panelRouteHref(statePanel))
      }
      return
    }
    if (statePanel === routePanel) return
    if (statePanel) {
      window.history.replaceState(panelState(window.history.state, routePanel), '', panelRouteHref(routePanel))
      return
    }

    // A directly opened panel URL gets a chat entry before it, so closing the
    // panel and browser back behave the same as opening it from the sidebar.
    const rootState = panelState(window.history.state, null)
    window.history.replaceState(rootState, '', panelRouteHref(null))
    window.history.pushState(panelState(rootState, routePanel), '', panelRouteHref(routePanel))
  }, [])

  useEffect(() => {
    setSidebarSelectionMode(false)
    setSelectedSidebarThreadIds(new Set())
  }, [isClaudeCodeThread])

  useEffect(() => {
    const stopStatus = watchRemoteRead(() => devwispClient.claudeStatus(token), {
      onValue: status => { setClaudeCodeAvailable(status.available); setClaudeStatusError(false) },
      onError: () => setClaudeStatusError(true),
      events: ['devwisp:native-config-changed'],
    })
    const stopModels = watchRemoteRead(() => devwispClient.claudeModels(token), {
      onValue: models => setClaudeModelOptions(previous => JSON.stringify(previous) === JSON.stringify(models) ? previous : models),
      events: ['devwisp:native-config-changed'],
    })
    return () => {
      stopStatus(); stopModels()
    }
  }, [token, activeRemote.connection])
  const openSettingsPanel = useCallback((section?: SettingsSectionId) => {
    if (section) saveActiveSettingsSection(section)
    openPanelHistoryEntry('settings')
    setWorkspacePreviewRequest(null)
    setUsageStatsOpen(false)
    setProjectAddressesOpen(false)
    setSettingsOpen(true)
    setSidebarOpen(false)
    setWorkspaceOpen(false)
  }, [])
  const openUsageStatsPanel = useCallback(() => {
    openPanelHistoryEntry('usage-stats')
    setWorkspacePreviewRequest(null)
    setSettingsOpen(false)
    setProjectAddressesOpen(false)
    setUsageStatsOpen(true)
    setSidebarOpen(false)
    setWorkspaceOpen(false)
  }, [])
  const openProjectAddressesPanel = useCallback(() => {
    openPanelHistoryEntry('project-addresses')
    setWorkspacePreviewRequest(null)
    setSettingsOpen(false)
    setUsageStatsOpen(false)
    setProjectAddressesOpen(true)
    setSidebarOpen(false)
    setWorkspaceOpen(false)
  }, [])
  const openSidebarPanel = useCallback(() => {
    const focused = document.activeElement
    if (isMobileLayout() && focused instanceof HTMLTextAreaElement && focused.closest('.message-composer, .wg-composer')) focused.blur()
    setWorkspaceOpen(false)
    setSidebarOpen(true)
  }, [])
  const openWorkspacePanel = useCallback(() => {
    const mobileLayout = isMobileLayout()
    setSidebarOpen(false)
    setWorkspaceOpen(mobileLayout)
    if (mobileLayout) return
    setWorkspaceCollapsed(false)
  }, [])
  const collapseWorkspacePanel = useCallback(() => {
    setWorkspaceOpen(false)
    setWorkspaceCollapsed(true)
  }, [])
  const closeSettingsPanel = useCallback(() => {
    setSettingsOpen(false)
    setUsageStatsOpen(false)
    setProjectAddressesOpen(false)
    if (getPanelHistoryEntry(window.history.state)) window.history.back()
    else if (getPanelRouteEntry()) window.history.replaceState(panelState(window.history.state, null), '', panelRouteHref(null))
  }, [])
  const closeUsageStatsPanel = useCallback(() => {
    setUsageStatsOpen(false)
    if (getPanelHistoryEntry(window.history.state)) window.history.back()
    else if (getPanelRouteEntry()) window.history.replaceState(panelState(window.history.state, null), '', panelRouteHref(null))
  }, [])
  const updateCPAUsageSettings = useCallback((nextSettings: CPAUsageSettings) => {
    saveCPAUsageSettings(nextSettings)
    setCpaUsageSettings(nextSettings)
  }, [])
  const composerHandle = useRef<ComposerHandle>(null)
  const focusComposerAfterThreadSwitch = useRef<string | null>(null)
  const focusComposerAfterPaneShortcut = useRef(false)
  const sidebarTouchStart = useRef<MobilePanelGestureStart | null>(null)
  const sidebarDrag = useRef<{ panelWidth: number; offset: number; active: boolean } | null>(null)
  const workspaceDrag = useRef<{ panelWidth: number; offset: number; active: boolean } | null>(null)
  const panelDragFrame = useRef<number | null>(null)
  const pendingPanelDragStyles = useRef<{
    sidebarOffset?: number
    sidebarBackdropOpacity?: number
    workspaceOffset?: number
    workspaceBackdropOpacity?: number
  } | null>(null)
  const threadLongPress = useRef<{ threadId: string; x: number; y: number; timer: number; triggered: boolean } | null>(null)
  const copyResetTimer = useRef<number | undefined>(undefined)
  const paneNoticeTimer = useRef<number | undefined>(undefined)
  const notifiedSystemEvents = useRef(new Set<string>())
  const systemThreadOpener = useRef<(threadId: string) => void>(() => undefined)
  const paneGrid = useRef<HTMLDivElement>(null)
  const paneRects = useRef(new Map<string, DOMRect>())
  const remoteShell = useRef<HTMLDivElement>(null)
  const sidebarPanel = useRef<HTMLElement>(null)
  const sidebarSearchInput = useRef<HTMLInputElement>(null)
  const workspacePanel = useRef<HTMLElement>(null)
  const workspaceToggle = useRef<HTMLButtonElement>(null)
  const workspaceExplorerWidthRef = useRef(workspaceExplorerWidth)
  const sidebarWidthRef = useRef(sidebarWidth)
  const sidebarResizePointer = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const workspaceResizePointer = useRef<{ pointerId: number; startX: number; startWidth: number; currentWidth: number; retro: boolean } | null>(null)
  const workspacePreviewSequence = useRef(0)
  const workspacePreviewModeRef = useRef<'desktop' | 'mobile' | null>(null)
  const workspacePreviewCloseRef = useRef<(() => void) | null>(null)

  useEffect(() => () => {
    if (panelDragFrame.current !== null) window.cancelAnimationFrame(panelDragFrame.current)
  }, [])

  const notifySystemOnce = useCallback((eventKey: string, title: string, body: string, threadId: string) => {
    if (!themePreferences.systemNotificationsEnabled || notifiedSystemEvents.current.has(eventKey)) return false
    if (!sendSystemNotification(title, body, threadId, eventKey)) return false
    notifiedSystemEvents.current.add(eventKey)
    if (notifiedSystemEvents.current.size > 256) {
      const oldest = notifiedSystemEvents.current.values().next().value
      if (typeof oldest === 'string') notifiedSystemEvents.current.delete(oldest)
    }
    return true
  }, [themePreferences.systemNotificationsEnabled])

  function openThreadContextMenu(thread: CodexThread, x: number, y: number) {

    setThreadContextMenu({
      thread,
      x: Math.max(8, Math.min(x, window.innerWidth - 174)),
      y: Math.max(8, Math.min(y, window.innerHeight - 290)),
    })
  }

  function clearThreadLongPress() {
    const pending = threadLongPress.current
    if (pending) window.clearTimeout(pending.timer)
    threadLongPress.current = null
  }

  function handleThreadTouchStart(event: ReactTouchEvent<HTMLButtonElement>, thread: CodexThread) {
    clearThreadLongPress()
    if (!isMobileLayout() || event.touches.length !== 1) return
    const touch = event.touches[0]
    if (!touch) return
    const pending = {
      threadId: thread.id,
      x: touch.clientX,
      y: touch.clientY,
      timer: 0,
      triggered: false,
    }
    pending.timer = window.setTimeout(() => {
      if (threadLongPress.current !== pending) return
      pending.triggered = true
      openThreadContextMenu(thread, pending.x, pending.y)
    }, 520)
    threadLongPress.current = pending
  }

  function handleThreadTouchMove(event: ReactTouchEvent<HTMLButtonElement>) {
    const pending = threadLongPress.current
    const touch = event.touches[0]
    if (!pending || !touch || Math.abs(touch.clientX - pending.x) > 10 || Math.abs(touch.clientY - pending.y) > 10) {
      clearThreadLongPress()
    }
  }

  function startThreadRename(thread: CodexThread) {
    setThreadContextMenu(null)
    setThreadRenameTarget(thread)
    setThreadRenameDraft((thread.name || thread.preview || '').slice(0, 72))
    setThreadRenameError(null)
  }

  function closeThreadRename() {
    if (threadRenameSaving) return
    setThreadRenameTarget(null)
    setThreadRenameError(null)
  }

  async function submitThreadRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!threadRenameTarget || threadRenameSaving) return
    const name = threadRenameDraft.trim().replace(/\s+/g, ' ')
    if (!name) {
      setThreadRenameError('对话名称不能为空。')
      return
    }
    if (name.length > 72) {
      setThreadRenameError('对话名称不能超过 72 个字符。')
      return
    }
    setThreadRenameSaving(true)
    setThreadRenameError(null)
    try {
      {
        await remote0.renameThread(threadRenameTarget.id, name)
      }
      setThreadRenameTarget(null)
    } catch (reason) {
      if (reason instanceof RemoteApiError && reason.status === 401) onUnauthorized()
      setThreadRenameError(reason instanceof Error ? reason.message : '重命名失败，请稍后重试。')
    } finally {
      setThreadRenameSaving(false)
    }
  }

  function startThreadDelete(thread: CodexThread) {
    setThreadContextMenu(null)
    setThreadDeleteTargets([thread])
    setThreadDeleteError(null)
    setThreadDeleteProgress(0)
  }

  function closeThreadDelete() {
    if (threadDeleteSaving) return
    setThreadDeleteTargets(null)
    setThreadDeleteError(null)
    setThreadDeleteProgress(0)
  }

  function applyDeletedThread(thread: CodexThread, pinnedIds: string[]) {
    const deletedPaneIndex = paneIndexForThread(thread.id)
    if (deletedPaneIndex !== undefined && deletedPaneIndex !== selectedPaneIndex) {
      removeWorkspacePane({ kind: 'chat', index: deletedPaneIndex })
    }
    for (const remote of remotes) remote.removeDeletedThread(thread.id)
    setPinnedThreadIds(new Set(pinnedIds))
    setCompletionToast((current) => current?.threadId === thread.id ? null : current)
    updateThreadComposerPreferences((current) => {
      if (!(thread.id in current)) return current
      const next = { ...current }
      delete next[thread.id]
      return next
    })
    const draftScope = composerDraftScopeForThread(thread.id)
    saveComposerDraft(draftScope, '')
    forgetComposerTableDraft(draftScope)
    forgetComposerImageDraftTarget(draftScope)
    void saveComposerImageDraft(draftScope, []).catch(() => undefined)
    setWorkspaceDraftSnapshot((current) => current?.scope === draftScope ? null : current)
  }

  async function submitThreadDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!threadDeleteTargets?.length || threadDeleteSaving) return
    const targets = threadDeleteTargets
    const isBatch = sidebarSelectionMode
    setThreadDeleteSaving(true)
    setThreadDeleteError(null)
    setThreadDeleteProgress(0)
    const failed: CodexThread[] = []
    let firstError = ''
    for (const thread of targets) {
      let pinnedIds: string[]
      try {
        const result = await devwispClient.deleteThread(token, thread.id)
        pinnedIds = result.thread_ids
      } catch (reason) {
        failed.push(thread)
        if (!firstError) firstError = reason instanceof Error ? reason.message : '删除聊天失败，请稍后重试。'
        setThreadDeleteProgress((count) => count + 1)
        continue
      }
      // The server has already deleted this thread; local cleanup must not turn it into a retry target.
      try { applyDeletedThread(thread, pinnedIds) } catch (reason) { console.error('Failed to clean up deleted thread locally', reason) }
      setThreadDeleteProgress((count) => count + 1)
    }
    const deletedCount = targets.length - failed.length
    if (isBatch) {
      setSelectedSidebarThreadIds(new Set(failed.map((thread) => thread.id)))
      if (failed.length === 0) setSidebarSelectionMode(false)
    }
    if (failed.length > 0) {
      setThreadDeleteTargets(failed)
      setThreadDeleteError(isBatch ? `已删除 ${deletedCount} 个，${failed.length} 个失败：${firstError}` : firstError)
    } else {
      setThreadDeleteTargets(null)
      showPaneNotice(isBatch ? `已删除 ${deletedCount} 个聊天` : `已删除“${titleOf(targets[0])}”`)
    }
    setThreadDeleteSaving(false)
  }

  function applyPendingPanelDragStyles() {
    const pending = pendingPanelDragStyles.current
    pendingPanelDragStyles.current = null
    if (!pending) return
    if (pending.sidebarOffset !== undefined) sidebarPanel.current?.style.setProperty('--sidebar-drag-offset', `${pending.sidebarOffset}px`)
    if (pending.sidebarBackdropOpacity !== undefined) remoteShell.current?.style.setProperty('--sidebar-backdrop-opacity', String(pending.sidebarBackdropOpacity))
    if (pending.workspaceOffset !== undefined) workspacePanel.current?.style.setProperty('--workspace-drag-offset', `${pending.workspaceOffset}px`)
    if (pending.workspaceBackdropOpacity !== undefined) remoteShell.current?.style.setProperty('--workspace-backdrop-opacity', String(pending.workspaceBackdropOpacity))
  }

  function cancelPanelDragFrame(flush = false) {
    if (panelDragFrame.current !== null) {
      window.cancelAnimationFrame(panelDragFrame.current)
      panelDragFrame.current = null
    }
    if (flush) applyPendingPanelDragStyles()
    else pendingPanelDragStyles.current = null
  }

  function schedulePanelDragStyles(styles: NonNullable<typeof pendingPanelDragStyles.current>) {
    pendingPanelDragStyles.current = styles
    if (panelDragFrame.current !== null) return
    panelDragFrame.current = window.requestAnimationFrame(() => {
      panelDragFrame.current = null
      applyPendingPanelDragStyles()
    })
  }

  function handleSidebarTouchStart(event: ReactTouchEvent<HTMLDivElement>) {
    cancelPanelDragFrame()
    if (!isMobileLayout() || event.touches.length !== 1) {
      const previousStart = sidebarTouchStart.current
      sidebarTouchStart.current = null
      if (sidebarDrag.current?.active) {
        remoteShell.current?.style.removeProperty('--sidebar-backdrop-opacity')
        setSidebarDragging(false)
        setSidebarOpen(previousStart?.panelWasOpen ?? sidebarOpen)
      }
      if (workspaceDrag.current?.active) {
        remoteShell.current?.style.removeProperty('--workspace-backdrop-opacity')
        setWorkspaceDragging(false)
        setWorkspaceOpen(previousStart?.panelWasOpen ?? workspaceOpen)
      }
      sidebarDrag.current = null
      workspaceDrag.current = null
      return
    }
    const touch = event.touches[0]
    if (!touch) return
    const target = event.target
    const targetElement = target instanceof Element ? target : null
    // Tables own their entire scroll gesture, even at a boundary or screen edge.
    if (targetElement?.closest('.chat-message__table-scroll, .pasted-table-preview__scroll, .project-addresses-grid-scroll')) {
      sidebarTouchStart.current = null
      sidebarDrag.current = null
      workspaceDrag.current = null
      return
    }
    const globalOverlayOpen = globalPanelOpen || projectAddressesOpen
      || Boolean(null)
      || Boolean(threadRenameTarget)
      || Boolean(threadDeleteTargets)
      || Boolean(null)
      || Boolean(threadContextMenu)
      || workspacePreviewModeRef.current === 'mobile'
    if (globalOverlayOpen) {
      sidebarTouchStart.current = beginMobileGlobalBackGesture(touch.clientX, touch.clientY, window.innerWidth, true)
      sidebarDrag.current = null
      workspaceDrag.current = null
      return
    }
    const startedOnBackdrop = Boolean(targetElement?.closest('.sidebar-backdrop, .workspace-backdrop'))
    const startedInsideSidebar = sidebarOpen && Boolean(targetElement?.closest('.remote-sidebar'))
    const startedOnInteractiveSurface = Boolean(targetElement?.closest([
      'button', 'input', 'textarea', 'select', '[contenteditable="true"]', '[role="button"]',
      '[role="dialog"]', '[role="menu"]', '[role="listbox"]',
      '.chat-message__code', '.workspace-file-preview__code', '.workspace-file-preview-panel',
      '.chat-overlay-backdrop', '.theme-settings-panel', '.thread-context-menu',
      '.thread-rename-backdrop', '.message-composer',
    ].join(', ')))
    const startedOnWorkspaceEntry = Boolean(targetElement?.closest('.workspace-explorer__entry'))
    const startedInsideWorkspacePanel = workspaceOpen
      && Boolean(targetElement?.closest('.workspace-explorer'))
      && (!startedOnInteractiveSurface || startedOnWorkspaceEntry)
    const start = startedInsideSidebar
      ? { panel: 'sidebar' as const, x: touch.clientX, y: touch.clientY, panelWasOpen: true }
      : startedInsideWorkspacePanel
        ? { panel: 'workspace' as const, x: touch.clientX, y: touch.clientY, panelWasOpen: true }
      : startedOnInteractiveSurface && !startedOnBackdrop
        ? null
        : beginMobilePanelGesture(touch.clientX, touch.clientY, window.innerWidth, sidebarOpen, workspaceOpen)
    const sidebarPanelWidth = sidebarPanel.current?.getBoundingClientRect().width || Math.min(window.innerWidth * 0.78, 320)
    sidebarTouchStart.current = start
    sidebarDrag.current = start?.panel === 'sidebar'
      ? {
        panelWidth: sidebarPanelWidth,
        offset: sidebarOpen ? 0 : -sidebarPanelWidth * 1.05,
        active: false,
      }
      : null
    workspaceDrag.current = start?.panel === 'workspace'
      ? {
        panelWidth: Math.min(window.innerWidth * 0.67, 256),
        offset: workspaceOpen ? 0 : Math.min(window.innerWidth * 0.67, 256) * 1.05,
        active: false,
      }
      : null
  }

  function handleSidebarTouchMove(event: ReactTouchEvent<HTMLDivElement>) {
    const drag = sidebarDrag.current
    const workspace = workspaceDrag.current
    const start = sidebarTouchStart.current
    const touch = event.touches[0]
    if ((!drag && !workspace) || !start || !touch || event.touches.length !== 1) return

    const deltaX = touch.clientX - start.x
    const deltaY = touch.clientY - start.y
    if ((!drag || !drag.active) && (!workspace || !workspace.active)) {
      if (Math.abs(deltaX) < 8 || Math.abs(deltaX) < Math.abs(deltaY) * 1.2) return
      if (drag) drag.active = true
      if (workspace) workspace.active = true
      if (drag) setSidebarDragging(true)
      if (workspace) setWorkspaceDragging(true)
    }

    if (drag) {
      drag.offset = mobileSidebarDragOffset(sidebarOpen, drag.panelWidth, deltaX)
      const visibleRatio = Math.max(0, Math.min(1, (drag.panelWidth + drag.offset) / drag.panelWidth))
      schedulePanelDragStyles({
        sidebarOffset: drag.offset,
        sidebarBackdropOpacity: mobileSidebarBackdropOpacity(visibleRatio),
      })
    }
    if (workspace) {
      workspace.offset = mobileWorkspaceDragOffset(workspaceOpen, workspace.panelWidth, deltaX)
      const visibleRatio = Math.max(0, Math.min(1, 1 - workspace.offset / (workspace.panelWidth * 1.05)))
      schedulePanelDragStyles({
        workspaceOffset: workspace.offset,
        workspaceBackdropOpacity: mobileSidebarBackdropOpacity(visibleRatio),
      })
    }
    if (event.cancelable) event.preventDefault()
  }

  function handleSidebarTouchEnd(event: ReactTouchEvent<HTMLDivElement>) {
    cancelPanelDragFrame(true)
    const start = sidebarTouchStart.current
    const drag = sidebarDrag.current
    const workspace = workspaceDrag.current
    sidebarTouchStart.current = null
    sidebarDrag.current = null
    workspaceDrag.current = null
    const touch = event.changedTouches[0]
    if (!start || !touch) {
      if (drag?.active) {
        remoteShell.current?.style.removeProperty('--sidebar-backdrop-opacity')
        setSidebarDragging(false)
        setSidebarOpen(start?.panelWasOpen ?? sidebarOpen)
      }
      if (workspace?.active) {
        remoteShell.current?.style.removeProperty('--workspace-backdrop-opacity')
        setWorkspaceDragging(false)
        setWorkspaceOpen(start?.panelWasOpen ?? workspaceOpen)
      }
      return
    }
    const action = resolveMobilePanelGesture(start, touch.clientX, touch.clientY)
    if (drag?.active) {
      const shouldOpen = shouldOpenMobileSidebarAfterDrag(drag.offset, drag.panelWidth, action)
      if (shouldOpen) openSidebarPanel()
      else setSidebarOpen(false)
      window.requestAnimationFrame(() => {
        setSidebarDragging(false)
        remoteShell.current?.style.removeProperty('--sidebar-backdrop-opacity')
      })
      if (event.cancelable) event.preventDefault()
      return
    }
    if (workspace?.active) {
      const shouldOpen = shouldOpenMobileWorkspaceAfterDrag(workspace.offset, workspace.panelWidth, action)
      if (shouldOpen) openWorkspacePanel()
      else setWorkspaceOpen(false)
      window.requestAnimationFrame(() => {
        setWorkspaceDragging(false)
        window.requestAnimationFrame(() => remoteShell.current?.style.removeProperty('--workspace-backdrop-opacity'))
      })
      if (event.cancelable) event.preventDefault()
      return
    }
    if (!action) return
    event.preventDefault()
    if (action === 'close-global') {
      if (globalPanelOpen || projectAddressesOpen) closeSettingsPanel()
      else if (threadRenameTarget) closeThreadRename()
      else if (threadDeleteTargets) closeThreadDelete()
      else if (workspacePreviewModeRef.current === 'mobile') workspacePreviewCloseRef.current?.()
      else if (threadContextMenu) setThreadContextMenu(null)
    } else if (action === 'open-sidebar') openSidebarPanel()
    else if (action === 'close-sidebar') setSidebarOpen(false)
    else if (action === 'open-workspace') openWorkspacePanel()
    else if (action === 'close-workspace') setWorkspaceOpen(false)
  }

  function handleSidebarTouchCancel() {
    cancelPanelDragFrame()
    const start = sidebarTouchStart.current
    sidebarTouchStart.current = null
    const drag = sidebarDrag.current
    const workspace = workspaceDrag.current
    sidebarDrag.current = null
    workspaceDrag.current = null
    if (drag?.active) {
      remoteShell.current?.style.removeProperty('--sidebar-backdrop-opacity')
      setSidebarDragging(false)
    }
    if (workspace?.active) {
      remoteShell.current?.style.removeProperty('--workspace-backdrop-opacity')
      setWorkspaceDragging(false)
      setWorkspaceOpen(start?.panelWasOpen ?? workspaceOpen)
    }
  }

  const activeThreadId = activeRemote.activeThread?.id
  const composerDraftScope = workbench.scopeFor(selectedPaneIndex)

  useLayoutEffect(() => {
    if (!focusComposerAfterPaneShortcut.current) return
    focusComposerAfterPaneShortcut.current = false
    if (shouldAutoFocusComposer()) composerHandle.current?.focusInput()
  }, [selectedPaneIndex])
  useLayoutEffect(() => {
    if (!activeThreadId || focusComposerAfterThreadSwitch.current !== activeThreadId) return
    focusComposerAfterThreadSwitch.current = null
    composerHandle.current?.focusInput()
  }, [activeThreadId])
  function requestComposerFocusForThread(threadId: string) {
    if (!shouldAutoFocusComposer()) {
      focusComposerAfterThreadSwitch.current = null
      return
    }
    focusComposerAfterThreadSwitch.current = threadId
    if (activeThreadId !== threadId) return
    window.requestAnimationFrame(() => {
      if (focusComposerAfterThreadSwitch.current !== threadId) return
      focusComposerAfterThreadSwitch.current = null
      composerHandle.current?.focusInput()
    })
  }

  const workspaceDraftScope = groupId ? groupComposerScope(groupId) : composerDraftScope
  const activeWorkspaceDraft = workspaceDraftSnapshot?.scope === workspaceDraftScope
    ? workspaceDraftSnapshot.draft
    : readComposerDraft(workspaceDraftScope)
  const syncWorkspaceDraft = useCallback((draft: string) => {
    setWorkspaceDraftSnapshot(current => current?.scope === workspaceDraftScope && current.draft === draft
      ? current : { scope: workspaceDraftScope, draft })
  }, [workspaceDraftScope])
  const savedComposerPreferences = useMemo(() => activeThreadId
    ? resolvedComposerPreferences(defaultComposerPreferences, threadComposerPreferences[activeThreadId])
    : defaultComposerPreferences, [activeThreadId, defaultComposerPreferences, threadComposerPreferences])
  const [temporaryPreferencesByScope, setTemporaryPreferencesByScope] = useState<Record<string, TemporaryModelPreferences>>({})
  const preferencesScope = `${selectedPaneIndex}:${activeRemote.activeEngine}:${activeThreadId ?? 'new'}`
  const submissionTarget = `${preferencesScope}:${activeWorkspacePaneKey}:chat`
  const submissionTargetRef = useRef(submissionTarget)
  submissionTargetRef.current = submissionTarget
  const temporaryPreferences = temporaryPreferencesByScope[preferencesScope]
  const activeComposerPreferences = temporaryPreferences ? { ...savedComposerPreferences, ...temporaryPreferences } : savedComposerPreferences
  // New-draft shared-tool choices are isolated per window + engine and only
  // transferred to the thread created from that draft, never inherited from
  // another conversation or from a globally remembered enable state.
  const [newDraftWebToolsByScope, setNewDraftWebToolsByScope] = useState<Record<string, WebToolsPolicy>>(readDraftWebToolsPolicies)
  useEffect(() => saveDraftWebToolsPolicies(newDraftWebToolsByScope), [newDraftWebToolsByScope])
  const newDraftWebToolsKey = `${selectedPaneIndex}:${activeRemote.activeEngine}`
  const composerWebTools = activeThreadId
    ? threadComposerPreferences[activeThreadId]?.webTools ?? WEB_TOOLS_DEFAULT
    : newDraftWebToolsByScope[newDraftWebToolsKey] ?? WEB_TOOLS_DEFAULT
  const changeWebTools = useCallback((policy: WebToolsPolicy) => {
    if (activeThreadId) {
      updateThreadComposerPreferences((current) => ({
        ...current,
        [activeThreadId]: mergeComposerPreferences(
          resolvedComposerPreferences(defaultComposerPreferences, current[activeThreadId]),
          { webTools: policy },
        ),
      }))
    } else {
      setNewDraftWebToolsByScope((current) => ({ ...current, [newDraftWebToolsKey]: policy }))
    }
  }, [activeThreadId, defaultComposerPreferences, newDraftWebToolsKey, updateThreadComposerPreferences])
  const acceptedWebTools = useMemo(() => {
    if (!activeThreadId) return undefined
    if (activeRemote.isRunning && !activeRemote.runningTurnId) return 'unknown'
    if (!activeRemote.isRunning && !activeContinuation && activeRemote.turnWebTools?.hasTurns
      && !activeRemote.turnWebTools.latestTurnId) return 'unknown'
    const turnId = activeRemote.isRunning ? activeRemote.runningTurnId
      : activeContinuation?.interruptedTurnId ?? activeContinuation?.turnId
        ?? activeRemote.turnWebTools?.latestTurnId
        ?? [...activeRemote.messages].reverse().find((message) => message.turnId)?.turnId
    if (!turnId) return activeContinuation ? 'unknown' : undefined
    const accepted = activeRemote.turnWebTools?.byTurn[turnId]
    if (accepted !== undefined) return accepted
    const message = activeRemote.messages.find((item) => item.turnId === turnId && isWebToolsPolicy(item.webTools))
    return message?.webTools ?? 'unknown'
  }, [activeContinuation, activeRemote.isRunning, activeRemote.messages, activeRemote.runningTurnId, activeRemote.turnWebTools, activeThreadId])
  const acceptedWebToolsContext = activeRemote.isRunning ? 'current' : activeContinuation ? 'interrupted' : 'last'
  const changeTemporaryPreferences = useCallback((enabled: boolean) => {
    setTemporaryPreferencesByScope((current) => {
      const next = { ...current }
      if (enabled) next[preferencesScope] = {
        model: savedComposerPreferences.model,
        effort: savedComposerPreferences.effort,
        claudeModel: savedComposerPreferences.claudeModel,
        claudeEffort: savedComposerPreferences.claudeEffort,
      }
      else delete next[preferencesScope]
      return next
    })
  }, [preferencesScope, savedComposerPreferences])
  const selectedModel = isClaudeCodeThread
    ? activeComposerPreferences.claudeModel ?? 'default'
    : isAntigravityThread ? activeComposerPreferences.model ?? 'default' : activeComposerPreferences.model ?? ''
  const selectedEffort = isClaudeCodeThread
    ? activeComposerPreferences.claudeEffort ?? 'default'
    : isAntigravityThread ? activeComposerPreferences.effort ?? 'default' : activeComposerPreferences.effort ?? ''
  const selectedApprovalPolicy = activeComposerPreferences.approvalPolicy ?? 'on-request'
  const selectedDeepseekPermissionMode = activeComposerPreferences.deepseekPermissionMode ?? (selectedApprovalPolicy === 'never' ? 'danger-full-access' : selectedApprovalPolicy === 'untrusted' ? 'full-access-ask' : 'workspace-write')
  const deepseekAgentPresetLocked = Boolean(activeRemote.activeThread?.deepseekAgentPresetLocked || (isDeepSeekThread && activeRemote.messages.some((message) => message.role === 'user')))
  const selectedDeepseekAgentPreset = activeRemote.activeThread?.deepseekAgentPresetLocked
    ? activeRemote.activeThread.deepseekAgentPreset ?? 'legacy'
    : activeComposerPreferences.deepseekAgentPreset ?? 'standard'
  const selectedDeepseekTeamEnabled = selectedDeepseekAgentPreset !== 'minimal'
    && (activeComposerPreferences.deepseekTeamEnabled ?? activeRemote.activeThread?.deepseekTeamEnabled ?? (!activeThreadId ? defaultComposerPreferences.deepseekTeamEnabled ?? false : false))
  const selectedClaudePermissionMode = activeComposerPreferences.claudePermissionMode ?? 'default'
  const availableModels = useMemo<CodexModel[]>(() => {
    if (isAntigravityThread) {
      // Unknown/empty native catalogs must not invalidate saved model/effort.
      if (!antigravityStatus?.available || !antigravityStatus.authenticated || !antigravityStatus.models.length) return []
      return [{ id: 'default', model: 'default', displayName: ui('CLI 默认模型'), supportedReasoningEfforts: [], inputModalities: antigravityStatus.models.find((model) => model.isDefault)?.inputModalities ?? ['text'] }, ...antigravityStatus.models]
    }
    if (isDeepSeekThread && !deepseekConfigLoaded) return []
    if (isDeepSeekThread) return deepseekModelCatalog
    const source = remotes.find((remote) => remote.models.length > 0)
    return source?.models ?? []
  }, [isAntigravityThread, antigravityStatus, isDeepSeekThread, deepseekConfigLoaded, deepseekModelCatalog, remote0.models, remote1.models, remote2.models, remote3.models, remote4.models, remote5.models, remote6.models, remote7.models, remote8.models, remote9.models])
  const chosenModel = availableModels.find((model) => modelIdOf(model) === selectedModel)
  const effortOptions = useMemo(() => chosenModel?.supportedReasoningEfforts ?? [], [chosenModel])
  const darkStatusBarIcons = shouldUseDarkStatusBarIcons(themePreferences)
  const themeStyle = {
    ...themeRootStyle(themePreferences),
    ...(sidebarWidth !== null ? { '--sidebar-width': `${sidebarWidth}px` } : {}),
    '--workspace-explorer-width': `${workspaceExplorerWidth}px`,
    '--retro-side-panel-width': retroSidePanelWidth === null
      ? 'clamp(144px, 174.4px, min(40vw, calc(50vw - 124px)))'
      : `clamp(144px, ${retroSidePanelWidth}px, min(40vw, calc(50vw - 124px)))`,
  } as CSSProperties

  useEffect(() => {
    window.DevWispAndroid?.setStatusBarDarkIcons?.(darkStatusBarIcons)
  }, [darkStatusBarIcons])

  const updateComposerPreferences = useCallback((changes: Partial<ComposerPreferences>) => {
    if (temporaryPreferences && ('model' in changes || 'effort' in changes || 'claudeModel' in changes || 'claudeEffort' in changes)) {
      setTemporaryPreferencesByScope((current) => ({
        ...current,
        [preferencesScope]: { ...current[preferencesScope], ...changes },
      }))
      return
    }
    if (!activeThreadId) {
      setDefaultComposerPreferences((current) => mergeComposerPreferences(current, changes))
      return
    }
    updateThreadComposerPreferences((current) => ({
      ...current,
      [activeThreadId]: mergeComposerPreferences(
        resolvedComposerPreferences(defaultComposerPreferences, current[activeThreadId]),
        changes,
      ),
    }))
  }, [activeThreadId, defaultComposerPreferences, preferencesScope, temporaryPreferences, updateThreadComposerPreferences])

  const rememberThreadComposerPreferences = useCallback((threadId: string, preferences: ComposerPreferences) => {
    if (!threadId) return
    const snapshot = composerPreferencesFrom(preferences)
    updateThreadComposerPreferences((current) => ({ ...current, [threadId]: snapshot }))
  }, [updateThreadComposerPreferences])

  useEffect(() => {
    const onNativeConfigChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ engine?: string; model?: string }>).detail
      if (detail?.engine !== 'codex' || !detail.model) return
      const model = detail.model
      setDefaultComposerPreferences((current) => mergeComposerPreferences(current, { model }))
      if (activeRemote.activeEngine === 'codex') updateComposerPreferences({ model })
    }
    window.addEventListener('devwisp:native-models-loaded', onNativeConfigChanged)
    return () => window.removeEventListener('devwisp:native-models-loaded', onNativeConfigChanged)
  }, [activeRemote.activeEngine, updateComposerPreferences])

  useEffect(() => {
    const onDeepSeekConfigChanged = (event: Event) => {
      const detail = (event as CustomEvent<Parameters<typeof deepSeekModels>[0]>).detail
      const model = detail?.model
      if (!model) return
      setDeepseekDefaultModel(model)
      setDeepseekModelCatalog(deepSeekModels(detail))
      setDeepseekConfigLoaded(true)
      if (activeRemote.activeEngine === 'deepseek-harness') updateComposerPreferences({ model, effort: 'default' })
    }
    window.addEventListener('devwisp:deepseek-config-changed', onDeepSeekConfigChanged)
    return () => window.removeEventListener('devwisp:deepseek-config-changed', onDeepSeekConfigChanged)
  }, [activeRemote.activeEngine, updateComposerPreferences])

  const changeModel = useCallback((model: string) => updateComposerPreferences(isClaudeCodeThread ? { claudeModel: model } : { model }), [isClaudeCodeThread, updateComposerPreferences])
  const changeEffort = useCallback((effort: string) => updateComposerPreferences(isClaudeCodeThread ? { claudeEffort: effort } : { effort }), [isClaudeCodeThread, updateComposerPreferences])
  const changeClaudePermissionMode = useCallback((claudePermissionMode: ClaudeCodePermissionMode) => updateComposerPreferences({ claudePermissionMode }), [updateComposerPreferences])
  const changeDeepseekAgentPreset = useCallback((deepseekAgentPreset: DeepSeekAgentPreset) => {
    updateComposerPreferences({ deepseekAgentPreset, ...(deepseekAgentPreset === 'minimal' ? { deepseekTeamEnabled: false } : {}), ...(deepseekAgentPreset === 'minimal' && selectedDeepseekPermissionMode === 'plan' ? { deepseekPermissionMode: 'workspace-write' } : {}) })
  }, [updateComposerPreferences, selectedDeepseekPermissionMode])
  const changeDeepseekTeamEnabled = useCallback((deepseekTeamEnabled: boolean) => updateComposerPreferences({ deepseekTeamEnabled }), [updateComposerPreferences])
  const changeDeepseekPermissionMode = useCallback((deepseekPermissionMode: DeepSeekPermissionMode) => updateComposerPreferences({ deepseekPermissionMode }), [updateComposerPreferences])
  const changeApprovalPolicy = useCallback((approvalPolicy: CodexApprovalPolicy) => {
    updateComposerPreferences({ approvalPolicy })
  }, [updateComposerPreferences])

  useEffect(() => {
    saveComposerPreferences(defaultComposerPreferences)
  }, [defaultComposerPreferences])

  useEffect(() => {
    const syncSettingsFromHistory = (event: PopStateEvent) => {
      const panel = getPanelHistoryEntry(event.state) ?? getPanelRouteEntry()
      setSettingsOpen(panel === 'settings')
      setUsageStatsOpen(panel === 'usage-stats')
      setProjectAddressesOpen(panel === 'project-addresses')
    }
    window.addEventListener('popstate', syncSettingsFromHistory)
    return () => window.removeEventListener('popstate', syncSettingsFromHistory)
  }, [])

  useEffect(() => {
    if (!globalPanelOpen) return
    const closeOnDesktopEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      if (isMobileLayout()) return
      if (openSettingsSelectMenu()) return
      event.preventDefault()
      event.stopPropagation()
      closeSettingsPanel()
    }
    document.addEventListener('keydown', closeOnDesktopEscape, true)
    return () => document.removeEventListener('keydown', closeOnDesktopEscape, true)
  }, [closeSettingsPanel, settingsOpen, usageStatsOpen, projectAddressesOpen])

  useEffect(() => {
    if (!threadContextMenu) return
    const closeMenu = () => setThreadContextMenu(null)
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setThreadContextMenu(null)
    }
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeMenu)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [threadContextMenu])

  useEffect(() => () => {
    const pending = threadLongPress.current
    if (pending) window.clearTimeout(pending.timer)
  }, [])

  useEffect(() => {
    if (!threadRenameTarget) return
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      closeThreadRename()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [threadRenameTarget, threadRenameSaving])

  useEffect(() => {
    if (!threadDeleteTargets) return
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      closeThreadDelete()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [threadDeleteTargets, threadDeleteSaving])

  useLayoutEffect(() => {
    const handleBack = () => {
      if (!visible) return false
      const selectMenu = openSettingsSelectMenu()
      if (selectMenu) {
        selectMenu.hidePopover()
        if (selectMenu.previousElementSibling instanceof HTMLElement) selectMenu.previousElementSibling.focus({ preventScroll: true })
        return true
      }
      if (harnessBridgeThreadId) {
        setHarnessBridgeThreadId(null)
        return true
      }
      if (globalPanelOpen || projectAddressesOpen) {
        closeSettingsPanel()
        return true
      }
      if (threadRenameTarget) {
        closeThreadRename()
        return true
      }
      if (threadDeleteTargets) {
        closeThreadDelete()
        return true
      }

      if (workspacePreviewModeRef.current === 'mobile') {
        workspacePreviewCloseRef.current?.()
        return true
      }

      if ((composerHandle.current?.closeOpenMenu())) return true
      if (threadContextMenu) {
        setThreadContextMenu(null)
        return true
      }
      if (workspaceOpen) {
        setWorkspaceOpen(false)
        return true
      }
      if (sidebarOpen) {
        setSidebarOpen(false)
        return true
      }
      return false
    }
    window.DevWispHandleBack = handleBack
    return () => {
      if (window.DevWispHandleBack === handleBack) delete window.DevWispHandleBack
    }
  }, [visible, closeSettingsPanel, settingsOpen, sidebarOpen, threadContextMenu, threadDeleteSaving, threadDeleteTargets, threadRenameTarget, usageStatsOpen, workspaceOpen, threadRenameSaving, projectAddressesOpen, harnessBridgeThreadId])

  useEffect(() => {
    const interruptOnEscape = (event: globalThis.KeyboardEvent) => {
      if (!nativeChatVisible || activeWorkspacePane.kind === 'group' || groupEditor) return
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (document.querySelector('dialog[open]')) return
      if (threadRenameTarget || threadDeleteTargets || harnessBridgeThreadId) return
      if (workspacePreviewModeRef.current !== null) {
        event.preventDefault()
        workspacePreviewCloseRef.current?.()
        return
      }
      if (composerHandle.current?.closeOpenMenu()) {
        event.preventDefault()
        return
      }
      if (composerHandle.current?.cancelQueuedEdit()) {
        event.preventDefault()
        return
      }
      const pending = activeContinuationRef.current
      if (pending?.paneIndex === selectedPaneIndex && pending.threadId === activeRemote.activeThread?.id) {
        event.preventDefault()
        if (pending.phase === 'stopping') return
        updateContinuation({ ...pending, phase: 'stopping' })
        void activeRemote.stopInterruptedThread(pending.threadId).then((stopped) => {
          if (continuationRef.current?.threadId !== pending.threadId) return
          if (stopped && pending.turnId) setDismissedContinuationTurns((current) => ({ ...current, [pending.threadId]: pending.turnId! }))
          updateContinuation(stopped ? null : { ...pending, phase: 'ready' })
        })
        return
      }
      if (!activeRemote.isRunning) return
      event.preventDefault()
      pauseCurrentReply()
    }
    document.addEventListener('keydown', interruptOnEscape)
    return () => document.removeEventListener('keydown', interruptOnEscape)
  }, [nativeChatVisible, activeWorkspacePane.kind, activeRemote.activeThread?.id, activeRemote.isRunning, activeRemote.stopInterruptedThread, pauseCurrentReply, selectedPaneIndex, threadDeleteTargets, threadRenameTarget, updateContinuation, harnessBridgeThreadId, groupEditor])

  useEffect(() => {
    if (isClaudeCodeThread || availableModels.length === 0) return
    if (selectedModel && availableModels.some((model) => modelIdOf(model) === selectedModel)) return
    const defaultModel = availableModels.find((model) => model.isDefault) ?? availableModels[0]
    updateComposerPreferences({ model: modelIdOf(defaultModel) })
  }, [availableModels, isClaudeCodeThread, selectedModel, updateComposerPreferences])

  useEffect(() => {
    if (isClaudeCodeThread || availableModels.length === 0 || !chosenModel) return
    if (effortOptions.length === 0) {
      if (selectedEffort) updateComposerPreferences({ effort: undefined })
      return
    }
    if (selectedEffort && effortOptions.some((option) => option.reasoningEffort === selectedEffort)) return
    updateComposerPreferences({ effort: chosenModel.defaultReasoningEffort ?? effortOptions[0].reasoningEffort })
  }, [availableModels.length, chosenModel, effortOptions, isClaudeCodeThread, selectedEffort, updateComposerPreferences])

  useEffect(() => {
    const completions = remotes
      .map((remote) => remote.latestThreadCompletion)
      .filter((completion): completion is CodexThreadCompletion => Boolean(completion))
      .sort((left, right) => right.completedAt - left.completedAt)
    const latest = completions[0]
    if (!latest || latest.completedAt <= lastCompletionToastAt.current) return
    lastCompletionToastAt.current = latest.completedAt
    setCompletionToast(latest)
  }, [remote0.latestThreadCompletion, remote1.latestThreadCompletion, remote2.latestThreadCompletion, remote3.latestThreadCompletion, remote4.latestThreadCompletion, remote5.latestThreadCompletion, remote6.latestThreadCompletion, remote7.latestThreadCompletion, remote8.latestThreadCompletion, remote9.latestThreadCompletion])

  useEffect(() => {
    if (!completionToast) return
    const timer = window.setTimeout(() => setCompletionToast(null), 2_800)
    return () => window.clearTimeout(timer)
  }, [completionToast])

  useEffect(() => {
    const notifyWhileBackgrounded = () => {
      if (!themePreferences.systemNotificationsEnabled) return
      const android = window.DevWispAndroid
      const inBackground = android?.isAppInBackground?.() ?? document.visibilityState === 'hidden'
      if (!inBackground) return

      const now = Date.now()
      for (const remote of remotes) {
        const completion = remote.latestThreadCompletion
        if (completion && now - completion.completedAt < 120_000) {
          const thread = remote0.threads.find((item) => item.id === completion.threadId)
            ?? remotes.find((item) => item.activeThread?.id === completion.threadId)?.activeThread
          const title = thread ? titleOf(thread) : 'Dev Wisp'
          notifySystemOnce(
            `completion:${completion.threadId}:${completion.completedAt}`,
            uiFormat('{0} 已完成回复', title),
            ui('点按通知查看对话。'),
            completion.threadId,
          )
        }

        const approval = remote.approval
        const thread = remote.activeThread
        if (approval && thread) {
          notifySystemOnce(
            `approval:${thread.id}:${String(approval.requestId)}`,
            uiFormat('{0} 需要批准', titleOf(thread)),
            ui('Codex 正在等待你批准一项操作。'),
            thread.id,
          )
        }
      }
    }

    document.addEventListener('visibilitychange', notifyWhileBackgrounded)
    window.addEventListener('devwisp-app-background', notifyWhileBackgrounded)
    notifyWhileBackgrounded()
    return () => {
      document.removeEventListener('visibilitychange', notifyWhileBackgrounded)
      window.removeEventListener('devwisp-app-background', notifyWhileBackgrounded)
    }
  }, [
    notifySystemOnce,
    remote0.latestThreadCompletion,
    remote0.threads,
    remote0.approval,
    remote0.activeThread,
    remote1.latestThreadCompletion,
    remote1.approval,
    remote1.activeThread,
    remote2.latestThreadCompletion,
    remote2.approval,
    remote2.activeThread,
    remote3.latestThreadCompletion,
    remote3.approval,
    remote3.activeThread,
    remote4.latestThreadCompletion,
    remote4.approval,
    remote4.activeThread,
    remote5.latestThreadCompletion,
    remote5.approval,
    remote5.activeThread,
    remote6.latestThreadCompletion,
    remote6.approval,
    remote6.activeThread,
    remote7.latestThreadCompletion,
    remote7.approval,
    remote7.activeThread,
    remote8.latestThreadCompletion,
    remote8.approval,
    remote8.activeThread,
    remote9.latestThreadCompletion,
    remote9.approval,
    remote9.activeThread,
    themePreferences.systemNotificationsEnabled,
  ])

  useLayoutEffect(() => {
    if (mobileSinglePane) {
      paneRects.current.clear()
      return
    }
    const grid = paneGrid.current
    if (!grid) return
    const previous = paneRects.current
    const next = new Map<string, DOMRect>()
    grid.querySelectorAll<HTMLElement>('[data-pane-key]').forEach((node) => {
      const key = node.dataset.paneKey
      if (!key) return
      const rect = node.getBoundingClientRect()
      next.set(key, rect)
      const before = previous.get(key)
      if (!before) return
      const deltaX = before.left - rect.left
      const deltaY = before.top - rect.top
      if (Math.abs(deltaX) < 1 && Math.abs(deltaY) < 1) return
      if (typeof node.animate === 'function') {
        node.animate([
          { transform: 'translate(' + deltaX + 'px, ' + deltaY + 'px)' },
          { transform: 'translate(0, 0)' },
        ], { duration: 220, easing: 'cubic-bezier(.22, .8, .25, 1)' })
      }
    })
    paneRects.current = next
  }, [mobileSinglePane, workspacePanes])

  useEffect(() => () => {
    if (copyResetTimer.current !== undefined) window.clearTimeout(copyResetTimer.current)
    if (paneNoticeTimer.current !== undefined) window.clearTimeout(paneNoticeTimer.current)
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const legacy = readPinnedThreadIds()
        const result = legacy.size > 0
          ? await devwispClient.initializePins(token, [...legacy])
          : await devwispClient.pins(token)
        if (legacy.size > 0) window.localStorage.removeItem(pinnedThreadIdsStorageKey)
        if (cancelled) return
        setPinnedThreadIds(new Set(result.thread_ids))
      } catch (reason) {
        if (cancelled) return
        setPaneNotice(reason instanceof Error ? `同步置顶失败：${reason.message}` : '同步置顶失败')
      }
    })()
    return () => { cancelled = true }
  }, [remote0.pinRevision, token])

  useEffect(() => {
    let cancelled = false
    void devwispClient.scheduledThreadIds(token).then((result) => {
      if (!cancelled) setScheduledThreadIds(new Set(result.thread_ids))
    }).catch((reason: unknown) => {
      if (!cancelled && reason instanceof RemoteApiError && reason.status === 401) onUnauthorized()
    })
    return () => { cancelled = true }
  }, [onUnauthorized, remote0.queueRevision, token])

  function showPaneNotice(message: string) {
    setPaneNotice(message)
    if (paneNoticeTimer.current !== undefined) window.clearTimeout(paneNoticeTimer.current)
    paneNoticeTimer.current = window.setTimeout(() => {
      paneNoticeTimer.current = undefined
      setPaneNotice(null)
    }, 2_400)
  }

  async function toggleThreadPin(thread: CodexThread) {
    const pinned = !pinnedThreadIds.has(thread.id)
    setThreadContextMenu(null)
    try {
      const result = await devwispClient.setThreadPin(token, thread.id, pinned)
      setPinnedThreadIds(new Set(result.thread_ids))
    } catch (reason) {
      showPaneNotice(reason instanceof Error ? reason.message : '置顶操作失败')
    }
  }

  async function readThreadTranscript(thread: CodexThread) {

    const details = await devwispClient.readThread(token, thread.id)
    return createThreadTranscript({ ...thread, ...details }, messagesFromThread(details))
  }

  function downloadThreadTranscript(thread: CodexThread, content: string) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = threadTranscriptFilename(thread, '对话导出')
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }

  async function exportThread(thread: CodexThread) {
    if (threadContextAction) return
    setThreadContextAction({ threadId: thread.id, type: 'export' })
    try {
      const transcript = await readThreadTranscript(thread)
      downloadThreadTranscript(thread, transcript)
      setThreadContextMenu(null)
      showPaneNotice('已导出完整对话 Markdown')
    } catch (reason) {
      showPaneNotice(reason instanceof Error ? `导出失败：${reason.message}` : '导出失败，请稍后重试。')
    } finally {
      setThreadContextAction(null)
    }
  }

  const quoteDestination = useRef(activeWorkspacePaneKey); quoteDestination.current = activeWorkspacePaneKey
  const groupQuoteEpoch = useRef({ key: activeWorkspacePaneKey, value: 0 })
  if (groupQuoteEpoch.current.key !== activeWorkspacePaneKey) {
    groupQuoteEpoch.current = { key: activeWorkspacePaneKey, value: groupQuoteEpoch.current.value + 1 }
  }
  async function quoteThread(thread: CodexThread) {
    if (threadContextAction) return
    const destination = activeWorkspacePaneKey
    setThreadContextAction({ threadId: thread.id, type: 'quote' })
    try {
      const transcript = await readThreadTranscript(thread)
      if (quoteDestination.current !== destination) throw new Error(ui('当前窗口已切换，请重新引用到目标对话。'))
      const composer = (composerHandle.current)
      if (!composer) throw new Error('当前输入框尚未准备好，请稍后重试。')
      const added = composer.addDocumentAttachment({
        name: threadTranscriptFilename(thread, '对话引用'),
        content: transcript,
      })
      setThreadContextMenu(null)
      setSidebarOpen(false)
      if (!added) {
        showPaneNotice('引用未加入：该对话已在输入框中，或文档数量已达上限。')
        return
      }
      showPaneNotice('对话引用已加入输入框')
    } catch (reason) {
      showPaneNotice(reason instanceof Error ? `引用失败：${reason.message}` : '引用失败，请稍后重试。')
    } finally {
      setThreadContextAction(null)
    }
  }

  function paneIndexForThread(threadId: string) {
    return openPaneIndexes.find((index) => remotes[index]?.activeThread?.id === threadId)
  }

  async function createThreadForPane(paneIndex = selectedPaneIndex, cwd?: string, engine?: ChatEngine, preferencePaneIndex = paneIndex) {
    const target = remotes[paneIndex] ?? remote0
    const preferenceSource = remotes[preferencePaneIndex] ?? target
    const selectedEngine = engine ?? sidebarEngineFilter ?? preferenceSource.activeEngine
    if (selectedEngine === 'claude-code' && claudeCodeAvailable === false) {
      showPaneNotice('Claude Code 不可用')
      return null
    }
    const targetThreadId = target.activeThread?.id
    const preferenceThreadId = preferenceSource.activeThread?.id
    const targetPreferences = preferenceThreadId
      ? resolvedComposerPreferences(defaultComposerPreferences, threadComposerPreferences[preferenceThreadId])
      : savedComposerPreferences
    const sameEngine = selectedEngine === preferenceSource.activeEngine
    const samePane = preferencePaneIndex === paneIndex
    const draftPolicyKey = `${paneIndex}:${selectedEngine}`
    const draftPolicy = samePane && !targetThreadId && sameEngine ? { ...(newDraftWebToolsByScope[draftPolicyKey] ?? WEB_TOOLS_DEFAULT) } : { ...WEB_TOOLS_DEFAULT }
    const originalSubmissionTarget = submissionTargetRef.current
    const targetModel = sameEngine ? targetPreferences.model : selectedEngine === 'deepseek-harness' ? deepseekDefaultModel : undefined
    const thread = await target.createThread(
      selectedEngine !== 'claude-code' ? targetModel : undefined,
      selectedEngine !== 'claude-code' ? targetPreferences.approvalPolicy : undefined,
      undefined,
      cwd,
      selectedEngine,
    )
    if (!thread) return null
    if (paneIndex === selectedPaneIndex && !activeThreadId && submissionTargetRef.current === originalSubmissionTarget) composerHandle.current?.adoptUnassignedDraft(thread.id)
    const newPreferences: ComposerPreferences = selectedEngine === 'antigravity'
      ? { model: 'default', effort: 'default', approvalPolicy: 'on-request' }
      : selectedEngine === 'deepseek-harness'
      ? {
          model: preferenceSource.activeEngine === 'deepseek-harness' ? targetPreferences.model ?? deepseekDefaultModel : deepseekDefaultModel,
          effort: preferenceSource.activeEngine === 'deepseek-harness' ? targetPreferences.effort ?? 'default' : 'default',
          approvalPolicy: targetPreferences.approvalPolicy,
          deepseekAgentPreset: targetPreferences.deepseekAgentPreset,
          deepseekTeamEnabled: samePane && !targetThreadId && sameEngine ? targetPreferences.deepseekTeamEnabled : false,
          deepseekPermissionMode: targetPreferences.deepseekPermissionMode,
        }
      : selectedEngine === 'codex'
      ? {
          model: targetModel,
          effort: sameEngine ? targetPreferences.effort : undefined,
          approvalPolicy: targetPreferences.approvalPolicy,
        }
      : {
          claudeModel: targetPreferences.claudeModel ?? 'default',
          claudeEffort: targetPreferences.claudeEffort ?? 'default',
          claudePermissionMode: targetPreferences.claudePermissionMode ?? 'default',
        }
    rememberThreadComposerPreferences(thread.id, { ...newPreferences, webTools: draftPolicy })
    if (samePane && !targetThreadId && sameEngine) setNewDraftWebToolsByScope((current) => {
      if (!sameWebToolsPolicy(current[draftPolicyKey], draftPolicy)) return current
      const next = { ...current }
      delete next[draftPolicyKey]
      return next
    })
    if (target !== remote0) remote0.upsertThread(thread)
    return thread
  }

  async function switchEngineForPane(paneIndex: number, engine: 'codex' | 'claude-code' | 'deepseek-harness' | 'antigravity') {
    const targetRemote = remotes[paneIndex] ?? remote0
    const cwd = targetRemote.activeThread?.cwd || targetRemote.runtime.workspace || undefined
    const threadsForEngine = (threads: CodexThread[]) => threads.filter((thread) => (thread.engine ?? 'codex') === engine)
    const openTargetThread = remotes
      .map((remote) => remote.activeThread)
      .find((thread) => thread && (thread.engine ?? 'codex') === engine && (!cwd || thread.cwd === cwd))
    let targetThreads = threadsForEngine(remote0.threads)
    if (targetThreads.length === 0) {
      const refreshedThreads = await remote0.refreshThreads(true)
      targetThreads = threadsForEngine(refreshedThreads ?? remote0.threads)
    }
    const targetThread = openTargetThread ?? targetThreads.find((thread) => cwd && thread.cwd === cwd) ?? targetThreads[0]
    setSidebarOpen(false)
    if (targetThread) {
      const existingPane = paneIndexForThread(targetThread.id)
      if (existingPane !== undefined) {
        activatePane(existingPane)
        return targetThread
      }
      activatePane(paneIndex)
      await targetRemote.selectThread(targetThread)
      return targetThread
    }
    activatePane(paneIndex)
    return createThreadForPane(paneIndex, cwd, engine)
  }

  async function createThread(engine?: ChatEngine, sourcePaneIndex = selectedPaneIndex) {
    setGroupId(null)
    setSidebarOpen(false)
    const source = remotes[sourcePaneIndex] ?? activeRemote
    const addWindow = concurrentEnabled && !isSinglePaneLayout()
    const paneLimit = concurrentPaneLimit()
    if (addWindow && workspacePanes.length >= paneLimit) {
      showPaneNotice(`最多同时打开 ${paneLimit} 个对话窗口`)
      return
    }
    if (engine) {
      setSidebarEngineFilter((current) => current && current !== engine ? null : current)
    }
    const targetIndex = addWindow ? availableChatSlot() : sourcePaneIndex
    const pane: WorkspacePane = { kind: 'chat', index: targetIndex }
    // Reserve the slot before creating so another new chat cannot replace it.
    if (addWindow) setWorkspacePanes((current) => [...current, pane])
    activateWorkspacePane(pane)
    await createThreadForPane(
      targetIndex,
      addWindow ? source.activeThread?.cwd ?? source.runtime.workspace ?? undefined : undefined,
      engine ?? sidebarEngineFilter ?? source.activeEngine,
      sourcePaneIndex,
    )
  }

  async function selectThread(thread: CodexThread, options?: SelectThreadOptions, focusComposer = true) {
    agentChats?.close()
    setGroupId(null)
    acknowledgeThreadCompletion(thread.id)
    if (focusComposer) requestComposerFocusForThread(thread.id)
    else focusComposerAfterThreadSwitch.current = null
    setSidebarOpen(false)
    setThreadContextMenu(null)
    const existingPane = paneIndexForThread(thread.id)
    if (existingPane !== undefined) {
      activatePane(existingPane)
      if (options?.refreshHistory || options?.historyWindow) await remotes[existingPane].selectThread(thread, options)
      return
    }
    const targetIndex = (selectedPaneIndex)
    activateWorkspacePane({ kind: 'chat', index: targetIndex })
    await remotes[targetIndex].selectThread(thread, options)
  }

  function openSystemNotificationThread(threadId: string) {
    if (!threadId) return
    if (globalPanelOpen) closeSettingsPanel()
    setWorkspaceOpen(false)
    const thread = remote0.threads.find((item) => item.id === threadId)
      ?? remotes.find((remote) => remote.activeThread?.id === threadId)?.activeThread
      ?? { id: threadId } as CodexThread
    void selectThread(thread)
  }

  systemThreadOpener.current = openSystemNotificationThread

  useEffect(() => {
    const openRequestedThread = (threadId: string) => systemThreadOpener.current(threadId)
    window.DevWispOpenThread = openRequestedThread
    const pendingThreadId = window.__devwispPendingThreadId
      ?? window.DevWispAndroid?.consumeNotificationThreadId?.()
    delete window.__devwispPendingThreadId
    if (pendingThreadId) openRequestedThread(pendingThreadId)
    return () => {
      if (window.DevWispOpenThread === openRequestedThread) delete window.DevWispOpenThread
    }
  }, [])

  async function openConcurrentThread(thread: CodexThread) {
    setThreadContextMenu(null)
    setSidebarOpen(false)
    setSettingsOpen(false); setUsageStatsOpen(false)
    const existingPane = paneIndexForThread(thread.id)
    if (mobileSinglePane || isSinglePaneLayout()) {
      await selectThread(thread)
      return existingPane ?? selectedPaneIndex
    }
    if (existingPane !== undefined) {
      setConcurrentEnabled(true)
      if (existingPane === selectedPaneIndex && activeWorkspacePane.kind === 'chat') {
        showPaneNotice('这条对话已在当前窗口；请从左侧选择另一条对话并发打开')
        return existingPane
      }
      requestComposerFocusForThread(thread.id)
      activatePane(existingPane)
      return existingPane
    }
    const paneLimit = concurrentPaneLimit()
    const freePane = availableChatSlot()
    if (workspacePanes.length >= paneLimit) {
      showPaneNotice(`最多同时打开 ${paneLimit} 个对话窗口`)
      return
    }
    setConcurrentEnabled(true)
    requestComposerFocusForThread(thread.id)
    const pane: WorkspacePane = { kind: 'chat', index: freePane }
    setWorkspacePanes((current) => [...current, pane])
    activateWorkspacePane(pane)
    await remotes[freePane].selectThread(thread)
    return freePane
  }

  function availableChatSlot() {
    return Array.from({ length: maxConcurrentPaneCount }, (_, index) => index).find((index) => !openPaneIndexes.includes(index)) ?? selectedPaneIndex
  }
  function activateWorkspacePane(pane: WorkspacePane) {
    setWorkspacePanes((current) => ensureWorkspacePaneInLayout(current, pane, activeWorkspacePaneKey))
    setActiveWorkspacePaneKey(workspacePaneKey(pane))
    if (pane.kind === 'chat') {
      const threadId = remotesRef.current[pane.index]?.activeThread?.id
      if (threadId) acknowledgeThreadCompletion(threadId)
      setSelectedPaneIndex(pane.index)
      setGroupId(null)
    } else {
      setGroupId(pane.groupId)
    }
  }
  function removeWorkspacePane(pane: WorkspacePane) {
    const key = workspacePaneKey(pane)
    const position = workspacePanes.findIndex((entry) => workspacePaneKey(entry) === key)
    if (position < 0) return
    if (pane.kind === 'chat') {
      forgetOpenTerminalThread(pane.index)
      remotes[pane.index]?.releaseThreadHistory()
    }
    const remaining = removeWorkspacePaneFromLayout(workspacePanes, pane, selectedPaneIndex)
    setWorkspacePanes(remaining)
    if (pane.kind === 'group' && groupId === pane.groupId) setGroupId(null)
    if (pane.kind === 'chat' && selectedPaneIndex === pane.index) {
      const replacementChat = remaining.find((entry): entry is Extract<WorkspacePane, { kind: 'chat' }> => entry.kind === 'chat')
      if (replacementChat) setSelectedPaneIndex(replacementChat.index)
    }
    if (activeWorkspacePaneKey === key) activateWorkspacePane(remaining[Math.min(position, remaining.length - 1)])
  }
  function activatePane(paneIndex: number) {
    if (openPaneIndexes.includes(paneIndex)) activateWorkspacePane({ kind: 'chat', index: paneIndex })
  }

  function findCompletedThread() {
    if (!completionToast) return undefined
    return remote0.threads.find((item) => item.id === completionToast.threadId)
      ?? remotes.find((remote) => remote.activeThread?.id === completionToast.threadId)?.activeThread
  }

  function openCompletedThread() {
    if (!completionToast) return
    const thread = findCompletedThread() ?? { id: completionToast.threadId, engine: completionToast.engine }
    void selectThread(thread, { refreshHistory: true })
    setCompletionToast(null)
  }

  const copyMessage = useCallback(async (message: CodexMessage, displayedText?: string) => {
    const documentText = message.documents?.map((document) => document.sourceFileId
      ? `\n\n[原始 PDF 附件：${document.name}]`
      : '\n\n' + document.name + '\n' + document.content).join('') ?? ''
    const value = ((displayedText ?? message.text) + documentText).trim()
    let label = '复制失败'
    if (message.images?.length) {
      const result = await copyTextAndImagesToClipboard(value, message.images)
      if (result.copied) label = result.imageCount === message.images.length
        ? '已复制'
        : result.imageCount > 0 ? '部分图片已复制' : '仅复制文字'
    } else if (value && await copyTextToClipboard(value)) {
      label = '已复制'
    }
    setCopyFeedback({ id: message.id, label })
    if (copyResetTimer.current !== undefined) window.clearTimeout(copyResetTimer.current)
    copyResetTimer.current = window.setTimeout(() => setCopyFeedback(null), 2200)
  }, [])

  const sendComposerMessage = useCallback(async (input: ComposerSendInput) => {
    const target = remotesRef.current[selectedPaneIndex] ?? remotesRef.current[0]
    if (!target) return false
    if (input.submitTarget !== undefined && input.submitTarget !== submissionTargetRef.current) return false
    // If the user switched thread/window while translation or queue async work
    // was in flight, do not deliver the old draft (and its policy) to the new
    // target. Abort so the composer restores the original draft in place.
    if (typeof input.submitScope === 'string') {
      const expectedScope = target.activeThread?.id
        ? composerDraftScopeForThread(target.activeThread.id)
        : composerDraftScope
      if (input.submitScope !== expectedScope) return false
    }
    const pendingContinuation = activeContinuationRef.current
    const preferences = temporaryPreferences ? savedComposerPreferences : composerPreferencesFrom(input)
    let submittedPreferencesScope = preferencesScope
    const sent = await target.sendMessage({
      ...input,
      onThreadCreated: (thread) => {
        if (input.submitTarget === undefined || input.submitTarget === submissionTargetRef.current) {
          composerHandle.current?.adoptUnassignedDraft(thread.id, false)
        }
        rememberThreadComposerPreferences(thread.id, {
          ...preferences,
          ...(isWebToolsPolicy(input.webTools) ? { webTools: { ...input.webTools } } : {}),
        })
        setNewDraftWebToolsByScope((current) => {
          if (!sameWebToolsPolicy(current[newDraftWebToolsKey], input.webTools)) return current
          const next = { ...current }
          delete next[newDraftWebToolsKey]
          return next
        })
        if (temporaryPreferences) {
          submittedPreferencesScope = `${selectedPaneIndex}:${target.activeEngine}:${thread.id}`
          const nextScope = submittedPreferencesScope
          setTemporaryPreferencesByScope((current) => {
            if (current[preferencesScope] !== temporaryPreferences) return current
            const next = { ...current, [nextScope]: temporaryPreferences }
            delete next[preferencesScope]
            return next
          })
        }
      },
    })
    if (sent && temporaryPreferences) {
      setTemporaryPreferencesByScope((current) => {
        if (current[submittedPreferencesScope] !== temporaryPreferences) return current
        const next = { ...current }
        delete next[submittedPreferencesScope]
        return next
      })
    }
    if (sent && pendingContinuation?.paneIndex === selectedPaneIndex
      && pendingContinuation.threadId === target.activeThread?.id) {
      const pending = pendingContinuation
      if (pending.turnId) setDismissedContinuationTurns((current) => ({ ...current, [pending.threadId]: pending.turnId! }))
      if (continuationRef.current?.threadId === pending.threadId) updateContinuation(null)
    }
    return sent
  }, [composerDraftScope, newDraftWebToolsKey, preferencesScope, rememberThreadComposerPreferences, savedComposerPreferences, selectedPaneIndex, temporaryPreferences, updateContinuation])

  // Keep pane event handlers stable while reading the latest committed
  // selection and controller when the user actually performs an action.
  const closeChatPane = (paneIndex: number) => removeWorkspacePane({ kind: 'chat', index: paneIndex })
  const currentPaneActions = useRef({ activatePane, closePane: closeChatPane, createThreadForPane, switchEngineForPane, createThread })
  useLayoutEffect(() => {
    currentPaneActions.current = { activatePane, closePane: closeChatPane, createThreadForPane, switchEngineForPane, createThread }
  })
  const paneActions = useMemo(() => Array.from({ length: maxConcurrentPaneCount }, (_, paneIndex) => ({
    onActivate: () => currentPaneActions.current.activatePane(paneIndex),
    onClose: () => currentPaneActions.current.closePane(paneIndex),
    onCreateThread: () => { void currentPaneActions.current.createThread(undefined, paneIndex) },
    onSwitchEngine: (engine: ChatEngine) => currentPaneActions.current.switchEngineForPane(paneIndex, engine),
    onOpenWorkspaceFile: (path: string, cwd?: string, diff?: string) => {
      currentPaneActions.current.activatePane(paneIndex)
      workspacePreviewSequence.current += 1
      setWorkspacePreviewRequest({ id: workspacePreviewSequence.current, cwd, path, diff })
    },
    onOpenWorkspaceImage: (path: string, cwd?: string, viewedByCodexThreadId?: string) => {
      currentPaneActions.current.activatePane(paneIndex)
      workspacePreviewSequence.current += 1
      setWorkspacePreviewRequest({ id: workspacePreviewSequence.current, cwd, path, kind: 'image', viewedByCodexThreadId })
    },
    onDirectoryRequestHandled: (id: number) => setWorkspaceTerminalRequest((current) => current?.id === id ? null : current),
  })), [])
  const createComposerThread = useCallback((engine?: ChatEngine) => currentPaneActions.current.createThread(engine), [])
  const composerPortalThemeStyle = useMemo(() => themeRootStyle(themePreferences), [themePreferences])

  const continueInterruptedReply = useCallback(() => {
    if (!canContinue || !activeContinuation || activeContinuationRef.current !== activeContinuation
      || (continuationRef.current?.threadId === activeContinuation.threadId && continuationRef.current.phase === 'continuing')) return
    const pending = { ...activeContinuation, phase: 'continuing' as const }
    updateContinuation(pending)
    void sendComposerMessage({ prompt: activeRemote.activeEngine !== 'codex' ? '请继续刚才中断的任务。' : '', images: [], documents: [], continuePaused: true, interruptedTurnId: pending.interruptedTurnId }).then((sent) => {
      if (!sent && continuationRef.current === pending) updateContinuation({ ...pending, phase: 'ready' })
    })
  }, [activeContinuation, activeRemote.activeEngine, canContinue, sendComposerMessage, updateContinuation])

  const workspaceGroup = groups.find(group => group.id === groupId)
  const workspaceMember = workspaceGroup?.members.find(member => member.threadId === workspaceGroup.leaderId)
    ?? workspaceGroup?.members[0]
  const activeWorkspaceCwd = groupId ? workspaceMember?.cwd
    : activeRemote.activeThread?.cwd || activeRemote.runtime.workspace || undefined
  const workspaceEngine = groupId ? workspaceMember?.engine ?? 'codex' : activeRemote.activeEngine
  const workspaceThreadId = groupId ? workspaceMember?.threadId : activeRemote.activeThread?.id

  const insertWorkspacePath = useCallback((path: string, focus = true) => {
    composerHandle.current?.appendDraft(path, focus)
  }, [])
  const addWorkspaceDocument = useCallback((document: CodexDocumentAttachment, focus = true) => {
    composerHandle.current?.addDocumentAttachment(document, focus)
  }, [])

  // Background chat updates must not invalidate the memoized file browser's
  // callbacks and rebuild every file row while its native scroll is in progress.
  const workspaceActionsRef = useRef({ remote: activeRemote, paneIndex: selectedPaneIndex, groupId, member: workspaceMember, openThread: openConcurrentThread, showPaneNotice })
  useLayoutEffect(() => {
    workspaceActionsRef.current = { remote: activeRemote, paneIndex: selectedPaneIndex, groupId, member: workspaceMember, openThread: openConcurrentThread, showPaneNotice }
  })
  const bindWorkspaceDirectory = useCallback(async (cwd: string) => {
    const { remote, groupId } = workspaceActionsRef.current
    if (groupId) return false
    const threadId = remote.activeThread?.id
    if (!threadId) return false
    await remote.bindThreadWorkspace(threadId, cwd)
    workspaceActionsRef.current.showPaneNotice('当前聊天已绑定；下一轮使用此目录')
    return true
  }, [])
  const requestWorkspaceTerminal = useCallback(async (path: string, action: 'directory' | 'run') => {
    const target = workspaceActionsRef.current
    if (target.groupId && (!target.member?.threadId || target.member.engine === 'external-agent')) {
      target.showPaneNotice('请先在群聊设置中指定负责人。')
      return
    }
    try {
      const paneIndex = target.groupId && target.member
        ? await target.openThread({ id: target.member.threadId!, name: target.member.name, engine: target.member.engine === 'external-agent' ? undefined : target.member.engine, cwd: target.member.cwd })
        : target.paneIndex
      if (paneIndex === undefined) return
      workspaceTerminalRequestSequence.current += 1
      setWorkspaceTerminalRequest({ id: workspaceTerminalRequestSequence.current, paneIndex, path, action })
      if (isMobileLayout() || Boolean(window.DevWispAndroid?.changeEndpoint)) setWorkspaceOpen(false)
    } catch (reason) {
      target.showPaneNotice(reason instanceof Error ? reason.message : '操作失败')
    }
  }, [])
  const addWorkspacePathToTerminal = useCallback((path: string) => { void requestWorkspaceTerminal(path, 'directory') }, [requestWorkspaceTerminal])
  const runWorkspacePathInTerminal = useCallback((path: string) => { void requestWorkspaceTerminal(path, 'run') }, [requestWorkspaceTerminal])
  const closeMobileWorkspace = useCallback(() => setWorkspaceOpen(false), [])

  function setWorkspaceExplorerWidthValue(value: number, persist = false) {
    const width = clampWorkspaceExplorerWidth(value)
    workspaceExplorerWidthRef.current = width
    remoteShell.current?.style.setProperty('--workspace-explorer-width', `${width}px`)
    if (!persist) return width
    setWorkspaceExplorerWidth(width)
    try {
      window.localStorage.setItem(workspaceExplorerWidthStorageKey, String(width))
    } catch {
      // The current tab still keeps the chosen width when storage is unavailable.
    }
    return width
  }

  function setRetroSidePanelWidthValue(value: number | null, persist = false) {
    const width = value === null ? null : clampRetroSidePanelWidth(value)
    setRetroSidePanelWidth(width)
    if (!persist) return width
    try {
      if (width === null) window.localStorage.removeItem(retroSidePanelWidthStorageKey)
      else window.localStorage.setItem(retroSidePanelWidthStorageKey, String(width))
    } catch {
      // The current tab still keeps the chosen width when storage is unavailable.
    }
    return width
  }

  const handleWorkspacePreviewStateChange = useCallback((open: boolean, closePreview?: () => void) => {
    if (open) {
      setWorkspacePreviewRequest(null)
      workspacePreviewModeRef.current = workspacePreviewModeRef.current ?? (desktopWorkspacePreviewAvailable() ? 'desktop' : 'mobile')
      workspacePreviewCloseRef.current = closePreview ?? null
      return
    }
    workspacePreviewModeRef.current = null
    workspacePreviewCloseRef.current = null
  }, [])

  function startWorkspaceResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    const retro = themePreferences.theme === 'retro'
    const startWidth = retro
      ? sidebarPanel.current?.getBoundingClientRect().width || retroSidePanelWidth || defaultRetroSidePanelWidth()
      : workspaceExplorerWidthRef.current
    workspaceResizePointer.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth,
      currentWidth: startWidth,
      retro,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setWorkspaceResizing(true)
  }

  function moveWorkspaceResize(event: ReactPointerEvent<HTMLDivElement>) {
    const current = workspaceResizePointer.current
    if (!current || current.pointerId !== event.pointerId) return
    const requestedWidth = current.startWidth + current.startX - event.clientX
    current.currentWidth = requestedWidth
    if (current.retro) {
      const width = clampRetroSidePanelWidth(requestedWidth)
      remoteShell.current?.style.setProperty('--retro-side-panel-width', `${width}px`)
      setRetroSidePanelWidthValue(width)
    } else {
      setWorkspaceExplorerWidthValue(requestedWidth)
    }
  }

  function finishWorkspaceResize(event: ReactPointerEvent<HTMLDivElement>) {
    const current = workspaceResizePointer.current
    if (!current || current.pointerId !== event.pointerId) return
    workspaceResizePointer.current = null
    if (current.retro) setRetroSidePanelWidthValue(current.currentWidth, true)
    else setWorkspaceExplorerWidthValue(workspaceExplorerWidthRef.current, true)
    setWorkspaceResizing(false)
  }

  function setSidebarWidthValue(value: number | null, persist = false) {
    const width = value === null ? null : clampSidebarWidth(value)
    sidebarWidthRef.current = width
    if (width === null) remoteShell.current?.style.removeProperty('--sidebar-width')
    else remoteShell.current?.style.setProperty('--sidebar-width', `${width}px`)
    if (!persist) return width
    setSidebarWidth(width)
    try {
      if (width === null) window.localStorage.removeItem(sidebarWidthStorageKey)
      else window.localStorage.setItem(sidebarWidthStorageKey, String(width))
    } catch {
      // Keep the current layout even when browser storage is unavailable.
    }
    return width
  }

  function startSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || sidebarCollapsed || themePreferences.theme === 'retro') return
    event.preventDefault()
    const startWidth = sidebarPanel.current?.getBoundingClientRect().width || sidebarWidthRef.current || sidebarDefaultWidth
    sidebarResizePointer.current = { pointerId: event.pointerId, startX: event.clientX, startWidth }
    event.currentTarget.setPointerCapture(event.pointerId)
    setSidebarResizing(true)
  }

  function moveSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    const current = sidebarResizePointer.current
    if (!current || current.pointerId !== event.pointerId) return
    setSidebarWidthValue(current.startWidth + event.clientX - current.startX)
  }

  function finishSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    const current = sidebarResizePointer.current
    if (!current || current.pointerId !== event.pointerId) return
    sidebarResizePointer.current = null
    setSidebarWidthValue(sidebarWidthRef.current, true)
    setSidebarResizing(false)
  }

  useEffect(() => {
    sidebarWidthRef.current = sidebarWidth
  }, [sidebarWidth])

  useEffect(() => {
    workspaceExplorerWidthRef.current = workspaceExplorerWidth
  }, [workspaceExplorerWidth])

  useEffect(() => {
    const clampForViewport = () => {
      const width = clampWorkspaceExplorerWidth(workspaceExplorerWidthRef.current)
      if (width !== workspaceExplorerWidthRef.current) setWorkspaceExplorerWidthValue(width, true)
      if (sidebarWidthRef.current !== null) {
        const nextSidebar = clampSidebarWidth(sidebarWidthRef.current)
        if (nextSidebar !== sidebarWidthRef.current) setSidebarWidthValue(nextSidebar, true)
      }
    }
    window.addEventListener('resize', clampForViewport)
    return () => window.removeEventListener('resize', clampForViewport)
  }, [])

  const activeTitle = activeRemote.activeThread ? titleOf(activeRemote.activeThread) : ui('新对话')
  const sidebarCodexStatus = activeRemote.handedOff
    ? { label: ui('Codex 已交还给本机'), state: 'handoff' }
    : activeRemote.connection === 'connected'
      ? { label: ui('Codex 已连接'), state: 'connected' }
      : activeRemote.connection === 'connecting'
        ? { label: ui('Codex 正在连接'), state: 'connecting' }
        : activeRemote.connection === 'unavailable'
          ? { label: ui('Codex 不可用'), state: 'unavailable' }
          : { label: ui('Codex 连接已断开'), state: 'disconnected' }
  const sidebarClaudeStatus = claudeStatusError
    ? { label: ui('Claude Code 状态获取失败'), state: 'disconnected' }
    : claudeCodeAvailable === null
    ? { label: ui('正在检查 Claude Code'), state: 'connecting' }
    : claudeCodeAvailable
      ? { label: ui('Claude Code 可用'), state: 'connected' }
      : { label: ui('Claude Code 不可用'), state: 'unavailable' }
  const sidebarDeepseekStatus = {
    checking: { label: ui('正在检查 DeepSeek'), state: 'connecting' },
    available: { label: ui('DeepSeek 可用'), state: 'connected' },
    unconfigured: { label: ui('DeepSeek 未配置 API'), state: 'connecting' },
    unavailable: { label: ui('DeepSeek 不可用'), state: 'unavailable' },
    error: { label: ui('DeepSeek 状态获取失败'), state: 'disconnected' },
  }[deepseekAvailability]
  const sidebarAntigravityStatus = antigravityStatusError
    ? { label: ui('Antigravity 状态获取失败'), state: 'disconnected' }
    : !antigravityStatus
    ? { label: ui('正在检查 Antigravity'), state: 'connecting' }
    : !antigravityStatus.available
      ? { label: ui('Antigravity 不可用'), state: 'unavailable' }
      : antigravityStatus.authenticated
        ? { label: ui('Antigravity 已登录'), state: 'connected' }
        : { label: ui('Antigravity 待登录'), state: 'connecting' }
  const sidebarEngineStatuses = [sidebarCodexStatus, sidebarClaudeStatus, sidebarDeepseekStatus, sidebarAntigravityStatus]
  const readyEngineCount = sidebarEngineStatuses.filter((status) => status.state === 'connected').length
  const attentionEngineStatus = sidebarEngineStatuses.find((status) => status.state === 'unavailable' || status.state === 'disconnected')
  const androidEndpointBridgeAvailable = typeof window !== 'undefined' && typeof window.DevWispAndroid?.changeEndpoint === 'function'
  const modelSupportsImages = isClaudeCodeThread || !chosenModel || !Array.isArray(chosenModel.inputModalities) || chosenModel.inputModalities.includes('image')
  const modelOptions = useMemo(() => modelMenuOptions(availableModels), [availableModels])
  const reasoningOptions = useMemo<ComposerMenuOption[]>(() => effortOptions.map((option) => ({
    value: option.reasoningEffort,
    label: option.reasoningEffort,
  })), [effortOptions])
  const reasoningOptionsByModel = useMemo<Record<string, ModelReasoningOptions>>(() => {
    const byModel: Record<string, ModelReasoningOptions> = {}
    for (const model of availableModels) {
      const id = modelIdOf(model)
      if (!id) continue
      byModel[id] = {
        options: (model.supportedReasoningEfforts ?? []).map((option) => ({
          value: option.reasoningEffort,
          label: option.reasoningEffort,
        })),
        defaultEffort: model.defaultReasoningEffort,
      }
    }
    return byModel
  }, [availableModels])

  const sidebarThreads = useMemo(() => [...remote0.threads]
    .sort((left, right) => {
      const leftPinned = pinnedThreadIds.has(left.id)
      const rightPinned = pinnedThreadIds.has(right.id)
      return Number(rightPinned) - Number(leftPinned)
    }), [pinnedThreadIds, remote0.threads])
  const normalizedSidebarSearch = sidebarSearch.trim().toLocaleLowerCase()
  const visibleGroups = groups.filter(group => group.name.toLocaleLowerCase().includes(normalizedSidebarSearch)
    && (!sidebarEngineFilter || group.members.some(member => member.engine === sidebarEngineFilter)))
  const visibleSidebarThreads = useMemo(() => filterSidebarThreads(sidebarThreads, sidebarEngineFilter, normalizedSidebarSearch), [normalizedSidebarSearch, sidebarEngineFilter, sidebarThreads])
  const sidebarHasActiveFilter = Boolean(normalizedSidebarSearch || sidebarEngineFilter)
  const groupedSidebarThreads = useMemo(() => groupSidebarThreads(visibleSidebarThreads, pinnedThreadIds, undefined,
    !sidebarPinnedCollapsed || Boolean(normalizedSidebarSearch) || sidebarCollapsed), [visibleSidebarThreads, pinnedThreadIds, normalizedSidebarSearch, sidebarPinnedCollapsed, sidebarCollapsed])

  useEffect(() => {
    const switchSidebarThread = (event: globalThis.KeyboardEvent) => {
      if (!visible || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      const direction = matchesSidebarChatShortcut(event, sidebarChatShortcuts.previous)
        ? -1
        : matchesSidebarChatShortcut(event, sidebarChatShortcuts.next) ? 1 : 0
      if (direction === 0) return
      if (sidebarSelectionMode || sidebarSelectionBusy || activeRemote.handedOff || globalPanelOpen
        || threadContextMenu || threadRenameTarget || threadDeleteTargets || null || workspacePreviewModeRef.current !== null) return

      const target = event.target instanceof HTMLElement ? event.target : null
      const editableTarget = target?.closest('input, textarea, select, [contenteditable], [role="textbox"]')
      if (editableTarget && !editableTarget.matches('textarea[data-chat-composer]')) return
      if ([...document.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"]')].some((element) => element.checkVisibility())) return

      const threads = groupedSidebarThreads.flatMap((section) => section.threads)
      if (threads.length === 0) return

      const currentIndex = threads.findIndex((thread) => (thread.id === activeRemote.activeThread?.id))
      const nextIndex = currentIndex < 0
        ? direction > 0 ? 0 : threads.length - 1
        : (currentIndex + direction + threads.length) % threads.length
      const nextThread = threads[nextIndex]

      event.preventDefault()
      void selectThread(nextThread, undefined, true)
    }

    document.addEventListener('keydown', switchSidebarThread)
    return () => document.removeEventListener('keydown', switchSidebarThread)
  }, [visible, activeRemote.activeThread?.id, activeRemote.handedOff, groupedSidebarThreads, selectThread, settingsOpen, usageStatsOpen, sidebarChatShortcuts, sidebarSelectionBusy, sidebarSelectionMode, threadContextMenu, threadDeleteTargets, threadRenameTarget, projectAddressesOpen])

  useEffect(() => {
    const switchConcurrentPane = (event: globalThis.KeyboardEvent) => {
      if (!visible || mobileSinglePane || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || !event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
      if (direction === 0 || workspacePanes.length < 2) return
      if (sidebarOpen || sidebarSelectionMode || sidebarSelectionBusy || globalPanelOpen
        || threadContextMenu || threadRenameTarget || threadDeleteTargets || null || workspacePreviewModeRef.current !== null) return

      const target = event.target instanceof HTMLElement ? event.target : null
      const editableTarget = target?.closest('input, textarea, select, [contenteditable], [role="textbox"]')
      if (editableTarget && !editableTarget.matches('textarea[data-chat-composer]')) return
      if ([...document.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')].some((element) => element.checkVisibility())) return

      const currentPosition = workspacePanes.findIndex((pane) => workspacePaneKey(pane) === activeWorkspacePaneKey)
      if (currentPosition < 0) return
      const nextPane = workspacePanes[(currentPosition + direction + workspacePanes.length) % workspacePanes.length]

      event.preventDefault()
      event.stopPropagation()
      activateWorkspacePane(nextPane)
      focusComposerAfterPaneShortcut.current = nextPane.kind === 'chat'
    }

    document.addEventListener('keydown', switchConcurrentPane, true)
    return () => document.removeEventListener('keydown', switchConcurrentPane, true)
  }, [visible, mobileSinglePane, workspacePanes, activeWorkspacePaneKey, activateWorkspacePane, sidebarOpen, sidebarSelectionMode, sidebarSelectionBusy, settingsOpen, usageStatsOpen, threadContextMenu, threadRenameTarget, threadDeleteTargets, projectAddressesOpen])

  const selectableSidebarThreads = groupedSidebarThreads.flatMap((section) => section.threads)
  const selectedSidebarThreads = sidebarThreads.filter((thread) => (selectedSidebarThreadIds.has(thread.id)))
  const completedThread = findCompletedThread()

  function toggleSidebarSelectionMode() {
    if (sidebarSelectionBusy) return
    setSidebarSelectionMode((current) => !current)
    setSelectedSidebarThreadIds(new Set())
    setThreadContextMenu(null)
    clearThreadLongPress()
  }

  function toggleSidebarEngineFilter(engine: ChatEngine) {
    setSidebarEngineFilter((current) => current === engine ? null : engine)
  }

  function toggleSidebarThreadSelection(threadId: string) {
    if (sidebarSelectionBusy) return
    setSelectedSidebarThreadIds((current) => {
      const next = new Set(current)
      if (next.has(threadId)) next.delete(threadId)
      else next.add(threadId)
      return next
    })
  }

  async function pinSelectedSidebarThreads() {
    if (sidebarSelectionBusy || selectedSidebarThreads.length === 0) return
    const selected = selectedSidebarThreads
    setSidebarSelectionBusy(true)
    const failedIds = new Set<string>()
    let latestPinnedIds: string[] | null = null
    for (const thread of selected) {
      try {
        const result = await devwispClient.setThreadPin(token, thread.id, true)
        latestPinnedIds = result.thread_ids
      } catch {
        failedIds.add(thread.id)
      }
    }
    if (latestPinnedIds) setPinnedThreadIds(new Set(latestPinnedIds))
    setSelectedSidebarThreadIds(failedIds)
    setSidebarSelectionMode(failedIds.size > 0)
    setSidebarSelectionBusy(false)
    showPaneNotice(failedIds.size > 0 ? `${failedIds.size} 个聊天置顶失败，仍保持选中` : `已置顶 ${selected.length} 个聊天`)
  }

  function startBulkThreadDelete() {
    if (sidebarSelectionBusy || selectedSidebarThreads.length === 0) return
    setThreadDeleteTargets(selectedSidebarThreads)
    setThreadDeleteError(null)
    setThreadDeleteProgress(0)
  }

  function handleSidebarSelectionKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!visible || !sidebarSelectionMode || sidebarSelectionBusy || threadDeleteSaving
      || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229
      || (event.key !== 'Delete' && event.key !== 'Escape')
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
      || globalPanelOpen || threadContextMenu || threadRenameTarget || threadDeleteTargets || null) return
    const target = event.target instanceof HTMLElement ? event.target : null
    if (target?.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return
    if ([...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')].some((element) => element.checkVisibility())) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      toggleSidebarSelectionMode()
    } else if (event.key === 'Delete' && selectedSidebarThreads.length > 0) {
      event.preventDefault()
      event.stopPropagation()
      startBulkThreadDelete()
    }
  }

  const sidebarBackdropVisible = sidebarOpen || sidebarDragging

  const createThreadDisabled = activeRemote.handedOff || activeRemote.connection !== 'connected' || activeRemote.loadingHistory
  const createThreadUnavailable = {
    ...(claudeCodeAvailable === false ? { 'claude-code': ui('Claude Code 不可用') } : {}),
    ...(deepseekAvailability === 'unavailable' ? { 'deepseek-harness': ui('DeepSeek 不可用') } : deepseekAvailability === 'unconfigured' ? { 'deepseek-harness': ui('DeepSeek 未配置 API') } : {}),
    ...(antigravityStatus && (!antigravityStatus.available || !antigravityStatus.authenticated) ? { antigravity: ui(antigravityStatus.available ? 'Antigravity 待登录' : 'Antigravity 不可用') } : {}),
  }

  const sharedComposerProps: MessageComposerProps = {
    token: token,
    threadId: activeRemote.activeThread?.id,
    translation: translationPreferences,
    translationRevision: translationRevision,
    portalTheme: themePreferences.theme,
    portalThemeStyle: composerPortalThemeStyle,
    draftScope: composerDraftScope,
    onDraftChange: syncWorkspaceDraft,
    composerHeightStore,
    activePane: nativeChatVisible && !globalPanelOpen,
    connection: activeRemote.handedOff ? 'disconnected' : activeRemote.connection,
    isRunning: activeRemote.isRunning,
    isReplying: activeRemote.isRunning || activeRemote.runningTurnId !== null || activeRemote.messages[activeRemote.messages.length - 1]?.streaming === true,
    canInterrupt: activeRemote.activeEngine !== 'codex' || activeRemote.activeThread?.canInterrupt !== false,
    fileChangeSummary: composerFileChanges.summary,
    fileChangeSummaryKey: composerFileChanges.key,
    onOpenChangedFile: (path, diff, cwd) => paneActions[selectedPaneIndex].onOpenWorkspaceFile(path, cwd ?? activeRemote.activeThread?.cwd ?? undefined, diff),
    reserveFileChangeSummarySpace: multiPaneActive && Boolean(hasFileChangesInOpenPanes),
    stableQueueHeight: multiPaneActive,
    targetLabel: workspacePanes.length > 1 ? activeTitle : undefined,
    targetEngine: workspacePanes.length > 1 ? activeRemote.activeEngine : undefined,
    onFocusTarget: workspacePanes.length > 1
      ? () => paneGrid.current?.querySelector<HTMLElement>(`[data-pane-index="${selectedPaneIndex}"]`)?.scrollIntoView({ inline: 'nearest', behavior: 'smooth' })
      : undefined,
    composerEngine: activeRemote.activeEngine,
    showCodexPreferences: !isClaudeCodeThread,
    isInterrupting: activeRemote.isInterrupting,
    writerConflict: activeRemote.writerConflict,
    modelSupportsImages: modelSupportsImages,
    selectedModel: selectedModel,
    selectedEffort: selectedEffort,
    selectedApprovalPolicy: selectedApprovalPolicy,
    selectedClaudePermissionMode: selectedClaudePermissionMode,
    temporaryPreferences: Boolean(temporaryPreferences),
    onTemporaryPreferencesChange: changeTemporaryPreferences,
    modelOptions: modelOptions,
    reasoningOptions: reasoningOptions,
    reasoningOptionsByModel: reasoningOptionsByModel,
    authorizationOptions: isAntigravityThread ? approvalPolicyOptions.filter((option) => option.value !== 'untrusted') : isDeepSeekThread ? deepseekPermissionOptions.filter((option) => selectedDeepseekAgentPreset !== 'minimal' || option.value !== 'plan') : approvalPolicyOptions,
    claudeModelOptions: claudeModelOptions,
    claudeEffortOptions: claudeEffortOptions,
    claudePermissionModeOptions: claudePermissionModeOptions,
    onModelChange: changeModel,
    onEffortChange: changeEffort,
    onApprovalPolicyChange: changeApprovalPolicy,
    selectedDeepseekAgentPreset: selectedDeepseekAgentPreset,
    deepseekAgentPresetLocked: deepseekAgentPresetLocked,
    deepseekAgentPresetsAvailable: deepseekAgentPresetsAvailable,
    selectedDeepseekTeamEnabled,
    deepseekTeamsAvailable,
    onDeepseekTeamEnabledChange: changeDeepseekTeamEnabled,
    onDeepseekAgentPresetChange: changeDeepseekAgentPreset,
    selectedDeepseekPermissionMode: selectedDeepseekPermissionMode,
    onDeepseekPermissionModeChange: changeDeepseekPermissionMode,
    onClaudePermissionModeChange: changeClaudePermissionMode,
    approvalPolicyUpdating: activeRemote.updatingApprovalPolicy,
    onUploadPdf: activeRemote.uploadPdfAttachment,
    onSend: sendComposerMessage,
    queuedMessages: activeRemote.queuedMessages,
    onSendQueuedNow: activeRemote.sendQueuedMessageNow,
    onRetryQueuedTranslation: activeRemote.retryQueuedTranslation,
    onBeginQueuedEdit: activeRemote.beginEditQueuedMessage,
    onUpdateQueuedMessage: activeRemote.updateQueuedMessage,
    onEndQueuedEdit: activeRemote.endEditQueuedMessage,
    onRemoveQueued: activeRemote.removeQueuedMessage,
    onMoveQueued: activeRemote.moveQueuedMessage,
    onInterrupt: pauseCurrentReply,
    onContinue: continueInterruptedReply,
    canContinue: canContinue,
    continuationPending: Boolean(activeContinuation),
    webTools: composerWebTools,
    onWebToolsChange: changeWebTools,
    submissionTarget,
    acceptedWebTools,
    acceptedWebToolsContext,
    onRefresh: activeRemote.refreshActiveThread,
    onCreateThread: createComposerThread,
    createThreadDisabled,
    createThreadUnavailable,
    createThreadTitle: ui('选择新对话模式'),
  }

  // A group has no RemoteChatPane mobile file button. Keep its own opener in
  // the group header, independent of the remembered sidebar and pane layout.
  const groupWorkspaceActive = activeWorkspacePane.kind === 'group'
  const showHeaderWorkspaceToggle = !globalPanelOpen && (groupWorkspaceActive || workspaceCollapsed || workspacePresentation === 'floating')
  const workspaceToggleLabel = mobileSinglePane || groupWorkspaceActive
    ? ui((mobileSinglePane ? workspaceOpen : !workspaceCollapsed) ? '关闭文件树' : '打开文件树')
    : workspacePresentation === 'floating'
      ? ui(workspaceCollapsed ? '打开文件浮窗' : '收起文件浮窗')
      : ui(workspaceCollapsed ? '展开文件树侧栏' : '收起文件树侧栏')
  const fileWorkspaceToggle = showHeaderWorkspaceToggle ? (
    <button
      ref={workspaceToggle}
      className="icon-button workspace-panel-toggle"
      type="button"
      aria-label={workspaceToggleLabel}
      data-tooltip={workspaceToggleLabel}
      aria-expanded={mobileSinglePane ? workspaceOpen : !workspaceCollapsed}
      aria-controls="workspace-explorer-panel"
      onClick={(event) => {
        event.stopPropagation()
        if (mobileSinglePane) {
          if (workspaceOpen) setWorkspaceOpen(false)
          else openWorkspacePanel()
        } else if (workspaceCollapsed) openWorkspacePanel()
        else collapseWorkspacePanel()
      }}
    >
      {groupId || workspacePresentation === 'floating' ? <FolderOpen size={16} /> : workspaceCollapsed ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
    </button>
  ) : null
  const navigation = useWorkbenchNavigation({ token, host: workbench, threads: remote0.threads, remotes,
    selectedPane: selectedPaneIndex, selectThread: (thread, options) => selectThread(thread, options, false),
    revealPanels: () => {
      closeSettingsPanel()
      if (activeWorkspacePane.kind === 'group') {
        const chatPane = workspacePanes.find((pane): pane is Extract<WorkspacePane, { kind: 'chat' }> => pane.kind === 'chat')
        if (chatPane) activateWorkspacePane(chatPane)
      }
      setSidebarOpen(false)
      setWorkspaceOpen(false)
    },
    openFile: (target) => {
      workspacePreviewSequence.current += 1
      setWorkspacePreviewRequest({ id: workspacePreviewSequence.current, cwd: target.cwd, path: target.path, line: target.line, column: target.column, revision: target.revision })
    },
  })
  function groupMemberSettings(member: Member): ComposerPreferences {
    if (!member.threadId || member.engine === 'external-agent') return defaultComposerPreferences
    const saved = threadComposerPreferences[member.threadId]
    const preferences = resolvedComposerPreferences(defaultComposerPreferences, saved)
    if (member.engine !== 'codex') {
      preferences.model = saved?.model
      preferences.effort = saved?.effort
    }
    if (member.engine === 'deepseek-harness') {
      const thread = requestThreads.find(thread => thread.id === member.threadId)
      if (thread?.deepseekAgentPresetLocked) preferences.deepseekAgentPreset = thread.deepseekAgentPreset ?? 'legacy'
      preferences.deepseekTeamEnabled ??= thread?.deepseekTeamEnabled
    }
    for (const key of ['model', 'effort', 'claudeModel', 'claudeEffort'] as const) {
      if (preferences[key] === 'default') delete preferences[key]
    }
    return preferences
  }
  const groupModels: Record<ChatEngine, ComposerMenuOption[]> = {
    codex: modelMenuOptions(remote0.models),
    'claude-code': claudeModelOptions.filter(option => option.value !== 'default'),
    'deepseek-harness': modelMenuOptions(deepseekModelCatalog),
    antigravity: modelMenuOptions(antigravityStatus?.authenticated ? antigravityStatus.models : []),
  }
  const groupReasoning = useMemo<MemberReasoningCatalogs>(() => {
    const antigravityModels = antigravityStatus?.authenticated ? antigravityStatus.models : []
    const defaultAntigravityModel = antigravityModels.find(model => model.isDefault) ?? antigravityModels[0]
    const antigravityCatalog = memberReasoningCatalog([
      ...(defaultAntigravityModel ? [{
        ...defaultAntigravityModel,
        id: 'default', model: 'default', displayName: 'CLI default', isDefault: false,
      }] : []),
      ...antigravityModels,
    ], defaultAntigravityModel ? 'default' : undefined)
    const claudeOptions = claudeEffortOptions.filter(option => option.value !== 'default')
    const claudeModels = Object.fromEntries(
      [...defaultClaudeModelOptions, ...claudeModelOptions].map(option => [option.value, {
        options: claudeOptions,
      }]),
    )
    return {
      codex: memberReasoningCatalog(remote0.models),
      'claude-code': { models: claudeModels, defaultModel: 'default' },
      'deepseek-harness': memberReasoningCatalog(deepseekModelCatalog, deepseekDefaultModel),
      antigravity: antigravityCatalog,
    }
  }, [remote0.models, deepseekModelCatalog, deepseekDefaultModel, antigravityStatus, claudeModelOptions])
  const singleChatComposer = (
    <div className="shared-chat-composer-content" onPointerDown={() => activatePane(selectedPaneIndex)} onFocusCapture={() => activatePane(selectedPaneIndex)}>

      <MessageComposer {...sharedComposerProps} key={composerDraftScope} ref={composerHandle} showTokenUsage={false} />
    </div>
  )

  return (
    <WorkbenchProviders host={workbench} theme={themePreferences.theme} themeStyle={themeStyle}>
    <div
      ref={remoteShell}
      className={'remote-shell remote-shell--theme-' + themePreferences.theme + ((isClaudeCodeThread) ? ' remote-shell--claude-mode' : '') + (androidEndpointBridgeAvailable ? ' remote-shell--android' : '') + (sidebarCollapsed ? ' remote-shell--sidebar-collapsed' : '') + (workspaceCollapsed ? ' remote-shell--workspace-collapsed' : '') + (workspacePresentation === 'floating' ? ' remote-shell--workspace-floating' : '') + (globalPanelOpen ? ' remote-shell--global-panel' : '') + (workspaceResizing || sidebarResizing ? ' remote-shell--resizing' : '') + (sidebarDragging ? ' remote-shell--sidebar-dragging' : '') + (workspaceDragging ? ' remote-shell--workspace-dragging' : '')}
      style={themeStyle}
      onTouchStartCapture={handleSidebarTouchStart}
      onTouchMoveCapture={handleSidebarTouchMove}
      onTouchEndCapture={handleSidebarTouchEnd}
      onTouchCancelCapture={handleSidebarTouchCancel}
    >
      <div className="top-floating-stack" ref={setTopFloatingHost}>
        {completionToast ? (
          <div className={`thread-completion-toast thread-completion-toast--${completionToast.engine}`} role="status" aria-live="polite">
            <button className="thread-completion-toast__open" type="button" onClick={openCompletedThread}>
              <span className={`thread-completion-toast__icon thread-completion-toast__icon--${completionToast.engine}`}><EngineBrandIcon engine={completionToast.engine} size={16} /></span>
              <span className="thread-completion-toast__copy"><strong>{completedThread ? uiFormat("“{0}”已完成回复", titleOf(completedThread)) : ui('一条对话已完成回复')}</strong><small>{engineLabel(completionToast.engine)} {ui("· 点击查看这条对话")}</small></span>
            </button>
            <button className="thread-completion-toast__close" type="button" aria-label={ui("关闭完成提示")} onClick={() => setCompletionToast(null)}><X size={15} /></button>
          </div>
        ) : null}
        {paneNotice ? <div className="pane-limit-notice" role="status">{uiMessage(paneNotice)}</div> : null}
      </div>
      <ConversationSidebar navigation={navigation} groupOpen={!!groupId} groupCount={visibleGroups.length}
        watchdog={<WatchdogPanel token={token} threads={requestThreads} collapsed={sidebarCollapsed} onLocate={source => {
          if (source.groupId) {
            setWatchdogLocation({ ...source, requestId: Date.now() })
            openGroup(source.groupId)
          } else if (source.threadId) {
            openSystemNotificationThread(source.threadId)
          }
        }} />}
        groups={groups} allSidebarThreads={sidebarThreads} onPreviewGroupMember={setGroupMemberPreview}
        groupNavigation={<GroupNavigation token={token} activeId={groupId} groups={visibleGroups}
          onSelect={openGroup} onOpenConcurrent={openConcurrentGroup}
          onEdit={group => { setGroupEditor(group); setSidebarOpen(false); setWorkspaceOpen(false) }}
          onCreate={() => { setSidebarOpen(false); setGroupEditor('new') }} />} {...{
        activeRemote,
        androidEndpointBridgeAvailable,
        attentionEngineStatus,
        clearThreadLongPress,
        completedThreadIds,
        createThread,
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
        remotes,
        scheduledThreadIds,
        selectThread,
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
      }} />

      <button className={'sidebar-backdrop' + (sidebarBackdropVisible ? ' sidebar-backdrop--visible' : '') + (sidebarDragging ? ' sidebar-backdrop--dragging' : '')} type="button" aria-label={ui("关闭侧栏")} aria-hidden={!sidebarBackdropVisible} tabIndex={sidebarBackdropVisible ? 0 : -1} onClick={() => setSidebarOpen(false)} />
      {workspaceOpen || workspaceDragging ? <button className="workspace-backdrop" type="button" aria-label={ui("关闭文件树")} onClick={() => setWorkspaceOpen(false)} /> : null}
      {threadContextMenu ? (
        <div ref={threadContextMenuElement} className="thread-context-menu" style={{ left: threadContextMenu.x, top: threadContextMenu.y }} role="menu" tabIndex={-1} onPointerDown={(event) => event.stopPropagation()}>
          {(<>
          {!mobileSinglePane ? <ShortcutContextMenuButton shortcut={1} onClick={() => { const thread = threadContextMenu.thread; setThreadContextMenu(null); void openConcurrentThread(thread) }}><MessagesSquare size={14} />{ui("并发打开")}</ShortcutContextMenuButton> : null}
          <ShortcutContextMenuButton shortcut={mobileSinglePane ? 1 : 2} onClick={() => void toggleThreadPin(threadContextMenu.thread)}>{pinnedThreadIds.has(threadContextMenu.thread.id) ? <PinOff size={14} /> : <Pin size={14} />}{pinnedThreadIds.has(threadContextMenu.thread.id) ? ui('取消置顶') : ui('置顶')}</ShortcutContextMenuButton>
          <ShortcutContextMenuButton shortcut={mobileSinglePane ? 2 : 3} disabled={threadContextAction !== null} onClick={() => void exportThread(threadContextMenu.thread)}>{threadContextAction?.threadId === threadContextMenu.thread.id && threadContextAction.type === 'export' ? <LoaderCircle className="spin" size={14} /> : <Download size={14} />}{threadContextAction?.threadId === threadContextMenu.thread.id && threadContextAction.type === 'export' ? ui('导出中…') : ui('导出')}</ShortcutContextMenuButton>
          <ShortcutContextMenuButton shortcut={mobileSinglePane ? 3 : 4} disabled={threadContextAction !== null} onClick={() => void quoteThread(threadContextMenu.thread)}>{threadContextAction?.threadId === threadContextMenu.thread.id && threadContextAction.type === 'quote' ? <LoaderCircle className="spin" size={14} /> : <Quote size={14} />}{threadContextAction?.threadId === threadContextMenu.thread.id && threadContextAction.type === 'quote' ? ui('引用中…') : ui('引用')}</ShortcutContextMenuButton>
          <ShortcutContextMenuButton shortcut={mobileSinglePane ? 4 : 5} onClick={() => startThreadRename(threadContextMenu.thread)}><Pencil size={14} />{ui("重命名")}</ShortcutContextMenuButton>
          {threadContextMenu.thread.engine === 'deepseek-harness' ? <ShortcutContextMenuButton shortcut={mobileSinglePane ? 5 : 6} onClick={() => {
            setHarnessBridgeThreadId(threadContextMenu.thread.id)
            setThreadContextMenu(null)
            setSidebarOpen(false)
          }}><MessagesSquare size={14} />{ui('本机 Harness 会话')}</ShortcutContextMenuButton> : null}
          <ShortcutContextMenuButton shortcut="Del" className="thread-context-menu__danger" disabled={threadContextAction !== null} onClick={() => startThreadDelete(threadContextMenu.thread)}><Trash2 size={14} />{ui("删除聊天")}</ShortcutContextMenuButton>

          </>)}

        </div>
      ) : null}

      {null}

      {harnessBridgeThreadId ? <HarnessBridge key={harnessBridgeThreadId} token={token} threadId={harnessBridgeThreadId} running={harnessBridgeRunning}
        onClose={() => setHarnessBridgeThreadId(null)}
        onRefresh={() => {
          for (const remote of remotes) if (remote.activeThread?.id === harnessBridgeThreadId) void remote.refreshActiveThread()
          void remote0.refreshThreads(true)
        }} /> : null}

      {threadRenameTarget ? (
        <div className="thread-rename-backdrop" role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) closeThreadRename() }}>
          <form className="thread-rename-dialog" role="dialog" aria-modal="true" aria-labelledby="thread-rename-title" onSubmit={(event) => { void submitThreadRename(event) }} onPointerDown={(event) => event.stopPropagation()}>
            <div className="thread-rename-dialog__heading">
              <h2 id="thread-rename-title">{ui("重命名对话")}</h2>
              <p>{ui("名称会同步到连接的设备和后续刷新。")}</p>
            </div>
            <label htmlFor="thread-rename-input">{ui("对话名称")}</label>
            <input id="thread-rename-input" type="text" value={threadRenameDraft} maxLength={72} autoComplete="off" autoFocus disabled={threadRenameSaving} aria-describedby={threadRenameError ? 'thread-rename-error' : undefined} onChange={(event) => { setThreadRenameDraft(event.target.value); setThreadRenameError(null) }} />
            {threadRenameError ? <p className="thread-rename-dialog__error" id="thread-rename-error" role="alert">{uiMessage(threadRenameError)}</p> : null}
            <div className="thread-rename-dialog__actions">
              <button type="button" onClick={closeThreadRename} disabled={threadRenameSaving}>{ui("取消")}</button>
              <button type="submit" disabled={threadRenameSaving || !threadRenameDraft.trim()}>{threadRenameSaving ? <><LoaderCircle className="spin" size={14} />{ui("保存中")}</> : ui('确定')}</button>
            </div>
          </form>
        </div>
      ) : null}

      {null}

      {threadDeleteTargets?.length ? (
        <div className="thread-rename-backdrop" role="presentation" onPointerDown={(event) => { if (event.target === event.currentTarget) closeThreadDelete() }}>
          <form className="thread-rename-dialog thread-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="thread-delete-title" aria-describedby="thread-delete-description" onSubmit={(event) => { void submitThreadDelete(event) }} onPointerDown={(event) => event.stopPropagation()}>
            <div className="thread-rename-dialog__heading">
              <div className="thread-delete-dialog__title"><AlertTriangle size={18} /><h2 id="thread-delete-title">{sidebarSelectionMode ? ui('批量删除聊天') : ui('删除聊天')}</h2></div>
              <p id="thread-delete-description">{sidebarSelectionMode ? uiFormat("删除选中的 {0} 个聊天？此操作无法撤销。", threadDeleteTargets.length) : ui('这会永久删除聊天记录，删除后无法恢复。')}</p>
            </div>
            {sidebarSelectionMode ? <ul className="thread-delete-dialog__list">{threadDeleteTargets.slice(0, 5).map((thread) => <li key={thread.id} data-tooltip={titleOf(thread)}>{titleOf(thread)}</li>)}{threadDeleteTargets.length > 5 ? <li>{ui("另有")} {threadDeleteTargets.length - 5} {ui("个聊天")}</li> : null}</ul> : <div className="thread-delete-dialog__thread" data-tooltip={titleOf(threadDeleteTargets[0])}>{titleOf(threadDeleteTargets[0])}</div>}
            {threadDeleteError ? <p className="thread-rename-dialog__error" role="alert">{uiMessage(threadDeleteError)}</p> : null}
            <div className="thread-rename-dialog__actions thread-delete-dialog__actions">
              <button type="button" onClick={closeThreadDelete} disabled={threadDeleteSaving}>{ui("取消")}</button>
              <button type="submit" disabled={threadDeleteSaving}>{threadDeleteSaving ? <><LoaderCircle className="spin" size={14} />{sidebarSelectionMode ? uiFormat("删除中 {0}/{1}", threadDeleteProgress, threadDeleteTargets.length) : ui('删除中')}</> : <><Trash2 size={14} />{threadDeleteError ? ui('重试删除') : ui('确认删除')}</>}</button>
            </div>
          </form>
        </div>
      ) : null}

      {groupEditor && <GroupEditor token={token} group={groupEditor === 'new' ? undefined : groupEditor}
        settings={groupMemberSettings} models={groupModels}
        reasoning={groupReasoning}
        threads={requestThreads} cwd={activeWorkspaceCwd} onClose={() => setGroupEditor(null)} onSaved={group => openGroup(group.id)} />}
      {groupMemberPreview && <GroupMemberDrawer token={token} member={groupMemberPreview}
        onClose={() => setGroupMemberPreview(null)}
        onOpenInPane={member => { if (member.threadId && member.engine !== 'external-agent') void openConcurrentThread({ id: member.threadId, engine: member.engine, cwd: member.cwd }) }} />}
      <section className={'remote-workspace' + (showPaneToolbar ? ' remote-workspace--multi-pane' : '')
        + ' remote-workspace--shared-composer'
        + (multiPaneActive && displayedWorkspacePanes.some(pane => pane.kind === 'group')
          && displayedWorkspacePanes.some(pane => pane.kind === 'chat') ? ' remote-workspace--mixed' : '')}
        style={{ '--pane-count': displayedWorkspacePanes.length,
          '--active-chat-column': Math.max(1, displayedWorkspacePanes.findIndex(pane => workspacePaneKey(pane) === activeWorkspacePaneKey) + 1),
        } as CSSProperties}
        hidden={globalPanelOpen}>
        <AgentChatOutlet onSidebar={openSidebarPanel} onOpen={closeSettingsPanel} />
        {showPaneToolbar ? <ConcurrentChatTabs panes={workspacePanes} activePaneKey={activeWorkspacePaneKey}
          remotes={remotes} groups={groups} completedThreadIds={completedThreadIds}
          concurrentEnabled={concurrentEnabled} onToggleConcurrent={() => setConcurrentEnabled(value => !value)}
          workspacePanelToggle={groupWorkspaceActive ? undefined : fileWorkspaceToggle}
          onReorder={(source, target, position) => setWorkspacePanes((current) => moveWorkspacePane(current, source, target, position))}
          gridRef={paneGrid} onActivate={activateWorkspacePane} onClose={removeWorkspacePane} /> : null}
        <ConcurrentChatWindows panes={displayedWorkspacePanes} gridRef={paneGrid}
          activePaneKey={activeWorkspacePaneKey} onActivate={activateWorkspacePane}
          renderPane={(pane, panePosition) => {
            if (pane.kind === 'group') {
              return <GroupChat key={pane.groupId} token={token} groupId={pane.groupId} settings={groupMemberSettings}
                workspacePanelToggle={activeWorkspacePane.kind === 'group' && activeWorkspacePane.groupId === pane.groupId
                  ? fileWorkspaceToggle : undefined}
                onQuoteStart={() => {
                  const epoch = groupQuoteEpoch.current.value
                  return () => groupQuoteEpoch.current.value === epoch && groupQuoteEpoch.current.key === `group:${pane.groupId}`
                }}
                onQuote={(document, images) => groupQuoteEpoch.current.key === `group:${pane.groupId}`
                  && (composerHandle.current?.addDocumentAttachment(document, true, images) ?? false)}
                focusRequest={watchdogLocation?.groupId === pane.groupId ? watchdogLocation : null}
                models={groupModels} reasoning={groupReasoning} workflowFloating={multiPaneActive}
                active={nativeChatVisible && activeWorkspacePane.kind === 'group' && activeWorkspacePane.groupId === pane.groupId}
                showActiveFrame={multiPaneActive}
                onEdit={setGroupEditor} onClose={() => removeWorkspacePane(pane)} onSidebar={openSidebarPanel}
                onOpenMember={member => {
                  if (!member.threadId || member.engine === 'external-agent') { setGroupMemberPreview(member); return }
                  void selectThread(requestThreads.find(thread => thread.id === member.threadId)
                    ?? { id: member.threadId, engine: member.engine, cwd: member.cwd }, { refreshHistory: true })
                }} />
            }
            const isLastDisplayedPane = panePosition === displayedWorkspacePanes.length - 1
            const paneIndex = pane.index
            return (
              <RemoteChatPane
                  {...paneActions[paneIndex]}
                  paneIndex={paneIndex}
                  token={token}
                  translation={translationPreferences}
                  translationRevision={translationRevision}
                  remote={remotes[paneIndex]}
                  annotationDraft={workbench.annotation(paneIndex)}
                  planDraft={workbench.plans(paneIndex)}
                  registerQuestionHost={inlineQuestionHosts.register}

                  active={nativeChatVisible && activeWorkspacePane.kind === 'chat' && paneIndex === selectedPaneIndex}
                  showActiveFrame={multiPaneActive}
                  showPaneClose={multiPaneActive}
                  workspacePanelToggle={!multiPaneActive && isLastDisplayedPane ? fileWorkspaceToggle : undefined}
                  claudeCodeAvailable={claudeCodeAvailable}
                  claudeModelOptions={claudeModelOptions}
                  onOpenSidebar={openSidebarPanel}
                  onOpenWorkspace={openWorkspacePanel}
                  directoryRequest={workspaceTerminalRequest?.paneIndex === paneIndex ? workspaceTerminalRequest : null}
                  composerHandle={composerHandle}
                  copyFeedback={copyFeedback}
                  onCopy={copyMessage}
                />
            )
          }} />
        <SharedWorkspaceComposer host={sharedComposerHost} panes={workspacePanes}
          activePane={activeWorkspacePane} groups={groups} token={token} settings={groupMemberSettings}
          groupsLoading={groupsLoading} groupsError={groupsError} onReloadGroups={reloadGroups}
          models={groupModels} reasoning={groupReasoning} chatComposer={singleChatComposer}
          composerProps={sharedComposerProps} composerRef={composerHandle}
          onActivate={activateWorkspacePane}
          showTargetLabel={workspacePanes.length > 1 || activeWorkspacePane.kind === 'group'} />

      </section>

      <GlobalRequests token={token}  threads={requestThreads} visible={visible} remote={remote0}
        questionHosts={nativeChatVisible && !globalPanelOpen && displayedWorkspacePanes.some(pane => pane.kind === 'chat')
          ? inlineQuestionHosts.hosts : undefined}

        triggerHost={topFloatingHost}
        onOpenThread={(thread) => {
          setSettingsOpen(false); setUsageStatsOpen(false); setProjectAddressesOpen(false); setWorkspaceOpen(false)
          void selectThread(thread, { refreshHistory: true }, false)
        }} />

      <ProjectAddressesPanel key={token} token={token} visible={projectAddressesOpen} onClose={closeSettingsPanel} />
      {settingsOpen ? (
        <ThemeSettingsPanel token={token} preferences={themePreferences} onChange={setThemePreferences} onClose={closeSettingsPanel} onUnpair={onUnpair} chatShortcuts={sidebarChatShortcuts} onChatShortcutsChange={setSidebarChatShortcuts} cpaUsageSettings={cpaUsageSettings} onCPAUsageSettingsChange={updateCPAUsageSettings} translation={translationPreferences} onTranslationChange={updateTranslationPreferences} onTranslationConfigSaved={translationConfigSaved} />
      ) : usageStatsOpen ? (
        <UsageStatsPanel settings={cpaUsageSettings} token={token} onSourceChange={(source) => updateCPAUsageSettings({ ...cpaUsageSettings, source })} onOpenSettings={openSettingsPanel} onClose={closeUsageStatsPanel} />
      ) : (
        <>
          <div
            className="workspace-resize-handle"
            role="separator"
            aria-label={themePreferences.theme === 'retro' ? ui('调整左右侧边栏宽度') : ui('调整右侧文件区宽度')}
            aria-orientation="vertical"
            aria-valuemin={themePreferences.theme === 'retro' ? retroSidePanelMinWidth : workspaceExplorerMinimumWidth()}
            aria-valuemax={themePreferences.theme === 'retro' ? retroSidePanelWidthLimit() : workspaceExplorerWidthLimit()}
            aria-valuenow={themePreferences.theme === 'retro' ? clampRetroSidePanelWidth(retroSidePanelWidth ?? defaultRetroSidePanelWidth()) : workspaceExplorerWidth}
            tabIndex={0}
            onPointerDown={startWorkspaceResize}
            onPointerMove={moveWorkspaceResize}
            onPointerUp={finishWorkspaceResize}
            onPointerCancel={finishWorkspaceResize}
            onLostPointerCapture={finishWorkspaceResize}
            onDoubleClick={() => themePreferences.theme === 'retro'
              ? setRetroSidePanelWidthValue(null, true)
              : setWorkspaceExplorerWidthValue(workspaceExplorerDefaultWidth, true)}
            onKeyDown={(event) => {
              const retro = themePreferences.theme === 'retro'
              const currentWidth = retro ? retroSidePanelWidth ?? defaultRetroSidePanelWidth() : workspaceExplorerWidthRef.current
              const minimumWidth = retro ? retroSidePanelMinWidth : workspaceExplorerMinimumWidth()
              const limits = retro ? retroSidePanelWidthLimit() : workspaceExplorerWidthLimit()
              const nextWidth = event.key === 'ArrowLeft'
                ? currentWidth + 24
                : event.key === 'ArrowRight'
                  ? currentWidth - 24
                  : event.key === 'Home'
                    ? minimumWidth
                    : event.key === 'End'
                      ? limits
                      : null
              if (nextWidth === null) return
              event.preventDefault()
              if (retro) setRetroSidePanelWidthValue(nextWidth, true)
              else setWorkspaceExplorerWidthValue(nextWidth, true)
            }}
          />
          <WorkspaceExplorer
            token={token}
            triggerRef={workspaceToggle}
            presentation={workspacePresentation}
            onPresentationChange={setWorkspacePresentation}
            collapsed={workspaceCollapsed}
            onCloseDesktop={collapseWorkspacePanel}
            eyebrow={groupId ? '群聊' : '当前窗口'}
            theme={themePreferences.theme}
            themePreferences={themePreferences}
            engine={workspaceEngine === 'external-agent' ? 'codex' : workspaceEngine}
            cwd={activeWorkspaceCwd}
            threadId={workspaceThreadId}
            conversationKey={groupId ? `group:${groupId}` : workspaceThreadId}
            canBindThreadWorkspace={!groupId && activeRemote.connection === 'connected' && !activeRemote.loadingHistory && !activeRemote.handedOff && Boolean(activeRemote.activeThread?.id)}
            bindDirectoryDisabledReason={(undefined)}
            onBindDirectory={bindWorkspaceDirectory}
            previewRequest={workspacePreviewRequest}
            previewContainerRef={paneGrid}
            onPreviewStateChange={handleWorkspacePreviewStateChange}
            draft={(activeWorkspaceDraft)}
            onInsertPath={insertWorkspacePath}
            onAddToTerminal={addWorkspacePathToTerminal}
            onRunInTerminal={runWorkspacePathInTerminal}
            onAddDocument={addWorkspaceDocument}
            mobileOpen={workspaceOpen}
            mobileDragging={workspaceDragging}
            onOpenMobile={openWorkspacePanel}
            onCloseMobile={closeMobileWorkspace}
            panelRef={workspacePanel}
          />
        </>
      )}
    </div>
    </WorkbenchProviders>
  )
}
