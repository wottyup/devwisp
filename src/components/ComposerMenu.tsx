import { Check, Lock } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { composerMenuPosition } from '../lib/composerMenuPosition'
import { type AppTheme } from '../lib/themePreferences'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { type ComposerMenuOption } from './chatTypes'

export function useComposerFloatingPosition<TAnchor extends HTMLElement, TPopover extends HTMLElement>(
  open: boolean,
  anchorRef: RefObject<TAnchor | null>,
  popoverRef: RefObject<TPopover | null>,
  composerWidthRatio?: number,
) {
  const [position, setPosition] = useState<(ReturnType<typeof composerMenuPosition> & { width?: number }) | null>(null)

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null)
      return
    }
    const updatePosition = () => {
      if (!anchorRef.current || !popoverRef.current) return
      const viewport = window.visualViewport
      const rect = popoverRef.current.getBoundingClientRect()
      const anchor = anchorRef.current.getBoundingClientRect()
      const composer = composerWidthRatio ? anchorRef.current.closest('.composer-dock')?.getBoundingClientRect() : undefined
      const width = composer && composerWidthRatio !== undefined
        ? Math.min(composer.width * composerWidthRatio, Math.max(0, (viewport?.width ?? window.innerWidth) - 16)) : undefined
      const next = {
        ...composerMenuPosition(composer && width !== undefined ? {
          left: composer.left + (composer.width - width) / 2, top: anchor.top, bottom: anchor.bottom,
        } : anchor, {
          width: width ?? rect.width,
          height: Math.min(340, popoverRef.current.scrollHeight + 2),
        }, {
          left: viewport?.offsetLeft ?? 0,
          top: viewport?.offsetTop ?? 0,
          width: viewport?.width ?? window.innerWidth,
          height: viewport?.height ?? window.innerHeight,
        }), ...(width !== undefined ? { width } : {})
      }
      setPosition((current) => current && current.left === next.left && current.top === next.top
        && current.width === next.width && current.maxWidth === next.maxWidth && current.maxHeight === next.maxHeight ? current : next)
    }
    const handleScroll = (event: Event) => {
      if (!(event.target instanceof Node) || !popoverRef.current?.contains(event.target)) updatePosition()
    }
    updatePosition()
    const settleStartedAt = window.performance.now()
    let settleFrame: number | undefined
    const trackAnchorWhileViewportSettles = () => {
      updatePosition()
      if (window.performance.now() - settleStartedAt < 600) {
        settleFrame = window.requestAnimationFrame(trackAnchorWhileViewportSettles)
      }
    }
    settleFrame = window.requestAnimationFrame(trackAnchorWhileViewportSettles)
    const observer = new ResizeObserver(updatePosition)
    if (anchorRef.current) observer.observe(anchorRef.current)
    if (popoverRef.current) observer.observe(popoverRef.current)
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', handleScroll, true)
    window.visualViewport?.addEventListener('resize', updatePosition)
    window.visualViewport?.addEventListener('scroll', updatePosition)
    return () => {
      if (settleFrame !== undefined) window.cancelAnimationFrame(settleFrame)
      observer.disconnect()
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', handleScroll, true)
      window.visualViewport?.removeEventListener('resize', updatePosition)
      window.visualViewport?.removeEventListener('scroll', updatePosition)
    }
  }, [anchorRef, open, popoverRef, composerWidthRatio])

  return position
}

export function ComposerMenu({
  label,
  value,
  options,
  emptyLabel,
  disabled,
  open,
  onOpenChange,
  onChange,
  footer,
  temporary = false,
  compact = false,
  compactTypography = false,
  valuePrefix = '',
  hint,
  locked = false,
  mobileSettingsOwner,
  portalTheme,
  portalThemeStyle,
}: {
  label: string
  value: string
  options: ComposerMenuOption[]
  emptyLabel: string
  disabled?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onChange: (value: string) => void
  footer?: ReactNode
  temporary?: boolean
  compact?: boolean
  compactTypography?: boolean
  valuePrefix?: string
  hint?: string
  locked?: boolean
  mobileSettingsOwner?: string
  portalTheme: AppTheme
  portalThemeStyle: CSSProperties
}) {
  useUiLanguage()
  const root = useRef<HTMLDivElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const composerFocusBeforeOpen = useRef<HTMLElement | null>(null)
  const position = useComposerFloatingPosition(open, root, popover)
  const selected = options.find((option) => option.value === value)

  useEffect(() => {
    if (!open) return
    const closeOnOutside = (event: globalThis.PointerEvent) => {
      if (!root.current?.contains(event.target as Node) && !popover.current?.contains(event.target as Node)) onOpenChange(false)
    }
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      onOpenChange(false)
    }
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [onOpenChange, open])

  return (
    <div className={`composer-menu${open ? ' composer-menu--open' : ''}`} ref={root} title={hint}>
      <button
        className="composer-menu__trigger"
        type="button"
        disabled={disabled}
        aria-label={uiFormat("{0}，当前值：{1}{2}", label, selected?.label ?? emptyLabel, temporary ? ui('，仅本次') : '')}
        aria-description={hint}
        title={hint ?? `${selected?.label ?? emptyLabel}${temporary ? ui(' · 本次') : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onPointerDown={(event) => {
          const activeElement = document.activeElement
          if (!(activeElement instanceof HTMLElement) || !activeElement.matches('.message-composer textarea')) {
            composerFocusBeforeOpen.current = null
            return
          }
          composerFocusBeforeOpen.current = activeElement
          event.preventDefault()
        }}
        onClick={() => onOpenChange(!open)}
      >
        {locked ? <Lock size={11} aria-hidden="true" /> : null}
        <span className="composer-menu__value">{valuePrefix}{selected?.label ?? emptyLabel}{temporary ? ui(' · 本次') : ''}</span>
      </button>
      {open ? createPortal(
        <div className={`composer-portal-theme remote-shell--theme-${portalTheme}`} style={{ ...portalThemeStyle, display: 'contents' }}>
          <div
            ref={popover}
            className={`composer-menu__popover composer-menu__popover--floating${compact ? ' composer-menu__popover--compact' : ''}${compactTypography ? ' composer-menu__popover--compact-typography' : ''}`}
            data-mobile-settings-owner={mobileSettingsOwner}
            style={position ?? { visibility: 'hidden' }}
          >
            {footer}
            <div className="composer-menu__options" role="listbox" aria-label={label}>
              {options.length > 0 ? options.map((option) => (
                <button
                  className={`composer-menu__option${option.value === value ? ' composer-menu__option--selected' : ''}`}
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  disabled={disabled}
                  onPointerDown={(event) => {
                    if (composerFocusBeforeOpen.current) event.preventDefault()
                  }}
                  onClick={() => {
                    // Close this menu before the selection handler can open the next one.
                    onOpenChange(false)
                    onChange(option.value)
                    const focusTarget = composerFocusBeforeOpen.current
                    composerFocusBeforeOpen.current = null
                    if (focusTarget?.isConnected) {
                      window.requestAnimationFrame(() => focusTarget.focus({ preventScroll: true }))
                    }
                  }}
                >
                  <span className="composer-menu__option-copy">
                    <strong>{option.label}</strong>
                    {option.description ? <small>{option.description}</small> : null}
                  </span>
                  {option.value === value ? <Check size={14} aria-hidden="true" /> : null}
                </button>
              )) : <span className="composer-menu__empty">{emptyLabel}</span>}
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  )
}
