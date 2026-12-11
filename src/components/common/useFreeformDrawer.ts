import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { clampOverlayRect, defaultOverlayRect, parseOverlayLayout, resizeOverlayRect, type DesktopOverlayLayout, type OverlayRect } from '../../lib/chatOverlayLayout'
import { isMobileLayout, mobileLayoutChangedEvent } from '../../lib/mobileLayout'
import { beginOverlayInteraction } from '../../lib/overlayInteraction'

export const freeformEdges = ['top', 'top-right', 'right', 'bottom-right', 'bottom', 'bottom-left', 'left', 'top-left'] as const
type Edge = typeof freeformEdges[number]
type Gesture = 'move' | Edge
const gutter = 8
const viewport = () => ({ width: Math.max(0, innerWidth - gutter * 2), height: Math.max(0, innerHeight - gutter * 2) })
const desktop = () => !isMobileLayout() && window.matchMedia('(pointer: fine)').matches

function readLayout(key: string | undefined): DesktopOverlayLayout {
  let saved: DesktopOverlayLayout | null = null
  try { if (key) saved = parseOverlayLayout(localStorage.getItem(key)) } catch { /* Storage is optional. */ }
  return { version: 1, rect: saved ? (desktop() ? clampOverlayRect(saved.rect, viewport()) : saved.rect) : defaultOverlayRect(viewport()), maximized: saved?.maximized ?? false }
}

function writeRect(panel: HTMLElement | null, rect: OverlayRect) {
  if (!panel) return
  panel.style.setProperty('--freeform-x', `${rect.x + gutter}px`)
  panel.style.setProperty('--freeform-y', `${rect.y + gutter}px`)
  panel.style.setProperty('--freeform-width', `${rect.width}px`)
  panel.style.setProperty('--freeform-height', `${rect.height}px`)
}

/** Opt-in desktop window geometry; pointer moves never rerender the terminal. */
export function useFreeformDrawer(open: boolean, key: string | undefined, panel: RefObject<HTMLDivElement | null>) {
  const [desktopLayout, setDesktopLayout] = useState(desktop)
  const enabled = Boolean(key) && desktopLayout
  const [layout, setLayout] = useState(() => readLayout(key))
  const current = useRef(layout)
  const gesture = useRef<{ kind: Gesture; pointerId: number; handle: HTMLElement; x: number; y: number; bounds: ReturnType<typeof viewport>; start: OverlayRect; latest: OverlayRect; release: () => void } | null>(null)
  const frame = useRef<number | null>(null)
  const save = useCallback((next: DesktopOverlayLayout) => {
    current.current = next
    setLayout(next)
    try { if (key) localStorage.setItem(key, JSON.stringify(next)) } catch { /* Keep in-memory geometry. */ }
  }, [key])
  const finish = useCallback((persist = true) => {
    const active = gesture.current
    if (!active) return
    gesture.current = null
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    writeRect(panel.current, active.latest)
    // Commit layout and clear the temporary compositor offset in the same task.
    if (active.kind === 'move') panel.current?.style.removeProperty('transform')
    panel.current?.removeAttribute('data-moving')
    panel.current?.removeAttribute('data-resizing')
    panel.current?.style.removeProperty('--freeform-cursor')
    if (active.handle.hasPointerCapture(active.pointerId)) active.handle.releasePointerCapture(active.pointerId)
    if (persist) save({ ...current.current, rect: active.latest })
    active.release()
  }, [panel, save])

  useEffect(() => {
    if (!key) return
    const resize = () => {
      finish()
      setDesktopLayout(desktop())
      if (!desktop()) return
      save({ ...current.current, rect: clampOverlayRect(current.current.rect, viewport()) })
    }
    const blur = () => finish()
    const media = window.matchMedia('(pointer: fine)')
    window.addEventListener('resize', resize)
    window.addEventListener(mobileLayoutChangedEvent, resize)
    window.addEventListener('blur', blur)
    media.addEventListener('change', resize)
    return () => {
      window.removeEventListener('resize', resize)
      window.removeEventListener(mobileLayoutChangedEvent, resize)
      window.removeEventListener('blur', blur)
      media.removeEventListener('change', resize)
      finish(false)
    }
  }, [key, finish, save])
  useEffect(() => { if (!open || !enabled) finish() }, [open, enabled, finish])
  const rect = layout.maximized ? { x: 0, y: 0, ...viewport() } : layout.rect
  useLayoutEffect(() => { if (enabled) writeRect(panel.current, rect) }, [enabled, panel, rect.x, rect.y, rect.width, rect.height])

  const begin = (event: PointerEvent<HTMLElement>, kind: Gesture) => {
    if (!enabled || layout.maximized || gesture.current || event.button !== 0 || !event.isPrimary || event.pointerType === 'touch') return
    if (kind === 'move' && event.target instanceof Element && event.target.closest('button:not([data-freeform-move]), input, textarea, select, a, [contenteditable]')) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = { kind, pointerId: event.pointerId, handle: event.currentTarget, x: event.clientX, y: event.clientY, bounds: viewport(), start: current.current.rect, latest: current.current.rect, release: beginOverlayInteraction() }
    panel.current?.setAttribute(kind === 'move' ? 'data-moving' : 'data-resizing', '')
    panel.current?.style.setProperty('--freeform-cursor', kind === 'move' ? 'grabbing' : kind === 'left' || kind === 'right' ? 'ew-resize' : kind === 'top' || kind === 'bottom' ? 'ns-resize' : kind === 'top-left' || kind === 'bottom-right' ? 'nwse-resize' : 'nesw-resize')
  }
  const move = (event: PointerEvent<HTMLElement>) => {
    const active = gesture.current
    if (!active || active.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    const dx = event.clientX - active.x, dy = event.clientY - active.y
    active.latest = active.kind === 'move'
      ? clampOverlayRect({ ...active.start, x: active.start.x + dx, y: active.start.y + dy }, active.bounds)
      : resizeOverlayRect(active.start,
        active.kind.includes('left') || active.kind.includes('right') ? dx : 0,
        active.kind.includes('top') || active.kind.includes('bottom') ? dy : 0,
        active.bounds, active.kind.includes('left') ? 'left' : 'right', active.kind.includes('top') ? 'top' : 'bottom')
    if (frame.current === null) frame.current = requestAnimationFrame(() => {
      frame.current = null
      if (active.kind === 'move') {
        // Direct transform avoids layout and inherited CSS-variable invalidation
        // throughout xterm's DOM on every pointer frame.
        if (panel.current) panel.current.style.transform = `translate3d(${active.latest.x - active.start.x}px, ${active.latest.y - active.start.y}px, 0)`
      } else writeRect(panel.current, active.latest)
    })
  }
  const toggleMaximized = () => { finish(); save({ ...current.current, maximized: !current.current.maximized }) }
  const keyboard = (event: KeyboardEvent<HTMLElement>, kind: Gesture) => {
    if (!enabled || layout.maximized || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const step = event.shiftKey ? 48 : 12
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
    const start = current.current.rect
    const next = kind === 'move' ? clampOverlayRect({ ...start, x: start.x + dx, y: start.y + dy }, viewport())
      : resizeOverlayRect(start, kind.includes('left') || kind.includes('right') ? dx : 0, kind.includes('top') || kind.includes('bottom') ? dy : 0,
        viewport(), kind.includes('left') ? 'left' : 'right', kind.includes('top') ? 'top' : 'bottom')
    save({ ...current.current, rect: next })
  }
  return {
    enabled, rect, maximized: layout.maximized, gesture, finish, begin, move, keyboard, toggleMaximized,
    style: { '--freeform-x': `${rect.x + gutter}px`, '--freeform-y': `${rect.y + gutter}px`, '--freeform-width': `${rect.width}px`, '--freeform-height': `${rect.height}px` } as CSSProperties,
  }
}
