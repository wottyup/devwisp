import { memberKey } from './client'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronRight, FileText, Menu, Plus, RotateCcw, Settings2, Square, UsersRound, X } from '../../components/common/Icons'
import { EngineBrandIcon } from '../../components/EngineBrandIcon'
import type { ChatEngine, ComposerMenuOption } from '../../components/chatTypes'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../../lib/uiLanguage'
import { isSinglePaneLayout, mobileLayoutChangedEvent } from '../../lib/mobileLayout'
import { watchRemoteRead } from '../../lib/watchRemoteRead'
import {
  branches, control, groupEvents, history, jobStatus, readRound, refreshGroups, reworkCount, stageName,
  type Group, type HistoryPage, type Job, type Member, type MemberSettings, type MemberReasoningCatalogs, type Round,
} from './client'
import { GroupComposer, groupComposerSentEvent } from './GroupComposer'
import { TaskProgress, type ProgressView } from './TaskProgress'
import { QueuedRoundActions } from './QueuedMessageEditor'
import { publishGroupComposerRound } from './groupComposerFiles'
import { GroupJobElapsed } from './GroupJobElapsed'
import { GroupMessageImages } from './GroupMessageImages'
import { GroupMessageQuote } from './GroupMessageQuote'
import type { CodexDocumentAttachment, CodexImageAttachment } from '../../lib/devwispClient'
import { useGroupSplitResize } from './useGroupSplitResize'
import { leaderOnly, taskReview, workflowReviewJobs } from './workflowLinks'

function RoundMessage({ round, onInspect, token, groupName, onQuoteStart, onQuote }: {
  round: Round
  onInspect: (jobId?: string) => void
  token: string
  groupName: string
  onQuoteStart?: () => () => boolean
  onQuote?: (document: CodexDocumentAttachment, images: CodexImageAttachment[]) => boolean
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const tasks = branches(round)
  const leader = round.members[round.leader - 1]
  const latest = round.jobs.at(-1)!
  const report = round.jobs.filter(job => (job.stage === 'review' || job.stage === 'plan') && job.status === 'done').at(-1)
  const issue = round.jobs.find(job => job.status === 'blocked' || job.status === 'unknown')
  const finished = round.status === 'complete' || round.status === 'stopped'
  const idle = round.status === 'queued' || round.status === 'stopping' || round.status === 'stopped'
  const showRoundState = (job: Job) => idle && ['pending', 'running', 'sending'].includes(job.status)
  const state = {
    queued: '已排队', stopped: '已停止', stopping: '正在停止', blocked: '阻塞',
    complete: round.mode === 'chat' ? '已完成' : '验收通过',
    active: latest.stage === 'review' ? '负责人验收中' : latest.stage === 'plan' ? '负责人正在分工' : '进行中',
  }[round.status]
  const reviews = workflowReviewJobs(round)
  const finalReview = reviews.filter(job => job.stage === 'review' && !job.selfCheck).at(-1)
  const progress = round.mode === 'develop' ? summarizeProgress(round, tasks, reviews, finalReview, report, issue) : null
  const tone = round.status === 'blocked' && issue?.status !== 'unknown' ? 'blocked' : finalReview?.verdict === 'rework' ? 'rework'
    : round.status === 'complete' && finalReview?.status === 'done' && finalReview.verdict === 'accept' ? 'accepted' : undefined
  async function change(action: 'stop' | 'retry') {
    setBusy(true)
    setError('')
    try {
      await control(token, round, action)
    } catch (reason) {
      setError(reason instanceof Error ? uiMessage(reason.message) : ui('操作失败'))
    } finally {
      refreshGroups()
      setBusy(false)
    }
  }
  return <article className="wg-round" data-round-id={round.id}>
    <div className="wg-outgoing">
      <small>{round.mode === 'develop' && ui('派任务 · ')}
        {round.target ? '@' + round.members[round.target - 1].name : ui(round.mode === 'chat' ? '@全体成员' : '负责人分工')}
        {' · '}{new Date(round.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small>
      {round.text && <p>{round.text}</p>}
      <GroupMessageImages token={token} round={round} />
      {!!round.attachments?.some(item => item.kind === 'document') && <ul className="wg-round-attachments" aria-label={ui('附件')}>
        {round.attachments.filter(attachment => attachment.kind === 'document').map((attachment, index) => <li key={`${attachment.kind}:${index}`}>
          <FileText size={15} aria-hidden="true" /><span>{attachment.name}</span>
        </li>)}
      </ul>}
      {onQuote && onQuoteStart && <div className="wg-outgoing-quote"><GroupMessageQuote token={token} round={round}
        groupName={groupName} onQuoteStart={onQuoteStart} onQuote={onQuote} /></div>}
    </div>
    {round.mode === 'chat' ? round.jobs.filter(job => job.status !== 'superseded').map(job => {
      const member = round.members[job.member - 1]
      return <div className="wg-answer" key={job.id}>
        <EngineBrandIcon engine={member.engine} size={20} />
        <div><button type="button" className="wg-author" onClick={() => onInspect(job.id)}>
          {member.name}<small>{ui('任务进展')}</small><ChevronRight size={12} />
        </button>{job.brief && <p>{uiMessage(job.brief)}</p>}
        <small>{showRoundState(job) ? ui(state) : jobStatus(job)} <GroupJobElapsed job={job} /></small></div>
      </div>
    }) : <div className="wg-answer">
      <EngineBrandIcon engine={leader.engine} size={20} />
      <div>
        <strong className="wg-author">{leader.name}<small>{ui('负责人')}</small></strong>
        {report?.brief && <p>{report.brief}</p>}
        {report?.next && <p className="wg-next">{uiFormat('下一步 · {0}', report.next)}</p>}
        {!!tasks.length && <div className="wg-branches">
          {tasks.map(task => {
            const member = round.members[task.member - 1]
            const feedback = task.feedback && task.status !== 'done' ? uiFormat('返工 · {0}', task.feedback) : ''
            const progress = task.status === 'running' ? task.progress : ''
            const review = taskReview(round, task, finalReview)
            const taskStatus = task.status !== 'done' ? (showRoundState(task) ? ui(state) : jobStatus(task))
              : review ? review.selfCheck || review.invalidated ? jobStatus(review) : reviewStatusLabel(review) : ui('已交付')
            const statusJob = task.status === 'done' && review ? review : task
            const taskTone = statusJob.invalidated || statusJob.selfCheck || showRoundState(task) ? undefined
              : statusJob.status === 'blocked' ? 'blocked'
                : statusJob.verdict === 'rework' || Boolean(task.feedback && task.status !== 'done') ? 'rework'
                  : review && statusJob.status === 'done' && statusJob.verdict === 'accept' ? 'accepted' : undefined
            return <button type="button" key={task.id} onClick={() => onInspect(task.id)}>
              <EngineBrandIcon engine={member.engine} size={14} />
              <strong>{member.name}</strong>
              <span>{progress || feedback || (task.brief && uiMessage(task.brief)) || task.title}</span>
              <small data-tone={taskTone}>{taskStatus} <GroupJobElapsed job={task} /></small>
            </button>
          })}
        </div>}
        {issue && <p role="alert">{uiMessage(issue.brief ?? '')} {issue.next}</p>}
        {round.paused && <p>{ui('已自动返工两次，请核对后继续。')}</p>}
      </div>
    </div>}
    {progress && <button type="button" className="wg-progress-summary"
      title={ui('查看任务进展')} onClick={() => onInspect()} data-phase={progress.phase} data-tone={tone}>
      <i className="wg-dot" data-status={round.status} aria-hidden="true" />
      <span className="wg-progress-summary__copy" aria-live="polite" aria-atomic="true">
        <span className="wg-progress-summary__heading"><strong>{progress.phase}</strong>
          {progress.total > 0 && <small>{uiFormat('{0} / {1} 已交付', progress.delivered, progress.total)}</small>}</span>
        {progress.detail && <small className="wg-progress-summary__detail">{progress.detail}</small>}
      </span>
      <ChevronRight size={14} aria-hidden="true" />
    </button>}
    <div className="wg-actions">
      {round.status === 'blocked' && !round.jobs.some(job => job.status === 'unknown') &&
        <button type="button" disabled={busy} onClick={() => void change('retry')}><RotateCcw size={13} />{ui(round.paused ? '继续返工' : '重试')}</button>}
      {!finished && <button type="button" disabled={busy || round.status === 'stopping'} onClick={() => void change('stop')}>
        <Square size={11} />{ui(round.status === 'blocked' ? '结束本轮' : '停止')}
      </button>}
      {error && <span role="alert">{error}</span>}
      <QueuedRoundActions token={token} round={round} />
    </div>
  </article>
}

function summarizeProgress(round: Round, tasks: Job[], reviews: Job[], finalReview?: Job, report?: Job, issue?: Job) {
  const latest = (stage: Job['stage']) => round.jobs.filter(job => job.stage === stage && !job.invalidated
    && job.status !== 'superseded' && job.status !== 'stopped').at(-1)
  const plan = latest('plan')
  const activeReviews = reviews.filter(job => ['running', 'sending'].includes(job.status))
  const waitingReviews = reviews.filter(job => job.status === 'pending')
  const waitingPrerequisiteReviews = waitingReviews.filter(job => job.stage !== 'review')
  const running = tasks.filter(job => job.status === 'running' || job.status === 'sending')
  const awaitingMemberApproval = running.filter(job => job.phase === 'approval')
  const pending = tasks.filter(job => job.status === 'pending')
  const delivered = tasks.filter(job => job.status === 'done').length
  const reworkAttempt = Math.max(0, ...(running.length ? running : pending).map(reworkCount))
  const names = (jobs: Job[]) => jobs.map(job => round.members[job.member - 1]?.name).filter(Boolean).join('、')
  let phase: string
  let detail = ''

  if (round.status === 'queued') {
    phase = ui('已排队')
    detail = ui('等待分工开始')
  } else if (round.status === 'stopping') {
    phase = ui('正在停止')
  } else if (round.status === 'stopped') {
    phase = ui('已停止')
    detail = report?.brief ? uiMessage(report.brief) : ''
  } else if (round.status === 'blocked') {
    phase = issue?.status === 'unknown' ? ui('结果待核对') : round.paused ? ui('返工已暂停') : ui('阻塞')
    detail = issue?.next ? uiFormat('下一步 · {0}', issue.next)
      : issue?.brief ? uiMessage(issue.brief)
        : report?.next ? uiFormat('下一步 · {0}', report.next) : ''
  } else if (round.status === 'complete') {
    phase = round.mode === 'chat' ? ui('已完成')
      : finalReview?.verdict === 'accept' ? ui('验收通过') : ui('终审结果待核对')
    detail = report?.next ? uiFormat('下一步 · {0}', report.next) : report?.brief ? uiMessage(report.brief) : ''
  } else if ([plan, finalReview].some(job => job && ['running', 'sending'].includes(job.status) && job.phase === 'approval')) {
    const approval = [plan, finalReview].find(job => job && ['running', 'sending'].includes(job.status) && job.phase === 'approval')!
    phase = ui('负责人等待确认')
    detail = approval.progress ? uiMessage(approval.progress) : approval.brief ? uiMessage(approval.brief) : ui('等待负责人确认')
  } else if (activeReviews.length && running.length) {
    phase = ui('执行与审核并行')
    detail = uiFormat('执行成员：{0}', names(running))
  } else if (finalReview?.status === 'running' || finalReview?.status === 'sending') {
    phase = ui('总负责人终审中')
    detail = report?.next ? uiFormat('下一步 · {0}', report.next) : report?.brief ? uiMessage(report.brief) : ''
  } else if (activeReviews.length) {
    phase = uiFormat('{0}中', stageName(activeReviews[0]))
    detail = reviewSummary(round, activeReviews)
  } else if (waitingReviews.length && running.length) {
    phase = ui('执行与审核并行')
    detail = uiFormat('执行成员：{0}', names(running))
  } else if (waitingPrerequisiteReviews.length) {
    phase = uiFormat('等待{0}', stageName(waitingPrerequisiteReviews[0]))
    detail = reviewSummary(round, waitingPrerequisiteReviews)
  } else if (finalReview?.status === 'pending') {
    phase = ui('等待总负责人终审')
    detail = report?.next ? uiFormat('下一步 · {0}', report.next) : report?.brief ? uiMessage(report.brief) : ''
  } else if (waitingReviews.length) {
    phase = uiFormat('等待{0}', stageName(waitingReviews[0]))
    detail = reviewSummary(round, waitingReviews)
  } else if (tasks.length > 0 && delivered === tasks.length && !pending.length && !running.length) {
    phase = leaderOnly(round) ? ui('等待总负责人终审') : ui('等待前置审核')
    detail = ui('等待审核任务启动')
  } else if (plan && ['pending', 'sending', 'running'].includes(plan.status)) {
    phase = ui('负责人正在分工')
    detail = plan.progress ? uiMessage(plan.progress) : plan.brief ? uiMessage(plan.brief) : ui('等待分工开始')
  } else if (awaitingMemberApproval.length) {
    phase = ui('成员等待确认')
    detail = uiFormat('等待确认成员：{0}', names(awaitingMemberApproval))
    if (running.length > awaitingMemberApproval.length) {
      detail += ` · ${uiFormat('其他执行成员：{0}', names(running.filter(job => job.phase !== 'approval')))}`
    }
    if (pending.length) detail += ` · ${uiFormat('待执行成员：{0}', names(pending))}`
  } else if (running.length) {
    phase = reworkAttempt ? uiFormat('返工中 · 第 {0} 次', reworkAttempt) : ui('成员执行中')
    detail = uiFormat('执行成员：{0}', names(running))
    if (pending.length) detail += ` · ${uiFormat('待执行成员：{0}', names(pending))}`
  } else if (pending.length) {
    phase = reworkAttempt ? ui('等待返工') : ui('等待执行')
    detail = uiFormat('待执行成员：{0}', names(pending))
  } else {
    phase = ui('进行中')
    detail = report?.next ? uiFormat('下一步 · {0}', report.next) : report?.brief ? uiMessage(report.brief) : ''
  }

  const reviewProgress = round.reviewProgress
  if (reviewProgress) {
    const counts = uiFormat('{0} / {1} 已交付 · {2} 项通过', reviewProgress.delivered, reviewProgress.total, reviewProgress.approved)
    detail = detail ? `${counts} · ${detail}` : counts
  }
  const openReviews = [...activeReviews, ...waitingReviews]
  if (openReviews.length && (running.length || pending.length) && !detail.includes(reviewSummary(round, openReviews))) {
    detail = [detail, reviewSummary(round, openReviews)].filter(Boolean).join(' · ')
  }

  return { phase, detail, delivered, total: tasks.length }
}

function reviewStatusLabel(job: Job) {
  if (job.verdict === 'accept') return ui('已通过')
  if (job.verdict === 'rework') return ui('返工中')
  if (job.status === 'pending') return ui('待审核')
  if (job.status === 'running' || job.status === 'sending') return ui('审核中')
  return jobStatus(job)
}

function reviewSummary(round: Round, jobs: Job[]) {
  return jobs.map(job => `${stageName(job)}：${roundMemberName(round, job)} · ${reviewStatusLabel(job)}`).join('、')
}

function roundMemberName(round: Round, job: Job) {
  return round.members[job.member - 1]?.name ?? uiFormat('成员 {0}', job.member)
}

export function GroupChat({ token, groupId, settings, models, reasoning, onOpenMember, onEdit, onSidebar, onClose, onQuoteStart, onQuote, workspacePanelToggle, focusRequest, active = false, showActiveFrame = false, workflowFloating: workflowFloatingProp = false }: {
  token: string
  groupId: string
  settings: MemberSettings
  models: Record<ChatEngine, ComposerMenuOption[]>
  reasoning: MemberReasoningCatalogs
  onOpenMember: (member: Member) => void
  onEdit: (group: Group) => void
  onSidebar: () => void
  onClose: () => void
  onQuoteStart?: () => () => boolean
  onQuote?: (document: CodexDocumentAttachment, images: CodexImageAttachment[]) => boolean
  workspacePanelToggle?: ReactNode
  active?: boolean
  showActiveFrame?: boolean
  workflowFloating?: boolean
  focusRequest?: { roundId?: string; jobId?: string; requestId: number } | null
}) {
  useUiLanguage()
  const [page, setPage] = useState<HistoryPage>()
  const [error, setError] = useState('')
  const [older, setOlder] = useState(false)
  const [inspect, setInspect] = useState<{ roundId: string; jobId?: string; requestId: number }>()
  const [focusedRound, setFocusedRound] = useState<Round>()
  const [overviewOpen, setOverviewOpen] = useState(false)
  const [progressView, setProgressView] = useState<ProgressView>('overview')
  const [singlePane, setSinglePane] = useState(isSinglePaneLayout)
  const [narrowPane, setNarrowPane] = useState(false)
  const root = useRef<HTMLElement>(null)
  const stream = useRef<HTMLDivElement>(null)
  const [sharedComposerHost, setSharedComposerHost] = useState(false)
  const follow = useRef(true)
  const progressOpener = useRef<HTMLElement | null>(null)
  const overviewOpener = useRef<HTMLButtonElement>(null)
  const inspectRequestId = useRef(0)
  const roundReadController = useRef<AbortController | null>(null)
  const group = page?.group
  const progressOpen = overviewOpen || Boolean(inspect)
  useLayoutEffect(() => {
    setSharedComposerHost(Boolean(root.current?.closest('.remote-workspace--shared-composer')))
  }, [groupId])
  useEffect(() => {
    if (!sharedComposerHost) return
    const onMessageSent = (event: Event) => {
      const detail = (event as CustomEvent<{ groupId?: string }>).detail
      if (detail?.groupId === groupId) follow.current = true
    }
    window.addEventListener(groupComposerSentEvent, onMessageSent)
    return () => window.removeEventListener(groupComposerSentEvent, onMessageSent)
  }, [groupId, sharedComposerHost])
  useEffect(() => {
    if (!focusRequest?.roundId) return
    const controller = new AbortController()
    void readRound(token, groupId, focusRequest.roundId, controller.signal).then(round => {
      if (controller.signal.aborted) return
      setFocusedRound(round)
      setPage(current => current && { ...current, rounds: [...current.rounds.filter(item => item.id !== round.id), round] })
      setInspect({ roundId: round.id, jobId: focusRequest.jobId, requestId: ++inspectRequestId.current })
      setProgressView(round.mode === 'develop' ? 'workflow' : 'records')
    }).catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : ui('加载失败')) })
    return () => controller.abort()
  }, [token, groupId, focusRequest])
  const focusedRoundIsInPage = Boolean(focusedRound && page?.rounds.some(round => round.id === focusedRound.id))
  const selectedRound = page?.rounds.find(round => round.id === inspect?.roundId)
    ?? (focusedRound?.id === inspect?.roundId ? focusedRound : undefined)
  const workflowFloating = workflowFloatingProp || narrowPane
  const workflowRound = page?.rounds.filter(round => round.mode === 'develop').at(-1)
  const composerRound = page?.rounds.filter(round => round.status !== 'queued').at(-1)
  useEffect(() => publishGroupComposerRound(token, groupId, composerRound), [token, groupId, composerRound])
  const splitProgress = progressOpen && !singlePane && !workflowFloating
  const split = useGroupSplitResize(root, splitProgress)
  useEffect(() => {
    const updateLayout = () => setSinglePane(isSinglePaneLayout())
    window.addEventListener('resize', updateLayout)
    window.addEventListener('orientationchange', updateLayout)
    window.addEventListener(mobileLayoutChangedEvent, updateLayout)
    return () => {
      window.removeEventListener('resize', updateLayout)
      window.removeEventListener('orientationchange', updateLayout)
      window.removeEventListener(mobileLayoutChangedEvent, updateLayout)
    }
  }, [])
  useEffect(() => {
    const node = root.current
    if (!node) return
    const updateWidth = () => setNarrowPane(node.clientWidth < 760)
    updateWidth()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateWidth)
    observer?.observe(node)
    if (!observer) window.addEventListener('resize', updateWidth)
    return () => {
      observer?.disconnect()
      if (!observer) window.removeEventListener('resize', updateWidth)
    }
  }, [groupId])
  useEffect(() => watchRemoteRead(() => history(token, groupId), {
    events: [...groupEvents, `devwisp:workgroups.progress:${groupId}`],
    onValue: latest => {
      setError('')
      setPage(current => {
        if (!current || !latest.before) return latest
        const merged = new Map(current.rounds.map(round => [round.id, round]))
        for (const round of latest.rounds) merged.set(round.id, round)
        return { ...latest, rounds: [...merged.values()], before: current.before }
      })
    },
    onError: reason => setError(reason instanceof Error ? uiMessage(reason.message) : ui('加载失败')),
  }), [token, groupId])
  useEffect(() => {
    if (!focusedRound || focusedRoundIsInPage) return
    return watchRemoteRead(() => readRound(token, groupId, focusedRound.id), {
      events: [...groupEvents, `devwisp:workgroups.progress:${groupId}`],
      onValue: latest => setFocusedRound(current => current?.id === latest.id ? latest : current),
      onError: reason => setError(reason instanceof Error ? uiMessage(reason.message) : ui('加载失败')),
    })
  }, [token, groupId, focusedRound?.id, focusedRoundIsInPage])
  useEffect(() => () => roundReadController.current?.abort(), [])
  useLayoutEffect(() => {
    if (follow.current && stream.current) stream.current.scrollTop = stream.current.scrollHeight
  }, [page])
  async function loadOlder() {
    if (!page?.before || older) return
    setOlder(true)
    try {
      const previous = await history(token, groupId, page.before)
      follow.current = false
      setPage(current => current && { ...current, rounds: [...previous.rounds, ...current.rounds], before: previous.before })
    } catch (reason) {
      setError(reason instanceof Error ? uiMessage(reason.message) : ui('加载失败'))
    } finally {
      setOlder(false)
    }
  }
  function inspectRound(roundId: string, jobId?: string, requestedView?: 'workflow' | 'records') {
    if (!inspect) {
      const active = overviewOpen ? overviewOpener.current : document.activeElement
      progressOpener.current = active instanceof HTMLElement ? active : null
    }
    const requestId = ++inspectRequestId.current
    const round = page?.rounds.find(item => item.id === roundId)
      ?? (focusedRound?.id === roundId ? focusedRound : undefined)
    if (round) setProgressView(requestedView ?? (round.mode === 'develop' ? 'workflow' : 'records'))
    roundReadController.current?.abort()
    if (round) {
      setFocusedRound(round)
      setInspect({ roundId, jobId, requestId })
      return
    }
    const controller = new AbortController()
    roundReadController.current = controller
    setError('')
    void readRound(token, groupId, roundId, controller.signal).then(loaded => {
      if (controller.signal.aborted || requestId !== inspectRequestId.current) return
      setFocusedRound(loaded)
      setProgressView(requestedView ?? (loaded.mode === 'develop' ? 'workflow' : 'records'))
      setInspect({ roundId, jobId, requestId })
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? uiMessage(reason.message) : ui('加载失败'))
    })
  }
  function openTaskOverview() {
    if (!progressOpen) progressOpener.current = overviewOpener.current
    setInspect(undefined)
    setProgressView('overview')
    setOverviewOpen(true)
  }
  function changeProgressView(view: ProgressView) {
    setProgressView(view)
    if (view === 'overview') {
      setInspect(undefined)
      setOverviewOpen(true)
    }
  }
  function closeProgress() {
    setOverviewOpen(false)
    setInspect(undefined)
    const opener = progressOpener.current
    progressOpener.current = null
    window.requestAnimationFrame(() => {
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    })
  }
  return <section ref={root} style={splitProgress && split.left ? { '--wg-split-left': `${split.left}px` } as CSSProperties : undefined} className={`remote-workspace wg-chat${splitProgress ? ' wg-chat--workflow-open' : ''}${workflowFloating ? ' wg-chat--workflow-floating' : ''}${active && showActiveFrame ? ' conversation-pane--active' : ''}`}>
    {active && showActiveFrame && <span className="conversation-pane__breath" data-pane-border-breath-layer aria-hidden="true" />}
    <header className="wg-heading">
      <button type="button" className="icon-button menu-button" aria-label={ui('打开对话列表')} onClick={onSidebar}><Menu size={19} /></button>
      <UsersRound size={18} />
      <strong>{group?.name || ui('协作群聊')}</strong>
      {workspacePanelToggle}
      {group && <button type="button" className="wg-button" onClick={() => onEdit(group)} aria-label={ui('群聊设置')}>
        {uiFormat('{0} 位成员', group.members.length)}<Settings2 size={15} />
      </button>}
      {group?.leaderId && <button ref={overviewOpener} type="button" className={`wg-workflow-launcher${splitProgress ? ' wg-workflow-launcher--inline' : ''}`}
        aria-expanded={progressOpen} onClick={openTaskOverview}>
        {workflowRound && <i className="wg-dot" data-status={workflowRound.status} aria-hidden="true" />}
        {ui('查看全部任务')}
      </button>}
      <button type="button" className="icon-button" aria-label={ui('返回单聊')} onClick={onClose}><X size={16} /></button>
    </header>
    <div className="wg-conversation">
      <div ref={stream} className="wg-stream" onScroll={event => {
        const node = event.currentTarget
        follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80
      }}>
        <div>
          {error && <p role="alert">{error}</p>}
          {page?.before && <button type="button" className="wg-button" disabled={older} onClick={() => void loadOlder()}>{ui('加载更早的消息')}</button>}
          {page && !page.rounds.length && <div className="wg-welcome">
            <strong>{ui(page.group.members.length ? '群聊成员' : '群里还没有成员')}</strong>
            {page.group.members.map(member => <div key={memberKey(member)}>
              <EngineBrandIcon engine={member.engine} size={17} /><span>{member.name}</span>
              {memberKey(member) === group?.leaderId && <small>{ui('负责人')}</small>}
            </div>)}
            {page.group.leaderId && <p>{ui('选择成员讨论，或点“派任务”交给负责人分工验收。')}</p>}
          </div>}
          {page?.rounds.filter(round => round.status !== 'queued' && !(round.status === 'stopped' && (round.workflowVersion ?? 0) >= 3
            && round.jobs.length > 0 && round.jobs.every(job => job.status === 'stopped' && !job.startedAt && !job.turnId && !job.phase && !job.brief)))
            .map(round => <RoundMessage key={round.id} round={round} token={token} groupName={group?.name ?? ui('群聊')}
            onQuoteStart={onQuoteStart} onQuote={onQuote}
            onInspect={jobId => inspectRound(round.id, jobId)} />)}
          {group && !group.leaderId && <div className="wg-setup-invite">
            <p>{ui(group.members.length ? '确认成员模型后，指定一位群负责人。' : '拉入已有单聊，或为群成员新建会话。')}</p>
            <button className="wg-button wg-primary" type="button" onClick={() => onEdit(group)}>
              {group.members.length ? ui('继续设置') : <><Plus size={16} />{ui('添加成员')}</>}
            </button>
          </div>}
        </div>
      </div>
    </div>
    {group?.leaderId && !sharedComposerHost && <GroupComposer group={group} token={token} settings={settings} models={models} reasoning={reasoning}
      onSent={() => { follow.current = true; refreshGroups() }} />}
    {splitProgress && <div className="wg-splitter" role="separator" tabIndex={0} aria-orientation="vertical"
      aria-label={ui('调整聊天和任务面板宽度')} aria-valuemin={Math.round(split.min)} aria-valuemax={Math.round(split.max)} aria-valuenow={Math.round(split.left)}
      onPointerDown={split.onPointerDown} onPointerMove={split.onPointerMove} onKeyDown={split.onKeyDown} />}
    {progressOpen && <TaskProgress key={groupId} token={token} groupId={groupId} round={selectedRound} initialJob={inspect?.jobId}
      inspectionId={inspect?.requestId} view={progressView} onViewChange={changeProgressView}
      onInspectRound={(roundId, jobId, view) => inspectRound(roundId, jobId, view)}
      onClose={closeProgress} openMember={onOpenMember} inline={Boolean(splitProgress)} />}
  </section>
}
