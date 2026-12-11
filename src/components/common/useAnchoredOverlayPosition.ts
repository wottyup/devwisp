import { useLayoutEffect, useState, type RefObject } from 'react'
import { composerMenuPosition } from '../../lib/composerMenuPosition'

/** Position a portalled utility beside its opener, outside filtered composers. */
export function useAnchoredOverlayPosition(open: boolean, anchorRef: RefObject<HTMLElement | null> | undefined, panelRef: RefObject<HTMLElement | null>, preferredWidth: number, composerWidthRatio?: number, alignToComposerEnd = false) {
  const [position, setPosition] = useState<(ReturnType<typeof composerMenuPosition> & { width: number }) | null>(null)
  useLayoutEffect(() => {
    if (!open) return // Keep the last position through the exit animation.
    const update = () => {
      const anchor = anchorRef?.current, panel = panelRef.current
      if (!anchor || !panel) return
      const viewport = window.visualViewport
      const bounds = { left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0, width: viewport?.width ?? innerWidth, height: viewport?.height ?? innerHeight }
      const opener = anchor.getBoundingClientRect()
      const dock = anchor.closest('.composer-dock')
      const composer = composerWidthRatio !== undefined || alignToComposerEnd
        ? (dock?.querySelector('.message-composer') ?? dock)?.getBoundingClientRect()
        : null
      const width = Math.max(0, Math.min(composer && composerWidthRatio !== undefined ? composer.width * composerWidthRatio : preferredWidth,
        alignToComposerEnd && composer ? composer.width : Infinity, bounds.width - 16))
      const aligned = composer ? { left: alignToComposerEnd ? composer.right - width : composer.left + (composer.width - width) / 2, top: opener.top, bottom: opener.bottom } : opener
      const next = { ...composerMenuPosition(aligned, { width, height: Math.min(340, panel.scrollHeight + panel.offsetHeight - panel.clientHeight) }, bounds), width }
      setPosition(current => current && Object.keys(next).every(key => current[key as keyof typeof next] === next[key as keyof typeof next]) ? current : next)
    }
    const scroll = (event: Event) => { if (!(event.target instanceof Node) || !panelRef.current?.contains(event.target)) update() }
    update()
    const observer = new ResizeObserver(update)
    if (anchorRef?.current) {
      observer.observe(anchorRef.current)
      const composer = anchorRef.current.closest('.composer-dock')
      if (composer) {
        observer.observe(composer)
        const input = composer.querySelector('.message-composer')
        if (input) observer.observe(input)
      }
    }
    if (panelRef.current) observer.observe(panelRef.current)
    const started = performance.now()
    let frame = 0
    const settle = () => { update(); if (performance.now() - started < 600) frame = requestAnimationFrame(settle) }
    frame = requestAnimationFrame(settle)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', scroll, true)
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
    return () => {
      observer.disconnect(); cancelAnimationFrame(frame)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', scroll, true)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
    }
  }, [open, anchorRef, panelRef, preferredWidth, composerWidthRatio, alignToComposerEnd])
  return position
}
