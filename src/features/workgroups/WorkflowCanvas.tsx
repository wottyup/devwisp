import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight, RotateCcw, ShieldCheck } from '../../components/common/Icons'
import { EngineBrandIcon, engineLabel } from '../../components/EngineBrandIcon'
import { ui, uiFormat, uiMessage } from '../../lib/uiLanguage'
import { branches, jobStatus, stageName, type Job, type Member, type Round } from './client'
import { WorkflowViewport } from './WorkflowViewport'
import { leaderOnly, workflowLinks, workflowReviewInfo, workflowReviewJobs, type WorkflowLink, type WorkflowTone } from './workflowLinks'
import './WorkflowCanvas.css'

const nodeWidth = 224
const nodeHeight = 120
const columnGap = 104
const gutter = 42
type Point = { x: number; y: number }
type Tone = WorkflowTone
const reviewStages: Job['stage'][] = ['branchReview', 'teamReview', 'requirementReview', 'review']

function toneOf(job?: Job): Tone {
  if (!job || job.invalidated || job.status === 'stopped' || job.status === 'superseded') return 'idle'
  if (job.status === 'blocked' || job.status === 'unknown' || job.phase === 'approval' && job.status === 'running') return 'blocked'
  if (job.verdict === 'rework') return 'rework'
  if (job.status === 'done') return 'delivered'
  if (job.status === 'pending') return 'idle'
  return job.feedback ? 'rework' : 'live'
}

function workflowStatus(job?: Job, waiting = '') {
  if (!job) return waiting
  if (job.invalidated || job.status === 'blocked' || job.status === 'unknown') return jobStatus(job)
  if (job.verdict === 'accept') return ui('已通过')
  if (job.verdict === 'rework') return ui('已打回')
  if (reviewStages.includes(job.stage) && job.status === 'pending') return ui('待审核')
  return jobStatus(job)
}

function Link({ from, to, tone, pulse, reverse, index, link }: {
  from: Point
  to: Point
  tone: Tone
  pulse: boolean
  reverse?: boolean
  index: number
  link: WorkflowLink
}) {
  const backwards = to.x < from.x
  const startX = from.x + (backwards ? 0 : nodeWidth)
  const endX = to.x + (backwards ? nodeWidth : 0)
  const y1 = from.y + nodeHeight / 2
  const y2 = to.y + nodeHeight / 2
  const controlX = (startX + endX) / 2
  const d = `M ${startX} ${y1} C ${controlX} ${y1}, ${controlX} ${y2}, ${endX} ${y2}`
  return <g className="wg-wire" data-tone={tone} data-reverse={reverse || undefined}
    data-from={link.from} data-to={link.to} data-kind={link.kind}>
    <path className="wg-wire-track" d={d} />
    {pulse && <g className="wg-pulse" style={{ animationDelay: `${-index * .43}s` }}>
      <path d={d} pathLength="100" strokeDasharray="18 82" strokeWidth="4" opacity=".2" />
      <path d={d} pathLength="100" strokeDasharray="10 90" strokeWidth="3" opacity=".6" />
      <path d={d} pathLength="100" strokeDasharray="3 97" strokeWidth="3" />
    </g>}
    <circle cx={startX} cy={y1} r="3" />
    <circle cx={endX} cy={y2} r="3" />
  </g>
}

function Node({ member, job, position, status, summary, onInspect, reviewInfo }: {
  member: Member
  job?: Job
  position: Point
  status: string
  summary: string
  onInspect: (job: Job) => void
  reviewInfo?: ReturnType<typeof workflowReviewInfo>
}) {
  const stage = job?.stage ?? 'review'
  const targets = reviewInfo?.members.map(member => member.name).join('、') ?? ''
  const role = job?.stage === 'branchReview' && reviewInfo?.independent === true && targets
    ? uiFormat('独立审核 · {0}', targets) : job ? stageName(job) : ui('总负责人终审')
  const isReview = reviewStages.includes(stage)
  const model = member.model || engineLabel(member.engine)
  const description = targets ? uiFormat('审核人：{0}；审核对象：{1}', member.name, targets) : ''
  return <button type="button" className="wg-graph-node" data-stage={stage} data-tone={toneOf(job)} data-job-id={job?.id}
    data-independent-review={reviewInfo?.independent ?? undefined}
    style={{ left: position.x, top: position.y, width: nodeWidth, height: nodeHeight }}
    disabled={!job} onClick={() => job && onInspect(job)} title={[description, summary].filter(Boolean).join('\n')}>
    <span className="wg-node-state">
      {isReview ? <ShieldCheck size={14} /> : job?.feedback ? <RotateCcw size={13} /> : <i />}
      <span>{role}</span><strong>{status}</strong>
    </span>
    <span className="wg-node-owner">
      <EngineBrandIcon engine={member.engine} size={22} />
      <span><strong>{member.name}</strong><small>{model}</small></span>
      {job && <ChevronRight size={15} />}
    </span>
    <span className="wg-node-summary">{summary}</span>
  </button>
}

function graphLayout(round: Round) {
  const tasks = branches(round)
  const plan = round.jobs.filter(job => job.stage === 'plan' && job.status !== 'superseded' && job.status !== 'stopped').at(-1)
  const reviewJobs = workflowReviewJobs(round)
  const finalReview = reviewJobs.filter(job => job.stage === 'review').at(-1)
  const lead = round.members[round.leader - 1]
  const row = nodeHeight + 32
  const column = nodeWidth + columnGap
  const delivered = tasks.filter(job => job.status === 'done').length
  const allTasksDelivered = tasks.length > 0 && delivered === tasks.length
  const prerequisiteReviewPending = reviewJobs.some(job => job.stage !== 'review'
    && ['pending', 'running', 'sending'].includes(job.status))
  const progressSummary = round.reviewProgress
    ? uiFormat('{0} / {1} 已交付 · {2} 项通过', round.reviewProgress.delivered, round.reviewProgress.total, round.reviewProgress.approved)
    : uiFormat('{0} / {1} 已交付', delivered, tasks.length)
  const columns: { stage: Job['stage']; jobs: (Job | undefined)[] }[] = []
  if (plan) columns.push({ stage: 'plan', jobs: [plan] })
  if (tasks.length) columns.push({ stage: 'work', jobs: tasks })
  for (const stage of ['branchReview', 'teamReview', 'requirementReview'] as const) {
    const jobs = reviewJobs.filter(job => job.stage === stage)
    if (jobs.length) columns.push({ stage, jobs })
  }
  const finalWaiting = round.status === 'stopped' ? ui('已停止')
    : prerequisiteReviewPending || allTasksDelivered && !finalReview && !leaderOnly(round) ? ui('等待前置审核')
      : allTasksDelivered ? ui('等待总负责人终审') : ui('等待任务交付')
  columns.push({ stage: 'review', jobs: [finalReview] })

  const stageRows = columns.map(({ stage, jobs }, columnIndex) => ({ stage, jobs, columnIndex }))
  const desktopRows = Math.max(1, ...stageRows.map(item => item.jobs.length))
  const graphNodes = stageRows.flatMap(({ stage, jobs, columnIndex }) => jobs.map((job, rowIndex) => {
    const member = job ? round.members[job.member - 1] : lead
    const position = { x: gutter + columnIndex * column, y: (rowIndex + (desktopRows - jobs.length) / 2) * row }
    return { stage, job, member, position }
  }))
  const height = (desktopRows - 1) * row + nodeHeight
  const width = nodeWidth + gutter * 2 + Math.max(0, columns.length - 1) * column

  const links = workflowLinks(round, graphNodes)
  const nodesById = new Map(graphNodes.map(node => [node.job?.id ?? `${node.stage}:pending`, node]))

  return { graphNodes, links, nodesById, width, height, finalWaiting, progressSummary }
}

type WorkflowCanvasProps = { hidden: boolean } & (
  | { rounds: Round[]; onInspect: (round: Round, job: Job) => void }
  | { round: Round; onInspect: (job: Job) => void }
)

export function WorkflowCanvas(props: WorkflowCanvasProps) {
  const rounds = 'rounds' in props ? props.rounds : [props.round]
  const host = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width && height) setViewport({ width, height })
    })
    observer.observe(host.current!)
    return () => observer.disconnect()
  }, [])
  let top = 0
  const groups = rounds.map(round => {
    const layout = graphLayout(round)
    const group = { round, layout, top }
    top += layout.height + 76
    return group
  })
  const graph = { width: Math.max(1, ...groups.map(group => group.layout.width)), height: Math.max(1, top) }
  return <div ref={host} className="wg-canvas wg-canvas--unified" hidden={props.hidden}>
    {viewport.width > 0 && groups.length > 0 && <WorkflowViewport viewport={viewport} graph={graph}>
      {groups.map(({ round, layout, top }) => {
        const { graphNodes, links, nodesById, width, height, finalWaiting, progressSummary } = layout
        return <section key={round.id} className="wg-graph-group" data-round-id={round.id}
          style={{ left: 0, top, width, height: height + 52 }}>
          <div className="wg-graph-group__title">{round.requirement?.title || round.text || ui('未命名需求')}</div>
          <div className="wg-graph-group__body" style={{ top: 38, width, height }}>
      <svg className="wg-connectors" width={width} height={height} aria-hidden="true">
        {links.map((link, index) => {
          const reverse = link.kind === 'rework'
          const from = nodesById.get(link.from)!
          const to = nodesById.get(link.to)!
          return <Link key={`${link.kind}:${link.from}:${link.to}`}
            from={from.position} to={to.position} index={index}
            link={link} tone={link.tone} reverse={reverse} pulse={link.pulse} />
        })}
      </svg>
      {graphNodes.map(({ stage, job, member, position }) => {
        const reviewInfo = job && reviewStages.includes(job.stage) ? workflowReviewInfo(round, job) : undefined
        const displayJob = job && reviewInfo?.independent === false && !job.selfCheck
          ? { ...job, selfCheck: true, selfCheckVerdict: job.verdict, verdict: undefined } : job
        const tone = toneOf(job)
        const waiting = stage === 'review' ? finalWaiting : ui('等待审核')
        const summary = job
          ? uiMessage((job.status === 'blocked' && job.next) || job.brief || job.progress || (tone === 'rework' && job.feedback) || job.title)
          : progressSummary
        return <Node key={job?.id ?? `${stage}:pending`} job={displayJob} member={member} position={position}
          onInspect={() => { if (job) 'rounds' in props ? props.onInspect(round, job) : props.onInspect(job) }} reviewInfo={reviewInfo}
          status={workflowStatus(displayJob, waiting)} summary={summary} />
      })}
          </div>
        </section>
      })}
    </WorkflowViewport>}
  </div>
}
