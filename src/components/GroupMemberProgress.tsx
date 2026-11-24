import { useEffect, useState } from 'react'
import { AlertTriangle, Check, FilePenLine } from 'lucide-react'
import type { GroupTurnActivity } from '../hooks/useGroupActivity'
import type { GroupProgressAction } from '../lib/groupMemberProgress'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { CollaborationActivityLine, CollaborationTurnElapsed, formatTurnDuration } from './CollaborationStatusBar'
import './groupMemberProgress.css'

const actions: Record<GroupProgressAction, [string, string]> = {
  read: ['正在读取文件', '读取文件'], edit: ['正在编辑文件', '编辑文件'],
  command: ['正在执行命令', '执行命令'], test: ['正在运行测试', '运行测试'],
  search: ['正在搜索', '搜索'], plan: ['正在更新计划', '更新计划'], tool: ['正在调用工具', '调用工具'],
}

export function GroupMemberProgress({ name, entry, status, syncError }: {
  name: string; entry?: GroupTurnActivity; status: string; syncError: boolean
}) {
  useUiLanguage()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const progress = entry?.progress
  const running = progress?.running
  const latest = progress?.latest
  const path = (running ?? latest)?.paths[0]
  const basename = path?.split(/[\\/]/).filter(Boolean).at(-1)
  const waiting = status === 'waiting'
  const paused = status === 'paused'
  const observedAt = progress?.receivedAt ?? entry?.startedAt
  const age = observedAt == null ? null : Math.max(0, now - observedAt)
  const quiet = !waiting && !paused && !syncError && age !== null && age >= 60_000
  const activity = waiting ? { label: '等待你的审批或回答' } : paused ? { label: '正在停止…' }
    : !entry ? { label: '正在读取成员状态' } : running ? { label: actions[running.action][0], detail: basename }
      : entry.activity.label === '正在处理' ? { label: '正在思考' } : entry.activity
  return <>
    <div className="running-indicator__row"><strong>{name}</strong>
      <CollaborationActivityLine className="running-indicator__activity" operation={null} activity={activity} iconSize={15} />
      {entry && <CollaborationTurnElapsed startedAt={entry.startedAt} />}
    </div>
    {entry && <div className="group-member-progress">
      {progress && latest && <div className="group-member-progress__counts" aria-live="polite">
        <span><Check size={12} aria-hidden="true" />{uiFormat('已完成 {0} 次操作', progress.completed)}</span>
        {progress.editedFiles > 0 && <span><FilePenLine size={12} aria-hidden="true" />{uiFormat('已编辑 {0} 个文件', progress.editedFiles)}</span>}
      </div>}
      {latest ? <div className="group-member-progress__latest">
        <span className="group-member-progress__action" aria-live="polite">{ui(running ? '当前操作' : '最近操作')} · {ui(actions[(running ?? latest).action][1])}{!running && latest.status === 'failed' ? ` · ${ui('失败')}` : ''}</span>
        {path && <span className="group-member-progress__path" title={path}>{basename ?? path}</span>}
        <span className="group-member-progress__age" aria-live="off">{syncError ? ui('状态暂未刷新') : age !== null ? uiFormat('{0}前收到操作更新', formatTurnDuration(age)) : ''}</span>
      </div> : <span>{ui('尚未收到操作记录')}</span>}
      {quiet && <p className="group-member-progress__quiet"><AlertTriangle size={12} aria-hidden="true" />{ui('暂未收到新操作，可能仍在思考或等待模型响应。')}</p>}
    </div>}
  </>
}
