// @ts-nocheck
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { CollaborationPage } from './src/components/CollaborationPage'
import { CollaborationComposer } from './src/components/CollaborationComposer'
import { MessageComposer } from './src/components/DevWispPage'
import { createComposerHeightStore } from './src/lib/composerHeight'
import { defaultTranslationPreferences } from './src/lib/translationPreferences'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'
import './src/components/collaboration.css'

setUiLanguage('zh-CN'); window.setLanguage = setUiLanguage
document.documentElement.style.setProperty('--app-viewport-height', '100dvh')
const noop = () => {}, height = createComposerHeightStore()
const base = {
  token: 'qa', translation: defaultTranslationPreferences, translationRevision: 0, portalTheme: 'warm', portalThemeStyle: {},
  draftScope: 'qa', onDraftChange: noop, composerHeightStore: height, connection: 'connected',
  isRunning: false, isReplying: false, canInterrupt: true, isInterrupting: false, fileChangeSummary: null, fileChangeSummaryKey: null,
  reserveFileChangeSummarySpace: false, stableQueueHeight: false, composerEngine: 'codex', showCodexPreferences: true,
  writerConflict: false, modelSupportsImages: true, selectedModel: 'qa-model', selectedEffort: 'high',
  selectedDeepseekAgentPreset: 'standard', deepseekAgentPresetLocked: false, deepseekAgentPresetsAvailable: true,
  selectedDeepseekPermissionMode: 'workspace-write', selectedApprovalPolicy: 'on-request', selectedClaudePermissionMode: 'default',
  temporaryPreferences: false, onTemporaryPreferencesChange: noop, modelOptions: [{ value: 'qa-model', label: 'QA Model' }],
  reasoningOptions: [{ value: 'high', label: 'high' }], reasoningOptionsByModel: { 'qa-model': { options: [{ value: 'high', label: 'high' }] } },
  authorizationOptions: [{ value: 'on-request', label: '按需审批' }], claudeModelOptions: [], claudeEffortOptions: [], claudePermissionModeOptions: [],
  onModelChange: noop, onEffortChange: noop, onDeepseekAgentPresetChange: noop, onDeepseekPermissionModeChange: noop,
  onApprovalPolicyChange: noop, onClaudePermissionModeChange: noop, onUploadPdf: async () => ({}), onSend: async () => true,
  queuedMessages: [], onSendQueuedNow: async () => true, onRetryQueuedTranslation: async () => true,
  onBeginQueuedEdit: async () => true, onUpdateQueuedMessage: async () => true, onEndQueuedEdit: async () => true,
  onRemoveQueued: async () => true, onMoveQueued: async () => true, onInterrupt: noop, onContinue: noop,
  canContinue: false, continuationPending: false, onRefresh: noop, onCreateThread: noop, createThreadDisabled: false, createThreadTitle: '新对话',
}
const catalogs = { codex: [{ model: 'qa-model', displayName: 'QA Model', isDefault: true }], 'claude-code': [], 'deepseek-harness': [] }
function Fixture() {
  const [host, setHost] = useState(null), [active, setActive] = useState('alpha')
  window.setActiveGroup = setActive
  return <div className="app-root"><div className="remote-shell remote-shell--theme-warm"><section className="remote-workspace remote-workspace--mixed">
    <div className="remote-pane-grid"><div className="remote-pane-slot"><CollaborationPage token="qa" visible selectedId={active} activePane creating={false}
      onCreate={noop} onRefresh={async () => {}} onSelect={noop} onOpenChat={noop} onUnauthorized={noop}
      onOpenSidebar={noop} onOpenWorkspace={noop} onOpenTerminal={noop} onDraftCwdChange={noop}
      renderComposer={(task, ref, refresh, onErrorChange) => {
        window.refreshGroup = refresh
        return host && createPortal(<CollaborationComposer key={task.id} task={task} token="qa" visible activePane
          composerRef={ref} base={base} catalogs={catalogs} permissions={base.authorizationOptions}
          onRefresh={refresh} onCreate={noop} onUnauthorized={noop} onErrorChange={onErrorChange}
          render={(props, handle) => <MessageComposer {...base} {...props} ref={handle} />} />, host)
      }} /></div></div>
    <div className="shared-chat-composer-host"><div className="shared-chat-composer"><div ref={setHost} className="shared-chat-composer-content" /></div></div>
  </section></div></div>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
