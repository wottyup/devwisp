import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { beginOverlayInteraction } from './src/lib/overlayInteraction'
import { useStreamingTextReveal } from './src/hooks/useStreamingTextReveal'

declare global {
  interface Window {
    revealSetText?: (text: string) => void
    revealSetStreaming?: (streaming: boolean) => void
    revealBeginPause?: () => void
    revealEndPause?: () => void
  }
}

// A minimal harness that mounts the real useStreamingTextReveal hook and
// exposes window controls so the browser test can drive a controlled input
// sequence and assert on the rendered DOM text.
function RevealHarness() {
  const [text, setText] = useState('')
  const [streaming, setStreaming] = useState(false)
  const visible = useStreamingTextReveal(text, streaming)

  useEffect(() => {
    window.revealSetText = t => setText(t)
    window.revealSetStreaming = s => setStreaming(s)
    window.revealBeginPause = () => { window.revealEndPause = beginOverlayInteraction() }
  }, [])

  return (
    <div id="harness">
      <div id="visible" data-streaming={String(streaming)}>{visible}</div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<RevealHarness />)
