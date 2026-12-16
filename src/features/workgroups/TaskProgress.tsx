import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChatStatusBar } from '../../components/ChatStatusBar'
import { Drawer } from '../../components/common/Drawer'
import { ArrowUpRight, Check, LoaderCircle, RotateCcw, ShieldCheck, X } from '../../components/common/Icons'
import { EngineBrandIcon, engineLabel } from '../../components/EngineBrandIcon'
import { MessageContent } from '../../components/MessageContent'
import { fileChangesFromThread, operationsFromThread } from '../../hooks/useDevWisp'
import { devwispClient, messagesFromThread } from '../../lib/devwispClient'
import { isSinglePaneLayout } from '../../lib/mobileLayout'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../../lib/uiLanguage'
import { branches, jobDetail, jobStatus, stageName, type Job, type Member, type Round } from './client'
import { GroupTaskOverview } from './GroupTaskOverview'
import { WorkflowCanvas } from './WorkflowCanvas'
import { GroupJobElapsed } from './GroupJobElapsed'
import { useGroupTaskOverview } from './useGroupTaskOverview'
import { ExternalTaskView } from './ExternalTaskView'

export type ProgressView = 'overview' | 'workflow' | 'records'

interface Preview {
  path: string
  diff?: string
  image?: boolean
}

export function RecordPreview({ token, member, preview, onClose }: {
  token: string
  member: Member
  preview: Preview
  onClose: () => void
}) {
  const [value, setValue] = useState(preview.diff)
  const [error, setError] = useState('')
  useEffect(() => {
    if (preview.diff) return
    if (!member.threadId) return
    let active = true
    const read = preview.image
      ? devwispClient.codexViewedImage(token, member.threadId, preview.path).then(image => `data:${image.mediaType};base64,${image.data}`)
      : devwispClient.workspaceFile(token, member.cwd, preview.path).then(file => file.content)
    void read.then(content => { if (active) setValue(content) })
      .catch(reason => { if (active) setError(uiMessage(reason.message)) })
    return () => { active = false }
  }, [token, member.threadId, member.cwd, preview])
  return <Drawer open title={preview.path} onClose={onClose} placement="center" defaultWidth={820} maximizable>
    <div className="wg-record-preview">
      {error || (value === undefined ? ui('加载中…') : preview.image ? <img src={value} alt={preview.path} /> : <pre>{value}</pre>)}
    </div>
  </Drawer>
}

function JobRecord({ token, round, job, openMember }: {
  token: string
  round: Round
  job: Job
  openMember: (member: Member) => void
}) {
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof jobDetail>>>()
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [detailRevision, setDetailRevision] = useState(0)
  const member = round.members[job.member - 1]
  const active = job.status === 'running' || job.status === 'sending'
  useEffect(() => {
    const name = `devwisp:workgroups.detail:${job.id}`
    const refresh = () => setDetailRevision(value => value + 1)
    window.addEventListener(name, refresh)
    return () => window.removeEventListener(name, refresh)
  }, [job.id])
  useEffect(() => {
    const controller = new AbortController()
    let timer: number
    async function read() {
      if (!active || document.visibilityState !== 'hidden') {
        try {
          const result = await jobDetail(token, round, job, controller.signal)
          if (controller.signal.aborted) return
          setDetail(result)
          setError('')
        } catch (reason) {
          if (controller.signal.aborted) return
          setError(reason instanceof Error ? uiMessage(reason.message) : ui('加载失败'))
        }
      }
      if (active && !controller.signal.aborted) timer = window.setTimeout(read, 1400)
    }
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [token, round.id, job.id, job.status, job.turnId, detailRevision])

  const turnId = job.turnId ?? ''
  const thread = detail?.thread
  const operations = thread ? operationsFromThread(thread)[turnId] ?? [] : []
  const changes = thread ? fileChangesFromThread(thread)[turnId] ?? [] : []
  const fullReply = thread ? messagesFromThread(thread).filter(message => message.role === 'assistant').map(message => message.text).join('\n\n') : ''
  return <article className="wg-record">
    <header>
      <EngineBrandIcon engine={member.engine} size={21} />
      <div><strong>{member.name}</strong><small>{engineLabel(member.engine)} · {jobStatus(job)}</small></div>
      {member.kind !== 'external_agent' && <button type="button" className="wg-button" onClick={() => openMember(member)}>{ui('打开单聊')}<ArrowUpRight size={14} /></button>}
    </header>
    <small className="wg-path">{member.cwd}</small>
    <p>{detail?.job.instruction || round.text}</p>
    {active && job.progress && <p>{job.progress}</p>}
    {!!detail?.job.scope.length && <p className="wg-path">{detail.job.scope.join(' · ')}</p>}
    {detail?.job.reason && <p className="wg-feedback"><RotateCcw size={14} /> {detail.job.reason}</p>}
    {error && <p role="alert">{error}</p>}
    {!detail && !error && <LoaderCircle className="spin" size={16} />}
    {job.brief && <p><strong>{uiMessage(job.brief)}</strong>{job.next && <><br />{job.next}</>}</p>}
    {detail?.job.evidence && <MessageContent text={detail.job.evidence} />}
    {job.externalTaskId && <ExternalTaskView token={token} taskId={job.externalTaskId} />}
    <ChatStatusBar operations={operations} fileChanges={changes} changes={changes}
      activity={active ? { label: jobStatus(job) } : null} startedAt={active && job.startedAt ? Date.parse(job.startedAt) : null}
      onOpenFile={(path, diff) => setPreview({ path, diff })} onOpenImage={path => setPreview({ path, image: true })} />
    {fullReply && <details className="wg-transcript" open={active || job.status === 'unknown' || job.status === 'blocked'}>
      <summary>{ui('完整回复')}</summary>
      <MessageContent text={fullReply} />
    </details>}
    {preview && <RecordPreview token={token} member={member} preview={preview} onClose={() => setPreview(null)} />}
  </article>
}

function RoundProgress({ token, round, initialJob, inspectionId, openMember, hidden }: {
  token: string
  round: Round
  initialJob?: string
  inspectionId?: number
  openMember: (member: Member) => void
  hidden?: boolean
}) {
  const [selectedId, setSelectedId] = useState(initialJob)
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    if (initialJob) setSelectedId(initialJob)
  }, [initialJob, inspectionId])
  useLayoutEffect(() => {
    if (hidden || !initialJob) return
    const header = section.current?.querySelector<HTMLElement>('.wg-progress-round__header')
    const container = section.current?.closest<HTMLElement>('.wg-progress-rounds')
    if (header && container) container.scrollTop += header.getBoundingClientRect().top - container.getBoundingClientRect().top
    const nav = section.current?.querySelector<HTMLElement>('.wg-flow nav')
    const node = [...(nav?.querySelectorAll<HTMLElement>('.wg-node') ?? [])].find(item => item.dataset.jobId === initialJob)
    if (node && nav) {
      const bounds = node.getBoundingClientRect(), visible = nav.getBoundingClientRect()
      if (bounds.top < visible.top) nav.scrollTop += bounds.top - visible.top
      else if (bounds.bottom > visible.bottom) nav.scrollTop += bounds.bottom - visible.bottom
    }
  }, [hidden, initialJob, inspectionId])
  const selected = round.jobs.find(job => job.id === selectedId)
    ?? round.jobs.find(job => ['blocked', 'unknown', 'running', 'sending'].includes(job.status))
    ?? round.jobs.at(-1)
  const tasks = branches(round)
  const finalReview = round.jobs.filter(job => job.stage === 'review' && job.status !== 'superseded' && job.status !== 'stopped').at(-1)
  const accepted = round.status === 'complete' && finalReview?.verdict === 'accept'
  const reviewStages: Job['stage'][] = ['branchReview', 'teamReview', 'requirementReview', 'review']
  const delivered = round.reviewProgress?.delivered ?? tasks.filter(job => job.status === 'done').length
  const total = round.reviewProgress?.total ?? tasks.length
  const renderJob = (job: Job) => {
    const member = round.members[job.member - 1]
    const selectedJob = job.id === selected?.id
    return <button key={job.id} type="button" onClick={() => setSelectedId(job.id)}
      aria-current={selectedJob ? 'step' : undefined} className="wg-node" data-stage={job.stage} data-job-id={job.id}>
      <EngineBrandIcon engine={member.engine} size={16} />
      <span><strong>{member.name}</strong>
        <small>{stageName(job)} · {jobStatus(job)} <GroupJobElapsed job={job} /></small>
        {job.title && <small>{job.title}</small>}
      </span>
      {job.status === 'running' || job.status === 'sending' ? <LoaderCircle size={14} className="spin" /> : job.verdict === 'rework'
        ? <RotateCcw size={14} /> : job.status === 'done' ? <Check size={14} /> : <i className="wg-dot" data-status={job.status} />}
    </button>
  }
  return <section ref={section} className="wg-progress-round" data-round-id={round.id} hidden={hidden}>
      <header className="wg-progress-round__header"><strong>{round.requirement?.title || round.text || ui('未命名需求')}</strong>
        {tasks.length > 0 && <small>{uiFormat('{0} / {1} 已交付', delivered, total)}</small>}</header>
      {!hidden && <div className="wg-flow">
        <nav aria-label={ui('任务分支')}>
          {round.mode === 'chat' ? round.jobs.map(renderJob) : <>
            {round.jobs.filter(job => job.stage === 'plan').map(renderJob)}
            <div className="wg-fork">
              {tasks.map(task => <div key={task.member} className="wg-branch">
                {round.jobs.filter(job => job.stage === 'work' && job.member === task.member).map(renderJob)}
              </div>)}
            </div>
            <div className="wg-sink"><ShieldCheck size={16} />
              <span>{uiFormat('{0} · {1} / {2} 已交付', round.members[round.leader - 1].name, delivered, total)}</span>
            </div>
            {reviewStages.map(stage => {
              const stageJobs = round.jobs.filter(job => job.stage === stage)
              if (!stageJobs.length) return null
              return <section className="wg-review-stage-list" key={stage} aria-label={stageName(stageJobs[0])}>
                <strong>{stageName(stageJobs[0])}</strong>
                {stageJobs.map(renderJob)}
              </section>
            })}
            {accepted && <strong className="wg-accepted"><Check size={15} />{ui('验收通过')}</strong>}
          </>}
        </nav>
        {selected && <JobRecord key={selected.id} token={token} round={round} job={selected} openMember={openMember} />}
      </div>}
    </section>
}

export function TaskProgress({ token, groupId, round, initialJob, inspectionId, view, onViewChange, onInspectRound, openMember, onClose, inline = false }: {
  token: string
  groupId: string
  round?: Round
  initialJob?: string
  inspectionId?: number
  view: ProgressView
  onViewChange: (view: ProgressView) => void
  onInspectRound: (roundId: string, jobId?: string, view?: 'workflow' | 'records') => void
  openMember: (member: Member) => void
  onClose: () => void
  inline?: boolean
}) {
  useUiLanguage()
  const [canvasSelection, setCanvasSelection] = useState<{ roundId: string; jobId: string; requestId: number }>()
  useEffect(() => { setCanvasSelection(undefined) }, [inspectionId])
  const { data, error } = useGroupTaskOverview(token, groupId)
  const activeRounds = (data?.requirements ?? []).filter(item => item.status !== 'complete' && item.status !== 'stopped')
  const rounds = [...new Map([...activeRounds, ...(round && !activeRounds.some(item => item.id === round.id) ? [round] : [])].map(item => [item.id, item])).values()]
  const workflows = rounds.filter(item => item.mode === 'develop')
  const visibleRounds = view === 'workflow' ? workflows : rounds
  const content = <div className="wg-progress-content">
    <div className="wg-view-switch"><div className="wg-modes" role="group" aria-label={ui('任务进展')}>
      <button type="button" aria-pressed={view === 'overview'} onClick={() => onViewChange('overview')}>{ui('查看全部任务')}</button>
      <button type="button" aria-pressed={view === 'workflow'} onClick={() => onViewChange('workflow')}>{ui('工作流')}</button>
      <button type="button" aria-pressed={view === 'records'} onClick={() => onViewChange('records')}>{ui('操作记录')}</button>
    </div></div>
    {view === 'overview' && <GroupTaskOverview token={token} groupId={groupId} onInspect={onInspectRound} source={{ data, error }} />}
    <div className="wg-progress-rounds" data-view={view} hidden={view === 'overview'}>
      {view !== 'overview' && error && <p role="alert">{error}</p>}
      {view !== 'overview' && !data && !error && <p>{ui('加载中…')}</p>}
      {view !== 'overview' && data && !visibleRounds.length && <p>{ui('当前没有活动需求')}</p>}
      <WorkflowCanvas rounds={workflows} hidden={view !== 'workflow'} onInspect={(item, job) => {
        setCanvasSelection(previous => ({ roundId: item.id, jobId: job.id, requestId: (previous?.requestId ?? 0) + 1 }))
        onViewChange('records')
      }} />
      {rounds.map(item => <RoundProgress key={item.id} token={token} round={item} hidden={view !== 'records'}
        initialJob={canvasSelection ? item.id === canvasSelection.roundId ? canvasSelection.jobId : undefined : item.id === round?.id ? initialJob : undefined}
        inspectionId={canvasSelection ? item.id === canvasSelection.roundId ? canvasSelection.requestId : undefined : item.id === round?.id ? inspectionId : undefined}
        openMember={openMember} />)}
    </div>
  </div>
  if (inline) return <section className="wg-progress wg-progress--inline" aria-label={ui('任务进展')}>
    <header className="wg-progress-pane-header">
      <strong>{ui('任务进展')}</strong>
      <button type="button" className="icon-button" aria-label={ui('关闭')} title={ui('关闭')} onClick={onClose}><X size={15} /></button>
    </header>
    {content}
  </section>
  return <Drawer open placement={isSinglePaneLayout() ? 'right' : 'center'} title={ui('任务进展')} onClose={onClose} defaultWidth={960} maximizable
    className="wg-progress" widthStorageKey="devwisp.workgroups.progress-width"
    freeformStorageKey="devwisp.workgroups.progress-layout">{content}</Drawer>
}
