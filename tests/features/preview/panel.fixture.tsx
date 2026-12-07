import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { PreviewPanel } from '../../../src/features/preview/PreviewPanel'
import { createPreviewClient } from '../../../src/features/preview/client'
import { TooltipProvider } from '../../../src/components/common/Tooltip'
import { themeRootStyle, type AppTheme } from '../../../src/lib/themePreferences'
import '../../../src/styles.css'
import { PreviewFeedbackError, type PreviewFeedbackCommand, type PreviewFeedbackHost } from '../../../src/features/preview/feedback'
import { createCurrentTabCapture, type PreviewCaptureBridge } from '../../../src/features/preview/capture'

declare global {
  interface Window {
    s4CapturePixels: (clip: { x: number; y: number; width: number; height: number }) => Promise<string>
    s4Feedback: { calls: PreviewFeedbackCommand[]; attachments: PreviewFeedbackCommand[]; valid: boolean; receipt: string; capture: string; release?: () => void; captureError?: string }
  }
}
window.s4Feedback = { calls: [], attachments: [], valid: true, receipt: 'accepted', capture: 'ok' }

const query = new URLSearchParams(location.search)
const theme = (query.get('theme') || 'dark') as AppTheme
function Fixture() {
  const [revision, setRevision] = useState('1')
  const [connected, setConnected] = useState(true)
  const [open, setOpen] = useState(true)
  const client = useMemo(() => createPreviewClient({ endpoint: location.origin, token: 'qa-only' }), [])
  const feedback = query.get('feedback')
  const nativeCapture = useMemo(createCurrentTabCapture, [])
  const feedbackHost: PreviewFeedbackHost = { captureDraft: () => {
    const identity = 'fixture-target-' + revision
    return { connectionId: 'connection-a', scope: 'fixture-draft-' + revision, identity, context: { paneId: 'fixture-pane', draftId: identity },
      validate: () => window.s4Feedback.valid,
      append: async command => {
        const state = window.s4Feedback; state.calls.push(command)
        if (state.receipt === 'hold') await new Promise<void>(resolve => { state.release = resolve })
        if (state.receipt === 'rejected') return { status: 'rejected' }
        if (!state.attachments.some(value => value.requestId === command.requestId)) state.attachments.push(command)
        if (state.receipt === 'unconfirmed') { state.receipt = 'accepted'; return { status: 'unconfirmed' } }
        return { status: 'accepted' }
      } }
  } }
  const captureBridge: PreviewCaptureBridge = {
    availability: () => ({ available: feedback !== 'missing', reason: 'capture-unavailable' }),
    capture: async request => {
      if (window.s4Feedback.capture === 'error') throw new PreviewFeedbackError('capture-failed')
      if (window.s4Feedback.capture === 'invalid') return new File(['invalid PNG'], 'invalid.png', { type: 'image/png' })
      if (window.s4Feedback.capture === 'hold') await new Promise<void>(resolve => { window.s4Feedback.release = resolve })
      request.signal.throwIfAborted()
      await request.prepare()
      const pixels = await window.s4CapturePixels(request.clip)
      request.signal.throwIfAborted()
      return new File([Uint8Array.from(atob(pixels), char => char.charCodeAt(0))], 'actual-page.png', { type: 'image/png' })
    },
  }
  const nativeBridge: PreviewCaptureBridge = { availability: nativeCapture.availability, capture: async request => {
    try { return await nativeCapture.capture(request) }
    catch (error) { window.s4Feedback.captureError = String(error instanceof Error ? error.stack : error); throw error }
  } }
  return <div className={`remote-shell remote-shell--theme-${theme}`} style={{ ...themeRootStyle({ theme, customBackgroundColor: '#394955', customModuleTransparency: 55, customTextColor: '#f2e7d0', customBackgroundTransparency: 0, customBackgroundPositionX: 50, customBackgroundPositionY: 50, customBackgroundZoom: 100, fontSizeAdjustment: 0, letterSpacingPercent: 2, systemNotificationsEnabled: false }), display: 'flex', flexDirection: 'column', padding: 12, height: '100dvh', gap: 8 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button onClick={() => setRevision(value => value === '1' ? '2' : '1')}>Switch target</button>
      <button onClick={() => setConnected(value => !value)}>Toggle connection</button>
      <button id="open-preview" onClick={() => setOpen(true)}>Open panel</button>
    </div>
    {open ? <PreviewPanel target={{ connectionId: 'connection-a', revision, label: `Machine A / target ${revision}` }} client={client} connected={connected} initialAddress={query.get('address') ?? ''} onClose={() => setOpen(false)} returnFocusTo={document.getElementById('open-preview')} feedbackHost={feedback ? feedbackHost : undefined} captureBridge={feedback?.startsWith('native') ? nativeBridge : captureBridge} /> : null}
  </div>
}
createRoot(document.getElementById('root')!).render(<TooltipProvider><Fixture /></TooltipProvider>)
