import { createRef, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ComposerAttachments } from '../../src/components/ComposerAttachments'
import { ComposerQueue } from '../../src/components/ComposerQueue'
import { ImagePreviewButton } from '../../src/components/ImagePreviewButton'
import { MessageBubble } from '../../src/components/MessageBubble'
import { defaultTranslationPreferences } from '../../src/lib/translationPreferences'
import { setUiLanguage } from '../../src/lib/uiLanguage'
import '../../src/styles.css'

const attachments = ['#ef4444', '#22c55e', '#3b82f6'].map((color, index) => ({
  name: index < 2 ? 'same-name.svg' : 'a-very-long-filename-for-the-third-image.svg', mediaType: 'image/svg+xml',
  data: btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="${index === 0 ? 20 : 900}" height="${index === 0 ? 20 : 600}"><rect width="100%" height="100%" fill="${color}"/></svg>`),
}))
const images = attachments.map(image => ({ name: image.name, previewUrl: `data:${image.mediaType};base64,${image.data}` }))
const empty: never[] = []
const noop = () => {}
const bubbleProps = { token: 'gallery-fixture', translation: defaultTranslationPreferences, translationRevision: 0,
  operations: empty, fileChanges: empty, activityTimeline: empty, showOperations: false, assistantModelOptions: empty,
  copyFeedback: null, onCopy: noop, onResend: () => false, resendingMessageId: null, canResend: false, onOpenFile: noop, onOpenImage: noop }

function Fixture() {
  const [theme, setTheme] = useState('dark')
  const [draft, setDraft] = useState([...attachments])
  const draftRef = useRef(draft); draftRef.current = draft
  const documentsRef = useRef([])
  const [expanded, setExpanded] = useState(true)
  useEffect(() => {
    window.galleryOutsideKeys = 0
    window.galleryKeyLog = []
    const listener = (event: KeyboardEvent) => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { window.galleryOutsideKeys++; window.galleryKeyLog.push({ key: event.key, target: (event.target as HTMLElement).outerHTML.slice(0, 200), dialog: Boolean(document.querySelector('[role="dialog"]:not([data-closed])')), prevented: event.defaultPrevented, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey }) } }
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [])
  Object.assign(window, { gallerySetTheme: setTheme, gallerySetLanguage: setUiLanguage, gallerySources: images.map(image => image.previewUrl) })
  return <main className={`remote-shell remote-shell--theme-${theme}`} style={{ display: 'block', height: 'auto', padding: 12 }}>
    <div className="message-stream">
    {['Codex', 'Claude Code', 'DeepSeek Harness', 'Antigravity'].map((assistantName, index) => <section key={assistantName} data-gallery={`engine-${index}`}>
      <MessageBubble {...bubbleProps} assistantName={assistantName} message={{ id: `user-${index}`, role: 'user', text: 'Images', images }} />
    </section>)}
    <section data-gallery="separate"><MessageBubble {...bubbleProps} assistantName="Codex" message={{ id: 'separate', role: 'user', text: 'Other message', images: [images[2], images[0]] }} /></section>
    <section data-gallery="single"><ImagePreviewButton src={images[0].previewUrl} name="single.svg" /></section>
    <section data-gallery="draft" className="message-composer"><ComposerAttachments attachedDocuments={[]} attachedDocumentsRef={documentsRef} attachedImages={draft} attachedImagesRef={draftRef}
      attachmentError={null} editingQueuedMessageId={null} readingDocuments={false} readingImages={false} sending={false} setAttachedDocuments={noop} updateAttachedImages={setDraft} /></section>
    <section data-gallery="queue"><ComposerQueue activeTranslation={defaultTranslationPreferences} beginQueuedEdit={async () => {}} claudeEffortOptions={[]} claudeModelOptions={[]}
      composerEngine="codex" continuationPending={false} editingQueuedMessageId={null} endingQueuedMessageId={null} groupConversation={false} isRunning={false}
      modelOptions={[]} moveQueuedMessage={async () => {}} movingQueuedId={null} onRemoveQueued={noop} onRetryQueuedTranslation={async () => false}
      queuedMessages={[{ id: 'queued-1', text: 'Queued images', images: [...attachments], documents: [], deliveryState: 'pending' }, { id: 'queued-2', text: 'Separate queued images', images: [attachments[2]], documents: [], deliveryState: 'pending' }]}
      queuedMessagesExpanded={expanded} reasoningOptions={[]} releaseQueuedEdit={async () => true} scheduledTimeLabel={() => ''} sendQueuedNow={async () => {}}
      sending={false} sendingQueuedId={null} setQueuedMessagesExpanded={setExpanded} showCodexPreferences={false} submittingQueuedMessageId={undefined} /></section>

    </div>
  </main>
}

setUiLanguage('zh-CN')
createRoot(document.getElementById('root')!).render(<Fixture />)
