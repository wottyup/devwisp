import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CodexThread } from '../lib/devwispClient'
import type { DevWispController } from '../hooks/useDevWisp'
import { approvalThreadId, requestSource, type RequestSource } from '../lib/memberRequests'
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

function RequestEntry({ token, entry, remote, onOpenThread, inline = false }: { token: string; entry: Entry; remote: Requests; onOpenThread: (thread: CodexThread) => void; inline?: boolean }) {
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
  return <section className="global-request" data-request-key={entry.key} aria-label={uiFormat('{0} 的待处理请求', entry.source.name || ui('来源未标明'))}>
    {!inline && <button className="global-request__source" type="button" disabled={!entry.source.thread} onClick={() => { if (entry.source.thread) onOpenThread(entry.source.thread) }}
      title={ui('打开来源聊天')}>{entry.source.thread ? `${ui('单聊')} · ${entry.source.name}` : ui('来源未标明')}</button>}
    <fieldset className="global-request__fields" disabled={busy || entry.kind === 'codex' && remote.connection !== 'connected'}>
      {entry.kind === 'codex' ? <ServerRequestCard token={token} request={entry.request} source={null} sourceIsCurrent={false} onOpenSource={() => {}} onRespond={codexRespond} />
        : entry.kind === 'permission' ? <ClaudePermissionCard request={entry.request} onRespond={permissionRespond} />
          : <HarnessQuestionCard token={token} request={entry.request} onRespond={remote.respondToDeepseekQuestion} />}
    </fieldset>
    {busy ? <p role="status">{ui('正在提交…')}</p> : null}
    {entry.automaticFailed ? <p className="global-request__error" role="alert">{ui('自动批准未成功，请手动处理。')}</p> : null}
    {error ? <p className="global-request__error" role="alert">{error}</p> : null}
  </section>
}

function InlineQuestionEntry({ host, ...props }: Parameters<typeof RequestEntry>[0] & { host?: HTMLElement }) {
  // The portal target never changes. Moving its container retains selections,
  // text, pasted images and in-flight submissions across chat/pane navigation.
  const [container] = useState(() => document.createElement('div'))
  const parking = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    container.className = 'inline-question-entry'
    const target = host ?? parking.current
    target?.appendChild(container)
    return () => container.remove()
  }, [host, container])
  return <><div ref={parking} hidden />{createPortal(<RequestEntry {...props} inline />, container)}</>
}

export function GlobalRequests({ token, threads, visible, remote, onOpenThread, triggerHost, questionHosts }: {
  token: string; threads: CodexThread[]; visible: boolean; remote: Requests; onOpenThread: (thread: CodexThread) => void
  triggerHost?: HTMLElement | null
  questionHosts?: ReadonlyMap<string, HTMLElement>
}) {
  useUiLanguage()
  const dialog = useRef<HTMLDialogElement>(null)
  const previousKeys = useRef(new Set<string>())
  const [minimized, setMinimized] = useState(false)
  const entries = useMemo(() => {
    const knownThreads = new Map(threads.map((thread) => [thread.id, thread]))
    const result: Entry[] = []
    for (const request of remote.approvals) {
      const attempt = codexApprovalAttemptKey(request)
      if (remote.automaticApprovalPending.has(attempt)) continue
      const threadId = approvalThreadId(request)
      result.push({ key: `codex:${typeof request.requestId}:${request.requestId}`, source: requestSource(threadId, knownThreads, request.params.cwd), kind: 'codex', request, automaticFailed: remote.automaticApprovalFailures.has(attempt) })
    }
    for (const request of remote.claudePermissions) {
      const attempt = permissionApprovalAttemptKey(request)
      if (remote.automaticApprovalPending.has(attempt)) continue
      result.push({ key: `permission:${request.threadId}:${request.permissionId}`, source: requestSource(request.threadId, knownThreads, request.cwd), kind: 'permission', request, automaticFailed: remote.automaticApprovalFailures.has(attempt) })
    }
    for (const request of remote.deepseekQuestions) {
      result.push({ key: `question:${request.threadId}:${request.questionId}`, source: requestSource(request.threadId, knownThreads), kind: 'question', request })
    }
    return result
  }, [threads, remote.approvals, remote.claudePermissions, remote.deepseekQuestions, remote.automaticApprovalPending, remote.automaticApprovalFailures])
  const isInlineQuestion = (entry: Entry) => entry.kind === 'question' && entry.request.threadId.startsWith('antigravity:')
  const modalEntries = entries.filter((entry) => !isInlineQuestion(entry))
  const inlineQuestions = entries.filter(isInlineQuestion)
  const questionHost = (entry: Entry) => {
    if (!visible || entry.kind !== 'question') return undefined
    return questionHosts?.get(`thread:${entry.request.threadId}`)
  }
  useEffect(() => {
    if (modalEntries.some((entry) => !previousKeys.current.has(entry.key))) setMinimized(false)
    previousKeys.current = new Set(modalEntries.map((entry) => entry.key))
  }, [modalEntries])
  const expanded = visible && modalEntries.length > 0 && !minimized
  useEffect(() => {
    const element = dialog.current
    if (expanded && element && !element.open) element.showModal()
    else if (!expanded && element?.open) element.close()
  }, [expanded])
  const showMinimizedTrigger = visible && modalEntries.length > 0 && minimized
  const triggerButton = showMinimizedTrigger
    ? <button className="global-requests-trigger" type="button" onClick={() => setMinimized(false)}>{uiFormat('待处理请求（{0}）', modalEntries.length)}</button>
    : null
  // One owner retains forms across chat, pane and settings views. Antigravity
  // questions move to their source hosts; permission entries stay in the dialog.
  return <>
    <dialog className="global-requests" ref={dialog} aria-label={ui('审批与提问')}
      onKeyDownCapture={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMinimized(true) } }}
      onCancel={(event) => { event.preventDefault(); setMinimized(true) }}>
    <div className="global-requests__heading"><h2>{uiFormat('待处理请求（{0}）', modalEntries.length)}</h2>
      <button type="button" onClick={() => setMinimized(true)}>{ui('稍后处理')}</button></div>
    <div className="global-requests__content">
      {remote.error ? <p className="global-request__error" role="alert">{remote.error}</p> : null}
      {modalEntries.map((entry) => <RequestEntry key={entry.key} token={token} entry={entry} remote={remote} onOpenThread={(thread) => { setMinimized(true); onOpenThread(thread) }} />)}
    </div>
    </dialog>
    {triggerButton ? (triggerHost ? createPortal(triggerButton, triggerHost) : triggerButton) : null}
    {inlineQuestions.map((entry) => <InlineQuestionEntry key={entry.key} token={token} entry={entry} remote={remote}
      host={questionHost(entry)} onOpenThread={onOpenThread} />)}
    {visible && inlineQuestions.some((entry) => !questionHost(entry)) ? <nav className="inline-question-inbox" aria-label={ui('快速选择')}>
      {inlineQuestions.filter((entry) => !questionHost(entry)).map((entry) => <button key={entry.key} type="button"
        onClick={() => { if (entry.source.thread) onOpenThread(entry.source.thread) }}>
        {ui('快速选择')} · {entry.source.name}
      </button>)}
    </nav> : null}
  </>
}
