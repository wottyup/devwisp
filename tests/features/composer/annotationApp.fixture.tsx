// Real App/DevWispPage/useDevWisp/client. Only the S0-owned host binding is a fixture.
import { createRoot } from 'react-dom/client'
import App from '../../../src/App'
import { HistoryImageAnnotationProvider } from '../../../src/features/composer/annotation/HistoryImageAnnotation'
import * as drafts from '../../../src/lib/composerImageDrafts'
import { setUiLanguage } from '../../../src/lib/uiLanguage'
import '../../../src/styles.css'

setUiLanguage('zh-CN')
Object.assign(window, { annotationDrafts: drafts, invalidAnnotationTargets: new Set<string>() })
createRoot(document.getElementById('root')!).render(
  <HistoryImageAnnotationProvider theme="light" captureDraft={(source) => {
    // This mapping is test data, not a production way to derive thread identity.
    const thread = source.messageId.includes('alpha') ? 'annotation-alpha' : source.messageId.includes('beta') ? 'annotation-beta' : null
    if (!thread) throw new Error(`Fixture lacks a source binding: ${source.messageId}`)
    return { scope: `thread:${thread}`, identity: `fixture:local-api:${thread}:v1`,
      validate: () => !(window as unknown as { invalidAnnotationTargets: Set<string> }).invalidAnnotationTargets.has(thread) }
  }}><App /></HistoryImageAnnotationProvider>,
)
