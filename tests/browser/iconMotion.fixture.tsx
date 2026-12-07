import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { LevelBars, LoaderCircle, Quote, RefreshCw, Search, Square } from '../../src/components/common/Icons'
import { ChatCompletionIndicator } from '../../src/components/ChatCompletionIndicator'
import '../../src/styles.css'

function LoadingSamples() {
  const [busy, setBusy] = useState(true)
  return <section data-testid="loading-theme" className="remote-shell remote-shell--theme-dark" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 20, padding: 24, height: 'auto', minHeight: 0 }}>
    <LevelBars data-testid="loading-large" size={63} role="status" aria-label="Loading sample" ref={element => { if (element) element.dataset.forwardedRef = 'true' }} />
    <LoaderCircle data-testid="loading-ssh" size={15} className="ssh-mcp-spin" />
    <span data-testid="loading-reply"><ChatCompletionIndicator unread={false} running /></span>
    <button data-testid="loading-refresh" type="button" onClick={() => setBusy(value => !value)}><RefreshCw size={16} className={busy ? 'spin' : undefined} />Refresh sample</button>
  </section>
}

createRoot(document.getElementById('root')!).render(<main>
  <button type="button" data-testid="search" style={{ width: 200, height: 48 }}><Search size={18} /> Search</button>
  <button type="button" data-testid="quote" style={{ width: 200, height: 48 }}><Quote size={16} /> Quote</button>
  <button type="button" data-testid="disabled" disabled><Search size={14} /> Disabled</button>
  <div data-testid="status"><LoaderCircle size={16} className="spin" /><Square size={15} fill="currentColor" strokeWidth={0} /></div>
  <LoadingSamples />
</main>)
