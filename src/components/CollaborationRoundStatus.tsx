import { CheckCircle2, ChevronDown, CirclePause, LoaderCircle, Play, TriangleAlert } from 'lucide-react'
import type { CollaborationTask } from '../lib/devwispClient'
import { collaborationRoundState } from '../lib/collaborationRoundState'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { CollaborationNotice } from './CollaborationNotice'
import './CollaborationRoundStatus.css'

export function CollaborationRoundStatus({ task }: { task: CollaborationTask }) {
  useUiLanguage()
  const state = collaborationRoundState(task)
  if (state.kind === 'new') return null
  const IssueIcon = state.kind === 'blocked' || state.kind === 'failed' ? TriangleAlert : CirclePause
  return <section className="collaboration-round-status" aria-label={ui('当前群任务状态')}>
    <div className="collaboration-round-status__heading" role="status">
      {state.kind === 'ended' && state.outcome !== 'failed' ? <CheckCircle2 size={16} /> : state.kind === 'active' || state.kind === 'stopping' ? <LoaderCircle className="spin" size={16} /> : state.outcome === 'failed' ? <TriangleAlert size={16} /> : <IssueIcon size={16} />}
      <strong>{ui(state.title)}</strong>
    </div>
    <p>{ui(state.description)}</p>
    {state.outcome === 'completed' && Boolean(task.lastRoundTaskCount) && <p>{uiFormat('已完成 {0}/{1} 项分工', task.lastRoundCompletedTasks, task.lastRoundTaskCount)}</p>}
    {task.preparation && <p>{ui('正在准备开发目录…')}{task.preparation.totalFiles ? ` ${task.preparation.files}/${task.preparation.totalFiles}` : ''}</p>}
    {state.total > 0 && <>
      <p className="collaboration-round-status__progress">{uiFormat('已合入 {0}/{1} 项分工，{2} 项待处理，{3} 项未开始', state.merged, state.total, state.blocked.length, state.unstarted.length)}</p>
      {state.blocked.length > 0 && <p>{ui('待处理分工：')}{state.blocked.map((item) => `${item.name}（${item.id}）`).join('、')}</p>}
      <details className="collaboration-round-status__tasks">
        <summary><ChevronDown size={14} aria-hidden="true" />{ui('查看分工进度')}</summary>
        <ul>{state.items.map((item) => <li key={item.id}><strong>{item.name}（{item.id}）</strong><span>{ui(item.label)}</span>{item.goal && <p>{item.goal}</p>}</li>)}</ul>
      </details>
    </>}
    {task.status !== 'waiting' && task.reason && <CollaborationNotice title={task.title} message={task.reason} />}
  </section>
}

export function CollaborationRoundResume({ task, busy, onResume }: { task: CollaborationTask; busy: boolean; onResume: () => void }) {
  useUiLanguage()
  const state = collaborationRoundState(task)
  if (!state.canResume) return null
  return <div className="collaboration-resume"><button className="collaboration-primary" type="button" disabled={busy} title={ui(state.resumeHint)} onClick={onResume}>
    {busy ? <LoaderCircle className="spin" size={15} /> : <Play size={15} />}{ui(busy ? '正在恢复任务…' : state.resumeLabel)}
  </button></div>
}
