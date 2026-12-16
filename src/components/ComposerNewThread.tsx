import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle, Plus } from './common/Icons'
import { EngineBrandIcon, engineLabel } from './EngineBrandIcon'
import { ui, uiFormat, uiMessage } from '../lib/uiLanguage'
import type { AppTheme } from '../lib/themePreferences'
import type { ChatEngine } from './chatTypes'
import './ComposerNewThread.css'

const engines: ChatEngine[] = ['codex', 'claude-code', 'deepseek-harness', 'antigravity']
const shortLabels = ['Codex', 'Claude', 'DeepSeek', 'Antigravity']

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
  const [position, setPosition] = useState<{ style: CSSProperties; points: { x: number; y: number }[] } | null>(null)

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
      const rect = button.getBoundingClientRect(), viewport = window.visualViewport
      const left = (viewport?.offsetLeft ?? 0) + 8, top = (viewport?.offsetTop ?? 0) + 8
      const right = left + (viewport?.width ?? window.innerWidth) - 16
      const bottom = top + (viewport?.height ?? window.innerHeight) - 16
      let x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
      const radius = Math.min(100, Math.max(90, y - top - 44))
      const centered = x - left > 126 && right - x > 126
      const direction = right - x >= x - left ? 1 : -1
      const angles = centered ? [-155, -112, -68, -25] : [-115, -75, -35, 5]
      const points = angles.map(angle => ({
        x: Math.cos(angle * Math.PI / 180) * radius * (centered ? 1 : direction),
        y: Math.sin(angle * Math.PI / 180) * radius - (centered ? 0 : 30),
      }))
      const minX = x + Math.min(...points.map(point => point.x)) - 34
      const maxX = x + Math.max(...points.map(point => point.x)) + 34
      const minY = y + Math.min(...points.map(point => point.y)) - 19
      const maxY = y + Math.max(...points.map(point => point.y)) + 37
      x += minX < left ? left - minX : maxX > right ? right - maxX : 0
      y += minY < top ? top - minY : maxY > bottom ? bottom - maxY : 0
      const shell = button.closest('.remote-shell') ?? button
      const colors = getComputedStyle(shell)
      setPosition({ points, style: { ...themeStyle, left: x, top: y, color: colors.color, fontFamily: colors.fontFamily,
        '--fan-surface': colors.getPropertyValue('--panel-raised').trim() || '#1a1d24',
        '--fan-line': colors.getPropertyValue('--line').trim() || '#465063',
        '--fan-accent': colors.getPropertyValue('--accent').trim() || '#aabaff',
      } as CSSProperties })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
    }
  }, [mounted, theme, themeStyle])

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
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
    if (item) item.focus({ preventScroll: true })
    else menu.current?.focus({ preventScroll: true })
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
    items[next].focus({ preventScroll: true })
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
      <div ref={menu} id={id} className={`composer-new-thread-fan remote-shell--theme-${theme}`} role="menu" tabIndex={-1}
        aria-label={ui('选择新对话模式')} aria-hidden={!open} inert={!open} data-open={open} style={position.style} onKeyDown={handleMenuKey}>
        {engines.map((choice, index) => <button key={choice} type="button" role="menuitem" className="composer-new-thread-fan__item"
          data-engine={choice} data-current={choice === engine} disabled={disabled || pending || Boolean(unavailable?.[choice])}
          aria-label={uiFormat('新建{0}对话', ` ${engineLabel(choice)}`)} aria-description={unavailable?.[choice] || undefined}
          data-tooltip={unavailable?.[choice] || undefined} onClick={() => { void select(choice) }}
          style={{ '--fan-x': `${position.points[index].x}px`, '--fan-y': `${position.points[index].y}px`, '--fan-delay': `${index * 30}ms` } as CSSProperties}>
          <span className="composer-new-thread-fan__icon"><EngineBrandIcon engine={choice} size={21} /></span>
          <span className="composer-new-thread-fan__label">{shortLabels[index]}</span>
        </button>)}
      </div>, document.body,
    ) : null}
  </>
}
