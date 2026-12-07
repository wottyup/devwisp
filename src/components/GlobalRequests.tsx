import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CodexThread } from '../lib/devwispClient'
import type { DevWispController } from '../hooks/useDevWisp'
import { approvalThreadId, requestSource, type RequestSource } from '../lib/memberRequests'
import { codexApprovalAttemptKey, permissionApprovalAttemptKey } from '../lib/approvalTypeMemory'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { ServerRequestCard } from './ServerRequestCard'
import { ClaudePermissionCard } from './ClaudePermissionCard'
import { HarnessQuestionCard } from './HarnessQuestionCard'
import { RequestAttempt, type RequestPhase } from '../features/orchestration/requestAttempt'
import { engineNames } from '../features/orchestration/engineCapabilities'
import { requestText } from '../features/orchestration/requestCopy'
import '../features/orchestration/requests.css'
import './globalRequests.css'

type Requests = Pick<DevWispController, 'approvals' | 'claudePermissions' | 'deepseekQuestions' | 'respondToApproval' | 'respondToClaudePermission' | 'respondToDeepseekQuestion' | 'connection' | 'error' | 'automaticApprovalPending' | 'automaticApprovalFailures'>
type Entry = { key: string; source: RequestSource; automaticFailed?: boolean } & (
  { kind: 'codex'; request: Requests['approvals'][number] }
  | { kind: 'permission'; request: Requests['claudePermissions'][number] }
  | { kind: 'question'; request: Requests['deepseekQuestions'][number] }
)

function RequestEntry({ token, entry, remote, onOpenThread, inline = false, hidden = false, onPhase }: { token: string; entry: Entry; remote: Requests; onOpenThread: (thread: CodexThread) => void; inline?: boolean; hidden?: boolean; onPhase?: (key: string, phase: RequestPhase) => void }) {
  useUiLanguage()
  const [attempt] = useState(() => new RequestAttempt())
  const [phase, setPhase] = useState<RequestPhase>('pending')
  const [observedAt] = useState(() => new Date())
  const [error, setError] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const live = useRef(remote)
  live.current = remote
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; clearTimeout(timer.current) } }, [])
  useEffect(() => { onPhase?.(entry.key, phase) }, [entry.key, phase, onPhase])
  const busy = phase === 'submitting' || phase === 'unknown'
  const isLive = () => entry.kind === 'codex'
    ? live.current.approvals.some((request) => request.requestId === entry.request.requestId)
    : entry.kind === 'permission'
      ? live.current.claudePermissions.some((request) => request.threadId === entry.request.threadId && request.permissionId === entry.request.permissionId)
      : live.current.deepseekQuestions.some((request) => request.threadId === entry.request.threadId && request.questionId === entry.request.questionId)
  const begin = () => {
    if (!isLive()) { setError(requestText('stale')); return null }
    const id = attempt.begin()
    if (id !== null) { setPhase(attempt.phase); setError('') }
    return id
  }
  const uncertain = (id: number) => {
    if (mounted.current && attempt.uncertain(id)) setPhase(attempt.phase)
  }
  const waitForResolution = (id: number) => {
    if (!mounted.current) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => uncertain(id), 8000)
  }

  const codexRespond = (response: Parameters<Requests['respondToApproval']>[0], remember?: 'tool' | 'server' | 'type') => {
    if (entry.kind !== 'codex') return false
    const id = begin()
    if (id === null) return false
    const sent = live.current.respondToApproval(response, remember, entry.request.requestId)
    if (!sent) { attempt.fail(id); setPhase(attempt.phase); setError(requestText('failedSend')); return false }
    // Only the authoritative controller removes a resolved request.
    waitForResolution(id)
    return true
  }
  const permissionRespond = async (allow: boolean, rememberType = false) => {
    if (entry.kind !== 'permission') return false
    const id = begin()
    if (id === null) return false
    try {
      const sent = await live.current.respondToClaudePermission(allow, entry.request.permissionId, rememberType)
      if (sent) waitForResolution(id)
      else uncertain(id)
      return sent
    } catch { uncertain(id); return false }
  }
  const questionRespond: Requests['respondToDeepseekQuestion'] = async (questionId, response) => {
    if (entry.kind !== 'question' || questionId !== entry.request.questionId) return false
    const id = begin()
    if (id === null) return false
    try {
      const sent = await live.current.respondToDeepseekQuestion(questionId, response)
      if (sent) waitForResolution(id)
      else if (mounted.current && attempt.fail(id)) { setPhase(attempt.phase); setError(requestText('stale')) }
      return sent
    } catch (reason) {
      uncertain(id)
      throw reason
    }
  }
  return <section className={'global-request' + (hidden ? ' s2-request-hidden' : '')} data-request-key={entry.key} data-phase={phase} aria-label={uiFormat('{0} 的待处理请求', entry.source.name || ui('来源未标明'))}>
    {!inline && <button className="global-request__source" type="button" disabled={!entry.source.thread} onClick={() => { if (entry.source.thread) onOpenThread(entry.source.thread) }}
      data-tooltip={ui('打开来源聊天')}>{entry.source.thread ? `${ui('单聊')} · ${entry.source.name}` : ui('来源未标明')}</button>}
    <div className="s2-request-meta">
      <strong>{requestText(phase)}</strong>
      {entry.source.thread?.engine ? <span>{engineNames[entry.source.thread.engine]}</span> : null}
      {entry.source.thread?.cwd ? <span className="s2-request-meta__project">{requestText('project')} · {entry.source.thread.cwd}</span> : null}
      <time dateTime={observedAt.toISOString()}>{requestText('observed')} · {observedAt.toLocaleTimeString()}</time>
    </div>
    <fieldset className="global-request__fields" disabled={busy || entry.kind === 'codex' && remote.connection !== 'connected'}>
      {entry.kind === 'codex' ? <ServerRequestCard token={token} request={entry.request} source={null} sourceIsCurrent={false} onOpenSource={() => {}} onRespond={codexRespond} />
        : entry.kind === 'permission' ? <ClaudePermissionCard request={entry.request} onRespond={permissionRespond} />
          : <HarnessQuestionCard token={token} request={entry.request} onRespond={questionRespond} />}
    </fieldset>
    {phase === 'submitting' ? <p role="status">{ui('正在提交…')}</p> : null}
    {phase === 'unknown' ? <p className="s2-request-status" role="status">{requestText('uncertain')}
      <button type="button" onClick={() => { if (isLive()) { attempt.retry(); setPhase(attempt.phase); setError('') } else setError(requestText('stale')) }}>{requestText('retry')}</button>
    </p> : null}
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
  const [filter, setFilter] = useState<RequestPhase | 'all'>('all')
  const [phases, setPhases] = useState<Record<string, RequestPhase>>({})
  const updatePhase = useCallback((key: string, phase: RequestPhase) => setPhases((current) => current[key] === phase ? current : { ...current, [key]: phase }), [])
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
  useEffect(() => {
    const keys = new Set(entries.map((entry) => entry.key))
    setPhases((current) => Object.keys(current).some((key) => !keys.has(key))
      ? Object.fromEntries(Object.entries(current).filter(([key]) => keys.has(key))) : current)
  }, [entries])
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
    <label className="s2-request-filter">{requestText('filter')}<select value={filter} onChange={(event) => setFilter(event.target.value as RequestPhase | 'all')}>
      {(['all', 'pending', 'submitting', 'unknown', 'failed'] as const).map((value) => <option key={value} value={value}>{requestText(value)}</option>)}
    </select></label>
    <div className="global-requests__content">
      {remote.error ? <p className="global-request__error" role="alert">{remote.error}</p> : null}
      {modalEntries.length > 0 && filter !== 'all' && !modalEntries.some((entry) => (phases[entry.key] ?? 'pending') === filter) ? <p role="status">{requestText('empty')}</p> : null}
      {modalEntries.map((entry) => <RequestEntry key={entry.key} token={token} entry={entry} remote={remote} hidden={filter !== 'all' && (phases[entry.key] ?? 'pending') !== filter} onPhase={updatePhase} onOpenThread={(thread) => { setMinimized(true); onOpenThread(thread) }} />)}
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
