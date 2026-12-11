import { cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { readThemePreferences } from '../../lib/themePreferences'
import './Tooltip.css'

export type TooltipPlacement = 'bottom' | 'top' | 'right' | 'left'
interface TooltipAttributes {
  title?: string
  'data-tooltip'?: string
  'data-tooltip-description'?: string
  'data-tooltip-placement'?: TooltipPlacement
}

/** Annotates a single trigger without adding a layout wrapper. Mount TooltipProvider once. */
export function Tooltip({ content, description, placement = 'bottom', children }: {
  content: string | undefined
  description?: string
  placement?: TooltipPlacement
  children: ReactElement<TooltipAttributes>
}) {
  return cloneElement(children, { title: undefined, 'data-tooltip': content, 'data-tooltip-description': description, 'data-tooltip-placement': placement })
}

interface ActiveTooltip {
  anchor: Element
  describedElement: Element
  content: string
  description: string | undefined
  placement: TooltipPlacement
  trigger: 'pointer' | 'keyboard'
}

function tooltipFor(target: EventTarget | null, focused = false): ActiveTooltip | null {
  if (!(target instanceof Element) || target.closest('.common-tooltip')) return null
  const anchor = target.closest('[data-tooltip], [title]')
  if (!anchor || anchor.tagName === 'IFRAME') return null
  // Compatibility for DOM created by libraries and older extensions. Application
  // markup uses data-tooltip so no native tooltip is scheduled in the first place.
  if (!anchor.hasAttribute('data-tooltip')) {
    const title = anchor.getAttribute('title')
    if (!title) return null
    anchor.setAttribute('data-tooltip', title)
    if (anchor.matches('button, a, input') && !anchor.hasAttribute('aria-label') && !anchor.hasAttribute('aria-labelledby') && !anchor.textContent?.trim()) anchor.setAttribute('aria-label', title)
    anchor.removeAttribute('title')
  }
  const content = anchor.getAttribute('data-tooltip')
  if (!content) return null
  // Typing and restored editor focus must stay unobstructed. File inputs keep
  // their attachment-button hint; other fields expose help via ARIA instead.
  if (target.closest('textarea, input:not([type="file"]):not([type="button"]):not([type="submit"]):not([type="reset"]), select, [contenteditable="true"], [contenteditable=""], [role="textbox"]')) return null
  const preferred = anchor.getAttribute('data-tooltip-placement')
  return {
    anchor, describedElement: focused ? target : anchor, content,
    description: anchor.getAttribute('data-tooltip-description') || undefined,
    placement: preferred === 'top' || preferred === 'right' || preferred === 'left' ? preferred : 'bottom',
    trigger: focused ? 'keyboard' : 'pointer',
  }
}

function TooltipBubble({ active, id, close, update, cancelClose, scheduleClose }: {
  active: ActiveTooltip
  id: string
  close: () => void
  update: (next: ActiveTooltip) => void
  cancelClose: () => void
  scheduleClose: () => void
}) {
  const bubble = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top: number; zIndex: number } | null>(null)
  const themeRoot = active.anchor.closest<HTMLElement>('.remote-shell, .composer-portal-theme, [data-theme], .app-root')
  const theme = themeRoot?.dataset.theme || themeRoot?.className.match(/(?:remote-shell|app-root)--theme-([\w-]+)/)?.[1] || readThemePreferences().theme
  const container = active.anchor.closest('dialog[open]') ?? themeRoot ?? document.body

  useLayoutEffect(() => {
    const element = bubble.current
    if (!element) return
    const usingPopover = typeof element.showPopover === 'function'
    if (usingPopover) element.showPopover()
    else element.removeAttribute('popover')
    const measure = () => {
      if (!active.anchor.isConnected || !active.anchor.getClientRects().length || getComputedStyle(active.anchor).visibility === 'hidden') { close(); return }
      const anchor = active.anchor.getBoundingClientRect(), rect = element.getBoundingClientRect()
      const viewport = window.visualViewport
      const minLeft = (viewport?.offsetLeft ?? 0) + 8, minTop = (viewport?.offsetTop ?? 0) + 8
      const right = (viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth) - 8
      const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) - 8
      let left = anchor.left + (anchor.width - rect.width) / 2, top = anchor.bottom + 8
      if (active.placement === 'right' || active.placement === 'left') {
        left = active.placement === 'right' ? anchor.right + 8 : anchor.left - rect.width - 8
        if (left + rect.width > right) left = anchor.left - rect.width - 8
        if (left < minLeft) left = anchor.right + 8
        top = anchor.top + (anchor.height - rect.height) / 2
      } else {
        if (active.placement === 'top') top = anchor.top - rect.height - 8
        if (top + rect.height > bottom) top = anchor.top - rect.height - 8
        if (top < minTop) top = anchor.bottom + 8
      }
      const overlay = active.anchor.closest('.chat-overlay-backdrop')
      const next = {
        left: Math.max(minLeft, Math.min(left, right - rect.width)),
        top: Math.max(minTop, Math.min(top, bottom - rect.height)),
        zIndex: Math.max(160, (overlay ? Number.parseInt(getComputedStyle(overlay).zIndex, 10) || 0 : 0) + 1),
      }
      setPosition(current => current?.left === next.left && current.top === next.top && current.zIndex === next.zIndex ? current : next)
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(active.anchor)
    resize.observe(element)
    const mutations = new MutationObserver(records => {
      if (!active.anchor.isConnected) { close(); return }
      if (!records.some(record => record.type === 'attributes')) return
      const next = tooltipFor(active.anchor, active.trigger === 'keyboard')
      if (!next) { close(); return }
      if (next.content !== active.content || next.description !== active.description || next.placement !== active.placement) update({ ...next, describedElement: active.describedElement })
      else {
        measure()
        if (records.some(record => record.target === themeRoot && (record.attributeName === 'class' || record.attributeName === 'data-theme'))) update({ ...active })
      }
    })
    mutations.observe(document.body, { childList: true, subtree: true })
    mutations.observe(active.anchor, { attributes: true, attributeFilter: ['data-tooltip', 'data-tooltip-description', 'data-tooltip-placement', 'hidden', 'class', 'style'] })
    for (let parent = active.anchor.parentElement; parent; parent = parent.parentElement) {
      mutations.observe(parent, { attributes: true, attributeFilter: ['class', 'style', 'hidden', 'data-theme'] })
    }
    const described = active.describedElement
    const descriptions = described.getAttribute('aria-describedby')?.split(/\s+/).filter(Boolean) ?? []
    described.setAttribute('aria-describedby', [...descriptions.filter(value => value !== id), id].join(' '))
    return () => {
      resize.disconnect()
      mutations.disconnect()
      if (usingPopover && element.matches(':popover-open')) element.hidePopover()
      const remaining = described.getAttribute('aria-describedby')?.split(/\s+/).filter(value => value && value !== id) ?? []
      if (remaining.length) described.setAttribute('aria-describedby', remaining.join(' '))
      else described.removeAttribute('aria-describedby')
    }
  }, [active, close, update, id, themeRoot])

  return createPortal(<div ref={bubble} id={id} role="tooltip" popover="manual" className="common-tooltip" data-theme={theme}
    style={{ ...position, visibility: position ? 'visible' : 'hidden' }} onPointerEnter={cancelClose} onPointerLeave={scheduleClose}>
    <span className="common-tooltip__content">{active.content}</span>
    {active.description ? <small>{active.description}</small> : null}
  </div>, container)
}

/** Delayed hints for deliberate hover or Tab navigation, never restored editor focus. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  const id = useId()
  const [active, setActive] = useState<ActiveTooltip | null>(null)
  const current = useRef<ActiveTooltip | null>(null)
  const pending = useRef<ActiveTooltip | null>(null)
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastInputWasTouch = useRef(false)
  const keyboardFocusIntent = useRef(false)
  const dismissed = useRef(false)
  const pointerPosition = useRef({ x: -1, y: -1 })
  const cancelOpen = useCallback(() => { if (openTimer.current !== null) clearTimeout(openTimer.current); openTimer.current = null; pending.current = null }, [])
  const cancelClose = useCallback(() => { if (closeTimer.current !== null) clearTimeout(closeTimer.current); closeTimer.current = null }, [])
  const close = useCallback(() => {
    cancelOpen(); cancelClose()
    if (!current.current) return
    current.current = null
    setActive(null)
  }, [cancelOpen, cancelClose])
  const show = useCallback((next: ActiveTooltip) => { cancelOpen(); cancelClose(); current.current = next; setActive(next) }, [cancelOpen, cancelClose])
  const scheduleOpen = useCallback((next: ActiveTooltip) => {
    cancelClose()
    if (current.current?.anchor === next.anchor && current.current.content === next.content) return
    if (pending.current?.anchor === next.anchor && pending.current.content === next.content) return
    cancelOpen()
    if (current.current) {
      current.current = null
      setActive(null)
    }
    pending.current = next
    openTimer.current = setTimeout(() => {
      const latest = tooltipFor(next.describedElement, next.trigger === 'keyboard')
      if (latest?.anchor === next.anchor && next.anchor.isConnected && next.anchor.getClientRects().length) show(latest)
      else cancelOpen()
    }, 600)
  }, [cancelClose, cancelOpen, show])
  const scheduleClose = useCallback(() => { cancelOpen(); cancelClose(); if (current.current) closeTimer.current = setTimeout(close, 120) }, [cancelOpen, cancelClose, close])

  useEffect(() => {
    const over = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || dismissed.current) return
      lastInputWasTouch.current = false
      if (event.target instanceof Element && event.target.closest('.common-tooltip')) { cancelClose(); return }
      const next = tooltipFor(event.target)
      if (!next) { if (insideBubble(event)) cancelClose(); else scheduleClose(); return }
      if (current.current?.anchor === next.anchor && current.current.content === next.content) { cancelClose(); return }
      scheduleOpen(next)
    }
    const out = (event: PointerEvent) => {
      const tooltip = current.current ?? pending.current
      const anchor = tooltip?.anchor
      if (!anchor || event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget)) return
      if (insideBubble(event)) { cancelClose(); return }
      if (tooltip?.trigger === 'keyboard' && document.activeElement && anchor.contains(document.activeElement)) return
      scheduleClose()
    }
    const focus = (event: FocusEvent) => {
      const intentional = keyboardFocusIntent.current
      keyboardFocusIntent.current = false
      if (!intentional || lastInputWasTouch.current) { close(); return }
      const next = tooltipFor(event.target, true)
      if (next) { dismissed.current = false; scheduleOpen(next) }
      else close()
    }
    const blur = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !current.current?.anchor.contains(event.relatedTarget)) scheduleClose()
    }
    const down = (event: PointerEvent) => {
      dismissed.current = true
      keyboardFocusIntent.current = false
      lastInputWasTouch.current = event.pointerType === 'touch'
      if (!(event.target instanceof Element) || !event.target.closest('.common-tooltip')) close()
    }
    const dismiss = () => { dismissed.current = true; keyboardFocusIntent.current = false; close() }
    const click = (event: MouseEvent) => { if (!(event.target instanceof Element) || !event.target.closest('.common-tooltip')) dismiss() }
    const scroll = (event: Event) => { if (!(event.target instanceof Element) || !event.target.closest('.common-tooltip')) dismiss() }
    const key = (event: KeyboardEvent) => {
      lastInputWasTouch.current = false
      keyboardFocusIntent.current = event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey
      const visible = Boolean(current.current)
      dismissed.current = true
      close()
      if (event.key === 'Escape' && !event.isComposing && visible) { event.preventDefault(); event.stopPropagation() }
    }
    const move = (event: PointerEvent) => {
      const moved = event.clientX !== pointerPosition.current.x || event.clientY !== pointerPosition.current.y
      const wasDismissed = dismissed.current
      if (moved) dismissed.current = false
      pointerPosition.current = { x: event.clientX, y: event.clientY }
      if (wasDismissed && moved) over(event)
      else if (current.current && insideBubble(event)) cancelClose()
    }
    // Keep the hint hoverable without intercepting clicks on adjacent controls.
    const insideBubble = (event: PointerEvent) => {
      const rect = document.getElementById(id)?.getBoundingClientRect()
      return Boolean(rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom)
    }
    document.addEventListener('pointerover', over, true)
    document.addEventListener('pointerout', out, true)
    document.addEventListener('focusin', focus, true)
    document.addEventListener('focusout', blur, true)
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointermove', move, true)
    document.addEventListener('click', click, true)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    window.visualViewport?.addEventListener('resize', dismiss)
    window.visualViewport?.addEventListener('scroll', dismiss)
    return () => {
      cancelOpen()
      cancelClose()
      document.removeEventListener('pointerover', over, true)
      document.removeEventListener('pointerout', out, true)
      document.removeEventListener('focusin', focus, true)
      document.removeEventListener('focusout', blur, true)
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointermove', move, true)
      document.removeEventListener('click', click, true)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
      window.visualViewport?.removeEventListener('resize', dismiss)
      window.visualViewport?.removeEventListener('scroll', dismiss)
    }
  }, [scheduleOpen, close, cancelOpen, cancelClose, scheduleClose, id])

  return <>{children}{active ? <TooltipBubble active={active} id={id} close={close} update={show} cancelClose={cancelClose} scheduleClose={scheduleClose} /> : null}</>
}
