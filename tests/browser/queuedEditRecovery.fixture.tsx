// @ts-nocheck
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MessageComposer } from './src/components/DevWispPage'
import { CollaborationComposer } from './src/components/CollaborationComposer'
import { useDevWisp } from './src/hooks/useDevWisp'
import { createComposerHeightStore } from './src/lib/composerHeight'
import { defaultTranslationPreferences } from './src/lib/translationPreferences'
import { devwispClient } from './src/lib/devwispClient'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'
import './src/components/collaboration.css'
setUiLanguage('zh-CN')
const noop = () => {},
  height = createComposerHeightStore()
const seed = (id = 'q1') => ({
  id,
  text: '原排队消息',
  requestText: '原排队消息',
  images: [],
  documents: [],
  createdAt: '2026-11-20T12:00:00Z',
  deliveryState: 'pending',
  model: 'qa-model',
  effort: 'high',
})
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
  queuedMessages: [seed()],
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
const catalogs = {
  codex: [
    {
      model: 'qa-model',
      displayName: 'QA Model',
      isDefault: true,
      defaultReasoningEffort: 'high',
      supportedReasoningEfforts: [{ reasoningEffort: 'high' }],
    },
  ],
  'claude-code': [],
  'deepseek-harness': [],
}
const task = {
  id: 'alpha',
  kind: 'group',
  title: '测试群',
  status: 'paused',
  cwd: '/qa',
  members: { a: { engine: 'codex', name: '甲', threadId: 'native-alpha' } },
  activeMemberThreads: {},
}
function Single() {
  const [controller, setController] = useState(0),
    a = useDevWisp('qa', noop, {
      enabled: false,
      loadThreads: false,
      loadModels: false,
      initialThreadId: 'single',
      persistActiveThread: false,
    }),
    b = useDevWisp('qa', noop, {
      enabled: false,
      loadThreads: false,
      loadModels: false,
      initialThreadId: 'single',
      persistActiveThread: false,
    })
  const remote = controller ? b : a,
    ref = useRef(null)
  window.swapController = () => setController((c) => 1 - c)
  window.handle = ref
  window.nativeControllers = [a, b]
  return (
    <MessageComposer
      {...base}
      threadId="single"
      draftScope="thread:single"
      ref={ref}
      queuedMessages={remote.queuedMessages.length ? remote.queuedMessages : [seed()]}
      onBeginQueuedEdit={remote.beginEditQueuedMessage}
      onUpdateQueuedMessage={remote.updateQueuedMessage}
      onEndQueuedEdit={remote.endEditQueuedMessage}
    />
  )
}
function Group() {
  const ref = useRef(null)
  window.handle = ref
  return (
    <CollaborationComposer
      task={task}
      token="qa"
      visible
      composerRef={ref}
      base={base}
      catalogs={catalogs}
      permissions={base.authorizationOptions}
      onRefresh={async () => {
        if (window.slowRefresh) await new Promise(() => {})
      }}
      onCreate={noop}
      onUnauthorized={noop}
      render={(props, ref) => {
        window.groupProps = props
        return <MessageComposer {...base} {...props} ref={ref} />
      }}
    />
  )
}
function App() {
  const [mode, setMode] = useState(new URLSearchParams(location.search).get('mode') || 'group')
  window.setMode = setMode
  return (
    <div
      className="remote-shell remote-shell--theme-warm"
      style={{ display: 'flex', flexDirection: 'column' }}
    >
      <div
        className="remote-workspace"
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          width: '100%',
          height: '100%',
          padding: 16,
        }}
      >
        <div className="shared-chat-composer-content">{mode === 'group' ? <Group /> : <Single />}</div>
      </div>
    </div>
  )
}
window.client = devwispClient
createRoot(document.getElementById('root')).render(<App />)
