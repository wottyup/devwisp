// @ts-nocheck
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MessageComposer } from './src/components/MessageComposer'
import { createComposerHeightStore } from './src/lib/composerHeight'
import { defaultTranslationPreferences } from './src/lib/translationPreferences'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'

setUiLanguage('zh-CN'); window.setLanguage = setUiLanguage
document.documentElement.style.setProperty('--app-viewport-height', '100dvh')
const noop = () => {}, height = createComposerHeightStore()
function App() {
  const [engine, setEngine] = useState('claude-code')
  const [preset, setPreset] = useState('standard')
  const [webTools, setWebTools] = useState({ search: false, fetch: false })
  window.qaSetEngine = setEngine
  window.qaSetPreset = setPreset
  window.qaGetWebTools = () => webTools
  const base = {
    token: 'qa', translation: defaultTranslationPreferences, translationRevision: 0, portalTheme: 'warm', portalThemeStyle: {},
    draftScope: 'qa', onDraftChange: noop, composerHeightStore: height, connection: 'connected',
    isRunning: false, isReplying: false, canInterrupt: true, isInterrupting: false, fileChangeSummary: null, fileChangeSummaryKey: null,
    reserveFileChangeSummarySpace: false, stableQueueHeight: false, composerEngine: engine, showCodexPreferences: true,
    writerConflict: false, modelSupportsImages: true, selectedModel: 'qa-model', selectedEffort: 'high',
    selectedDeepseekAgentPreset: preset, deepseekAgentPresetLocked: false, deepseekAgentPresetsAvailable: true,
    selectedDeepseekPermissionMode: 'workspace-write', selectedApprovalPolicy: 'on-request', selectedClaudePermissionMode: 'default',
    temporaryPreferences: false, onTemporaryPreferencesChange: noop, webTools, onWebToolsChange: setWebTools,
    modelOptions: [{ value: 'qa-model', label: 'QA Model' }],
    reasoningOptions: [{ value: 'high', label: 'high' }], reasoningOptionsByModel: { 'qa-model': { options: [{ value: 'high', label: 'high' }] } },
    authorizationOptions: [{ value: 'on-request', label: '按需审批' }], claudeModelOptions: [], claudeEffortOptions: [], claudePermissionModeOptions: [],
    onModelChange: noop, onEffortChange: noop, onDeepseekAgentPresetChange: noop, onDeepseekPermissionModeChange: noop,
    onApprovalPolicyChange: noop, onClaudePermissionModeChange: noop, onUploadPdf: async () => ({}),
    onSend: async (input) => { window.sentInputs ??= []; window.sentInputs.push(input); return true },
    queuedMessages: [], onSendQueuedNow: async () => true, onRetryQueuedTranslation: async () => true,
    onBeginQueuedEdit: async () => true, onUpdateQueuedMessage: async () => true, onEndQueuedEdit: async () => true,
    onRemoveQueued: async () => true, onMoveQueued: async () => true, onInterrupt: noop, onContinue: noop,
    canContinue: false, continuationPending: false, onRefresh: noop, onCreateThread: noop, createThreadDisabled: false, createThreadTitle: '新对话',
  }
  window.qaSentInputs = () => window.sentInputs ?? []
  return <div className="app-root"><div className="remote-shell remote-shell--theme-warm"><div className="shared-chat-composer-content">
    <MessageComposer {...base} />
  </div></div></div>
}
createRoot(document.getElementById('root')!).render(<App />)
