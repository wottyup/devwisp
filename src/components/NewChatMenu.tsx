import { Plus } from './common/Icons'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { themeRootStyle, type ThemePreferences } from '../lib/themePreferences'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { useComposerFloatingPosition } from './ComposerMenu'
import { EngineBrandIcon, engineLabel } from './chatShared'
import type { ChatEngine } from './chatTypes'
import './NewChatMenu.css'

const engines: ChatEngine[] = ['codex', 'claude-code', 'deepseek-harness', 'antigravity']

interface NewChatMenuProps {
  onCreate: (engine: ChatEngine) => Promise<void>
  disabled: boolean
  claudeCodeAvailable: boolean | null
  themePreferences: ThemePreferences

}

export function NewChatMenu({ onCreate, disabled, claudeCodeAvailable, themePreferences }: NewChatMenuProps) {
  useUiLanguage()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const pending = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const focusOnOpen = useRef<'first' | 'last' | null>(null)
  const id = useId()
  const position = useComposerFloatingPosition(open, trigger, popover)
  const items = () => Array.from(popover.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])
  const close = (restoreFocus = false) => {
    setOpen(false)
    if (restoreFocus) trigger.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    if (!open || !position || !focusOnOpen.current) return
    const buttons = items()
    const button = focusOnOpen.current === 'last' ? buttons.at(-1) : buttons[0]
    focusOnOpen.current = null
    button?.focus({ preventScroll: true })
  }, [open, position])

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!trigger.current?.contains(event.target as Node) && !popover.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])

  const create = async (action: () => Promise<void>) => {
    if (pending.current) return
    pending.current = true
    setCreating(true)
    close()
    try { await action() } finally { pending.current = false; setCreating(false) }
  }
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = items()
    if (!buttons.length) return
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    let next: number
    switch (event.key) {
      case 'ArrowRight': case 'ArrowDown': next = (index + 1) % buttons.length; break
      case 'ArrowLeft': case 'ArrowUp': next = (index - 1 + buttons.length) % buttons.length; break
      case 'Home': next = 0; break
      case 'End': next = buttons.length - 1; break
      case 'Tab': close(true); return
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
    buttons[next]?.focus()
  }

  return <>
    <button ref={trigger} className="icon-button sidebar-new-button new-chat-menu__trigger" type="button"
      aria-label={ui('新建对话')} data-tooltip={ui('新建对话')} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      disabled={creating || (disabled)}
      onClick={() => { focusOnOpen.current = open ? null : 'first'; setOpen(!open) }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        focusOnOpen.current = event.key === 'ArrowUp' ? 'last' : 'first'
        setOpen(true)
      }}>
      <Plus size={16} aria-hidden="true" />
    </button>
    {open ? createPortal(<div className={`composer-portal-theme remote-shell--theme-${themePreferences.theme}`} style={{ ...themeRootStyle(themePreferences), display: 'contents' }}>
      <div ref={popover} id={id} role="menu" aria-label={ui('新建对话')} onKeyDown={navigate}
        className="composer-menu__popover composer-menu__popover--floating new-chat-menu__popover" style={position ?? { visibility: 'hidden' }}>
        <div className="new-chat-menu__engines" role="presentation">
          {engines.map(engine => {
            const unavailable = engine === 'claude-code' && claudeCodeAvailable === false
            const label = uiFormat('新建{0}对话', ` ${engineLabel(engine)}`)
            return <button key={engine} type="button" role="menuitem" className="new-chat-menu__engine"
              disabled={disabled || unavailable} aria-label={label} data-tooltip={unavailable ? ui('Claude Code 不可用') : label}
              onClick={() => { void create(() => onCreate(engine)) }}>
              <EngineBrandIcon engine={engine} size={24} />
            </button>
          })}
        </div>
      </div>
    </div>, document.body) : null}
  </>
}
