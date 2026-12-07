import { X } from './common/Icons'
import type { ReactNode, RefObject } from 'react'
import type { DevWispController } from '../hooks/useDevWisp'
import { useConcurrentTabReorder } from '../hooks/useConcurrentTabReorder'
import { workspacePaneKey, type WorkspacePane, type WorkspacePaneDropPosition } from '../lib/paneLayout'
import { ui, uiFormat } from '../lib/uiLanguage'
import { ChatCompletionIndicator } from './ChatCompletionIndicator'
import { ChatQueueCount } from './ChatQueueCount'
import { EngineBrandIcon, titleOf } from './chatShared'
import './ConcurrentChatTabs.css'

interface Props {
  panes: WorkspacePane[]
  activePaneKey: string
  remotes: DevWispController[]
  completedThreadIds: Set<string>
  gridRef: RefObject<HTMLDivElement | null>
  onActivate: (pane: WorkspacePane) => void
  onClose: (pane: WorkspacePane) => void
  onReorder: (source: number, target: number, position: WorkspacePaneDropPosition) => void
  workspacePanelToggle?: ReactNode
}

export function ConcurrentChatTabs({ panes, activePaneKey, remotes, completedThreadIds, gridRef, onActivate, onClose, onReorder, workspacePanelToggle }: Props) {
  const { tabListRef, drag, beginReorder, clearClickSuppression, suppressDragClick } = useConcurrentTabReorder(panes, onReorder)
  const draggedRemote = drag ? remotes[drag.sourceIndex] : null
  return <div className="workspace-pane-toolbar">
    <div className={`workspace-pane-tabs${drag ? ' workspace-pane-tabs--reordering' : ''}`} role="tablist" aria-label={ui('已打开的并发窗口')}
      ref={tabListRef} onPointerDownCapture={clearClickSuppression} onClickCapture={suppressDragClick}>
      {panes.map(pane => {
        const remote = remotes[pane.index]
        const key = workspacePaneKey(pane)
        const label = remote?.activeThread ? titleOf(remote.activeThread) : ui('新对话')
        const running = Boolean(remote && (remote.isRunning || remote.runningTurnId !== null || remote.messages.at(-1)?.streaming === true))
        const unread = Boolean(remote?.activeThread && completedThreadIds.has(remote.activeThread.id))
        const queuedCount = remote?.queuedMessages.length ?? 0
        const active = key === activePaneKey
        const dropPosition = drag?.target?.index === pane.index ? drag.target.position : null
        return <div className={`workspace-pane-tab${active ? ' workspace-pane-tab--active' : ''}${queuedCount > 0 ? ' workspace-pane-tab--queued' : ''}${drag?.sourceIndex === pane.index ? ' workspace-pane-tab--dragging' : ''}${dropPosition ? ` workspace-pane-tab--drop-${dropPosition}` : ''}`} key={key} data-pane-key={key} data-pane-index={pane.index}>
          <button type="button" role="tab" aria-selected={active} className="workspace-pane-tab__select" data-tooltip={drag ? undefined : label}
            aria-description={ui('长按并拖动调整顺序，也可按 Alt+Shift+左右方向键')}
            aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
            onPointerDown={(event) => beginReorder(event, pane.index)}
            onDragStart={(event) => event.preventDefault()}
            onKeyDown={(event) => {
              if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
              event.preventDefault()
              const direction = event.key === 'ArrowLeft' ? -1 : 1
              const target = panes[panes.indexOf(pane) + direction]
              if (target) onReorder(pane.index, target.index, direction < 0 ? 'before' : 'after')
            }}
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
          <button type="button" className="workspace-pane-tab__close" aria-label={uiFormat('关闭窗口 {0}', label)} data-tooltip={ui('关闭并发窗口')}
            onClick={event => { event.stopPropagation(); onClose(pane) }}><X size={12} /></button>
        </div>
      })}
    </div>
    {drag ? <div className="workspace-pane-tab workspace-pane-tab-reorder-preview" aria-hidden="true"
      style={{ left: drag.left, top: drag.top, width: drag.width, height: drag.height }}>
      <EngineBrandIcon engine={draggedRemote?.activeEngine ?? 'codex'} size={13} />
      <span>{draggedRemote?.activeThread ? titleOf(draggedRemote.activeThread) : ui('新对话')}</span>
    </div> : null}
    {workspacePanelToggle ? <div className="workspace-pane-toolbar__actions">{workspacePanelToggle}</div> : null}
  </div>
}
