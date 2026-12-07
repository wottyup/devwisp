import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Command } from '../../components/common/Icons'
import type { CodexThread } from '../../lib/devwispClient'
import type { ChatEngine } from '../../components/chatTypes'
import { useUiLanguage } from '../../lib/uiLanguage'
import { CommandPalette, type NavigationHost } from './CommandPalette'
import type { NavigationCommand, NavigationContext, NavigationTarget } from './navigation'
import { navigationText as text } from './navigationCopy'

export function ConversationNavigation(props: {
  host?: NavigationHost; threads: readonly CodexThread[]; root: RefObject<HTMLElement | null>
  blocked: boolean; connected: boolean; handedOff: boolean; loading: boolean; claudeAvailable: boolean | null
  selectThread: (thread: CodexThread) => Promise<void>; createThread: (engine?: ChatEngine) => Promise<void>
  openSettings: () => void; openUsage: () => void; openAddresses: () => void
}) {
  const language = useUiLanguage()
  const [open, setOpen] = useState(false)
  const [portalRoot, setPortalRoot] = useState<Element | null>(null)
  const latest = useRef(props)
  latest.current = props
  const context: NavigationContext = props.host?.context ?? { connectionId: null, cwd: null }
  const threads = props.host?.threads ?? props.threads
  const commands = useMemo<NavigationCommand[]>(() => {
    const canCreate = () => {
      const current = latest.current
      return !current.handedOff && current.connected && !current.loading ? true : text('disconnected')
    }
    return [
      { id: 'app.settings', label: text('settings'), keywords: ['settings', '设置'], run: () => latest.current.openSettings() },
      { id: 'app.usage', label: text('usage'), keywords: ['usage', '用量', '费用', 'token'], run: () => latest.current.openUsage() },
      { id: 'app.project-addresses', label: text('addresses'), keywords: ['project', 'address', '项目', '地址'], run: () => latest.current.openAddresses() },
      ...(['codex', 'claude-code', 'deepseek-harness', 'antigravity'] as const).map((engine, index) => ({
        id: `chat.new.${engine}`, label: text((['newCodex', 'newClaude', 'newDeepseek', 'newAntigravity'] as const)[index]),
        keywords: ['new', 'chat', '新建', '对话', engine],
        available: () => engine === 'claude-code' && latest.current.claudeAvailable === false ? text('unavailable') : canCreate(),
        run: async (_context: NavigationContext, signal: AbortSignal) => { if (!signal.aborted) await latest.current.createThread(engine) },
      })),
    ]
  }, [language, props.connected, props.handedOff, props.loading, props.claudeAvailable])
  const navigate = useCallback(async (target: NavigationTarget, signal: AbortSignal) => {
    const current = latest.current
    if (signal.aborted) return { status: 'cancelled' as const, message: text('stale') }
    if (current.host) return current.host.navigate(target, signal)
    if (target.kind !== 'thread') return { status: 'unsupported' as const, message: text(target.kind === 'message' ? 'messagesUnavailable' : 'filesUnavailable') }
    const thread = current.threads.find((thread) => thread.id === target.threadId)
    if (!thread) return { status: 'stale' as const, message: text('stale') }
    if (current.handedOff) return { status: 'failed' as const, message: text('disconnected') }
    await current.selectThread(thread)
    return { status: 'opened' as const }
  }, [])
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => { setPortalRoot(props.root.current?.closest('.remote-shell') ?? null) }, [props.root])
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      const current = latest.current
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat
        || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k'
        || current.blocked || !current.root.current?.closest('.remote-shell')?.checkVisibility()) return
      if ([...document.querySelectorAll('dialog[open]')].some((dialog) => !dialog.classList.contains('s2-command-palette'))) return
      event.preventDefault(); event.stopImmediatePropagation(); setOpen(true)
    }
    document.addEventListener('keydown', shortcut, true)
    return () => document.removeEventListener('keydown', shortcut, true)
  }, [])
  return <>
    <button className="sidebar-settings s2-navigation-trigger" type="button" aria-label={text('title')} data-tooltip={`${text('title')} · Ctrl+K / ⌘K`} aria-haspopup="dialog" aria-expanded={open} disabled={props.blocked} onClick={() => setOpen(true)}>
      <Command size={16} aria-hidden="true" /><span>{text('title')}</span><kbd>⌘K</kbd>
    </button>
    {portalRoot ? createPortal(<CommandPalette open={open} onClose={close} context={context} threads={threads} commands={commands} registry={props.host?.registry} navigate={navigate} />, portalRoot) : null}
  </>
}
