import type { CSSProperties, ReactNode, RefObject } from 'react'
import { workspacePaneKey, type WorkspacePane } from '../lib/paneLayout'
import './ConcurrentChatWindows.css'

interface Props {
  panes: WorkspacePane[]
  gridRef: RefObject<HTMLDivElement | null>
  activePaneKey: string
  onActivate: (pane: WorkspacePane) => void
  renderPane: (pane: WorkspacePane, index: number) => ReactNode
}

/** Shared layout for concurrent individual conversations. */
export function ConcurrentChatWindows({ panes, gridRef, activePaneKey, onActivate, renderPane }: Props) {
  return <div className="remote-pane-grid" ref={gridRef} style={{ '--pane-count': panes.length } as CSSProperties}>
    {panes.map((pane, index) => {
      const content = renderPane(pane, index)
      // Reserve the cell before async content is ready. Keep percentage-sized
      // panels in one definite row rather than sizing implicit grid tracks.
      const placement = { gridColumn: index + 1, gridRow: 1 }
      return <div className={`remote-pane-slot${workspacePaneKey(pane) === activePaneKey ? ' remote-pane-slot--active' : ''}`}
        data-pane-key={workspacePaneKey(pane)} data-pane-index={pane.kind === 'chat' ? pane.index : undefined}
        key={workspacePaneKey(pane)} style={placement}
        onPointerDown={() => onActivate(pane)} onFocusCapture={() => onActivate(pane)}>{content}</div>
    })}
  </div>
}
