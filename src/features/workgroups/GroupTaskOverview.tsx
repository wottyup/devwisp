import { memberKey } from './client'
import { useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, CircleAlert, GitMerge, LoaderCircle, RotateCcw, ShieldCheck, X } from 'lucide-react'
import { EngineBrandIcon, engineLabel } from '../../components/EngineBrandIcon'
import { ui, uiFormat, uiMessage } from '../../lib/uiLanguage'
import { watchRemoteRead } from '../../lib/watchRemoteRead'
import { branches, groupEvents, jobStatus, overview, stageName, type GroupOverview, type Job, type Member, type Round, type Team } from './client'
import { WorkflowViewport } from './WorkflowViewport'
import './WorkflowCanvas.css'
import './GroupTaskOverview.css'

type Tone = 'idle' | 'live' | 'delivered' | 'rework' | 'blocked' | 'approval' | 'merge'
type Point = { x: number; y: number }
type Size = { width: number; height: number }

const rootHeight = 112
const cardGap = 16
const rowGap = 18

function memberAt(members: Member[], index: number | undefined) {
  return index ? members[index - 1] : undefined
}

function toneOfJob(job?: Job): Tone {
  if (!job || job.invalidated || job.status === 'stopped' || job.status === 'superseded') return 'idle'
  if (job.externalObservation === 'unknown') return 'blocked'
  if (job.status === 'blocked' || job.status === 'unknown') return 'blocked'
  if (job.verdict === 'rework') return 'rework'
  if (job.phase === 'merging') return 'merge'
  if (job.phase === 'approval') return 'approval'
  if (job.status === 'done') return 'delivered'
  if (job.status === 'pending') return 'idle'
  return 'live'
}

function jobLabel(job: Job) {
  if (job.invalidated || job.status === 'blocked' || job.status === 'unknown') return jobStatus(job)
  if (job.phase === 'merging') return ui('正在检查合并')
  if (job.phase === 'approval') return jobStatus(job)
  if (job.stage === 'review' && ['running', 'sending'].includes(job.status)) return ui('总负责人正在终审')
  if (job.stage === 'requirementReview' && ['running', 'sending'].includes(job.status)) return ui('需求负责人正在复审')
  if (['branchReview', 'teamReview'].includes(job.stage) && ['running', 'sending'].includes(job.status)) return ui('任务负责人正在复审')
  if (job.verdict === 'accept') return ui('已通过')
  if (job.verdict === 'rework') return ui('已打回')
  if (['branchReview', 'requirementReview', 'teamReview', 'review'].includes(job.stage) && job.status === 'pending') return ui('等待审核')
  return jobStatus(job)
}

function toneLabel(tone: Tone) {
  return ui({
    idle: '等待执行', live: '执行中', delivered: '验收通过', rework: '返工中', blocked: '阻塞',
    approval: '等待确认', merge: '合并检查',
  }[tone])
}

function teamTone(team: Team): Tone {
  return ({
    pending: 'idle', working: 'live', reviewing: 'approval', accepted: 'delivered',
    blocked: 'blocked', rework: 'rework', stopped: 'idle',
  } as const)[team.status]
}

function mergeLabel(round: Round) {
  const status = round.mergeCheck?.status
  if (!status) return ''
  return ui({ pending: '等待合并检查', passed: '合并检查通过', merged: '已合并', conflict: '合并冲突', blocked: '合并受阻' }[status])
}

function requirementState(round: Round, teams: Team[]): { tone: Tone; label: string } {
  const jobs = round.jobs.filter(job => job.status !== 'superseded' && job.status !== 'stopped')
  const topReview = currentTotalReview(round)
  const merging = jobs.some(job => job.phase === 'merging')
  const workRunning = jobs.some(job => job.stage === 'work' && ['running', 'sending'].includes(job.status))
  const activeReviews = jobs.filter(job => ['branchReview', 'teamReview', 'requirementReview', 'review'].includes(job.stage)
    && ['pending', 'running', 'sending'].includes(job.status))
  if (round.mergeCheck?.status === 'conflict' || round.mergeCheck?.status === 'blocked'
    || round.status === 'blocked' || jobs.some(job => job.status === 'blocked' || job.status === 'unknown')
    || teams.some(team => team.status === 'blocked')) return { tone: 'blocked', label: ui('阻塞') }
  if (merging) return { tone: 'merge', label: ui('正在检查合并') }
  if (teams.some(team => isTeamReworking(round, team)) || topReview?.verdict === 'rework') {
    return { tone: 'rework', label: ui('返工中') }
  }
  if (workRunning && activeReviews.length) return { tone: 'approval', label: ui('执行与审核并行') }
  if (jobs.some(job => job.phase === 'approval' && ['running', 'sending'].includes(job.status))) {
    return { tone: 'approval', label: ui('等待确认') }
  }
  if (topReview && ['running', 'sending'].includes(topReview.status)) return { tone: 'approval', label: ui('总负责人正在终审') }
  if (jobs.some(job => job.stage === 'requirementReview' && ['running', 'sending'].includes(job.status))) {
    return { tone: 'approval', label: ui('需求负责人正在复审') }
  }
  if (jobs.some(job => ['branchReview', 'teamReview'].includes(job.stage) && ['running', 'sending'].includes(job.status))) {
    return { tone: 'approval', label: ui('任务负责人正在复审') }
  }
  if (workRunning) return { tone: 'live', label: ui('执行中') }
  if (jobs.some(job => ['running', 'sending'].includes(job.status))) return { tone: 'live', label: ui('执行中') }
  if (topReview?.status === 'pending') return { tone: 'approval', label: ui('等待总负责人终审') }
  if (jobs.some(job => job.stage === 'requirementReview' && job.status === 'pending')) {
    return { tone: 'approval', label: ui('等待需求负责人复审') }
  }
  if (jobs.some(job => ['branchReview', 'teamReview'].includes(job.stage) && job.status === 'pending')) {
    return { tone: 'approval', label: ui('等待任务负责人复审') }
  }
  if (round.mergeCheck?.status === 'pending') return { tone: 'merge', label: mergeLabel(round) }
  if (round.status === 'complete' && topReview?.verdict === 'accept') return { tone: 'delivered', label: ui('验收通过') }
  if (round.status === 'complete' && round.mode === 'develop') return { tone: 'approval', label: ui('终审结果待核对') }
  if (round.status === 'queued' || jobs.some(job => job.status === 'pending') || teams.some(team => team.status === 'pending')) {
    return { tone: 'idle', label: ui('等待执行') }
  }
  if (round.status === 'complete') return { tone: 'delivered', label: ui('已完成') }
  if (round.status === 'stopped' || round.status === 'stopping') return { tone: 'idle', label: ui('已停止') }
  return { tone: 'idle', label: ui('等待执行') }
}

function overallState(overview: GroupOverview): { tone: Tone; label: string } {
  const rounds = overview.requirements
  if (overview.totalReview.status === 'blocked' || rounds.some(round => round.status === 'blocked')
    || overview.teams.some(team => team.status === 'blocked')) return { tone: 'blocked', label: ui('阻塞') }
  if (rounds.some(round => currentTotalReview(round)?.verdict === 'rework'
    || overview.teams.filter(team => team.roundId === round.id).some(team => isTeamReworking(round, team)))) {
    return { tone: 'rework', label: ui('返工中') }
  }
  const workRunning = rounds.some(round => round.jobs.some(job => ['plan', 'work'].includes(job.stage)
    && ['running', 'sending'].includes(job.status)))
  const openReview = rounds.some(round => round.jobs.some(job => ['branchReview', 'teamReview', 'requirementReview', 'review'].includes(job.stage)
    && ['pending', 'running', 'sending'].includes(job.status)))
  const reviewRunning = rounds.some(round => round.jobs.some(job => ['branchReview', 'teamReview', 'requirementReview', 'review'].includes(job.stage)
    && ['running', 'sending'].includes(job.status)))
  if (workRunning && openReview) return { tone: 'approval', label: ui('执行与审核并行') }
  if (rounds.some(round => round.jobs.some(job => job.stage === 'review' && ['running', 'sending'].includes(job.status)))) {
    return { tone: 'approval', label: ui('总负责人正在终审') }
  }
  if (rounds.some(round => round.jobs.some(job => job.stage === 'requirementReview' && ['running', 'sending'].includes(job.status)))) {
    return { tone: 'approval', label: ui('需求负责人正在复审') }
  }
  if (rounds.some(round => round.jobs.some(job => ['branchReview', 'teamReview'].includes(job.stage) && ['running', 'sending'].includes(job.status)))) {
    return { tone: 'approval', label: ui('任务负责人正在复审') }
  }
  if (rounds.some(round => round.jobs.some(job => job.phase === 'approval' && ['running', 'sending'].includes(job.status)))) {
    return { tone: 'approval', label: ui('等待确认') }
  }
  if (rounds.some(round => round.jobs.some(job => job.phase === 'merging'))) return { tone: 'merge', label: ui('正在检查合并') }
  if (workRunning || overview.resources.running > 0 && !reviewRunning) {
    return { tone: 'live', label: ui('执行中') }
  }
  const waitingForReview = rounds.some(round => round.jobs.some(job => job.stage === 'review' && job.status === 'pending'))
  const waitingForRequirementReview = rounds.some(round => round.jobs.some(job => job.stage === 'requirementReview' && job.status === 'pending'))
  const waitingForTaskReview = rounds.some(round => round.jobs.some(job => ['branchReview', 'teamReview'].includes(job.stage) && job.status === 'pending'))
  const hasPendingReview = waitingForReview || waitingForRequirementReview || waitingForTaskReview
  const queuedWork = rounds.some(round => round.status === 'queued' || round.jobs.some(job => job.status === 'pending'
    && !['branchReview', 'teamReview', 'requirementReview', 'review'].includes(job.stage)))
  if (queuedWork && hasPendingReview) return { tone: 'approval', label: ui('执行与审核并行') }
  if (!queuedWork && waitingForReview) return { tone: 'approval', label: ui('等待总负责人终审') }
  if (!queuedWork && waitingForRequirementReview) return { tone: 'approval', label: ui('等待需求负责人复审') }
  if (!queuedWork && waitingForTaskReview) return { tone: 'approval', label: ui('等待任务负责人复审') }
  if (rounds.some(round => round.mergeCheck?.status === 'pending')) return { tone: 'merge', label: ui('等待合并检查') }
  if (queuedWork || overview.totalReview.pending > 0) {
    return { tone: 'idle', label: ui('等待执行') }
  }
  if (rounds.length > 0 && rounds.every(round => round.status === 'complete' && currentTotalReview(round)?.verdict === 'accept')) {
    return { tone: 'delivered', label: ui('全部需求验收通过') }
  }
  if (!rounds.length && overview.totalReview.accepted > 0) return { tone: 'delivered', label: ui('验收通过') }
  return { tone: 'idle', label: rounds.length ? ui('等待执行') : ui('暂无活动需求') }
}

function Connection({ from, to, tone, pulse, index }: {
  from: Point
  to: Point
  tone: Tone
  pulse: boolean
  index: number
}) {
  const mid = (from.y + to.y) / 2
  const path = `M ${from.x} ${from.y} C ${from.x} ${mid}, ${to.x} ${mid}, ${to.x} ${to.y}`
  return <g className="wg-wire" data-tone={tone}>
    <path className="wg-wire-track" d={path} />
    {pulse && <g className="wg-pulse" style={{ animationDelay: `${-index * .43}s` }}>
      <path d={path} pathLength="100" strokeDasharray="18 82" strokeWidth="4" opacity=".2" />
      <path d={path} pathLength="100" strokeDasharray="10 90" strokeWidth="3" opacity=".6" />
      <path d={path} pathLength="100" strokeDasharray="3 97" strokeWidth="3" />
    </g>}
    <circle cx={from.x} cy={from.y} r="3" />
    <circle cx={to.x} cy={to.y} r="3" />
  </g>
}

function memberName(members: Member[], index: number | undefined) {
  return memberAt(members, index)?.name ?? ui('待分配')
}

function MemberLine({ member, label, status, tone, detail, onClick }: {
  member?: Member
  label: string
  status: string
  tone: Tone
  detail?: string
  onClick?: () => void
}) {
  const content = <>
    {member && <EngineBrandIcon engine={member.engine} size={17} />}
    <span className="wg-overview-person-copy">
      <strong>{label}</strong>
      {detail ? <small>{detail}</small> : member && <small>{member.model || engineLabel(member.engine)}</small>}
    </span>
    <span className="wg-overview-status" data-tone={tone}>{status}</span>
    {onClick && <ChevronRight size={15} />}
  </>
  return onClick
    ? <button type="button" className="wg-overview-person wg-overview-person--action" onClick={onClick}>{content}</button>
    : <div className="wg-overview-person">{content}</div>
}

function workForTeam(round: Round, team: Team) {
  return round.jobs.filter(job => job.stage === 'work' && job.teamId === team.id)
}

function reviewForTeam(round: Round, team: Team) {
  const workIds = new Set(workForTeam(round, team).map(job => job.id))
  return round.jobs.filter(job => job.stage === 'teamReview' && job.teamId === team.id
    || job.stage === 'branchReview' && (job.teamId === team.id || workIds.has(job.parentReviewId ?? '')))
}

function isTeamReworking(round: Round, team: Team) {
  const reviews = reviewForTeam(round, team).filter(job => job.status !== 'superseded' && job.status !== 'stopped')
  return team.status === 'rework' || reviews.at(-1)?.verdict === 'rework'
}

function currentTotalReview(round: Round) {
  return round.jobs.filter(job => job.stage === 'review' && job.status !== 'superseded' && job.status !== 'stopped').at(-1)
}

function TeamBranch({ round, team, onInspect }: {
  round: Round
  team: Team
  onInspect: (roundId: string, jobId?: string, view?: 'workflow' | 'records') => void
}) {
  const jobs = workForTeam(round, team)
  const reviews = reviewForTeam(round, team)
  const lead = memberAt(round.members, team.leader)
  const assigned = [...new Set(team.members)].filter(number => number !== team.leader)
  const tone = isTeamReworking(round, team) ? 'rework' : teamTone(team)
  return <section className="wg-overview-team" data-tone={tone}>
    <header className="wg-overview-team__head">
      <span className="wg-overview-branch-mark" aria-hidden="true" />
      <span className="wg-overview-team__copy">
        <strong title={team.title}>{team.title || ui('任务团队')}</strong>
        <small>{uiFormat('任务负责人：{0}', lead?.name ?? ui('待分配'))}</small>
      </span>
      <span className="wg-overview-status" data-tone={tone}>{toneLabel(tone)}</span>
    </header>
    <div className="wg-overview-team__body">
      {jobs.length ? jobs.map(job => {
        const member = memberAt(round.members, job.member)
        const jobTone = toneOfJob(job)
        return <MemberLine key={job.id} member={member} label={member?.name ?? uiFormat('成员 {0}', job.member)}
          status={jobLabel(job)} tone={jobTone}
          detail={uiMessage((job.status === 'blocked' && job.next) || job.brief || job.progress || job.title || job.feedback || stageName(job))}
          onClick={() => onInspect(round.id, job.id, 'records')} />
      }) : assigned.length ? assigned.map(number => {
        const member = memberAt(round.members, number)
        return <MemberLine key={number} member={member} label={member?.name ?? uiFormat('成员 {0}', number)}
          status={ui('等待执行')} tone="idle" detail={ui('等待任务负责人派发分支')} />
      }) : <p className="wg-overview-empty-line">{ui('等待任务负责人安排开发成员')}</p>}
      {reviews.map(job => {
        const member = memberAt(round.members, job.member)
        const jobTone = toneOfJob(job)
        return <MemberLine key={job.id} member={member} label={uiFormat('{0} · {1}', stageName(job), member?.name ?? ui('待分配'))}
          status={jobLabel(job)} tone={jobTone} detail={uiMessage(job.brief || job.progress || job.feedback || '')}
          onClick={() => onInspect(round.id, job.id, 'records')} />
      })}
    </div>
  </section>
}

function RequirementCard({ round, teams, expanded, height, width, onToggle, onInspect }: {
  round: Round
  teams: Team[]
  expanded: boolean
  height: number
  width: number
  onToggle: () => void
  onInspect: (roundId: string, jobId?: string, view?: 'workflow' | 'records') => void
}) {
  const title = round.requirement?.title || round.text || ui('未命名需求')
  const state = requirementState(round, teams)
  const coordinator = memberAt(round.members, round.requirement?.coordinator ?? round.leader)
  const workJobs = branches(round)
  const developers = [...new Set(workJobs.map(job => job.member))].map(number => memberAt(round.members, number)).filter((member): member is Member => Boolean(member))
  const requirementReviews = round.jobs.filter(job => job.stage === 'requirementReview')
  const totalReviews = round.jobs.filter(job => job.stage === 'review')
  const merge = mergeLabel(round)
  return <article className="wg-overview-demand" data-tone={state.tone} data-round-id={round.id}
    style={{ left: 0, top: 0, width, height }} aria-label={title}>
    <header className="wg-overview-demand__head">
      <span className="wg-overview-demand__state" data-tone={state.tone} aria-label={state.label}>
        {state.tone === 'blocked' ? <CircleAlert size={15} /> : state.tone === 'rework' ? <RotateCcw size={15} />
          : state.tone === 'approval' ? <ShieldCheck size={15} /> : state.tone === 'merge' ? <GitMerge size={15} />
            : state.tone === 'live' ? <LoaderCircle size={15} className="wg-overview-spinner" />
              : state.tone === 'delivered' ? <Check size={15} /> : <i />}
      </span>
      <span className="wg-overview-demand__title">
        <strong title={title}>{title}</strong>
        <small>{state.label}{merge && state.tone !== 'merge' ? ` · ${merge}` : ''}</small>
      </span>
      <button type="button" className="wg-overview-open" onClick={() => onInspect(round.id, undefined, 'workflow')} title={ui('打开完整工作流')}>
        {ui('工作流')}<ChevronRight size={14} />
      </button>
      <button type="button" className="wg-overview-expand" aria-label={uiFormat('{0}：{1}', expanded ? ui('收起需求详情') : ui('展开需求详情'), title)}
        aria-expanded={expanded} onClick={onToggle} title={expanded ? ui('收起详情') : ui('展开详情')}>
        <ChevronDown size={16} />
      </button>
    </header>
    <div className="wg-overview-demand__owner">
      <EngineBrandIcon engine={coordinator?.engine ?? 'codex'} size={17} />
      <span><small>{ui('需求负责人')}</small><strong>{coordinator?.name ?? ui('待分配')}</strong></span>
      <span className="wg-overview-count">{teams.length ? uiFormat('{0} 个任务团队 · {1} 位开发成员', teams.length, developers.length)
        : uiFormat('{0} 位成员', developers.length)}
        {round.reviewProgress && ` · ${uiFormat('{0} 项通过', round.reviewProgress.approved)}`}</span>
    </div>
    {!expanded && <div className="wg-overview-demand__peek">
      <div className="wg-overview-team-leads">
        {teams.slice(0, 2).map(team => {
          const lead = memberAt(round.members, team.leader)
          return <span key={team.id} title={`${team.title} · ${lead?.name ?? ui('待分配')}`}>
            {lead && <EngineBrandIcon engine={lead.engine} size={14} />}{lead?.name ?? ui('待分配')}
          </span>
        })}
        {teams.length > 2 && <small>{uiFormat('另有 {0} 个团队', teams.length - 2)}</small>}
        {!teams.length && <small>{workJobs.length
          ? uiFormat('{0} / {1} 已交付', workJobs.filter(job => job.status === 'done').length, workJobs.length)
          : ui('等待负责人分工')}</small>}
      </div>
      <div className="wg-overview-developers">
        {developers.slice(0, 3).map(member => <span key={memberKey(member)} title={member.name}>
          <EngineBrandIcon engine={member.engine} size={15} />{member.name}
        </span>)}
        {developers.length > 3 && <small>{uiFormat('另有 {0} 位', developers.length - 3)}</small>}
        {!developers.length && <small>{ui('尚未分配开发成员')}</small>}
      </div>
    </div>}
    {expanded && <div className="wg-overview-demand__details">
      {teams.length ? teams.map(team => <TeamBranch key={team.id} round={round} team={team} onInspect={onInspect} />)
        : <div className="wg-overview-flat-jobs">
          {round.jobs.filter(job => job.stage === 'plan' || job.stage === 'work' || job.stage === 'branchReview' || job.stage === 'teamReview')
            .map(job => <MemberLine key={job.id} member={memberAt(round.members, job.member)}
              label={uiFormat('{0} · {1}', stageName(job), memberName(round.members, job.member))}
              status={jobLabel(job)} tone={toneOfJob(job)}
              detail={uiMessage((job.status === 'blocked' && job.next) || job.brief || job.progress || job.title || job.feedback || '')}
              onClick={() => onInspect(round.id, job.id, 'records')} />)}
        </div>}
      {!!requirementReviews.length && <section className="wg-overview-total-checkpoint">
        <header><ShieldCheck size={15} /><strong>{ui('需求负责人复审')}</strong></header>
        {requirementReviews.map(job => <MemberLine key={job.id} member={memberAt(round.members, job.member)}
          label={memberName(round.members, job.member)} status={jobLabel(job)} tone={toneOfJob(job)}
          detail={uiMessage(job.brief || job.progress || job.title || job.feedback || '')}
          onClick={() => onInspect(round.id, job.id, 'records')} />)}
      </section>}
      {!!totalReviews.length && <section className="wg-overview-total-checkpoint">
        <header><ShieldCheck size={15} /><strong>{ui('总负责人终审')}</strong></header>
        {totalReviews.map(job => <MemberLine key={job.id} member={memberAt(round.members, job.member)}
          label={memberName(round.members, job.member)} status={jobLabel(job)} tone={toneOfJob(job)}
          detail={uiMessage(job.brief || job.progress || job.title || job.feedback || '')}
          onClick={() => onInspect(round.id, job.id, 'records')} />)}
      </section>}
      {round.mergeCheck && <div className="wg-overview-merge-check" data-tone={round.mergeCheck.status === 'conflict' || round.mergeCheck.status === 'blocked' ? 'blocked' : round.mergeCheck.status === 'merged' || round.mergeCheck.status === 'passed' ? 'delivered' : 'merge'}>
        <GitMerge size={15} /><strong>{merge}</strong>
        {round.mergeCheck.evidence && <small title={uiMessage(round.mergeCheck.evidence)}>{uiMessage(round.mergeCheck.evidence)}</small>}
      </div>}
      <button type="button" className="wg-overview-records" onClick={() => onInspect(round.id, undefined, 'records')}>
        {ui('查看工作流和操作记录')}<ChevronRight size={14} />
      </button>
    </div>}
  </article>
}

export function GroupTaskOverview({ token, groupId, onInspect, onClose, source }: {
  token: string
  groupId: string
  onInspect: (roundId: string, jobId?: string, view?: 'workflow' | 'records') => void
  onClose?: () => void
  source?: { data?: GroupOverview; error: string }
}) {
  const host = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 })
  const [localData, setData] = useState<GroupOverview>()
  const [localError, setError] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [refreshKey, setRefreshKey] = useState(0)

  useLayoutEffect(() => {
    const node = host.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width && height) setViewport({ width, height })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    setData(undefined)
    setError('')
    setExpanded(new Set())
  }, [token, groupId])

  useLayoutEffect(() => {
    if (source) return
    return watchRemoteRead(() => overview(token, groupId), {
      events: [...groupEvents, `devwisp:workgroups.progress:${groupId}`],
      onValue: value => { setData(value); setError('') },
      onError: reason => setError(reason instanceof Error ? uiMessage(reason.message) : ui('加载失败')),
    })
  }, [token, groupId, refreshKey, Boolean(source)])

  const data = source ? source.data : localData
  const error = source ? source.error : localError
  function refresh() {
    if (source) window.dispatchEvent(new Event(`devwisp:workgroups.progress:${groupId}`))
    else setRefreshKey(value => value + 1)
  }

  const rounds = data?.requirements ?? []
  const columns = viewport.width >= 900 && rounds.length > 1 ? 2 : 1
  const cardWidth = columns === 2 ? Math.min(460, Math.floor((viewport.width - cardGap - 24) / 2))
    : Math.max(300, Math.min(560, Math.floor(viewport.width - 24)))
  const gridWidth = columns * cardWidth + (columns - 1) * cardGap
  const cardHeights = rounds.map(round => expanded.has(round.id) ? 410 : 174)
  const rowTops: number[] = []
  let graphHeight = rootHeight + 34
  for (let row = 0; row < Math.ceil(rounds.length / columns); row++) {
    rowTops[row] = graphHeight
    const rowHeight = Math.max(...cardHeights.slice(row * columns, row * columns + columns), 174)
    graphHeight += rowHeight + rowGap
  }
  if (!rounds.length) graphHeight += 120
  const teamsByRound = new Map<string, Team[]>()
  for (const team of data?.teams ?? []) {
    const entries = teamsByRound.get(team.roundId) ?? []
    entries.push(team)
    teamsByRound.set(team.roundId, entries)
  }
  const positions = rounds.map((round, index) => ({
    round,
    x: (index % columns) * (cardWidth + cardGap),
    y: rowTops[Math.floor(index / columns)],
    height: cardHeights[index],
    teams: teamsByRound.get(round.id) ?? [],
  }))
  const state = data ? overallState(data) : { tone: 'idle' as const, label: ui('加载中…') }
  const owner = data?.group.members.find(member => memberKey(member) === data.totalReview.coordinator)
    ?? data?.group.members.find(member => memberKey(member) === data.group.leaderId)
  const rootCenter = gridWidth / 2

  return <section className="wg-overview" aria-label={ui('群任务总览')}>
    <header className="wg-overview-header">
      <div className="wg-overview-header__copy">
        <strong>{ui('工作流总览')}</strong>
        {data && <small>{uiFormat('{0} 项需求 · {1} 位成员', rounds.length, data.group.members.length)}</small>}
      </div>
      {data && <span className="wg-overview-resources" title={uiFormat('并发 {0} · 成员 {1}', data.resources.concurrency, data.resources.memberCount)}>
        <span data-tone={state.tone} aria-hidden="true" />
        {uiFormat('{0} / {1} 执行中', data.resources.running, data.resources.concurrency)}
      </span>}
      <button type="button" className="wg-overview-header__refresh" aria-label={ui('刷新任务总览')}
        title={ui('刷新任务总览')} onClick={refresh}><RotateCcw size={15} /></button>
      {onClose && <button type="button" className="wg-overview-header__close" aria-label={ui('关闭')} title={ui('关闭')} onClick={onClose}><X size={16} /></button>}
    </header>
    {error && <div className="wg-overview-error" role="alert">{error}<button type="button" onClick={refresh}>{ui('重试')}</button></div>}
    <div className="wg-overview-workspace">
      <div ref={host} className="wg-canvas wg-overview-canvas">
        {viewport.width > 0 && data && <WorkflowViewport key={`${Math.round(viewport.width)}:${Math.round(viewport.height)}`}
          viewport={viewport} graph={{ width: gridWidth, height: graphHeight }}>
          <svg className="wg-connectors wg-overview-connectors" width={gridWidth} height={graphHeight} aria-hidden="true">
            {positions.map(({ round, x, y }, index) => {
              const state = requirementState(round, teamsByRound.get(round.id) ?? [])
              return <Connection key={round.id} from={{ x: rootCenter, y: rootHeight }}
                to={{ x: x + cardWidth / 2, y }} tone={state.tone}
                pulse={state.tone === 'live' || state.tone === 'approval' || state.tone === 'merge'} index={index} />
            })}
          </svg>
          <section className="wg-overview-root" data-tone={state.tone} style={{ left: 0, top: 0, width: gridWidth, height: rootHeight }}>
            <span className="wg-overview-root__icon" data-tone={state.tone}>
              {state.tone === 'blocked' ? <CircleAlert size={18} /> : state.tone === 'rework' ? <RotateCcw size={18} />
                : state.tone === 'approval' ? <ShieldCheck size={18} /> : state.tone === 'merge' ? <GitMerge size={18} />
                  : state.tone === 'live' ? <LoaderCircle size={18} className="wg-overview-spinner" />
                    : state.tone === 'delivered' ? <Check size={18} /> : <i />}
            </span>
            <div className="wg-overview-root__copy">
              <small>{ui('总负责人')} · {state.label}</small>
              <strong>{owner?.name ?? ui('尚未指定总负责人')}</strong>
            </div>
            {owner && <EngineBrandIcon engine={owner.engine} size={24} />}
            <div className="wg-overview-root__acceptance">
              <strong>{ui('逐级验收')}</strong>
              <span>{uiFormat('{0} 项待处理 · {1} 项已通过', data!.totalReview.pending, data!.totalReview.accepted)}</span>
            </div>
            <div className="wg-overview-root__capacity">
              <strong>{data!.resources.running}<small> / {data!.resources.concurrency}</small></strong>
              <span>{ui('并行执行')}</span>
            </div>
          </section>
          {positions.map(({ round, x, y, height, teams }) => <div key={round.id} className="wg-overview-demand-slot"
            style={{ left: x, top: y, width: cardWidth, height }}>
            <RequirementCard round={round} teams={teams} expanded={expanded.has(round.id)} height={height} width={cardWidth}
              onToggle={() => setExpanded(current => {
                const next = new Set(current)
                if (next.has(round.id)) next.delete(round.id)
                else next.add(round.id)
                return next
              })} onInspect={onInspect} />
          </div>)}
          {!rounds.length && <div className="wg-overview-empty" style={{ left: 0, top: rootHeight + 48, width: gridWidth }}>
            <ShieldCheck size={22} /><strong>{ui('当前没有活动需求')}</strong>
            <span>{ui('新派发的群任务会显示在这里。')}</span>
          </div>}
        </WorkflowViewport>}
        {!data && !error && <div className="wg-overview-loading"><LoaderCircle size={20} className="wg-overview-spinner" />{ui('正在读取群任务…')}</div>}
      </div>
    </div>
  </section>
}
