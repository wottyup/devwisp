/** Test host only. Production authentication, identity and mounting remain S0-owned. */
import { createRoot } from 'react-dom/client'
import type { CSSProperties } from 'react'
import { setUiLanguage } from '../../lib/uiLanguage'
import { createExecutionClient } from './client'
import { ProjectActionsPanel } from './ProjectActionsPanel'
import { ReviewPanel } from '../review/ReviewPanel'
import { captureChangeSnapshot } from '../review/model'
import { ReviewStore } from '../review/store'

setUiLanguage('zh-CN')
const response = await fetch('/qa/input', { headers: { Authorization: 'Bearer s3-http-fixture' } })
if (!response.ok) throw new Error('HTTP fixture setup failed')
const input = await response.json()
const snapshot = await captureChangeSnapshot(input.review)
Object.assign(window, { httpQA: { snapshot, command: input.command } })
const store = new ReviewStore('devwisp.review.http-fixture')
const client = createExecutionClient('s3-http-fixture')
createRoot(document.getElementById('root')!).render(<main style={{
  '--panel': '#f6f6f5', '--panel-raised': '#eaeae8', '--line': '#b9bcb7', '--muted': '#575b56', '--accent': '#35577e',
  maxWidth: 1050, margin: 'auto', color: '#212321', fontFamily: 'sans-serif',
} as CSSProperties}>
  <ReviewPanel target={snapshot.target} snapshots={[snapshot]} store={store} maxDocumentCharacters={50000} />
  <ProjectActionsPanel target={input.target} client={client} />
</main>)
