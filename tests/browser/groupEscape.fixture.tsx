// @ts-nocheck
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MessageComposer } from './src/components/DevWispPage'
import { CollaborationComposer } from './src/components/CollaborationComposer'
import { createComposerHeightStore } from './src/lib/composerHeight'
import { defaultTranslationPreferences } from './src/lib/translationPreferences'
import { devwispClient } from './src/lib/devwispClient'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'
import './src/components/collaboration.css'

setUiLanguage('zh-CN')
const noop = () => {}, height = createComposerHeightStore()
const base = {
  token: 'qa', translation: defaultTranslationPreferences, translationRevision: 0,
  portalTheme: 'warm', portalThemeStyle: {}, draftScope: 'qa', onDraftChange: noop, composerHeightStore: height,
  connection: 'connected', isRunning: false, isReplying: false, canInterrupt: true, isInterrupting: false,
  fileChangeSummary: null, fileChangeSummaryKey: null, reserveFileChangeSummarySpace: false, stableQueueHeight: false,
  composerEngine: 'codex', showCodexPreferences: true, writerConflict: false, modelSupportsImages: true,
  selectedModel: 'qa-model', selectedEffort: 'high', selectedDeepseekAgentPreset: 'standard',
  deepseekAgentPresetLocked: false, deepseekAgentPresetsAvailable: true,
  selectedDeepseekPermissionMode: 'workspace-write', selectedApprovalPolicy: 'on-request', selectedClaudePermissionMode: 'default',
  temporaryPreferences: false, onTemporaryPreferencesChange: noop,
  modelOptions: [{ value: 'qa-model', label: 'QA Model' }], reasoningOptions: [{ value: 'high', label: 'high' }],
  reasoningOptionsByModel: { 'qa-model': { options: [{ value: 'high', label: 'high' }] } },
  authorizationOptions: [{ value: 'on-request', label: '按需审批' }],
  claudeModelOptions: [], claudeEffortOptions: [], claudePermissionModeOptions: [],
  onModelChange: noop, onEffortChange: noop, onDeepseekAgentPresetChange: noop, onDeepseekPermissionModeChange: noop,
  onApprovalPolicyChange: noop, onClaudePermissionModeChange: noop, onUploadPdf: async () => ({}), onSend: async () => true,
  queuedMessages: [], onSendQueuedNow: async () => true, onRetryQueuedTranslation: async () => true,
  onBeginQueuedEdit: async () => true, onUpdateQueuedMessage: async () => true, onEndQueuedEdit: async () => true,
  onRemoveQueued: async () => true, onMoveQueued: async () => true, onInterrupt: noop, onContinue: noop,
  canContinue: false, continuationPending: false, onRefresh: noop, onCreateThread: noop,
  createThreadDisabled: false, createThreadTitle: '新对话',
}
const catalogs = { codex: [{ model: 'qa-model', displayName: 'QA Model', isDefault: true,
  defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }], 'claude-code': [], 'deepseek-harness': [] }
const task = (id) => ({ id, kind: 'group', title: id, status: 'running', cwd: '/qa',
  members: { a: { engine: 'codex', name: '甲', threadId: 'native-' + id } }, activeMemberThreads: {} })

function Group({ id, current, visible, active, onRefresh }) {
  const handle = useRef(null)
  window.handles[id] = handle
  return <section className="qa-group" data-group={id} hidden={!active}>
    <div className="qa-history" tabIndex={0}>群消息记录</div>
    <CollaborationComposer task={current} token="qa" visible={visible} activePane={active}
      composerRef={handle} base={base} catalogs={catalogs} permissions={base.authorizationOptions}
      onRefresh={onRefresh} onCreate={noop} onUnauthorized={noop}
      render={(props, ref) => <MessageComposer {...base} {...props} ref={ref} />} />
  </section>
}
window.handles = {}
function Fixture() {
  const [active, setActive] = useState('alpha'), [visible, setVisible] = useState(true)
  const [tasks, setTasks] = useState({ alpha: task('alpha'), beta: task('beta') })
  window.configure = (values) => {
    if (values.active !== undefined) setActive(values.active)
    if (values.visible !== undefined) setVisible(values.visible)
    if (values.status !== undefined || values.membersActive !== undefined) setTasks((previous) => Object.fromEntries(
      Object.entries(previous).map(([id, current]) => [id, { ...current,
        status: values.status ?? current.status,
        activeMemberThreads: values.membersActive ? { a: 'native-' + id } : {},
      }])))
  }
  return <div className="remote-shell remote-shell--theme-warm" style={{ display: 'flex', flexDirection: 'column', padding: 16 }}>
    {['alpha', 'beta'].map((id) => <Group key={id} id={id} current={tasks[id]} active={active === id} visible={visible}
      onRefresh={async () => { const next = await devwispClient.collaborationTask('qa', id); setTasks((previous) => ({ ...previous, [id]: next })) }} />)}
  </div>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
