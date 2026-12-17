import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle, Plus } from './common/Icons'
import { EngineBrandIcon, engineLabel } from './EngineBrandIcon'
import { ui, uiFormat, uiMessage } from '../lib/uiLanguage'
import type { AppTheme } from '../lib/themePreferences'
import type { ChatEngine } from './chatTypes'
import './ComposerNewThread.css'

const engines: ChatEngine[] = ['codex', 'claude-code', 'deepseek-harness', 'antigravity']

export function ComposerNewThread({ engine, disabled, title, unavailable, onCreate, theme, themeStyle, contextKey }: {
  engine: ChatEngine
  disabled: boolean
  title: string
  unavailable?: Partial<Record<ChatEngine, string>>
  onCreate: (engine?: ChatEngine) => void | Promise<unknown>
  theme: AppTheme
  themeStyle: CSSProperties
  contextKey: string
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const creating = useRef(false)
  const keyboardFocus = useRef<'first' | 'last' | null>(null)
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState<CSSProperties | null>(null)

  function close(restoreFocus = false) {
    keyboardFocus.current = null
    setOpen(false)
    if (restoreFocus) trigger.current?.focus({ preventScroll: true })
  }

  useEffect(() => { setOpen(false); setError(null) }, [contextKey])
  useEffect(() => {
    if (open) { setMounted(true); return }
    const timer = window.setTimeout(() => setMounted(false), 170)
    return () => window.clearTimeout(timer)
  }, [open])

  useLayoutEffect(() => {
    if (!mounted) return
    const update = () => {
      const button = trigger.current
      if (!button) return
      const composer = button.closest<HTMLElement>('.message-composer')
      if (!composer) return
      const rect = composer.getBoundingClientRect(), viewport = window.visualViewport
      const viewportLeft = viewport?.offsetLeft ?? 0
      const compact = rect.left - viewportLeft < 56
      const railWidth = compact ? 32 : 48
      const left = viewportLeft + (compact ? 2 : 8)
      const right = viewportLeft + (viewport?.width ?? window.innerWidth) - 2
      const x = Math.max(left, Math.min(rect.left - railWidth - 8, right - railWidth))
      const shell = button.closest('.remote-shell') ?? button
      const colors = getComputedStyle(shell)
      setPosition({ ...themeStyle, left: x, top: rect.top, width: railWidth, height: rect.height, color: colors.color, fontFamily: colors.fontFamily,
        '--rail-surface': colors.getPropertyValue('--panel-raised').trim() || '#1a1d24',
        '--rail-line': colors.getPropertyValue('--line').trim() || '#465063',
        '--rail-accent': colors.getPropertyValue('--accent').trim() || '#aabaff',
      } as CSSProperties)
    }
    update()
    const resize = new ResizeObserver(update)
    const composer = trigger.current?.closest('.message-composer')
    if (composer) resize.observe(composer)
    if (composer?.parentElement?.parentElement) resize.observe(composer.parentElement.parentElement)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
    }
  }, [mounted, theme, themeStyle])

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      // Keep the menu visible while its owning composer is being resized.
      if (event.target instanceof Element && event.target.closest('.composer-resize')?.closest('.message-composer') === trigger.current?.closest('.message-composer')) return
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !menu.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault(); event.stopPropagation(); close(true)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open || !menu.current || !keyboardFocus.current) return
    focusItem(keyboardFocus.current === 'last')
    keyboardFocus.current = null
  }, [open, mounted, position])

  function focusItem(last = false) {
    const items = menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
    const item = last ? items?.[items.length - 1] : items?.[0]
    if (item) focusMenuItem(item)
    else menu.current?.focus({ preventScroll: true })
  }

  function focusMenuItem(item: HTMLButtonElement) {
    item.focus({ preventScroll: true })
    item.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  function handleMenuKey(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.stopPropagation()
      if (event.key === 'Escape') event.preventDefault()
      close(true)
      return
    }
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    if (!items.length) return
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (!delta && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + delta + items.length) % items.length
    focusMenuItem(items[next])
  }

  async function select(next: ChatEngine) {
    if (disabled || creating.current || unavailable?.[next]) return
    creating.current = true
    setPending(true); setError(null); close()
    try { await onCreate(next) }
    catch (reason) { setError(reason instanceof Error ? reason.message : ui('新建对话失败，请重试')) }
    finally { creating.current = false; setPending(false) }
  }

  return <>
    <button ref={trigger} className="composer-new-thread-button composer-new-thread-trigger" type="button" disabled={pending}
      aria-label={ui('新建对话')} data-tooltip={title} aria-haspopup="menu" aria-expanded={open} aria-controls={mounted ? id : undefined}
      onPointerDown={event => { if (document.activeElement?.matches('.message-composer textarea')) event.preventDefault() }}
      onClick={event => {
        if (!open && event.detail === 0) keyboardFocus.current = 'first'
        setError(null); setOpen(value => !value)
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(true) }
        if (event.key === 'Tab' && open) close()
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          if (open && menu.current) focusItem(event.key === 'ArrowUp')
          else { keyboardFocus.current = event.key === 'ArrowUp' ? 'last' : 'first'; setOpen(true) }
        }
      }}>
      {pending ? <LoaderCircle className="spin" size={17} /> : <><EngineBrandIcon engine={engine} size={19} /><Plus className="composer-new-thread-trigger__plus" size={10} aria-hidden="true" /></>}
    </button>
    {error ? <span className="composer-new-thread-error" role="alert">{uiMessage(error)}</span> : null}
    {mounted && position ? createPortal(
      <div ref={menu} id={id} className={`composer-new-thread-rail remote-shell--theme-${theme}`} role="menu" tabIndex={-1}
        aria-label={ui('选择新对话模式')} aria-orientation="vertical" aria-hidden={!open} inert={!open} data-open={open} style={position} onKeyDown={handleMenuKey}>
        {engines.map((choice, index) => <button key={choice} type="button" role="menuitem" className="composer-new-thread-rail__item"
          data-engine={choice} data-current={choice === engine} disabled={disabled || pending || Boolean(unavailable?.[choice])}
          aria-label={uiFormat('新建{0}对话', ` ${engineLabel(choice)}`)} aria-description={unavailable?.[choice] || undefined}
          data-tooltip={engineLabel(choice)} data-tooltip-description={unavailable?.[choice] || undefined} data-tooltip-placement="right"
          onClick={() => { void select(choice) }}
          style={{ '--rail-delay': `${index * 20}ms` } as CSSProperties}>
          <EngineBrandIcon engine={choice} size={21} />
        </button>)}
      </div>, document.body,
    ) : null}
  </>
}
