import { Drawer as DrawerPrimitive } from '@animate-ui/react/primitives/base-ui/drawer'
import { Maximize2, Minimize2, Move, X } from './Icons'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { beginOverlayInteraction } from '../../lib/overlayInteraction'
import { ui, uiFormat, useUiLanguage } from '../../lib/uiLanguage'
import './Drawer.css'
import { useAnchoredOverlayPosition } from './useAnchoredOverlayPosition'
import { freeformEdges, useFreeformDrawer } from './useFreeformDrawer'

interface DrawerProps {
  open: boolean
  title: string
  children: ReactNode
  placement?: 'right' | 'center' | 'top' | 'anchor'
  anchorRef?: RefObject<HTMLElement | null>
  anchorComposerWidthRatio?: number
  anchorAlignToComposerEnd?: boolean
  containerRef?: RefObject<HTMLElement | null>
  triggerRef?: RefObject<HTMLElement | null>
  returnFocusRef?: RefObject<HTMLElement | null>
  initialFocusRef?: RefObject<HTMLElement | null>
  closeButtonRef?: RefObject<HTMLButtonElement | null>
  id?: string
  header?: ReactNode
  footer?: ReactNode
  defaultWidth?: number
  maximizable?: boolean
  layerPriority?: number
  backdropLabel?: string
  closeLabel?: string
  closeDisabled?: boolean
  onCloseComplete?: () => void
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void
  className?: string
  widthStorageKey?: string
  freeformStorageKey?: string
  onClose: () => void
  onEscape?: () => void
}

const enterTransition = { type: 'tween', duration: .14, ease: [.22, 1, .36, 1] } as const
const exitTransition = { type: 'tween', duration: .10, ease: [.22, 1, .36, 1] } as const
const defaultDrawerWidth = 560
const widthLimit = () => Math.max(0, Math.min(1100, window.innerWidth - 16))

function storedWidth(key: string | undefined, fallback: number) {
  try {
    const width = Number(key && localStorage.getItem(key))
    if (Number.isFinite(width) && width > 0) return width
  } catch { /* Storage is optional. */ }
  return fallback
}

const stack: Array<{ id: symbol; priority: number; update: (index: number, top: boolean) => void }> = []
function updateStack() { stack.sort((a, b) => a.priority - b.priority); stack.forEach((entry, index) => entry.update(index, index === stack.length - 1)) }

/** Shared utility panel with right, centered, top and opener-anchored placements. */
export function Drawer({ open, title, children, placement = 'right', anchorRef, anchorComposerWidthRatio, anchorAlignToComposerEnd = false, containerRef, triggerRef, returnFocusRef, initialFocusRef, closeButtonRef, id, header, footer, defaultWidth = defaultDrawerWidth, maximizable = false, layerPriority = 0, backdropLabel, closeLabel, closeDisabled = false, onCloseComplete, onKeyDown, onPointerDown, className = '', widthStorageKey, freeformStorageKey, onClose, onEscape }: DrawerProps) {
  const language = useUiLanguage()
  const internalCloseButton = useRef<HTMLButtonElement>(null)
  const closeButton = closeButtonRef ?? internalCloseButton
  const host = useRef<HTMLDivElement>(null)
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!open || containerRef) return
    // Fixed overlays must escape message containment and composer filters.
    // Mount under the theme root so live theme variables still inherit.
    setPortalTarget(host.current?.closest<HTMLElement>('.remote-shell, [class*="remote-shell--theme-"]') ?? document.body)
  }, [open, containerRef])
  const returnFocus = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)
  const outsideAnchorClose = useRef(false)
  if (open && !wasOpen.current && document.activeElement instanceof HTMLElement) returnFocus.current = document.activeElement
  const [order, setOrder] = useState({ index: 0, top: true })
  const [expanded, setExpanded] = useState(false)
  const popup = useRef<HTMLDivElement>(null)
  const freeform = useFreeformDrawer(open, freeformStorageKey, popup)
  const shortcutUntil = useRef(0)
  const windowBlurred = useRef(false)
  useEffect(() => {
    if (!open || !freeform.enabled) return
    // Desktop capture tools can take focus and send Escape while handling Alt+A.
    // The OS may consume KeyA before it reaches the browser.
    const shortcut = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') return
      shortcutUntil.current = event.key === 'Alt' || (event.altKey && event.code === 'KeyA')
        ? performance.now() + 350 : 0
    }
    const blur = () => { windowBlurred.current = true }
    const reset = () => { windowBlurred.current = false; shortcutUntil.current = 0 }
    window.addEventListener('keydown', shortcut, true)
    window.addEventListener('blur', blur)
    window.addEventListener('focus', reset)
    return () => {
      window.removeEventListener('keydown', shortcut, true)
      window.removeEventListener('blur', blur)
      window.removeEventListener('focus', reset)
      reset()
    }
  }, [open, freeform.enabled])
  const maximized = freeform.enabled ? freeform.maximized : expanded
  const anchored = placement === 'anchor'
  const anchorPosition = useAnchoredOverlayPosition(open && anchored && Boolean(containerRef || portalTarget), anchorRef, popup, defaultWidth, anchorComposerWidthRatio, anchorAlignToComposerEnd)
  useEffect(() => {
    if (!open || !anchored) return
    const outside = (event: globalThis.PointerEvent) => {
      const target = event.target
      if (!order.top || closeDisabled || !(target instanceof Node) || popup.current?.contains(target) || anchorRef?.current?.contains(target)) return
      if (target instanceof Element && target.closest('dialog[open]')) return
      outsideAnchorClose.current = true
      onClose()
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, anchored, anchorRef, order.top, closeDisabled, onClose])
  const [preferredWidth, setPreferredWidth] = useState(() => storedWidth(widthStorageKey, defaultWidth))
  const [maximumWidth, setMaximumWidth] = useState(widthLimit)
  const minimumWidth = Math.min(320, maximumWidth)
  const width = expanded ? Math.max(0, window.innerWidth - 16) : Math.min(maximumWidth, Math.max(minimumWidth, preferredWidth))
  useLayoutEffect(() => { wasOpen.current = open; if (open) outsideAnchorClose.current = false }, [open])
  useLayoutEffect(() => {
    if (!open) return
    const entry = { id: Symbol(), priority: layerPriority, update: (index: number, top: boolean) => setOrder(current => current.index === index && current.top === top ? current : { index, top }) }
    stack.push(entry); updateStack()
    return () => { const index = stack.indexOf(entry); if (index >= 0) stack.splice(index, 1); updateStack() }
  }, [open, layerPriority])
  const drag = useRef<{ pointerId: number; handle: HTMLDivElement; x: number; start: number; latest: number; release: () => void } | null>(null)
  const frame = useRef<number | null>(null)
  const saveWidth = useCallback((value: number) => {
    setPreferredWidth(value)
    try { if (widthStorageKey) localStorage.setItem(widthStorageKey, String(value)) } catch { /* Keep the in-memory width. */ }
  }, [widthStorageKey])
  const finishResize = useCallback((save = true) => {
    const active = drag.current
    if (!active) return
    drag.current = null
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    popup.current?.removeAttribute('data-resizing')
    if (active.handle.hasPointerCapture(active.pointerId)) active.handle.releasePointerCapture(active.pointerId)
    active.release()
    if (save) saveWidth(active.latest)
  }, [saveWidth])
  useEffect(() => {
    const resize = () => { finishResize(); setMaximumWidth(widthLimit()) }
    const blur = () => finishResize()
    window.addEventListener('resize', resize)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('resize', resize)
      window.removeEventListener('blur', blur)
      finishResize(false)
    }
  }, [finishResize])
  useEffect(() => { if (!open) finishResize() }, [open, finishResize])
  // Read final layout offsets, not the popup's animated transform, so the close
  // target stays over its opener across themes, header layouts and drawer widths.
  useLayoutEffect(() => {
    const panel = popup.current, trigger = triggerRef?.current
    if (!open || !panel || !trigger) return
    const align = () => {
      const parent = panel.offsetParent
      if (!(parent instanceof HTMLElement)) return
      const target = trigger.getBoundingClientRect(), origin = parent.getBoundingClientRect()
      if (!target.width || !target.height) { delete panel.dataset.triggerAligned; return }
      const left = origin.left + parent.clientLeft + panel.offsetLeft + panel.clientLeft
      const top = target.top - origin.top - parent.clientTop - panel.offsetTop - panel.clientTop
      const right = left + panel.clientWidth - target.right
      panel.style.setProperty('--app-drawer-close-top', `${top}px`)
      panel.style.setProperty('--app-drawer-close-right', `${right}px`)
      panel.style.setProperty('--app-drawer-close-width', `${target.width}px`)
      panel.style.setProperty('--app-drawer-close-height', `${target.height}px`)
      panel.style.setProperty('--app-drawer-header-height', `${Math.max(48, top + target.height + 8)}px`)
      panel.style.setProperty('--app-drawer-header-right', `${right + target.width + 12}px`)
      panel.dataset.triggerAligned = ''
    }
    align()
    const resize = new ResizeObserver(align)
    const mutations = new MutationObserver(align)
    // Ancestor layout/theme changes can move a fixed-size button without resizing it.
    for (let node: HTMLElement | null = trigger; node; node = node.parentElement) {
      resize.observe(node)
      mutations.observe(node, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] })
    }
    resize.observe(panel)
    window.addEventListener('resize', align)
    return () => {
      resize.disconnect(); mutations.disconnect()
      window.removeEventListener('resize', align)
      delete panel.dataset.triggerAligned
    }
  })
  const resetWidth = () => {
    finishResize()
    setPreferredWidth(defaultWidth)
    try { if (widthStorageKey) localStorage.removeItem(widthStorageKey) } catch { /* Storage is optional. */ }
  }
  const popupStyle: CSSProperties & { '--app-drawer-width': string } = {
    '--app-drawer-width': expanded ? 'calc(100vw - 16px)' : `${widthStorageKey ? width : defaultWidth}px`,
    ...(anchored ? anchorPosition ?? { visibility: 'hidden' } : {}),
    ...(freeform.enabled ? freeform.style : {}),
  }
  return <><div ref={host} className="app-drawer__host" /><DrawerPrimitive.Root open={open} swipeDirection="right" modal={false} disablePointerDismissal onOpenChangeComplete={next => { if (!next) onCloseComplete?.() }}
    onOpenChange={(next, details) => {
      if (next) return
      if (placement !== 'right' && details.reason === 'swipe') { details.cancel(); return }
      if (!order.top || closeDisabled) { details.cancel(); return }
      if (freeform.enabled && (details.reason === 'focus-out' || (details.reason === 'escape-key'
        && (windowBlurred.current || document.hidden || details.event.altKey || performance.now() < shortcutUntil.current)))) {
        shortcutUntil.current = 0
        details.cancel()
        return
      }
      if (details.reason === 'escape-key' && details.event.target instanceof Element && details.event.target.closest('dialog[open]')) { details.cancel(); return }
      if (drag.current) { details.cancel(); finishResize(); return }
      if (freeform.gesture.current) { details.cancel(); freeform.finish(); return }
      if (details.reason === 'escape-key' && onEscape) {
        details.cancel()
        onEscape()
        return
      }
      onClose()
    }}>
    {containerRef || portalTarget ? <DrawerPrimitive.Portal container={containerRef ?? portalTarget} keepMounted>
      {!anchored ? <DrawerPrimitive.Backdrop className="app-drawer__backdrop" transition={enterTransition} exitTransition={exitTransition}
        style={{ zIndex: 29 + order.index * 2 }} onClick={() => { if (order.top && !closeDisabled) onClose() }} aria-label={backdropLabel ?? uiFormat('关闭{0}', title)} /> : null}
      <DrawerPrimitive.Viewport className="app-drawer__viewport" data-placement={placement} style={{ zIndex: 30 + order.index * 2 }}>
        <DrawerPrimitive.Popup ref={popup} id={id} aria-label={title} aria-labelledby="" className={`app-drawer app-drawer--${placement} ${className}`} data-freeform={freeform.enabled ? '' : undefined} data-maximized={maximized ? '' : undefined} initialFocus={initialFocusRef ?? closeButton} finalFocus={anchored ? () => outsideAnchorClose.current ? false : (returnFocusRef ?? triggerRef ?? returnFocus).current : returnFocusRef ?? triggerRef ?? returnFocus}
          onKeyDown={onKeyDown} onPointerDown={onPointerDown}
          style={popupStyle}
          transition={enterTransition} exitTransition={exitTransition}>
          {widthStorageKey && !expanded && !anchored && !freeform.enabled ? <div className="app-drawer__resize" role="separator" tabIndex={0}
            aria-label={language === 'en' ? `Resize ${title} width` : `调整${title}宽度`} aria-orientation="vertical"
            aria-valuemin={minimumWidth} aria-valuemax={maximumWidth} aria-valuenow={width} aria-valuetext={`${width}px`}
            onDoubleClick={resetWidth}
            onPointerDownCapture={event => {
              if (!event.isPrimary || event.button !== 0 || drag.current) return
              event.preventDefault(); event.stopPropagation()
              event.currentTarget.setPointerCapture(event.pointerId)
              drag.current = { pointerId: event.pointerId, handle: event.currentTarget, x: event.clientX, start: width, latest: width, release: beginOverlayInteraction() }
              popup.current?.setAttribute('data-resizing', '')
            }}
            onPointerMove={event => {
              const active = drag.current
              if (!active || active.pointerId !== event.pointerId) return
              event.preventDefault(); event.stopPropagation()
              active.latest = Math.round(Math.max(minimumWidth, Math.min(maximumWidth, active.start + (active.x - event.clientX) * (placement === 'right' ? 1 : 2))))
              const handle = event.currentTarget
              if (frame.current === null) frame.current = requestAnimationFrame(() => {
                frame.current = null
                popup.current?.style.setProperty('--app-drawer-width', `${active.latest}px`)
                handle.setAttribute('aria-valuenow', String(active.latest))
                handle.setAttribute('aria-valuetext', `${active.latest}px`)
              })
            }}
            onPointerUp={() => finishResize()} onPointerCancel={() => finishResize()} onLostPointerCapture={() => finishResize()}
            onKeyDown={event => {
              const step = event.shiftKey ? 96 : 24
              const next = event.key === 'ArrowLeft' ? width + step : event.key === 'ArrowRight' ? width - step
                : event.key === 'Home' ? minimumWidth : event.key === 'End' ? maximumWidth : null
              if (next === null) return
              event.preventDefault(); event.stopPropagation()
              saveWidth(Math.max(minimumWidth, Math.min(maximumWidth, next)))
            }} /> : null}
          {freeform.enabled && !maximized ? freeformEdges.map(edge => <div key={edge} className={`app-drawer__freeform-resize app-drawer__freeform-resize--${edge}`} data-edge={edge} role="separator" tabIndex={0}
            aria-label={language === 'en' ? `Resize ${title} ${edge}` : `调整${title}大小（${({ top: '上边', 'top-right': '右上角', right: '右边', 'bottom-right': '右下角', bottom: '下边', 'bottom-left': '左下角', left: '左边', 'top-left': '左上角' })[edge]}）`}
            aria-orientation={edge === 'top' || edge === 'bottom' ? 'horizontal' : 'vertical'}
            aria-valuenow={edge === 'top' || edge === 'bottom' ? freeform.rect.height : freeform.rect.width} aria-valuetext={`${Math.round(freeform.rect.width)} × ${Math.round(freeform.rect.height)}px`}
            onPointerDownCapture={event => freeform.begin(event, edge)} onPointerMove={freeform.move}
            onPointerUp={() => freeform.finish()} onPointerCancel={() => freeform.finish()} onLostPointerCapture={() => freeform.finish()}
            onKeyDown={event => freeform.keyboard(event, edge)} />) : null}
          <header className="app-drawer__header"
            onPointerDownCapture={event => freeform.begin(event, 'move')} onPointerMove={freeform.move}
            onPointerUp={() => freeform.finish()} onPointerCancel={() => freeform.finish()} onLostPointerCapture={() => freeform.finish()}>
            {freeform.enabled ? <button className="icon-button app-drawer__move" type="button" data-freeform-move disabled={maximized} aria-label={ui('移动浮窗')} data-tooltip={ui('拖动标题栏移动浮窗')}
              onKeyDown={event => freeform.keyboard(event, 'move')}><Move size={16} /></button> : null}
            <DrawerPrimitive.Title render={<div />} className="app-drawer__title">{header ?? title}</DrawerPrimitive.Title>
            {maximizable && !anchored ? <button className="icon-button app-drawer__expand" type="button" onClick={() => freeform.enabled ? freeform.toggleMaximized() : setExpanded(value => !value)} aria-label={ui(maximized ? '还原浮窗' : '铺满窗口')} data-tooltip={ui(maximized ? '还原浮窗' : '铺满窗口')}>{maximized ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button> : null}
            <DrawerPrimitive.Close ref={closeButton} disabled={closeDisabled} className="icon-button app-drawer__close" aria-label={closeLabel ?? uiFormat('关闭{0}', title)} data-tooltip={ui('关闭')}>
              <X size={18} />
            </DrawerPrimitive.Close>
          </header>
          <DrawerPrimitive.Content className="app-drawer__body">{children}</DrawerPrimitive.Content>
          {footer !== undefined ? <footer className="app-drawer__footer">{footer}</footer> : null}
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal> : null}
  </DrawerPrimitive.Root></>
}
