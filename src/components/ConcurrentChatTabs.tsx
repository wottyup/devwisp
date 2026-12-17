import { UsersRound, X } from './common/Icons'
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import type { DevWispController } from '../hooks/useDevWisp'
import type { Group } from '../features/workgroups/client'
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
  groups: Group[]
  remotes: DevWispController[]
  completedThreadIds: Set<string>
  gridRef: RefObject<HTMLDivElement | null>
  onActivate: (pane: WorkspacePane) => void
  onClose: (pane: WorkspacePane) => void
  onReorder: (source: string, target: string, position: WorkspacePaneDropPosition) => void
  concurrentEnabled?: boolean
  onToggleConcurrent?: () => void
  workspacePanelToggle?: ReactNode
}

export function ConcurrentChatTabs({ panes, activePaneKey, remotes, groups, completedThreadIds, gridRef, onActivate, onClose, onReorder, concurrentEnabled = panes.length > 1, onToggleConcurrent = () => {}, workspacePanelToggle }: Props) {
  const { tabListRef, drag, beginReorder, clearClickSuppression, suppressDragClick } = useConcurrentTabReorder(panes, onReorder)
  const tabButtons = useRef(new Map<string, HTMLButtonElement>())
  const modeToggle = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const list = tabListRef.current
    const tab = tabButtons.current.get(activePaneKey)?.closest('.workspace-pane-tab')
    if (!list || !tab) return
    const bounds = list.getBoundingClientRect(), item = tab.getBoundingClientRect()
    const left = item.left - bounds.left - 4, right = item.right - bounds.right + 4
    if (left < 0 || right > 0) list.scrollBy({
      left: left < 0 ? left : right,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  }, [activePaneKey, panes.length, tabListRef])
  const draggedPane = drag ? panes.find(pane => workspacePaneKey(pane) === drag.sourceKey) : null
  const draggedRemote = draggedPane?.kind === 'chat' ? remotes[draggedPane.index] : null
  const draggedGroup = draggedPane?.kind === 'group' ? groups.find(group => group.id === draggedPane.groupId) : null
  const draggedLabel = draggedRemote?.activeThread ? titleOf(draggedRemote.activeThread) : draggedGroup?.name ?? ui('新对话')
  function closePane(pane: WorkspacePane) {
    const index = panes.findIndex(item => workspacePaneKey(item) === workspacePaneKey(pane))
    const focusTarget = panes[index + 1] ?? panes[index - 1]
    onClose(pane)
    window.requestAnimationFrame(() => {
      const button = focusTarget ? tabButtons.current.get(workspacePaneKey(focusTarget)) : undefined
      const composer = [...document.querySelectorAll<HTMLTextAreaElement>(
        '.shared-workspace-composer__content textarea, .remote-pane-slot textarea',
      )].find(element => element.getClientRects().length > 0 && !element.closest('[hidden]'))
      ;(button ?? composer ?? modeToggle.current)?.focus({ preventScroll: true })
    })
  }
  return <div className="workspace-pane-toolbar">
    <div className={`workspace-pane-tabs${drag ? ' workspace-pane-tabs--reordering' : ''}`} role="tablist" aria-label={ui('已打开的并发窗口')}
      ref={tabListRef} onPointerDownCapture={clearClickSuppression} onClickCapture={suppressDragClick}>
      {panes.map(pane => {
        const remote = pane.kind === 'chat' ? remotes[pane.index] : undefined
        const group = pane.kind === 'group' ? groups.find(item => item.id === pane.groupId) : undefined
        const key = workspacePaneKey(pane)
        const label = remote?.activeThread ? titleOf(remote.activeThread) : group?.name ?? ui('新对话')
        const running = pane.kind === 'group'
          ? group?.status === 'active'
          : Boolean(remote && (remote.isRunning || remote.runningTurnId !== null || remote.messages.at(-1)?.streaming === true))
        const unread = Boolean(remote?.activeThread && completedThreadIds.has(remote.activeThread.id))
        const queuedCount = remote?.queuedMessages.length ?? 0
        const active = key === activePaneKey
        const dropPosition = drag?.target?.key === key ? drag.target.position : null
        return <div className={`workspace-pane-tab${active ? ' workspace-pane-tab--active' : ''}${queuedCount > 0 ? ' workspace-pane-tab--queued' : ''}${drag?.sourceKey === key ? ' workspace-pane-tab--dragging' : ''}${dropPosition ? ` workspace-pane-tab--drop-${dropPosition}` : ''}`} key={key} data-pane-key={key} data-pane-index={pane.kind === 'chat' ? pane.index : undefined}>
          <button type="button" role="tab" aria-selected={active} className="workspace-pane-tab__select" data-tooltip={drag ? undefined : label}
            ref={node => { if (node) tabButtons.current.set(key, node); else tabButtons.current.delete(key) }}
            aria-description={ui('长按并拖动调整顺序，也可按 Alt+Shift+左右方向键')}
            aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
            onPointerDown={(event) => beginReorder(event, key)}
            onDragStart={(event) => event.preventDefault()}
            onKeyDown={(event) => {
              if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
              event.preventDefault()
              const direction = event.key === 'ArrowLeft' ? -1 : 1
              const target = panes[panes.indexOf(pane) + direction]
              if (target) onReorder(key, workspacePaneKey(target), direction < 0 ? 'before' : 'after')
            }}
            onClick={() => {
              onActivate(pane)
              const slot = [...(gridRef.current?.querySelectorAll<HTMLElement>('[data-pane-key]') ?? [])]
                .find(element => element.dataset.paneKey === key)
              slot?.scrollIntoView({ inline: 'nearest', behavior: 'smooth' })
            }}>
            {pane.kind === 'group' ? <UsersRound size={16} aria-hidden="true" /> : <EngineBrandIcon engine={remote?.activeEngine ?? 'codex'} size={16} />}
            <span className="workspace-pane-tab__label">{label}</span>
            <ChatQueueCount count={queuedCount} />
            <ChatCompletionIndicator unread={unread} running={running} />
          </button>
          <button type="button" className="workspace-pane-tab__close" aria-label={uiFormat('关闭窗口 {0}', label)} data-tooltip={ui('关闭并发窗口')}
            onClick={event => { event.stopPropagation(); closePane(pane) }}><X size={14} /></button>
        </div>
      })}
    </div>
    {drag ? <div className="workspace-pane-tab workspace-pane-tab-reorder-preview" aria-hidden="true"
      style={{ left: drag.left, top: drag.top, width: drag.width, height: drag.height }}>
      {draggedPane?.kind === 'group' ? <UsersRound size={16} /> : <EngineBrandIcon engine={draggedRemote?.activeEngine ?? 'codex'} size={16} />}
      <span>{draggedLabel}</span>
    </div> : null}
    <div className="workspace-pane-toolbar__actions">
      {!concurrentEnabled ? <button ref={modeToggle} type="button" className="workspace-pane-mode-toggle"
        aria-label={ui('开启并发模式')}
        onClick={onToggleConcurrent}>{ui('开启并发')}</button> : null}
      {workspacePanelToggle}
    </div>
  </div>
}
