import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { MessageBubble } from './src/components/MessageBubble'
import { defaultTranslationPreferences } from './src/lib/translationPreferences'
import { type CodexMessage } from './src/lib/devwispClient'
import { type CodexOperation } from './src/hooks/useDevWisp'
import { readThemePreferences, themeRootStyle, type AppTheme } from './src/lib/themePreferences'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'

setUiLanguage('zh-CN')
document.documentElement.style.setProperty('--app-viewport-height', '100dvh')

const empty: never[] = []
const now = new Date().toISOString()
const assistantMessage: CodexMessage = { id: 'a1', role: 'assistant', text: '已完成的答复内容。', createdAt: now, turnId: 't1' }
const userMessage: CodexMessage = { id: 'u1', role: 'user', text: '你好', createdAt: now }

const searchOp: CodexOperation = {
  id: 'op-search',
  kind: 'search',
  label: '搜索资料',
  status: 'completed',
  sources: [
    { sourceId: 's1', url: 'https://example.com/a', origin: 'search', title: '结果标题甲', siteName: '站点甲', snippet: '这是摘要甲，用于验证浮层显示。', publishedAt: '2026-01-02' },
    { sourceId: 's2', url: 'https://example.org/b', origin: 'fetch', title: '网页标题乙', fetchedUrl: 'https://example.org/b-final' },
  ],
}
// A second operation that reuses an existing sourceId must not duplicate it.
const fetchOp: CodexOperation = {
  id: 'op-fetch',
  kind: 'tool',
  label: '读取网页',
  status: 'completed',
  sources: [{ sourceId: 's1', url: 'https://example.com/a', origin: 'search', title: '结果标题甲' }],
}
const fileOp: CodexOperation = { id: 'op-file', kind: 'file', label: '查看文件', status: 'completed' }

function Bubble({ message, operations, showOperations }: { message: CodexMessage; operations: CodexOperation[]; showOperations: boolean }) {
  return <div className="harness-bubble">
    <MessageBubble token="t" cwd="/qa" translation={defaultTranslationPreferences} translationRevision={0}
      message={message} assistantName="Codex"
      operations={operations} fileChanges={empty} activityTimeline={empty} showOperations={showOperations}
      assistantModelOptions={empty} copyFeedback={null} onCopy={() => {}} onResend={() => false}
      resendingMessageId={null} canResend={false} onOpenFile={() => {}} onOpenImage={() => {}}
      choiceVisible={false} choiceEnabled={false} />
  </div>
}

function App() {
  const [showTop, setShowTop] = useState(true)
  const [topOps, setTopOps] = useState([searchOp, fetchOp, fileOp])
  const [theme, setTheme] = useState({ ...readThemePreferences(), theme: 'light' as AppTheme })
  Object.assign(window, {
    setTopOps: (count) => setTopOps(count === 0 ? [] : [searchOp, fetchOp, fileOp]),
    setSourceMode: (mode) => setTopOps(mode === 'sparse' ? [{ ...searchOp, sources: [
      { sourceId: 'url-only', url: 'https://plain.example.com/a/verified/page', origin: 'fetch' },
    ] }] : [{ ...searchOp, sources: Array.from({ length: 32 }, (_, index) => ({
      sourceId: `long-${index}`, url: `https://example.com/${'very-long-path-'.repeat(12)}${index}`,
      origin: 'search' as const, siteName: index === 1 ? 'LongSiteName'.repeat(20) : `来源站点 ${index + 1}`,
      title: `${index + 1}. ${index === 1 ? 'LongUnbrokenTitle'.repeat(20) : '清晰的来源标题与可核对的检索结果'}`,
      publishedAt: index === 1 ? 'LongPublishedDate'.repeat(10) : '2026/12/02',
      snippet: '这是来源实际提供的摘要，用于展示完整的信息层次、阅读间距与独立滚动区域。'.repeat(4),
    })) }]),
    setSourceTheme: (name: AppTheme, adjustment = 0) => setTheme((current) => ({ ...current, theme: name,
      fontSizeAdjustment: adjustment, customBackgroundColor: '#1d2633', customTextColor: '#e6f1ff' })),
  })
  return <div id="harness" className={`app-root remote-shell remote-shell--theme-${theme.theme}`}
    style={{ ...themeRootStyle(theme), display: 'block', padding: 48, height: '100dvh', overflow: 'auto' }}>
    {showTop && <Bubble message={assistantMessage} operations={topOps} showOperations />}
    <Bubble message={assistantMessage} operations={[searchOp]} showOperations={false} />
    <Bubble message={userMessage} operations={empty} showOperations={false} />
    <button id="toggle-top" type="button" onClick={() => setShowTop((v) => !v)}>toggle top</button>
    <button id="neutral-focus" type="button">neutral</button>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
