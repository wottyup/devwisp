import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { moveWorkspacePane, workspacePaneKey, type WorkspacePane, type WorkspacePaneDropPosition } from '../lib/paneLayout'

interface DropTarget { index: number; position: WorkspacePaneDropPosition }
interface TabDrag {
  sourceIndex: number
  target: DropTarget | null
  left: number
  top: number
  width: number
  height: number
}

export function useConcurrentTabReorder(panes: WorkspacePane[], onReorder: (source: number, target: number, position: WorkspacePaneDropPosition) => void) {
  const tabListRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<(() => void) | null>(null)
  const suppressClickRef = useRef(false)
  const onReorderRef = useRef(onReorder)
  onReorderRef.current = onReorder
  const [drag, setDrag] = useState<TabDrag | null>(null)
  const paneOrder = panes.map(workspacePaneKey).join(',')

  // A closed/opened window or an external order change invalidates this gesture.
  useEffect(() => () => cancelRef.current?.(), [paneOrder])

  function beginReorder(event: ReactPointerEvent<HTMLButtonElement>, sourceIndex: number) {
    if (event.pointerType !== 'mouse' || event.button !== 0 || !event.isPrimary || panes.length < 2
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    cancelRef.current?.()
    const button = event.currentTarget
    const list = tabListRef.current
    const tab = button.closest<HTMLElement>('[data-pane-key]')
    if (!list || !tab) return
    const pointerId = event.pointerId
    const startX = event.clientX, startY = event.clientY
    let x = startX, y = startY
    let armed = false, finished = false, frame = 0
    let target: DropTarget | null = null
    let origin = tab.getBoundingClientRect()

    function dropTarget(): DropTarget | null {
      const bounds = list!.getBoundingClientRect()
      if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null
      const others = [...list!.querySelectorAll<HTMLElement>('[data-pane-key]')]
        .filter((element) => element.dataset.paneKey !== `chat:${sourceIndex}`)
      const before = others.find((element) => {
        const rect = element.getBoundingClientRect()
        return x < rect.left + rect.width / 2
      })
      const element = before ?? others.at(-1)
      if (!element) return null
      const candidate: DropTarget = { index: Number(element.dataset.paneIndex), position: before ? 'before' : 'after' }
      return moveWorkspacePane(panes, sourceIndex, candidate.index, candidate.position) === panes ? null : candidate
    }

    function update() {
      target = dropTarget()
      setDrag({ sourceIndex, target, left: origin.left + x - startX, top: origin.top + y - startY, width: origin.width, height: origin.height })
    }

    function scrollAtEdge() {
      const bounds = list!.getBoundingClientRect()
      if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
        const edge = Math.min(32, bounds.width / 4)
        const delta = x < bounds.left + edge ? -12 * (1 - (x - bounds.left) / edge)
          : x > bounds.right - edge ? 12 * (1 - (bounds.right - x) / edge) : 0
        if (delta) {
          const previous = list!.scrollLeft
          list!.scrollLeft += delta
          if (previous !== list!.scrollLeft) update()
        }
      }
      frame = requestAnimationFrame(scrollAtEdge)
    }

    function finish(commit: boolean, suppressClick = armed) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cancel, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', visibility)
      button.removeEventListener('lostpointercapture', cancel)
      if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId)
      suppressClickRef.current = suppressClick
      cancelRef.current = null
      setDrag(null)
      if (commit && armed && target) onReorderRef.current(sourceIndex, target.index, target.position)
    }

    function move(next: PointerEvent) {
      if (next.pointerId !== pointerId) return
      if (!(next.buttons & 1)) { finish(false); return }
      x = next.clientX; y = next.clientY
      if (!armed) {
        if (Math.hypot(x - startX, y - startY) > 6) finish(false, true)
        return
      }
      next.preventDefault()
      update()
    }
    function up(next: PointerEvent) {
      if (next.pointerId !== pointerId) return
      x = next.clientX; y = next.clientY
      if (armed) target = dropTarget()
      finish(true)
    }
    function cancel() { finish(false) }
    function key(next: KeyboardEvent) {
      if (next.key === 'Escape') { next.preventDefault(); next.stopPropagation(); finish(false) }
    }
    function visibility() { if (document.hidden) finish(false) }

    const timer = window.setTimeout(() => {
      if (!button.isConnected) { finish(false); return }
      origin = tab.getBoundingClientRect()
      try { button.setPointerCapture(pointerId) } catch { finish(false); return }
      armed = true
      window.getSelection()?.removeAllRanges()
      update()
      frame = requestAnimationFrame(scrollAtEdge)
    }, 450)
    cancelRef.current = cancel
    window.addEventListener('pointermove', move, { capture: true, passive: false })
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cancel, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', visibility)
    button.addEventListener('lostpointercapture', cancel)
  }

  return {
    tabListRef, drag, beginReorder,
    clearClickSuppression: () => { suppressClickRef.current = false },
    suppressDragClick: (event: ReactMouseEvent) => {
      if (!suppressClickRef.current || event.detail === 0) return
      suppressClickRef.current = false
      event.preventDefault()
      event.stopPropagation()
    },
  }
}
