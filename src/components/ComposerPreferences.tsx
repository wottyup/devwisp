import type { ReactNode } from 'react'
import type { AppTheme } from '../lib/themePreferences'
import { type CSSProperties } from 'react'
import { type ClaudeCodePermissionMode, type CodexApprovalPolicy, type DeepSeekAgentPreset, type DeepSeekPermissionMode } from '../lib/devwispClient'
import { ui } from '../lib/uiLanguage'
import type { ChatEngine, ComposerMenuOption } from './chatTypes'
import { ComposerMenu } from './ComposerMenu'

export interface ComposerPreferencesProps {
  agentOptions: ({ value: string; label: string; description: string; } | { value: string; label: string; description?: undefined; })[]
  approvalPolicyUpdating: boolean
  authorizationOptions: ComposerMenuOption[]
  canCompose: boolean
  canConfigure: boolean
  changeOpenMenu: (next: "model" | "effort" | "approval" | "agent" | "members" | null) => void
  claudeModelOptions: ComposerMenuOption[]
  claudePermissionModeOptions: ComposerMenuOption[]
  composerEngine: ChatEngine
  composerReasoningOptions: ComposerMenuOption[]
  composerSelectedEffort: string
  composerSelectedModel: string
  deepseekAgentPresetLocked: boolean
  deepseekAgentPresetsAvailable: boolean
  editingQueuedMessageId: string | null
  mobileLayout: boolean
  mobileSettingsExpanded: boolean
  mobileSettingsOwner: string
  modelOptions: ComposerMenuOption[]
  onApprovalPolicyChange: (approvalPolicy: CodexApprovalPolicy) => void
  onClaudePermissionModeChange: (mode: ClaudeCodePermissionMode) => void
  onDeepseekPermissionModeChange: (mode: DeepSeekPermissionMode) => void
  openMenu: "model" | "effort" | "approval" | "agent" | "members" | null
  portalTheme: AppTheme
  portalThemeStyle: CSSProperties
  selectComposerAgent: (preset: DeepSeekAgentPreset) => void
  selectComposerEffort: (effort: string) => void
  selectComposerModel: (model: string) => void
  selectedApprovalPolicy: CodexApprovalPolicy
  selectedClaudePermissionMode: ClaudeCodePermissionMode
  selectedDeepseekAgentPreset: DeepSeekAgentPreset
  selectedDeepseekPermissionMode: DeepSeekPermissionMode
  showCodexPreferences: boolean
  temporaryPreferences: boolean
  temporaryPreferencesToggle: ReactNode
}

export function ComposerPreferences({
  agentOptions,
  approvalPolicyUpdating,
  authorizationOptions,
  canCompose,
  canConfigure,
  changeOpenMenu,
  claudeModelOptions,
  claudePermissionModeOptions,
  composerEngine,
  composerReasoningOptions,
  composerSelectedEffort,
  composerSelectedModel,
  deepseekAgentPresetLocked,
  deepseekAgentPresetsAvailable,
  editingQueuedMessageId,
  mobileLayout,
  mobileSettingsExpanded,
  mobileSettingsOwner,
  modelOptions,
  onApprovalPolicyChange,
  onClaudePermissionModeChange,
  onDeepseekPermissionModeChange,
  openMenu,
  portalTheme,
  portalThemeStyle,
  selectComposerAgent,
  selectComposerEffort,
  selectComposerModel,
  selectedApprovalPolicy,
  selectedClaudePermissionMode,
  selectedDeepseekAgentPreset,
  selectedDeepseekPermissionMode,
  showCodexPreferences,
  temporaryPreferences,
  temporaryPreferencesToggle,
}: ComposerPreferencesProps) {
  return (
    showCodexPreferences ? <>
      {composerEngine === 'deepseek-harness' ? <ComposerMenu label="Agent" value={selectedDeepseekAgentPreset}
        options={agentOptions} emptyLabel="Standard" valuePrefix="Agent · " locked={deepseekAgentPresetLocked}
        hint={ui(!deepseekAgentPresetsAvailable ? '后端更新后可选择 Agent 模式' : deepseekAgentPresetLocked ? '此对话的 Agent 模式已锁定，请新建对话后切换。' : '首次发送后锁定 Agent 模式')}
        disabled={!canConfigure || !deepseekAgentPresetsAvailable || deepseekAgentPresetLocked || Boolean(editingQueuedMessageId)}
        open={openMenu === 'agent'} onOpenChange={(open) => changeOpenMenu(open ? 'agent' : null)}
        onChange={(value) => selectComposerAgent(value as DeepSeekAgentPreset)} compact compactTypography
        mobileSettingsOwner={mobileLayout && mobileSettingsExpanded ? mobileSettingsOwner : undefined}
        portalTheme={portalTheme} portalThemeStyle={portalThemeStyle} /> : null}
      <ComposerMenu label={ui("模型")} value={composerSelectedModel} options={modelOptions} emptyLabel={ui("读取模型…")} disabled={!canConfigure || modelOptions.length === 0} open={openMenu === 'model'} onOpenChange={(open) => changeOpenMenu(open ? 'model' : null)} onChange={selectComposerModel} footer={editingQueuedMessageId ? undefined : temporaryPreferencesToggle} temporary={temporaryPreferences && !editingQueuedMessageId} compact mobileSettingsOwner={mobileLayout && mobileSettingsExpanded ? mobileSettingsOwner : undefined} portalTheme={portalTheme} portalThemeStyle={portalThemeStyle} />
      <ComposerMenu label={ui("思考")} value={composerSelectedEffort} options={composerReasoningOptions} emptyLabel="default" disabled={!canConfigure || composerReasoningOptions.length === 0} open={openMenu === 'effort'} onOpenChange={(open) => changeOpenMenu(open ? 'effort' : null)} onChange={selectComposerEffort} footer={editingQueuedMessageId ? undefined : temporaryPreferencesToggle} temporary={temporaryPreferences && !editingQueuedMessageId} compact mobileSettingsOwner={mobileLayout && mobileSettingsExpanded ? mobileSettingsOwner : undefined} portalTheme={portalTheme} portalThemeStyle={portalThemeStyle} />
      <ComposerMenu label={approvalPolicyUpdating ? ui('授权更新中') : ui('授权')} value={composerEngine === 'deepseek-harness' ? selectedDeepseekPermissionMode : selectedApprovalPolicy} options={authorizationOptions} emptyLabel={ui("请求批准")} disabled={!canCompose || Boolean(editingQueuedMessageId) || approvalPolicyUpdating} open={openMenu === 'approval'} onOpenChange={(open) => changeOpenMenu(open ? 'approval' : null)} onChange={(value) => composerEngine === 'deepseek-harness' ? onDeepseekPermissionModeChange(value as DeepSeekPermissionMode) : onApprovalPolicyChange(value as CodexApprovalPolicy)} mobileSettingsOwner={mobileLayout && mobileSettingsExpanded ? mobileSettingsOwner : undefined} portalTheme={portalTheme} portalThemeStyle={portalThemeStyle} />
    </> : <>
      <ComposerMenu label={ui("Claude 模型")} value={composerSelectedModel} options={claudeModelOptions} emptyLabel={ui("本机默认模型")} disabled={!canConfigure} open={openMenu === 'model'} onOpenChange={(open) => changeOpenMenu(open ? 'model' : null)} onChange={selectComposerModel} footer={editingQueuedMessageId ? undefined : temporaryPreferencesToggle} temporary={temporaryPreferences && !editingQueuedMessageId} compact mobileSettingsOwner={mobileLayout && mobileSettingsExpanded ? mobileSettingsOwner : undefined} portalTheme={portalTheme} portalThemeStyle={portalThemeStyle} />
      <ComposerMenu label={ui("思考等级")} value={composerSelectedEffort} options={composerReasoningOptions} emptyLabel="default" disabled={!canConfigure || composerReasoningOptions.length === 0} open={openMenu === 'effort'} onOpenChange={(open) => changeOpenMenu(open ? 'effort' : null)} onChange={selectComposerEffort} footer={editingQueuedMessageId ? undefined : temporaryPreferencesToggle} temporary={temporaryPreferences && !editingQueuedMessageId} compact mobileSettingsOwner={mobileLayout && mobileSettingsExpanded ? mobileSettingsOwner : undefined} portalTheme={portalTheme} portalThemeStyle={portalThemeStyle} />
      <ComposerMenu label={ui("权限模式")} value={selectedClaudePermissionMode} options={claudePermissionModeOptions} emptyLabel={ui("本机默认权限")} disabled={!canConfigure || Boolean(editingQueuedMessageId)} open={openMenu === 'approval'} onOpenChange={(open) => changeOpenMenu(open ? 'approval' : null)} onChange={(mode) => onClaudePermissionModeChange(mode as ClaudeCodePermissionMode)} mobileSettingsOwner={mobileLayout && mobileSettingsExpanded ? mobileSettingsOwner : undefined} portalTheme={portalTheme} portalThemeStyle={portalThemeStyle} />
    </>
  )
}
