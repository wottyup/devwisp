import { X } from 'lucide-react'
import type { ReactNode, RefObject } from 'react'
import type { DevWispController } from '../hooks/useDevWisp'
import { workspacePaneKey, type WorkspacePane } from '../lib/paneLayout'
import { ui, uiFormat } from '../lib/uiLanguage'
import { ChatCompletionIndicator } from './ChatCompletionIndicator'
import { ChatQueueCount } from './ChatQueueCount'
import { EngineBrandIcon, titleOf } from './chatShared'

interface Props {
  panes: WorkspacePane[]
  activePaneKey: string
  remotes: DevWispController[]
  completedThreadIds: Set<string>
  gridRef: RefObject<HTMLDivElement | null>
  onActivate: (pane: WorkspacePane) => void
  onClose: (pane: WorkspacePane) => void
  workspacePanelToggle?: ReactNode
}

export function ConcurrentChatTabs({ panes, activePaneKey, remotes, completedThreadIds, gridRef, onActivate, onClose, workspacePanelToggle }: Props) {
  return <div className="workspace-pane-toolbar">
    <div className="workspace-pane-tabs" role="tablist" aria-label={ui('已打开的并发窗口')}>
      {panes.map(pane => {
        const remote = remotes[pane.index]
        const key = workspacePaneKey(pane)
        const label = remote?.activeThread ? titleOf(remote.activeThread) : ui('新对话')
        const running = Boolean(remote && (remote.isRunning || remote.runningTurnId !== null || remote.messages.at(-1)?.streaming === true))
        const unread = Boolean(remote?.activeThread && completedThreadIds.has(remote.activeThread.id))
        const queuedCount = remote?.queuedMessages.length ?? 0
        const active = key === activePaneKey
        return <div className={`workspace-pane-tab${active ? ' workspace-pane-tab--active' : ''}${queuedCount > 0 ? ' workspace-pane-tab--queued' : ''}`} key={key}>
          <button type="button" role="tab" aria-selected={active} className="workspace-pane-tab__select" title={label}
            onClick={() => {
              onActivate(pane)
              const selector = `[data-pane-index="${pane.index}"]`
              gridRef.current?.querySelector<HTMLElement>(selector)?.scrollIntoView({ inline: 'nearest', behavior: 'smooth' })
            }}>
            <EngineBrandIcon engine={remote?.activeEngine ?? 'codex'} size={13} />
            <span>{label}</span>
            <ChatQueueCount count={queuedCount} />
            <ChatCompletionIndicator unread={unread} running={running} />
          </button>
          <button type="button" className="workspace-pane-tab__close" aria-label={uiFormat('关闭窗口 {0}', label)} title={ui('关闭并发窗口')}
            onClick={event => { event.stopPropagation(); onClose(pane) }}><X size={12} /></button>
        </div>
      })}
    </div>
    {workspacePanelToggle ? <div className="workspace-pane-toolbar__actions">{workspacePanelToggle}</div> : null}
  </div>
}
