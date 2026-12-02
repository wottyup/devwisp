import { createRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { type ComposerHandle } from '../../src/components/chatTypes'
import { GroupActivityProvider } from '../../src/components/GroupActivity'
import { GroupChatMessage } from '../../src/components/GroupChatMessage'
import { MessageBubble } from '../../src/components/MessageBubble'
import type { CollaborationTask } from '../../src/lib/devwispClient'
import { defaultTranslationPreferences } from '../../src/lib/translationPreferences'
import { setUiLanguage } from '../../src/lib/uiLanguage'
import '../../src/styles.css'

setUiLanguage('zh-CN')
const empty: never[] = []
const composer = createRef<ComposerHandle>()
const text = '[安装包](artifacts/客户端%20(1).apk)\n\n压缩包：`artifacts/release.zip`\n\n**[DevWispPage.tsx](src/DevWispPage.tsx:31)**、[styles.css](src/styles.css#L4)\n\n文档：`docs/README.md`\n\n[图片](images/screenshot.png) [installer.exe](src/setup.tsx) [source.tsx](artifacts/setup.exe)\n\n[缺失文件](missing.zip)\n\n[慢速请求](slow.zip)\n\n[普通网页](https://example.com/docs)\n\n```sh\ncat artifacts/not-a-download.zip\n```\n\n`/qa/very-long-directory-name/another-long-directory-name/distribution/installer-with-a-long-file-name.apk`'
const task = { id: 'download-group', kind: 'group', title: '下载群', status: 'idle', cwd: '/qa/group', members: {
  c: { name: 'Claude 1', engine: 'claude-code', threadId: 'claude:member', cwd: '/qa/group/member' },
}, events: [{ id: 1, role: 'c', text: '[群文件](artifacts/group.zip) [群源码](src/group.tsx)', createdAt: '2026-11-26T00:00:00Z', native: { cwd: '/qa/group/native' } }],
  round: 1, maxRounds: 1, createdAt: '2026-11-26T00:00:00Z', updatedAt: '2026-11-26T00:00:00Z' } as CollaborationTask

function Fixture() {
  const [theme, setTheme] = useState('dark')
  Object.assign(window, { fileDownloadTheme: setTheme })
  window.filePreviews ??= []
  const preview = (cwd: string) => (path: string) => window.filePreviews.push({ cwd, path })
  return <main className={`remote-shell remote-shell--theme-${theme}`} style={{ display: 'block', height: 'auto', padding: 12 }}>
    {['Codex', 'Claude Code', 'DeepSeek Harness', 'Antigravity'].map((assistantName, index) => <section key={assistantName} data-engine={index}>
      <MessageBubble token="download-fixture" cwd={`/qa/chat-${index}`} message={{ id: `reply-${index}`, role: 'assistant', text }}
        assistantName={assistantName} translation={defaultTranslationPreferences} translationRevision={0} operations={empty} fileChanges={empty} activityTimeline={empty}
        showOperations={false} assistantModelOptions={empty} copyFeedback={null} onCopy={() => {}} onResend={() => false} resendingMessageId={null}
        canResend={false} onOpenFile={preview(`/qa/chat-${index}`)} onOpenImage={() => {}} />
    </section>)}
    <section data-translated>
      <MessageBubble token="download-fixture" cwd="/qa/translated" message={{ id: 'translated', role: 'assistant', text: 'Download [build](artifacts/translated.zip).' }}
        assistantName="Codex" translation={{ ...defaultTranslationPreferences, enabled: true, showTranslated: true }} translationRevision={0}
        operations={empty} fileChanges={empty} activityTimeline={empty} showOperations={false} assistantModelOptions={empty}
        copyFeedback={null} onCopy={() => {}} onResend={() => false} resendingMessageId={null} canResend={false} onOpenFile={preview('/qa/translated')} onOpenImage={() => {}} />
    </section>
    <section data-user>
      <MessageBubble token="download-fixture" cwd="/qa/user" message={{ id: 'user', role: 'user', text: '[用户文件](artifacts/user.zip)' }}
        assistantName="Codex" translation={defaultTranslationPreferences} translationRevision={0} operations={empty} fileChanges={empty} activityTimeline={empty}
        showOperations={false} assistantModelOptions={empty} copyFeedback={null} onCopy={() => {}} onResend={() => false} resendingMessageId={null}
        canResend={false} onOpenFile={() => {}} onOpenImage={() => {}} />
    </section>
    <section data-group><GroupActivityProvider task={task} token="download-fixture" visible onUnauthorized={() => {}}>
      <GroupChatMessage task={task} entry={task.events![0]} token="download-fixture" translation={defaultTranslationPreferences}
        translationRevision={0} composerRef={composer} send={async () => false} onOpenFile={(path, cwd) => window.filePreviews.push({ path, cwd })} onOpenImage={() => {}} />
    </GroupActivityProvider></section>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
