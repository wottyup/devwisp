import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CollaborationPage } from './src/components/CollaborationPage'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'
import './src/components/collaboration.css'

setUiLanguage('zh-CN')
const noop = () => {}
const params = new URLSearchParams(location.search)
document.documentElement.style.setProperty('--app-viewport-height', '100dvh')
if (params.has('landscape')) document.documentElement.dataset.touchLandscape = 'true'

function Fixture() {
  const [draft, setDraft] = useState('')
  const [sent, setSent] = useState('')
  return <div className="app-root" style={{ '--user-font-offset': params.get('font') || '0px' } as React.CSSProperties}>
    <div className={`remote-shell remote-shell--theme-${params.get('theme') || 'dark'} qa-shell`}>
      <section className="remote-workspace remote-workspace--mixed" style={{ width: params.get('pane') || '100%' }}>
        <div className="remote-pane-grid"><div className="remote-pane-slot">
          <CollaborationPage token="qa" visible selectedId="qa-group" activePane creating={false}
            onCreate={noop} onRefresh={async () => {}} onSelect={noop} onOpenChat={noop}
            onUnauthorized={noop} onOpenSidebar={noop} onOpenWorkspace={noop} onOpenTerminal={noop}
            onDraftCwdChange={noop} renderComposer={() => null} />
        </div></div>
        <div className="shared-chat-composer-host"><div className="shared-chat-composer">
          <div className="composer-dock">
            <form className="message-composer" onSubmit={(event) => { event.preventDefault(); setSent(draft) }}>
              <textarea aria-label="消息草稿" value={draft} onChange={(event) => setDraft(event.target.value)} style={{ height: 80, minHeight: 80 }} />
              <div className="message-composer__footer"><button type="submit">发送</button></div>
            </form>
            <div className="composer-token-usage">当前对话 Token：49,858,125　总用量：455,394,461</div>
          </div>
        </div></div>
      </section>
    </div>
    <output data-sent={sent} hidden />
  </div>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
