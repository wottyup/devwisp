import { AlertTriangle, BookOpen, Check, ChevronDown, Eye, FileText, LoaderCircle, MessagesSquare, Square } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import type { CodexActivity, CodexFileChange, CodexOperation } from '../hooks/useDevWisp'
import { WorkspaceFileTypeIcon } from './WorkspaceFileTypeIcon'

/**
 * 共享状态组件：单聊与群聊复用同一套「正在思考 / 操作记录 / 本次修改文件」
 * 状态展示。原本内联在 DevWispPage.tsx 中，现提取为本模块，供群聊消息卡片
 * 独立挂载，避免出现第二套实现。
 */

export function formatTurnDuration(durationMs: number) {
  const totalSeconds = Math.floor(Math.max(0, durationMs) / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return uiFormat('{0}小时{1}分{2}秒', hours, minutes, seconds)
  if (minutes > 0) return uiFormat('{0}分{1}秒', minutes, seconds)
  return uiFormat('{0}秒', seconds)
}

export interface NumberedDiffLine {
  line: string
  kind: 'added' | 'deleted' | 'hunk' | 'context'
  oldLine: number | null
  newLine: number | null
}

export function numberDiffLines(diff: string): NumberedDiffLine[] {
  let oldLine: number | null = null
  let newLine: number | null = null
  let oldRemaining = 0
  let newRemaining = 0

  return diff.split(/\r?\n/).map((line) => {
    const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/)
    if (hunk) {
      oldLine = Number(hunk[1])
      oldRemaining = hunk[2] === undefined ? 1 : Number(hunk[2])
      newLine = Number(hunk[3])
      newRemaining = hunk[4] === undefined ? 1 : Number(hunk[4])
      return { line, kind: 'hunk', oldLine: null, newLine: null }
    }

    if (line.startsWith('\\')) return { line, kind: 'context', oldLine: null, newLine: null }
    if (oldRemaining > 0 || newRemaining > 0) {
      if (line.startsWith(' ') && oldRemaining > 0 && newRemaining > 0) {
        const numbered = { line, kind: 'context' as const, oldLine, newLine }
        oldLine = (oldLine ?? 0) + 1
        newLine = (newLine ?? 0) + 1
        oldRemaining -= 1
        newRemaining -= 1
        return numbered
      }
      if (line.startsWith('-') && oldRemaining > 0) {
        const numbered = { line, kind: 'deleted' as const, oldLine, newLine: null }
        oldLine = (oldLine ?? 0) + 1
        oldRemaining -= 1
        return numbered
      }
      if (line.startsWith('+') && newRemaining > 0) {
        const numbered = { line, kind: 'added' as const, oldLine: null, newLine }
        newLine = (newLine ?? 0) + 1
        newRemaining -= 1
        return numbered
      }
    }
    return { line, kind: 'context', oldLine: null, newLine: null }
  })
}

export interface FileChangeSummary {
  files: (CodexFileChange['changes'][number] & { cwd?: string })[]
  additions: number
  deletions: number
  pendingLineStats?: number
}

export function summarizeFileChanges(changes: CodexFileChange[]): FileChangeSummary {
  const files = [...changes.reduce((entries, change) => {
    for (const item of change.changes) {
      const previous = entries.get(item.path)
      if (!previous) {
        entries.set(item.path, { ...item })
        continue
      }
      const diffs = [previous.diff, item.diff].filter((diff): diff is string => Boolean(diff))
      entries.set(item.path, {
        ...previous,
        kind: item.kind ?? previous.kind,
        diff: diffs.length > 0 ? diffs.join('\n\n') : undefined,
        additions: previous.additions + item.additions,
        deletions: previous.deletions + item.deletions,
      })
    }
    return entries
  }, new Map<string, CodexFileChange['changes'][number]>()).values()]
  return {
    files,
    additions: files.reduce((total, item) => total + item.additions, 0),
    deletions: files.reduce((total, item) => total + item.deletions, 0),
  }
}

/** 「本次修改文件」卡片：与单聊行为一致，可独立用于群聊消息卡片。 */
export const CollaborationFileChangeCard = memo(function CollaborationFileChangeCard({
  changes,
  onInsertPath,
  onOpenFile,
  readOnly = false,
}: {
  changes: CodexFileChange[]
  onInsertPath?: (path: string) => void
  onOpenFile: (path: string, diff?: string) => void
  readOnly?: boolean
}) {
  useUiLanguage()
  const [expanded, setExpanded] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const { files, additions, deletions } = summarizeFileChanges(changes)
  const hasLineStats = additions > 0 || deletions > 0
  const inProgress = changes.some((change) => change.status === 'inProgress')
  const showAll = expanded || reviewing
  const visibleFiles = showAll ? files : files.slice(0, 1)
  const hiddenCount = files.length - 1

  function toggleFiles() {
    if (showAll) {
      setExpanded(false)
      setReviewing(false)
      return
    }
    setExpanded(true)
  }

  return (
    <article className={`file-change-card${showAll ? ' file-change-card--expanded' : ''}${reviewing ? ' file-change-card--reviewing' : ''}${inProgress ? ' file-change-card--inProgress' : ''}`}>
      <header className="file-change-card__heading">
        <span className="file-change-card__icon"><FileText size={15} /></span>
        <div className="file-change-card__summary">
          <strong>{inProgress ? uiFormat("正在编辑 {0} 个文件", files.length) : uiFormat("本次已编辑 {0} 个文件", files.length)}</strong>
          {hasLineStats ? <span className="file-change-card__stats"><i>+{additions}</i><em>-{deletions}</em></span> : null}
        </div>
        <button className={`file-change-card__review${reviewing ? ' file-change-card__review--active' : ''}`} type="button" aria-expanded={reviewing} onClick={() => setReviewing((current) => !current)}>
          {reviewing ? ui('收起审核') : ui('审核')}
        </button>
      </header>
      <div className="file-change-card__files">
        {visibleFiles.map((item) => (
          <div className="file-change-card__file" key={item.path}>
            <div className="file-change-card__file-row">
              {readOnly ? <span className="file-change-card__path-readonly" title={item.path}>{item.path}</span> : <><button className="file-change-card__path-mobile" type="button" onClick={() => onOpenFile(item.path, item.diff)} title={uiFormat("预览 {0}", item.path)} aria-label={uiFormat("预览文件 {0}", item.path)}>{item.path}</button>
              <button className="file-change-card__path-desktop" type="button" onClick={() => onOpenFile(item.path, item.diff)} title={uiFormat("预览 {0}", item.path)} aria-label={uiFormat("预览文件 {0}", item.path)}>{item.path}</button></>}
              {item.additions > 0 || item.deletions > 0 ? <span className="file-change-card__file-stats"><i>+{item.additions}</i><em>-{item.deletions}</em></span> : null}
              {!readOnly && onInsertPath ? <button className="file-change-card__insert" type="button" onClick={() => onInsertPath(item.path)} aria-label={uiFormat("插入 {0} 到对话", item.path)} title={ui("插入对话")}><MessagesSquare size={13} /><span>{ui("插入对话")}</span></button> : null}
            </div>
            {reviewing ? (
              item.diff
                ? <pre>{numberDiffLines(item.diff).map((diffLine, index) => {
                  const lineClass = diffLine.kind === 'added'
                    ? 'file-change-card__diff-line file-change-card__diff-line--added'
                    : diffLine.kind === 'deleted'
                      ? 'file-change-card__diff-line file-change-card__diff-line--deleted'
                      : diffLine.kind === 'hunk'
                        ? 'file-change-card__diff-line file-change-card__diff-line--hunk'
                        : 'file-change-card__diff-line'
                  return (
                    <span className={lineClass} key={index}>
                      <span className="file-change-card__line-number">{diffLine.oldLine ?? ''}</span>
                      <span className="file-change-card__line-number">{diffLine.newLine ?? ''}</span>
                      <span className="file-change-card__diff-code">{diffLine.line || ' '}</span>
                    </span>
                  )
                })}</pre>
                : <small>{item.kind === 'add' ? ui('新增文件') : item.kind === 'delete' ? ui('删除文件') : ui('文件已更新')}</small>
            ) : null}
          </div>
        ))}
      </div>
      {hiddenCount > 0 ? (
        <button className="file-change-card__more" type="button" aria-expanded={showAll} onClick={toggleFiles}>
          {showAll ? ui('收起文件') : uiFormat("查看另外 {0} 个文件", hiddenCount)}
          <ChevronDown size={14} />
        </button>
      ) : null}
    </article>
  )
})

/** 「操作记录」折叠面板：与单聊行为一致，可独立用于群聊消息卡片。 */
export const CollaborationOperationLog = memo(function CollaborationOperationLog({
  operations,
  fileChanges = [],
  onOpenFile,
  onOpenImage,
  onToggleDetails,
  title = '操作记录',
}: {
  operations: CodexOperation[]
  fileChanges?: CodexFileChange[]
  onOpenFile: (path: string, diff?: string) => void
  onOpenImage?: (path: string) => void
  onToggleDetails?: () => void
  title?: string
}) {
  useUiLanguage()
  const [expanded, setExpanded] = useState(false)
  const revealedTerminalOutput = useRef(false)
  useEffect(() => {
    if (!revealedTerminalOutput.current && operations.some((operation) => Boolean(operation.terminalOutput))) {
      revealedTerminalOutput.current = true
      setExpanded(true)
    }
  }, [operations])
  if (operations.length === 0) return null
  const runningCount = operations.filter((operation) => operation.status === 'running').length
  const failedCount = operations.filter((operation) => operation.status === 'failed').length
  const stoppedCount = operations.filter((operation) => operation.status === 'stopped').length
  const completedCount = operations.filter((operation) => operation.status === 'completed').length
  const statusText = runningCount > 0
    ? `${runningCount} 项进行中`
    : failedCount > 0 ? `${failedCount} 项失败`
      : stoppedCount > 0 ? `${completedCount} 项完成 · ${stoppedCount} 项停止`
        : `${completedCount} 项完成`

  return (
    <details className="operation-log" open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary onClick={onToggleDetails}><ChevronDown size={13} /><span>{ui(title)}</span><small>{uiMessage(statusText)}</small></summary>
      <ul>
        {operations.map((operation) => {
          const fileChange = fileChanges.find((change) => change.id === operation.id)
          const linkedPaths = new Set([
            ...(fileChange?.changes.map((change) => change.path) ?? []),
            ...(operation.steps?.flatMap((step) => step.path ? [step.path] : []) ?? []),
          ])
          const additionalPaths = operation.paths?.filter((path) => !linkedPaths.has(path)) ?? []
          return (
          <li className={`operation-log__item operation-log__item--${operation.status}`} key={operation.id}>
            <span className="operation-log__status" aria-label={operation.status === 'running' ? ui('进行中') : operation.status === 'failed' ? ui('失败') : operation.status === 'stopped' ? ui('已停止') : ui('已完成')}>
              {operation.status === 'running' ? <LoaderCircle className="spin" size={12} /> : operation.status === 'completed' ? <Check size={12} /> : operation.status === 'failed' ? <AlertTriangle size={12} /> : <Square size={10} />}
            </span>
            <span className="operation-log__content">
              <strong>{ui(operation.label)}</strong>
              {operation.detail ? <code title={operation.detail}>{operation.detail}</code> : null}
              {operation.terminalOutput ? <pre className="operation-log__terminal-output">{operation.terminalOutput}</pre> : null}
              {operation.imagePath ? (
                <span className="operation-log__actions">
                  <button type="button" onClick={() => onOpenImage?.(operation.imagePath!)} title={operation.imagePath}><Eye size={12} />{ui("打开图片")}</button>
                </span>
              ) : null}
              {fileChange?.changes.map((change) => (
                <span className="operation-log__actions" key={`${operation.id}:${change.path}`}>
                  <button type="button" onClick={() => onOpenFile(change.path, change.diff)} title={change.path}><WorkspaceFileTypeIcon path={change.path} size={13} />{ui("查看更改 ·")} {change.path.split(/[\\/]/).at(-1) || change.path}</button>
                </span>
              ))}
              {additionalPaths.map((path) => (
                <span className="operation-log__actions" key={`${operation.id}:path:${path}`}>
                  <button type="button" onClick={() => onOpenFile(path)} title={path}><WorkspaceFileTypeIcon path={path} size={13} />{ui("打开文件 ·")} {path.split(/[\\/]/).at(-1) || path}</button>
                </span>
              ))}
              {operation.steps?.length ? (
                <span className="operation-log__steps">
                  {operation.steps.map((step, index) => (
                    <span className="operation-log__step" key={`${operation.id}-step-${index}`}>
                      <i aria-hidden="true">└</i>
                      {step.path
                        ? <button className="operation-log__step-action" type="button" onClick={() => onOpenFile(step.path!)} title={step.path}><Eye size={11} />{ui(step.label)} · {step.detail ?? step.path}</button>
                        : <><strong>{ui(step.label)}</strong>{step.detail ? <code title={step.detail}>{step.detail}</code> : null}</>}
                    </span>
                  ))}
                </span>
              ) : null}
            </span>
            <small>{operation.status === 'running' ? ui('进行中') : operation.status === 'failed' ? ui('失败') : operation.status === 'stopped' ? ui('已停止') : ui('完成')}</small>
          </li>
          )
        })}
      </ul>
    </details>
  )
})

function operationActivityDetail(operation: CodexOperation, activity: CodexActivity | null) {
  if (operation.kind === 'file' && operation.label === '查看文件' && operation.detail) {
    const paths = operation.detail.match(/(?:[A-Za-z]:)?(?:\.{1,2}[\\/])?[\w@.-]+(?:[\\/][\w@.-]+)*\.[A-Za-z0-9_-]+/g)
    const path = paths?.at(-1)
    if (path) return path.split(/[\\/]/).at(-1)
  }
  return operation.kind === 'command' ? operation.detail : activity?.detail ?? operation.detail
}

/** 「正在思考 / 正在读取 / 正在运行」活动行：与单聊行为一致。 */
export const CollaborationActivityLine = memo(function CollaborationActivityLine({ className, operation, activity, iconSize }: {
  className: string
  operation: CodexOperation | null
  activity: CodexActivity | null
  iconSize: number
}) {
  useUiLanguage()
  const isReadingFile = operation?.kind === 'file' && operation.label === '查看文件'
  const label = isReadingFile
    ? '正在读取'
    : operation?.kind === 'command'
      ? '正在运行'
      : operation?.kind === 'search'
        ? '正在搜索文件'
        : activity?.label ?? '正在思考'
  const detail = operation ? operationActivityDetail(operation, activity) : activity?.detail
  const text = [ui(label), detail].filter(Boolean).join(' ')

  return (
    <span className={`operation-activity ${className}`} aria-live="polite">
      {isReadingFile ? <BookOpen size={iconSize} /> : <LoaderCircle className="spin" size={iconSize} />}
      <span className="operation-activity__text" title={text}>{text}</span>
    </span>
  )
})

/** 回合耗时显示：与单聊行为一致。 */
export const CollaborationTurnElapsed = memo(function CollaborationTurnElapsed({ startedAt }: { startedAt: number }) {
  useUiLanguage()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])

  return <time className="running-indicator__elapsed" aria-live="off">{ui("已用")} {formatTurnDuration(now - startedAt)}</time>
})

export interface CollaborationStatusBarProps {
  className?: string
  /** 正在思考活动行附加类名（例如 claude 思考闪烁样式）。 */
  activityClassName?: string
  operation?: CodexOperation | null
  activity?: CodexActivity | null
  startedAt?: number | null
  iconSize?: number
  /** 操作记录。 */
  operations: CodexOperation[]
  operationTitle?: string
  fileChanges?: CodexFileChange[]
  /** 本次修改文件（独立卡片，可选）。 */
  changes?: CodexFileChange[]
  readOnly?: boolean
  onInsertPath?: (path: string) => void
  onOpenFile: (path: string, diff?: string) => void
  onOpenImage?: (path: string) => void
  onToggleDetails?: () => void
}

/**
 * 整组状态条：正在思考（操作活动行 + 耗时）＋ 操作记录 ＋ 本次修改文件。
 * 单聊与群聊共用同一实现，供群聊消息卡片整体挂载。
 */
export const CollaborationStatusBar = memo(function CollaborationStatusBar(props: CollaborationStatusBarProps) {
  const {
    className = 'collaboration-status-bar',
    activityClassName = '',
    operation = null,
    activity = null,
    startedAt = null,
    iconSize = 15,
    operations,
    operationTitle,
    fileChanges = [],
    changes = [],
    readOnly = false,
    onInsertPath,
    onOpenFile,
    onOpenImage,
    onToggleDetails,
  } = props
  return (
    <div className={className} role="status" aria-live="polite">
      {operation || activity || startedAt !== null ? (
        <div className="collaboration-status-bar__activity">
          <CollaborationActivityLine className={`running-indicator__activity ${activityClassName}`.trim()} operation={operation} activity={activity} iconSize={iconSize} />
          {startedAt !== null ? <CollaborationTurnElapsed startedAt={startedAt} /> : null}
        </div>
      ) : null}
      <CollaborationOperationLog operations={operations} fileChanges={fileChanges} title={operationTitle} onToggleDetails={onToggleDetails} onOpenFile={onOpenFile} onOpenImage={onOpenImage} />
      {changes.length > 0 ? <CollaborationFileChangeCard changes={changes} readOnly={readOnly} onInsertPath={onInsertPath} onOpenFile={onOpenFile} /> : null}
    </div>
  )
})
