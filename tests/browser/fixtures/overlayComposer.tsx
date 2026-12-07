import type { CSSProperties } from 'react'
import { MessageComposer } from '../../../src/components/MessageComposer'
import { createComposerHeightStore } from '../../../src/lib/composerHeight'
import { defaultTranslationPreferences } from '../../../src/lib/translationPreferences'
const noop = () => {}, height = createComposerHeightStore()
const base = {
  token: 'qa',
  translation: defaultTranslationPreferences,
  translationRevision: 0,
  portalTheme: 'warm',
  portalThemeStyle: {},
  draftScope: 'qa',
  onDraftChange: noop,
  composerHeightStore: height,
  connection: 'connected',
  isRunning: false,
  isReplying: false,
  canInterrupt: true,
  fileChangeSummary: null,
  fileChangeSummaryKey: null,
  reserveFileChangeSummarySpace: false,
  stableQueueHeight: false,
  composerEngine: 'codex',
  showCodexPreferences: true,
  isInterrupting: false,
  writerConflict: false,
  modelSupportsImages: true,
  webTools: { search: false, fetch: false },
  onWebToolsChange: noop,
  selectedModel: 'qa-model',
  selectedEffort: 'high',
  selectedDeepseekAgentPreset: 'standard',
  deepseekAgentPresetLocked: false,
  deepseekAgentPresetsAvailable: true,
  selectedDeepseekPermissionMode: 'workspace-write',
  selectedApprovalPolicy: 'on-request',
  selectedClaudePermissionMode: 'default',
  temporaryPreferences: false,
  onTemporaryPreferencesChange: noop,
  modelOptions: [{ value: 'qa-model', label: 'QA Model' }],
  reasoningOptions: [{ value: 'high', label: 'high' }],
  reasoningOptionsByModel: { 'qa-model': { options: [{ value: 'high', label: 'high' }] } },
  authorizationOptions: [{ value: 'on-request', label: '按需审批' }],
  claudeModelOptions: [],
  claudeEffortOptions: [],
  claudePermissionModeOptions: [],
  onModelChange: noop,
  onEffortChange: noop,
  onDeepseekAgentPresetChange: noop,
  onDeepseekPermissionModeChange: noop,
  onApprovalPolicyChange: noop,
  onClaudePermissionModeChange: noop,
  onUploadPdf: async () => ({}),
  onSend: async () => true,
  queuedMessages: [],
  onSendQueuedNow: async () => true,
  onRetryQueuedTranslation: async () => true,
  onBeginQueuedEdit: async () => true,
  onUpdateQueuedMessage: async () => true,
  onEndQueuedEdit: async () => true,
  onRemoveQueued: async () => true,
  onMoveQueued: async () => true,
  onInterrupt: noop,
  onContinue: noop,
  canContinue: false,
  continuationPending: false,
  onRefresh: noop,
  onCreateThread: noop,
  createThreadDisabled: false,
  createThreadTitle: '新对话',
}

export function OverlayComposer({ theme, themeStyle }: { theme: string; themeStyle: CSSProperties }) {
  return <div style={{ position: 'fixed', left: 16, right: 16, bottom: 16, maxWidth: 900, marginInline: 'auto' }}>
    <MessageComposer {...base} portalTheme={theme} portalThemeStyle={themeStyle} mobileLayout={window.innerWidth <= 700} draftScope="placement-composer"
      fileChangeSummaryKey="placement-files" fileChangeSummary={{ additions: 3, deletions: 2, files: [{ path: 'src/example.ts', kind: 'update', additions: 3, deletions: 2, diff: '@@ -1 +1 @@\n-before\n+after' }] }}
      onOpenChangedFile={path => { document.body.dataset.placementOpenedFile = path }} />
  </div>
}
