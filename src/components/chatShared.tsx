import { scopedComposerDraft, newThreadComposerDraftScope } from '../lib/composerScope'
export { newThreadComposerDraftScope } from '../lib/composerScope'
import { lazy, useEffect, type ButtonHTMLAttributes, type RefObject } from 'react'
import { type CodexOperation } from '../hooks/useDevWisp'
import { type CodexDocumentAttachment, type CodexImageAttachment, type CodexMessage, type CodexModel, type CodexThread } from '../lib/devwispClient'
import { isMobileLayout } from '../lib/mobileLayout'
import { readMessageQuote } from '../lib/messageQuote'
import { ui, type UiLanguage } from '../lib/uiLanguage'
import { type ChatEngine } from './chatTypes'

let replyBreathSyncFrame: number | null = null

const pendingReplyBreathAnimations = new WeakSet<Animation>()

let replyBreathVisibilityObserver: IntersectionObserver | null = null

const observedReplyBreathRows = new Set<HTMLElement>()

function replyBreathAnimation(element: Element | null): Animation | null {
  const matchesReplyBreath = (animation: Animation) => ['composer-fill-breathe', 'thread-row-reply-breathe'].includes((animation as CSSAnimation).animationName)
  const elementAnimation = element?.getAnimations().find(matchesReplyBreath)
  if (elementAnimation) return elementAnimation
  const layer = element?.querySelector<HTMLElement>(':scope > [data-reply-breath-layer]')
  return layer?.getAnimations().find(matchesReplyBreath) ?? null
}

function paneBorderBreathAnimation(): Animation | null {
  const layer = document.querySelector<HTMLElement>('.conversation-pane--active.conversation-pane--replying > [data-pane-border-breath-layer]')
  return layer?.getAnimations().find((animation) => (animation as CSSAnimation).animationName === 'pane-border-breathe') ?? null
}

function syncReplyBreatheWhenReady(animation: Animation) {
  if (pendingReplyBreathAnimations.has(animation)) return
  pendingReplyBreathAnimations.add(animation)
  void animation.ready.then(() => {
    pendingReplyBreathAnimations.delete(animation)
    scheduleReplyBreatheSync()
  }, () => { pendingReplyBreathAnimations.delete(animation) })
}

function syncReplyBreathe() {
  replyBreathSyncFrame = null
  const rows = Array.from(document.querySelectorAll<HTMLElement>('.thread-row--replying:not([data-reply-breath-offscreen])'))
  const rowAnimations = rows.map(replyBreathAnimation).filter((animation): animation is Animation => animation !== null)
  const borderAnimation = paneBorderBreathAnimation()
  const syncedAnimations = borderAnimation ? [...rowAnimations, borderAnimation] : rowAnimations
  if (syncedAnimations.length === 0) return
  const composerAnimation = replyBreathAnimation(document.querySelector('.message-composer--running'))
  if (composerAnimation?.currentTime === null) syncReplyBreatheWhenReady(composerAnimation)
  for (const animation of syncedAnimations) {
    if (animation.currentTime === null) syncReplyBreatheWhenReady(animation)
  }
  const source = composerAnimation?.currentTime != null
    ? composerAnimation
    : syncedAnimations.find((animation) => animation.currentTime !== null)
  if (!source) return
  const phase = source.currentTime
  if (phase === null) return
  for (const animation of syncedAnimations) {
    if (animation === source) continue
    if (animation.currentTime === null) {
      syncReplyBreatheWhenReady(animation)
      continue
    }
    if (source.startTime !== null) animation.startTime = source.startTime
    else animation.currentTime = phase
  }
}

export function scheduleReplyBreatheSync() {
  if (replyBreathSyncFrame !== null) return
  replyBreathSyncFrame = requestAnimationFrame(syncReplyBreathe)
}

export function syncReplyBreatheOnMount(element: HTMLElement | null) {
  if (!element) return
  scheduleReplyBreatheSync()
  if (!element.matches('.thread-row--replying') || typeof IntersectionObserver === 'undefined') return
  if (!replyBreathVisibilityObserver) {
    // A single observer also respects clipping by the list and mobile drawers.
    replyBreathVisibilityObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        entry.target.toggleAttribute('data-reply-breath-offscreen', !entry.isIntersecting)
        if (entry.isIntersecting) scheduleReplyBreatheSync()
      }
    })
  }
  const observer = replyBreathVisibilityObserver
  element.setAttribute('data-reply-breath-offscreen', '')
  observedReplyBreathRows.add(element)
  observer.observe(element)
  // React 19 calls ref cleanup both when a row disappears and when it stops
  // replying, without rebuilding observers for every streamed text update.
  return () => {
    observer.unobserve(element)
    observedReplyBreathRows.delete(element)
    element.removeAttribute('data-reply-breath-offscreen')
    if (observedReplyBreathRows.size === 0) {
      observer.disconnect()
      replyBreathVisibilityObserver = null
    }
  }
}

export const TerminalDialog = lazy(() => import('./TerminalDialog').then(({ TerminalDialog: component }) => ({ default: component })))

export function engineLabel(engine: ChatEngine) {
  return engine === 'antigravity' ? 'Antigravity' : engine === 'deepseek-harness' ? 'DeepSeek Harness' : engine === 'claude-code' ? 'Claude Code' : 'Codex'
}

export function EngineBrandIcon({ engine, size = 16 }: { engine: ChatEngine; size?: number }) {
  return <span className={`engine-brand-icon engine-brand-icon--${engine}`} style={{ width: size, height: size }} aria-hidden="true" />
}

export function ShortcutContextMenuButton({ shortcut, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { shortcut: number | 'Del' }) {
  return <button {...props} type="button" role="menuitem" data-context-menu-key={shortcut}>
    {children}<kbd className="context-menu-shortcut" aria-hidden="true">{shortcut}</kbd>
  </button>
}

export function useContextMenuShortcuts(menuRef: RefObject<HTMLDivElement | null>, activeMenu: object | null) {
  useEffect(() => {
    if (!activeMenu) return
    menuRef.current?.focus({ preventScroll: true })
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.repeat) return
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229
        || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return
      const shortcut = event.key === 'Delete' ? 'Del' : /^[0-9]$/.test(event.key) ? event.key : null
      if (!shortcut) return
      const menu = menuRef.current
      if (!menu?.isConnected) return
      const button = [...menu.querySelectorAll<HTMLButtonElement>('button[data-context-menu-key]')]
        .find((item) => item.dataset.contextMenuKey === shortcut)
      if (!button) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!button.disabled) button.click()
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [activeMenu, menuRef])
}

export const dateFormatters = Object.fromEntries((['zh-CN', 'en'] as const).map((locale) => [locale, {
  threadTime: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
  threadDate: new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' }),
  messageTimestamp: new Intl.DateTimeFormat(locale, {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }),
}])) as Record<UiLanguage, { threadTime: Intl.DateTimeFormat; threadDate: Intl.DateTimeFormat; messageTimestamp: Intl.DateTimeFormat }>

export const longPasteThreshold = 4_000

const legacyComposerDraftStorageKey = 'devwisp.composer-draft'

const composerDraftStoragePrefix = 'devwisp.composer-draft.'

const composerTableDraftStoragePrefix = 'devwisp.composer-table-draft.'

export const maxComposerTableDraftStorageLength = 2_000_000



export const deletedTableDraftScopes = new Set<string>()

export function workspaceAbsolutePath(cwd: string | undefined, path: string) {
  if (!cwd) return path
  const trimmed = cwd.replace(/[\\/]+$/, '')
  const separator = cwd.includes('\\') && !cwd.includes('/') ? '\\' : '/'
  const base = trimmed || (cwd.startsWith('\\') ? '\\' : '/')
  const rootedDrive = /^[a-z]:$/i.test(base) ? `${base}${separator}` : base
  if (!path) return cwd
  return `${rootedDrive}${rootedDrive.endsWith('/') || rootedDrive.endsWith('\\') ? '' : separator}${path}`
}

export function workspaceParentPath(path: string) {
  const drivePath = /^([a-z]:)[\\/]*(.*)$/i.exec(path)
  const separator = path.includes('\\') && !path.includes('/') ? '\\' : '/'
  if (drivePath) {
    const segments = drivePath[2].split(/[\\/]+/).filter(Boolean)
    if (segments.length === 0) return `${drivePath[1]}${separator}`
    segments.pop()
    return `${drivePath[1]}${separator}${segments.join(separator) || ''}`
  }
  const normalized = path.replace(/[\\/]+$/, '')
  if (!normalized) return path.startsWith('\\') ? '\\' : '/'
  const lastSeparator = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  if (lastSeparator < 0) return path
  if (lastSeparator === 0) return normalized[0]
  return normalized.slice(0, lastSeparator)
}

export function draftContainsWorkspacePath(draft: string, path: string) {
  if (!draft || !path) return false
  let index = draft.indexOf(path)
  while (index >= 0) {
    const previous = draft[index - 1]
    const next = draft[index + path.length]
    const startsAtBoundary = previous === undefined || /[\s"'`([{<]/.test(previous)
    const endsAtBoundary = next === undefined || /[\s"'`)\]}>]/.test(next)
    if (startsAtBoundary && endsAtBoundary) return true
    index = draft.indexOf(path, index + path.length)
  }
  return false
}

export function workspacePathsMissingFromDraft(draft: string, paths: string[]) {
  const seen = new Set<string>()
  return paths.filter((path) => {
    if (!path || seen.has(path) || draftContainsWorkspacePath(draft, path)) return false
    seen.add(path)
    return true
  })
}

export function composerDraftScopeForThread(threadId?: string) {
  return threadId ? scopedComposerDraft(`thread:${threadId}`) : newThreadComposerDraftScope
}

function composerDraftStorageKeyFor(scope: string) {
  return `${composerDraftStoragePrefix}${encodeURIComponent(scope)}`
}

export function readComposerDraft(scope: string) {
  if (typeof window === 'undefined') return ''
  try {
    const storageKey = composerDraftStorageKeyFor(scope)
    const savedDraft = window.localStorage.getItem(storageKey)
    if (savedDraft !== null) return savedDraft
    if (scope.startsWith('paired:')) return ''
    // Keep an existing draft from older versions, but assign it to the first
    // active scope instead of continuing to leak it into every conversation.
    const legacyDraft = window.localStorage.getItem(legacyComposerDraftStorageKey)
    if (!legacyDraft) return ''
    window.localStorage.setItem(storageKey, legacyDraft)
    window.localStorage.removeItem(legacyComposerDraftStorageKey)
    return legacyDraft
  } catch {
    return ''
  }
}

export function saveComposerDraft(scope: string, draft: string) {
  if (typeof window === 'undefined') return false
  try {
    const storageKey = composerDraftStorageKeyFor(scope)
    if (draft) window.localStorage.setItem(storageKey, draft)
    else window.localStorage.removeItem(storageKey)
    return true
  } catch {
    // The composer still works for this session when storage is unavailable.
    return false
  }
}

export function composerTableDraftStorageKeyFor(scope: string) {
  return `${composerTableDraftStoragePrefix}${encodeURIComponent(scope)}`
}

export function saveComposerTableDraft(scope: string, documents: CodexDocumentAttachment[]) {
  if (typeof window === 'undefined') return true
  try {
    const key = composerTableDraftStorageKeyFor(scope)
    if (deletedTableDraftScopes.has(scope)) {
      window.localStorage.removeItem(key)
      return true
    }
    const tables = documents.filter((item) => !item.sourceFileId && (item.name === 'pasted-table.md' || readMessageQuote(item)))
      .map(({ name, content }) => ({ name, content }))
    if (tables.length > 0) {
      const serialized = JSON.stringify(tables)
      if (serialized.length > maxComposerTableDraftStorageLength) {
        window.localStorage.removeItem(key)
        return false
      }
      window.localStorage.setItem(key, serialized)
    } else window.localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}

export function modelIdOf(model: CodexModel) {
  return model.model || model.id || ''
}

export function modelLabelOf(model: CodexModel) {
  return model.displayName || modelIdOf(model) || ui('未命名模型')
}

export function titleOf(thread: CodexThread) {
  const title = thread.name || thread.preview || ui('新对话')
  return title.length > 72 ? `${title.slice(0, 69)}…` : title
}

export function desktopWorkspacePreviewAvailable() {
  return typeof window !== 'undefined'
    && !isMobileLayout()
}

export function readWorkspacePreference(key: string, fallback: string) {
  try { return window.localStorage.getItem(`devwisp.workspace-explorer-${key}.v1`) ?? fallback }
  catch { return fallback }
}

export function saveWorkspacePreference(key: string, value: string) {
  try { window.localStorage.setItem(`devwisp.workspace-explorer-${key}.v1`, value) }
  catch { /* Keep the current view usable if browser storage is unavailable. */ }
}

export const emptyOperations: CodexOperation[] = []

export function resendImageAttachments(images: CodexMessage['images']): CodexImageAttachment[] | null {
  const attachments: CodexImageAttachment[] = []
  for (const image of images ?? []) {
    const match = image.previewUrl.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/)
    if (!match) return null
    attachments.push({ name: image.name, mediaType: match[1] as CodexImageAttachment['mediaType'], data: match[2] })
  }
  return attachments
}
