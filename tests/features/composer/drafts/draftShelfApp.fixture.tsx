// Actual App and transport; S0's source/connection binding is explicitly a fixture.
import { createRoot } from 'react-dom/client'
import App from '../../../../src/App'
import { ComposerDraftShelfProvider } from '../../../../src/features/composer/drafts/DraftShelfContext'
import { HistoryImageAnnotationProvider } from '../../../../src/features/composer/annotation/HistoryImageAnnotation'
import * as shelf from '../../../../src/features/composer/drafts/draftShelfStore'
import * as images from '../../../../src/lib/composerImageDrafts'
import { setUiLanguage } from '../../../../src/lib/uiLanguage'
import '../../../../src/styles.css'
setUiLanguage('zh-CN')
const controls = { version: 'fixture-v1', invalid: false, hold: sessionStorage.getItem('qa-hold-draft-hydration') === '1', calls: 0, holdAt: 0, release: null as null | (() => void) }
Object.assign(window, { draftShelf: shelf, imageDrafts: images, draftControls: controls, setUiLanguage })
createRoot(document.getElementById('root')!).render(<HistoryImageAnnotationProvider theme="light" captureDraft={(source) => {
  // Explicitly mock S0's source binding; do not derive production IDs this way.
  const thread = source.messageId.includes('alpha') ? 'annotation-alpha' : source.messageId.includes('beta') ? 'annotation-beta' : undefined
  if (!thread) throw new Error('No fixture source binding: ' + source.messageId)
  return { scope: 'thread:' + thread, identity: 'fixture:local-api:' + thread + ':v1', validate: () => !controls.invalid }
}}><ComposerDraftShelfProvider captureTarget={({ scope }) => {
  if (scope !== 'thread:annotation-alpha' && scope !== 'thread:annotation-beta' && scope !== 'new') return undefined
  return { ownerId: 'local-api-fixture', scope, paneId: scope, label: scope === 'new' ? 'New conversation' : scope.endsWith('alpha') ? 'Alpha history' : 'Beta history', version: controls.version,
    validate: async () => { controls.calls++; if (controls.hold || controls.calls === controls.holdAt) await new Promise<void>((resolve) => { controls.release = resolve }); return !controls.invalid } }
}}><App /></ComposerDraftShelfProvider></HistoryImageAnnotationProvider>)
