// @ts-nocheck
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { GlobalRequests } from './src/components/GlobalRequests'
import { InlineQuestionHost, useInlineQuestionHosts } from './src/components/InlineQuestionHost'
import { setUiLanguage } from './src/lib/uiLanguage'
import './src/styles.css'

setUiLanguage('zh-CN')
const threads = ['one', 'two', 'member', 'worker'].map((id) => ({ id: 'antigravity:' + id, name: id, engine: 'antigravity' }))
const tasks = [{ id: 'team', title: 'Question team', members: { member: { threadId: 'antigravity:member', name: 'Member', engine: 'antigravity' } },
  workerMembers: { worker: { threadId: 'antigravity:worker', name: 'Worker', engine: 'antigravity' } } }]

function App() {
  const [view, setView] = useState('one')
  const [questions, setQuestions] = useState([])
  const [permissions, setPermissions] = useState([])
  const [deliveries, setDeliveries] = useState([])
  const [notices, setNotices] = useState({})
  const [openRequest, setOpenRequest] = useState(null)
  const { hosts, register } = useInlineQuestionHosts()
  useEffect(() => {
    window.qaSetQuestions = setQuestions
    window.qaSetPermissions = setPermissions
  }, [])
  const remote = {
    approvals: [], claudePermissions: permissions, deepseekQuestions: questions,
    connection: 'connected', error: '', automaticApprovalPending: new Set(), automaticApprovalFailures: new Set(),
    respondToDeepseekQuestion: async (id, response) => {
      if (window.qaFailAnswer) return false
      setDeliveries((items) => [...items, { id, response }])
      setQuestions((items) => items.filter((item) => item.questionId !== id))
      return true
    },
    respondToClaudePermission: async () => { setPermissions([]); return true },
    respondToApproval: () => true,
  }
  return <div className="remote-shell remote-shell--theme-warm" style={{ display: 'block', padding: 16, overflow: 'auto', height: '100dvh' }}>
    <div role="group" aria-label="Test views">
      {['one', 'two', 'parallel', 'team', 'settings'].map((name) => <button key={name} onClick={() => setView(name)}>{name}</button>)}
    </div>
    <div style={{ display: 'flex', gap: 12 }}>
      {['one', 'two', 'member', 'worker'].filter((name) => view === name || view === 'parallel' && ['one', 'two'].includes(name)).map((name) =>
        <section data-surface={name} key={name} style={{ flex: 1, minWidth: 0 }}><h2>{name}</h2>
          <InlineQuestionHost source={'thread:antigravity:' + name} register={register} />
        </section>)}
      {view === 'team' && <section data-surface="team"><h2>Question team</h2><InlineQuestionHost source="group:team" register={register} />
        {notices.team?.map((notice) => <button key={notice.key} onClick={() => setOpenRequest((current) => ({ key: notice.key, sequence: (current?.sequence ?? 0) + 1 }))}>{notice.name} pending</button>)}
      </section>}
    </div>
    <GlobalRequests token="qa" remote={remote} tasks={tasks} threads={threads} visible questionHosts={hosts}
      onOpenThread={(thread) => setView(thread.id.split(':')[1])} openRequest={openRequest} onGroupRequestsChange={setNotices} />
    <output data-testid="deliveries">{JSON.stringify(deliveries)}</output>
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
