/** Explicit module fixture. No model, production API, account or native engine is contacted. */
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ApprovalRequest } from '../../hooks/useDevWisp'
import { GlobalRequests } from '../../components/GlobalRequests'
import { ConversationNavigation } from './ConversationNavigation'
import { NavigationRegistry } from './navigation'
import { workspaceSearchProvider } from './workspaceSearchProvider'
import { setUiLanguage } from '../../lib/uiLanguage'
import '../../styles.css'

function Fixture() {
  const root = useRef<HTMLElement>(null)
  const [theme, setTheme] = useState('dark'), [connection, setConnection] = useState('machine-a'), [connected, setConnected] = useState(true), [collapsed, setCollapsed] = useState(false)
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([])
  const [permissions, setPermissions] = useState<Parameters<typeof GlobalRequests>[0]['remote']['claudePermissions']>([])
  const [questions, setQuestions] = useState<Parameters<typeof GlobalRequests>[0]['remote']['deepseekQuestions']>([])
  const state = useRef({ events: [] as unknown[], revision: 'hash-1', permissionFail: false, questionFail: false })
  const [registry] = useState(() => {
    const result = new NavigationRegistry()
    result.registerProvider(workspaceSearchProvider(async (cwd, query) => {
      await new Promise((resolve) => setTimeout(resolve, query === 'old' ? 700 : 20))
      if (query === 'denied') throw new Error('Permission denied (fixture)')
      if (query === 'none') return { cwd, files: [], fileCount: 0, matchCount: 0, scannedFiles: 1, skippedFiles: 0, truncated: false, displayTruncated: false }
      return { cwd, files: [{ path: `src/${query}.ts`, revision: state.current.revision, matchCount: 1, complete: true, matches: [{ line: 12, column: 3, before: 'const ', text: query, after: ' = true' }] }], fileCount: 1, matchCount: 1, scannedFiles: 1, skippedFiles: 0, truncated: false, displayTruncated: false }
    }))
    return result
  })
  const threads = [{ id: 'chinese', name: '修复中文搜索', engine: 'codex' as const, cwd: '/project', preview: '输入法与旧查询', updatedAt: 100 }, { id: 'claude:other', name: 'Inspect API', engine: 'claude-code' as const, cwd: '/other', updatedAt: 90 }]
  Object.assign(window, { s2Qa: {
    events: state.current.events, setTheme, setConnected, setConnection, setUiLanguage, setCollapsed,
    setRevision: (revision: string) => { state.current.revision = revision },
    showRequests: () => setApprovals([
      { requestId: 1, method: 'item/tool/requestUserInput', params: { threadId: 'chinese', cwd: '/project', questions: [{ id: 'q', question: '保留我的答案', header: '测试提问' }] } },
      { requestId: '1', method: 'item/commandExecution/requestApproval', params: { threadId: 'claude:other', command: 'fixture-command' } },
    ]),
    showPermission: (fail: boolean) => { state.current.permissionFail = fail; setPermissions([{ threadId: 'claude:other', permissionId: 'p', cwd: '/project', reason: 'fixture permission', toolName: 'Read', command: '', filePath: '/project/a.ts' }]) },
    showQuestion: (fail: boolean) => { state.current.questionFail = fail; setQuestions([{ threadId: 'deepseek:q', turnId: 't', questionId: 'q', questions: [{ id: 'q', question: 'fixture question', multiSelect: false, options: [{ label: 'yes' }] }] }]) },
    resolve: (id: string | number) => setApprovals((requests) => requests.filter((request) => request.requestId !== id)),
    clearRequests: () => { setApprovals([]); setPermissions([]); setQuestions([]) },
  } })
  const remote: Parameters<typeof GlobalRequests>[0]['remote'] = {
    approvals, claudePermissions: permissions, deepseekQuestions: questions, connection: connected ? 'connected' : 'disconnected', error: null,
    automaticApprovalPending: new Set(), automaticApprovalFailures: new Set(),
    respondToApproval: (response, remember, requestId) => { state.current.events.push({ kind: 'approval', requestId, response, remember }); return connected },
    respondToClaudePermission: async (allow, permissionId) => { state.current.events.push({ kind: 'permission', permissionId, allow }); return !state.current.permissionFail },
    respondToDeepseekQuestion: async (questionId, response) => { state.current.events.push({ kind: 'question', questionId, response }); if (state.current.questionFail) throw new Error('network unknown (fixture)'); return true },
  }
  return <div className={`remote-shell remote-shell--theme-${theme}${collapsed ? ' remote-shell--sidebar-collapsed' : ''}`} style={{ gridTemplateColumns: 'minmax(0, 1fr)', padding: 16, '--custom-theme-surface': '#ece9df', '--custom-theme-control': '#dfdacd', '--custom-theme-border': '#b9ae91', '--custom-theme-text-color': '#393c32' } as React.CSSProperties}>
    <aside ref={root} className="remote-sidebar remote-sidebar--open" style={{ width: collapsed ? 64 : 260, maxWidth: '100%' }}><p>Explicit S2 module fixture</p><div className="remote-sidebar__actions">
      <ConversationNavigation root={root} threads={threads} blocked={false} connected={connected} handedOff={false} loading={false} claudeAvailable={true}
        selectThread={async (thread) => { state.current.events.push({ kind: 'thread', id: thread.id }) }}
        createThread={async (engine) => { state.current.events.push({ kind: 'create', engine }) }}
        openSettings={() => { state.current.events.push({ kind: 'settings' }) }} openUsage={() => { state.current.events.push({ kind: 'usage' }) }} openAddresses={() => { state.current.events.push({ kind: 'addresses' }) }}
        host={{ context: { connectionId: connection, cwd: '/project' }, threads, registry, navigate: async (target, signal) => {
          if (signal.aborted) return { status: 'cancelled', message: 'cancelled (fixture)' }
          if (target.connectionId !== connection || target.kind === 'file' && target.revision !== state.current.revision) return { status: 'stale', message: '文件版本已变化 (fixture)' }
          state.current.events.push({ kind: 'navigation', target }); return { status: 'opened' }
        } }} /></div>
      <input aria-label="背景输入框" />
    </aside>
    <GlobalRequests token="fixture-only" threads={threads} visible remote={remote} onOpenThread={(thread) => { state.current.events.push({ kind: 'source', id: thread.id }) }} />
  </div>
}

createRoot(document.getElementById('root')!).render(<Fixture />)
