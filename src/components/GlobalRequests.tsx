import { useEffect, useMemo, useRef, useState } from 'react'
import type { CollaborationTask, CodexThread } from '../lib/devwispClient'
import type { DevWispController } from '../hooks/useDevWisp'
import { approvalThreadId, groupRequestOwners, requestSource, type RequestSource } from '../lib/memberRequests'
import { codexApprovalAttemptKey, permissionApprovalAttemptKey } from '../lib/approvalTypeMemory'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { ServerRequestCard } from './ServerRequestCard'
import { ClaudePermissionCard } from './ClaudePermissionCard'
import { HarnessQuestionCard } from './HarnessQuestionCard'
import './globalRequests.css'

type Requests = Pick<DevWispController, 'approvals' | 'claudePermissions' | 'deepseekQuestions' | 'respondToApproval' | 'respondToClaudePermission' | 'respondToDeepseekQuestion' | 'connection' | 'error' | 'automaticApprovalPending' | 'automaticApprovalFailures'>
type Entry = { key: string; source: RequestSource; automaticFailed?: boolean } & (
  { kind: 'codex'; request: Requests['approvals'][number] }
  | { kind: 'permission'; request: Requests['claudePermissions'][number] }
  | { kind: 'question'; request: Requests['deepseekQuestions'][number] }
)

function RequestEntry({ token, entry, remote, onOpenThread }: { token: string; entry: Entry; remote: Requests; onOpenThread: (thread: CodexThread) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const previousError = useRef(remote.error)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (inFlight.current && remote.error && remote.error !== previousError.current) {
      inFlight.current = false; setBusy(false); setError(remote.error); clearTimeout(timer.current)
    }
    previousError.current = remote.error
  }, [remote.error])

  const codexRespond = (response: Parameters<Requests['respondToApproval']>[0], remember?: 'tool' | 'server' | 'type') => {
    if (entry.kind !== 'codex' || inFlight.current) return false
    setError('')
    const sent = remote.respondToApproval(response, remember, entry.request.requestId)
    if (!sent) { setError(ui('审批没有送达，请重试。')); return false }
    inFlight.current = true; setBusy(true)
    // Resolution removes this exact card. A missing acknowledgement keeps the
    // original request and answer fields available for an explicit retry.
    timer.current = setTimeout(() => {
      inFlight.current = false; setBusy(false); setError(ui('尚未确认处理结果，请检查连接后重试。'))
    }, 8000)
    return true
  }
  const permissionRespond = async (allow: boolean, rememberType = false) => {
    if (entry.kind !== 'permission' || inFlight.current) return false
    inFlight.current = true; setBusy(true); setError('')
    try {
      const sent = await remote.respondToClaudePermission(allow, entry.request.permissionId, rememberType)
      if (!sent) setError(ui('审批没有送达，请重试。'))
      return sent
    } finally { inFlight.current = false; setBusy(false) }
  }
  return <section className="global-request" aria-label={uiFormat('{0} 的待处理请求', entry.source.name || ui('来源未标明'))}>
    <button className="global-request__source" type="button" disabled={!entry.source.thread} onClick={() => { if (entry.source.thread) onOpenThread(entry.source.thread) }}
      title={ui('打开来源聊天')}>{entry.source.thread ? `${entry.source.groupName || ui('单聊')} · ${entry.source.name}` : ui('来源未标明')}</button>
    <fieldset className="global-request__fields" disabled={busy || entry.kind === 'codex' && remote.connection !== 'connected'}>
      {entry.kind === 'codex' ? <ServerRequestCard token={token} request={entry.request} source={null} sourceIsCurrent={false} onOpenSource={() => {}} onRespond={codexRespond} />
        : entry.kind === 'permission' ? <ClaudePermissionCard request={entry.request} onRespond={permissionRespond} />
          : <HarnessQuestionCard token={token} request={entry.request} onRespond={remote.respondToDeepseekQuestion} />}
    </fieldset>
    {busy ? <p role="status">{ui('正在提交…')}</p> : null}
    {entry.automaticFailed ? <p className="collaboration-error" role="alert">{ui('自动批准未成功，请手动处理。')}</p> : null}
    {error ? <p className="collaboration-error" role="alert">{error}</p> : null}
  </section>
}

export function GlobalRequests({ token, tasks, threads, visible, remote, onOpenThread }: {
  token: string; tasks: CollaborationTask[]; threads: CodexThread[]; visible: boolean; remote: Requests; onOpenThread: (thread: CodexThread) => void
}) {
  useUiLanguage()
  const dialog = useRef<HTMLDialogElement>(null)
  const previousKeys = useRef(new Set<string>())
  const [minimized, setMinimized] = useState(false)
  const entries = useMemo(() => {
    const owners = groupRequestOwners(tasks)
    const knownThreads = new Map(threads.map((thread) => [thread.id, thread]))
    const result: Entry[] = []
    for (const request of remote.approvals) {
      const attempt = codexApprovalAttemptKey(request)
      if (remote.automaticApprovalPending.has(attempt)) continue
      const threadId = approvalThreadId(request)
      result.push({ key: `codex:${typeof request.requestId}:${request.requestId}`, source: requestSource(threadId, owners, knownThreads, request.params.cwd), kind: 'codex', request, automaticFailed: remote.automaticApprovalFailures.has(attempt) })
    }
    for (const request of remote.claudePermissions) {
      const attempt = permissionApprovalAttemptKey(request)
      if (remote.automaticApprovalPending.has(attempt)) continue
      result.push({ key: `permission:${request.threadId}:${request.permissionId}`, source: requestSource(request.threadId, owners, knownThreads, request.cwd), kind: 'permission', request, automaticFailed: remote.automaticApprovalFailures.has(attempt) })
    }
    for (const request of remote.deepseekQuestions) {
      result.push({ key: `question:${request.threadId}:${request.questionId}`, source: requestSource(request.threadId, owners, knownThreads), kind: 'question', request })
    }
    return result
  }, [tasks, threads, remote.approvals, remote.claudePermissions, remote.deepseekQuestions, remote.automaticApprovalPending, remote.automaticApprovalFailures])
  useEffect(() => {
    if (entries.some((entry) => !previousKeys.current.has(entry.key))) setMinimized(false)
    previousKeys.current = new Set(entries.map((entry) => entry.key))
  }, [entries])
  const expanded = visible && entries.length > 0 && !minimized
  useEffect(() => {
    const element = dialog.current
    if (expanded && element && !element.open) element.showModal()
    else if (!expanded && element?.open) element.close()
  }, [expanded])
  // A single mounted queue retains answer fields and attachments across every
  // chat, pane and settings view. Opening a source only minimizes the dialog.
  return <>
    <dialog className="global-requests" ref={dialog} aria-label={ui('审批与提问')}
      onKeyDownCapture={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMinimized(true) } }}
      onCancel={(event) => { event.preventDefault(); setMinimized(true) }}>
    <div className="global-requests__heading"><h2>{uiFormat('待处理请求（{0}）', entries.length)}</h2>
      <button type="button" onClick={() => setMinimized(true)}>{ui('稍后处理')}</button></div>
    <div className="global-requests__content">
      {remote.error ? <p className="collaboration-error" role="alert">{remote.error}</p> : null}
      {entries.map((entry) => <RequestEntry key={entry.key} token={token} entry={entry} remote={remote} onOpenThread={(thread) => { setMinimized(true); onOpenThread(thread) }} />)}
    </div>
    </dialog>
    {visible && entries.length > 0 && minimized ? <button className="global-requests-trigger" type="button" onClick={() => setMinimized(false)}>{uiFormat('待处理请求（{0}）', entries.length)}</button> : null}
  </>
}
