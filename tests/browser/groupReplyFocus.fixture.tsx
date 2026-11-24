// @ts-nocheck
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CollaborationPage } from './src/components/CollaborationPage'
import { ClaudeReplyText } from './src/components/ClaudeReplyText'
import { setUiLanguage } from './src/lib/uiLanguage'
import { screenshotReply, englishReply } from './samples.mjs'
import './src/styles.css'
import './src/components/collaboration.css'

const noop = () => {}, params = new URLSearchParams(location.search)
setUiLanguage(params.get('language') === 'en' ? 'en' : 'zh-CN')
document.documentElement.style.setProperty('--app-viewport-height', '100dvh')
function Fixture() {
  const [draft, setDraft] = useState('保留草稿')
  return <div className="app-root"><div className={`remote-shell remote-shell--theme-${params.get('theme') || 'warm'}`}
    style={params.get('theme') === 'custom' ? { '--custom-theme-text-color': '#24b3a0', '--custom-theme-border': '#24b3a055', '--custom-theme-surface': 'transparent', '--thread-row-panel-surface': 'transparent' } : {}}>
    <section className="remote-workspace remote-workspace--mixed">
      <div className="remote-pane-grid"><div className="remote-pane-slot">
        <CollaborationPage token="qa" visible selectedId="qa-group" activePane creating={false}
          onCreate={noop} onRefresh={async () => {}} onSelect={noop} onOpenChat={noop} onUnauthorized={noop}
          onOpenSidebar={noop} onOpenWorkspace={noop} onOpenTerminal={noop} onDraftCwdChange={noop}
          renderComposer={(_task, _ref, refresh) => { window.refreshGroup = refresh; return null }} />
      </div></div>
      <div className="shared-chat-composer-host"><div className="shared-chat-composer"><div className="composer-dock">
        <form className="message-composer" onSubmit={(event) => event.preventDefault()}>
          <textarea aria-label="消息草稿" value={draft} onChange={(event) => setDraft(event.target.value)} style={{ height: 64, minHeight: 64 }} />
        </form>
      </div></div></div>
    </section>
    <div hidden data-reference="screenshot"><ClaudeReplyText text={screenshotReply} /></div>
    <div hidden data-reference="english"><ClaudeReplyText text={englishReply} /></div>
  </div></div>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
