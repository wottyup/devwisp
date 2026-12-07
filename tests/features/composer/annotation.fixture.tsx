// A1 integration fixture: real MessageComposer/editor/storage; send and engine APIs are simulated.
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MessageComposer } from '../../../src/components/MessageComposer'
import { ImageAnnotationEditor } from '../../../src/features/composer/annotation/ImageAnnotationEditor'
import { createComposerHeightStore } from '../../../src/lib/composerHeight'
import * as drafts from '../../../src/lib/composerImageDrafts'
import { defaultTranslationPreferences } from '../../../src/lib/translationPreferences'
import { setUiLanguage } from '../../../src/lib/uiLanguage'
import '../../../src/styles.css'
setUiLanguage('zh-CN')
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

function seedImage(width = 800, height = 600) {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height
  const context = canvas.getContext('2d')!
  context.fillStyle = '#f3f0e8'; context.fillRect(0, 0, width, height)
  context.fillStyle = '#5c635c'; context.fillRect(0, 0, 10, 10)
  return { name: 'original.png', mediaType: 'image/png', data: canvas.toDataURL('image/png').split(',')[1] }
}
const original = seedImage()
const longImage = seedImage(400, 6000)
const captures: unknown[] = []
const sends: unknown[] = []
Object.assign(window, { original, longImage, captures, sends, setUiLanguage, ...drafts })
if (!localStorage.getItem('a1-fixture-seeded')) {
  await drafts.saveComposerImageDraft('a1:alpha', [original])
  await drafts.saveComposerImageDraft('a1:beta', [{ ...original, name: 'beta.png' }])
  localStorage.setItem('a1-fixture-seeded', 'true')
}
function Fixture() {
  const [scope, setScope] = useState('a1:alpha')
  const [theme, setTheme] = useState('light')
  const [direct, setDirect] = useState<any>(null)
  const [queue, setQueue] = useState<any[]>([])
  const [visible, setVisible] = useState(true)
  const composer = useRef<any>(null)
  Object.assign(window, { switchScope: setScope, setTheme,
    openDirect: (src: string, save = async (file: File) => { captures.push({ name: file.name, type: file.type, data: Array.from(new Uint8Array(await file.arrayBuffer())) }) }) => setDirect({ src, name: 'controlled.png', save }),
    queueImage: () => setQueue([{ id: 'q1', text: '排队图片', images: [original], documents: [], deliveryState: 'pending' }]),
    setComposerVisible: setVisible, cancelQueueEdit: () => composer.current?.cancelQueuedEdit(),
  })
  return <main className={`remote-shell remote-shell--theme-${theme}`} style={{ display: 'block', padding: 20 }}>
    <p>A1 fixture · 模拟发送接口 · {scope}</p>
    {visible ? <MessageComposer {...base} ref={composer} draftScope={scope} submissionTarget={scope} portalTheme={theme} queuedMessages={queue}
      onSend={async (input) => { sends.push(input); return true }}
      onUpdateQueuedMessage={async (id, input) => { captures.push({ id, input }); return true }} /> : null}
    {direct ? <ImageAnnotationEditor target={direct} theme={theme} onClose={() => setDirect(null)} /> : null}
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
Object.assign(window, { ready: true })
