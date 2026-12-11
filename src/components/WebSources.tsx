import { Globe, Search, X } from './common/Icons'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { type WebSource } from '../lib/webActivity'
import './WebSources.css'

function hostOf(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.hostname || url
  } catch {
    return url
  }
}

function shellThemeClass(element: HTMLElement | null): string {
  let el: HTMLElement | null = element
  while (el) {
    const found = Array.from(el.classList).find((name) => name.startsWith('remote-shell--theme-'))
    if (found) return found
    el = el.parentElement
  }
  return 'remote-shell--theme-dark'
}

// The portal lives outside the themed shell, so for the custom theme we copy
// its inline CSS custom properties (fonts, surfaces, text) onto the wrapper.
function collectThemeVars(shell: HTMLElement | null): CSSProperties {
  const vars: Record<string, string> = {}
  if (!shell) return vars
  const style = getComputedStyle(shell)
  for (let i = 0; i < style.length; i++) {
    const name = style[i]
    if (name.startsWith('--custom-theme') || name === '--user-font-offset' || name.startsWith('--letter')
      || name === '--mobile-font-offset' || name === '--chat-font-size' || name === '--accent' || name === '--muted' || name === '--panel' || name === '--panel-raised' || name === '--line') {
      vars[name] = style.getPropertyValue(name).trim()
    }
  }
  vars['--web-sources-text'] = getComputedStyle(shell.closest('.remote-shell') ?? shell).color
  return { ...vars, fontFamily: style.fontFamily, letterSpacing: style.letterSpacing } as CSSProperties
}

function SourceIcon({ url }: { url: string }) {
  const [failed, setFailed] = useState(false)
  let icon: string | undefined
  try { icon = new URL('/favicon.ico?devwisp-source', url).href } catch { /* Invalid URLs keep the globe. */ }
  return <span className="web-sources__icon" aria-hidden="true">
    <Globe size={15} />
    {icon && !failed ? <img src={icon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : null}
  </span>
}

export function WebSources({ sources }: { sources: WebSource[] }) {
  useUiLanguage()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const id = useId()
  const [position, setPosition] = useState<CSSProperties>()
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [pinned, setPinned] = useState(false)
  const focusGiven = useRef(false)

  // Every hook is unconditional: a changing source list must not alter the
  // number of hooks React sees between renders. The empty-state bail-out lives
  // after all hooks. Hover timers are cleared on unmount.
  useEffect(() => () => { clearTimeout(hoverTimer.current); hoverTimer.current = undefined }, [])

  const close = useCallback((restoreFocus: boolean) => {
    clearTimeout(hoverTimer.current)
    hoverTimer.current = undefined
    setPinned(false)
    focusGiven.current = false
    setOpen(false)
    if (restoreFocus) trigger.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => { if (!sources.length) close(false) }, [sources.length, close])

  // Touch opens on tap; desktop hover previews never take keyboard focus.
  const scheduleOpen = () => {
    if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return
    clearTimeout(hoverTimer.current)
    setOpen(true)
  }
  const scheduleClose = () => {
    clearTimeout(hoverTimer.current)
    if (!pinned) hoverTimer.current = setTimeout(() => close(false), 180)
  }
  const togglePinned = () => {
    clearTimeout(hoverTimer.current)
    if (pinned) close(true)
    else {
      setPinned(true)
      focusGiven.current = false
      setOpen(true)
    }
  }

  // Source lists need more height than a composer menu. Keep positioning local
  // to this panel and place desktop previews beside the trigger when possible,
  // so opening on hover cannot intercept the click that pins it.
  useLayoutEffect(() => {
    if (!open) { setPosition(undefined); return }
    const anchor = trigger.current
    const panel = popover.current
    if (!anchor || !panel) return
    let frame = 0
    const measure = () => {
      const viewport = window.visualViewport
      const left = (viewport?.offsetLeft ?? 0) + 12
      const top = (viewport?.offsetTop ?? 0) + 12
      const right = left + (viewport?.width ?? innerWidth) - 24
      const bottom = top + (viewport?.height ?? innerHeight) - 24
      const rect = anchor.getBoundingClientRect()
      const gap = 10
      const desiredWidth = Math.min(400, right - left)
      const rightSpace = right - rect.right - gap
      const leftSpace = rect.left - gap - left
      const coarse = matchMedia('(pointer: coarse)').matches
      const side = !coarse && Math.max(rightSpace, leftSpace) >= Math.min(300, desiredWidth)
      const width = side ? Math.min(desiredWidth, Math.max(rightSpace, leftSpace)) : desiredWidth
      let maxHeight = bottom - top
      let x = Math.min(Math.max(rect.left, left), right - width)
      let y = top
      if (side) {
        x = rightSpace >= width ? rect.right + gap : rect.left - gap - width
        y = rect.top - 16
      } else {
        const above = Math.max(0, rect.top - top - gap)
        const below = Math.max(0, bottom - rect.bottom - gap)
        const openAbove = above >= below
        maxHeight = openAbove ? above : below
        y = openAbove
          ? rect.top - gap - Math.min(panel.scrollHeight + 2, maxHeight)
          : rect.bottom + gap
      }
      maxHeight = Math.min(maxHeight, bottom - top)
      const height = Math.min(panel.scrollHeight + 2, maxHeight)
      y = Math.min(Math.max(y, top), bottom - height)
      setPosition({ left: x, top: y, width, maxHeight })
    }
    const schedule = (event?: Event) => {
      if (event?.target instanceof Node && panel.contains(event.target)) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    measure()
    const observer = new ResizeObserver(() => schedule())
    observer.observe(anchor)
    observer.observe(panel)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    window.visualViewport?.addEventListener('resize', schedule)
    window.visualViewport?.addEventListener('scroll', schedule)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      window.visualViewport?.removeEventListener('resize', schedule)
      window.visualViewport?.removeEventListener('scroll', schedule)
    }
  }, [open, sources.length])

  // Focus the first link only when a pinned (keyboard/click) open lands, and
  // only once per session. Layout retries must never yank focus back; hover
  // previews must never steal focus from wherever the user already is. `pinned`
  // is state so a click that pins an already-hover-open panel still re-runs
  // this effect. The panel starts `visibility:hidden` until the floating
  // position is measured, so focus waits for a non-null position — focusing an
  // element inside a hidden box is a no-op.
  useLayoutEffect(() => {
    if (!open || !pinned || focusGiven.current || !popover.current || !position) return
    focusGiven.current = true
    popover.current.querySelector<HTMLAnchorElement>('a')?.focus({ preventScroll: true })
  }, [open, pinned, position])

  useLayoutEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!trigger.current?.contains(event.target as Node) && !popover.current?.contains(event.target as Node)) {
        close(false)
      }
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      close(true)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open, close])

  if (sources.length === 0) return null

  const themeClass = shellThemeClass(trigger.current)
  const themeVars = open ? collectThemeVars(trigger.current) : {}

  return <>
    <button ref={trigger} className="web-sources__toggle" type="button"
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      data-tooltip={ui('本轮检索来源')}
      onMouseEnter={scheduleOpen} onMouseLeave={scheduleClose} onClick={togglePinned}>
      <Search size={13} aria-hidden="true" />
      <span>{ui('本轮检索来源')}</span>
      <small>{sources.length}</small>
    </button>
    {open ? createPortal(
      <div className={`composer-portal-theme ${themeClass}`} style={{ ...themeVars, display: 'contents' }}>
        <div ref={popover} id={id} role="dialog" aria-label={ui('本轮检索来源')}
          className="composer-menu__popover composer-menu__popover--floating web-sources__popover" style={position ?? { visibility: 'hidden' }}
          onMouseEnter={scheduleOpen} onMouseLeave={scheduleClose}>
          <div className="web-sources__heading">
            <strong>{ui('本轮检索来源')}</strong>
            <button type="button" className="web-sources__close" aria-label={uiFormat('关闭{0}', ui('本轮检索来源'))}
              onClick={() => close(true)}><X size={17} aria-hidden="true" /></button>
          </div>
          <ul className="web-sources__list">
            {sources.map((source, index) => (
              <li className="web-sources__item" key={source.sourceId}>
                <div className="web-sources__site-row">
                  <SourceIcon key={source.url} url={source.url} />
                  <span className="web-sources__site" data-tooltip={source.siteName || hostOf(source.url)}>{source.siteName || hostOf(source.url)}</span>
                  {source.publishedAt ? <small className="web-sources__date">{source.publishedAt}</small> : null}
                  <span className="web-sources__number" aria-hidden="true">{index + 1}</span>
                </div>
                <a className="web-sources__title" href={source.url} target="_blank" rel="noopener noreferrer" data-tooltip={source.url}>
                  {source.title || source.url}
                </a>
                {source.snippet ? <p className="web-sources__snippet">{source.snippet}</p> : null}
              </li>
            ))}
          </ul>
        </div>
      </div>, document.body) : null}
  </>
}
