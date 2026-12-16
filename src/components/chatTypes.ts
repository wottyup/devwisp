import type { HistoryImageAnnotationDraft } from '../features/composer/annotation/HistoryImageAnnotation'
import type { PlanDraftBinding } from '../features/artifacts/PlanMessageContext'
import { type CSSProperties, type ReactNode, type RefObject } from 'react'
import { type DevWispController, type QueuedMessageSendMode, type QueuedTurnMessage } from '../hooks/useDevWisp'
import { type ComposerHeightStore } from '../lib/composerHeight'
import { type ClaudeCodePermissionMode, type CodexApprovalPolicy, type CodexDocumentAttachment, type CodexImageAttachment, type CodexMessage, type DeepSeekAgentPreset, type DeepSeekPermissionMode, type QueuedTranslationConfig } from '../lib/devwispClient'
import type { UsageConversation } from '../lib/localUsage'
import { type AppTheme, type ThemePreferences } from '../lib/themePreferences'
import { type TranslationPreferences } from '../lib/translationPreferences'
import { type FileChangeSummary } from './ChatStatusBar'
import { type RegisterQuestionHost } from './InlineQuestionHost'
import { type RemoteConnection } from './chatConnection'
import { type WebToolsPolicy } from '../lib/webToolsPolicy'

export type ChatEngine = 'codex' | 'claude-code' | 'deepseek-harness' | 'antigravity'

export type ChoiceReplyDelivery = 'sent' | 'queued' | 'unverified'

export interface ComposerPreferences {
  model?: string
  effort?: string
  deepseekAgentPreset?: DeepSeekAgentPreset
  deepseekTeamEnabled?: boolean
  deepseekPermissionMode?: DeepSeekPermissionMode
  approvalPolicy?: CodexApprovalPolicy
  claudeModel?: string
  claudeEffort?: string
  claudePermissionMode?: ClaudeCodePermissionMode
  webTools?: WebToolsPolicy
}

export type ThreadComposerPreferences = Record<string, ComposerPreferences>

export type TemporaryModelPreferences = Pick<ComposerPreferences, 'model' | 'effort' | 'claudeModel' | 'claudeEffort'>

export interface ComposerMenuOption {
  value: string
  label: string
  description?: string
}

export interface ModelReasoningOptions {
  options: ComposerMenuOption[]
  defaultEffort?: string
}

export interface ComposerSendInput {
  prompt: string
  originalText?: string
  translation?: QueuedTranslationConfig
  translationStatus?: 'pending' | 'failed'
  translationError?: string
  continuePaused?: boolean
  interruptedTurnId?: string
  sendDirectly?: boolean
  images: CodexImageAttachment[]
  documents?: CodexDocumentAttachment[]
  model?: string
  effort?: string
  deepseekAgentPreset?: DeepSeekAgentPreset
  deepseekTeamEnabled?: boolean
  deepseekPermissionMode?: DeepSeekPermissionMode
  approvalPolicy?: CodexApprovalPolicy
  claudeModel?: string
  claudeEffort?: string
  claudePermissionMode?: ClaudeCodePermissionMode
  webTools?: WebToolsPolicy
  /** Draft scope captured at submit; guards against delivering an old draft to a new target while async work runs. */
  submitScope?: string
  submitTarget?: string
  scheduledAt?: string
  onDeliveryStatus?: (status: 'sent' | 'queued' | 'unverified') => void
}

export type QueuedMessageEditPreferences = Pick<ComposerSendInput, 'model' | 'effort' | 'claudeModel' | 'claudeEffort'>

export type QueuedMessageEditInput = Pick<ComposerSendInput, 'prompt' | 'originalText' | 'translation' | 'translationStatus' | 'translationError' | 'images' | 'documents' | 'model' | 'effort' | 'claudeModel' | 'claudeEffort'>

export interface ComposerHandle {
  beginQueuedEdit(message: QueuedTurnMessage): Promise<void>
  focusInput(): void
  replaceDraft(value: string): void
  appendReplyDraft(value: string, images?: CodexImageAttachment[]): boolean
  appendDraft(value: string, focus?: boolean): void
  insertDraftAtCursor(value: string, focus?: boolean): void
  addDocumentAttachment(document: CodexDocumentAttachment, focus?: boolean, images?: CodexImageAttachment[]): boolean
  adoptUnassignedDraft(threadId: string, includeImages?: boolean): void
  closeOpenMenu(): boolean
  cancelQueuedEdit(): boolean
}

export interface MessageComposerProps {
  usageConversations?: UsageConversation[]
  activePane?: boolean
  showModelPreferences?: boolean
  composerFooterControls?: ReactNode
  composerQueueContent?: ReactNode
  composerStatus?: ReactNode
  composerVariant?: 'chat' | 'group'
  translationEnabled?: boolean
  allowScheduling?: boolean
  allowNewThread?: boolean
  showTokenUsage?: boolean
  allowImageAnnotation?: boolean
  submissionAllowed?: boolean
  editorPlaceholder?: string
  editorAriaLabel?: string
  sendButtonLabel?: string
  token: string
  threadId?: string
  translation: TranslationPreferences
  translationRevision: number
  portalTheme: AppTheme
  portalThemeStyle: CSSProperties
  draftScope: string
  onDraftChange: (draft: string) => void
  composerHeightStore: ComposerHeightStore
  connection: RemoteConnection
  isRunning: boolean
  isReplying: boolean
  canInterrupt: boolean
  fileChangeSummary: FileChangeSummary | null
  fileChangeSummaryKey: string | null
  onOpenChangedFile?: (path: string, diff?: string, cwd?: string) => void
  reserveFileChangeSummarySpace: boolean
  stableQueueHeight: boolean
  targetLabel?: string
  targetEngine?: ChatEngine
  onFocusTarget?: () => void
  composerEngine: ChatEngine
  showCodexPreferences: boolean
  isInterrupting: boolean
  writerConflict: boolean
  modelSupportsImages: boolean
  selectedModel: string
  selectedEffort: string
  selectedDeepseekAgentPreset: DeepSeekAgentPreset
  deepseekAgentPresetLocked: boolean
  deepseekAgentPresetsAvailable: boolean
  selectedDeepseekTeamEnabled: boolean
  deepseekTeamsAvailable: boolean
  onDeepseekTeamEnabledChange: (enabled: boolean) => void
  selectedDeepseekPermissionMode: DeepSeekPermissionMode
  selectedApprovalPolicy: CodexApprovalPolicy
  selectedClaudePermissionMode: ClaudeCodePermissionMode
  temporaryPreferences: boolean
  onTemporaryPreferencesChange: (enabled: boolean) => void
  modelOptions: ComposerMenuOption[]
  reasoningOptions: ComposerMenuOption[]
  reasoningOptionsByModel: Record<string, ModelReasoningOptions>
  authorizationOptions: ComposerMenuOption[]
  claudeModelOptions: ComposerMenuOption[]
  claudeEffortOptions: ComposerMenuOption[]
  claudePermissionModeOptions: ComposerMenuOption[]
  onModelChange: (model: string) => void
  onEffortChange: (effort: string) => void
  onDeepseekAgentPresetChange: (preset: DeepSeekAgentPreset) => void
  onDeepseekPermissionModeChange: (mode: DeepSeekPermissionMode) => void
  onApprovalPolicyChange: (approvalPolicy: CodexApprovalPolicy) => void
  onClaudePermissionModeChange: (mode: ClaudeCodePermissionMode) => void
  approvalPolicyUpdating?: boolean
  onUploadPdf: (file: File, requestId?: string, previousInstance?: string, recordInstance?: (instance: string) => Promise<boolean>) => Promise<{ attachment_id: string; name: string; size: number }>
  onSend: (input: ComposerSendInput) => Promise<boolean>
  queuedMessages: QueuedTurnMessage[]
  onSendQueuedNow: (messageId: string, mode: QueuedMessageSendMode) => Promise<boolean>
  onRetryQueuedTranslation: (messageId: string) => Promise<boolean>
  onBeginQueuedEdit: (messageId: string) => boolean | Promise<boolean>
  onUpdateQueuedMessage: (messageId: string, input: QueuedMessageEditInput) => boolean | Promise<boolean>
  onEndQueuedEdit: (messageId: string) => void | boolean | Promise<boolean>
  onRemoveQueued: (messageId: string) => void | boolean | Promise<boolean>
  onMoveQueued: (messageId: string, adjacentMessageId: string, direction: 'up' | 'down') => Promise<boolean>
  onInterrupt: () => void
  onContinue: () => void
  canContinue: boolean
  continuationPending: boolean
  continuationLabel?: string
  continuationHint?: string
  webTools: WebToolsPolicy
  onWebToolsChange: (policy: WebToolsPolicy) => void
  submissionTarget?: string
  /** Shared-tool policy the server accepted for the current conversation's last turn. */
  acceptedWebTools?: WebToolsPolicy | 'unknown'
  acceptedWebToolsContext?: 'current' | 'interrupted' | 'last'
  onRefresh: () => void
  onCreateThread: (engine?: ChatEngine) => void | Promise<unknown>
  createThreadUnavailable?: Partial<Record<ChatEngine, string>>
  createThreadDisabled: boolean
  createThreadTitle: string
}

export interface WorkspaceExplorerProps {
  token: string
  eyebrow?: string
  theme: AppTheme
  themePreferences: ThemePreferences
  engine: ChatEngine
  cwd?: string
  threadId?: string
  conversationKey?: string
  canBindThreadWorkspace: boolean
  bindDirectoryDisabledReason?: string
  onBindDirectory: (cwd: string) => Promise<boolean>
  previewRequest: WorkspacePreviewRequest | null
  previewContainerRef: RefObject<HTMLDivElement | null>
  triggerRef?: RefObject<HTMLButtonElement | null>
  onPreviewStateChange: (open: boolean, closePreview?: () => void) => void
  draft: string
  onInsertPath: (path: string, focus?: boolean) => void
  onAddToTerminal: (path: string) => void
  onRunInTerminal: (path: string) => void
  onAddDocument: (document: CodexDocumentAttachment, focus?: boolean) => void
  mobileOpen: boolean
  mobileDragging: boolean
  onOpenMobile: () => void
  onCloseMobile: () => void
  panelRef: RefObject<HTMLElement | null>
  presentation: 'sidebar' | 'floating'
  onPresentationChange: (value: 'sidebar' | 'floating') => void
  collapsed: boolean
  onCloseDesktop: () => void
}

export interface WorkspacePreviewRequest {
  line?: number
  column?: number
  revision?: string
  id: number
  cwd?: string
  contextCwd?: string
  path: string
  diff?: string
  kind?: 'text' | 'image'
  viewedByCodexThreadId?: string
}

export interface WorkspaceTerminalRequest {
  id: number
  paneIndex: number
  path: string
  action: 'directory' | 'run'
}

export interface RemoteChatPaneProps {
  annotationDraft?: HistoryImageAnnotationDraft
  planDraft?: PlanDraftBinding
  paneIndex: number
  token: string
  translation: TranslationPreferences
  translationRevision: number
  remote: DevWispController
  registerQuestionHost: RegisterQuestionHost
  active: boolean
  showActiveFrame: boolean
  showPaneClose: boolean
  workspacePanelToggle?: ReactNode
  onActivate: () => void
  onClose: () => void
  onCreateThread: () => void
  claudeCodeAvailable: boolean | null
  claudeModelOptions: ComposerMenuOption[]
  onSwitchEngine: (engine: 'codex' | 'claude-code' | 'deepseek-harness' | 'antigravity') => Promise<unknown>
  onOpenSidebar: () => void
  onOpenWorkspace: () => void
  onOpenWorkspaceFile: (path: string, cwd?: string, diff?: string) => void
  onOpenWorkspaceImage: (path: string, cwd?: string, viewedByCodexThreadId?: string) => void
  directoryRequest: WorkspaceTerminalRequest | null
  onDirectoryRequestHandled: (id: number) => void
  composerHandle: RefObject<ComposerHandle | null>
  copyFeedback: { id: string; label: string } | null
  onCopy: (message: CodexMessage, displayedText?: string) => void | Promise<void>
}
