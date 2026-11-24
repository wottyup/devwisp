import { useEffect, useRef, type RefObject } from 'react'
import type { ComposerHandle } from '../components/DevWispPage'

const overlaySelector = [
  'dialog[open]', '[role="dialog"]', '[role="alertdialog"]',
  '[role="menu"]', '[role="listbox"]', '[popover]',
  '.terminal-dialog', '.chat-overlay-panel',
  '.remote-sidebar--open', '.workspace-explorer--mobile-open',
].join(', ')

function isPlainEscape(event: KeyboardEvent) {
  return event.key === 'Escape' && !event.defaultPrevented && !event.isComposing
    && event.keyCode !== 229 && !event.repeat
    && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey
}

export function useCollaborationEscape({ enabled, replying, composerRef, onInterrupt }: {
  enabled: boolean
  replying: boolean
  composerRef: RefObject<ComposerHandle | null>
  onInterrupt: () => void
}) {
  const latest = useRef({ enabled, replying, onInterrupt })
  latest.current = { enabled, replying, onInterrupt }

  useEffect(() => {
    if (!enabled) return
    const overlayEscapes = new WeakSet<KeyboardEvent>()
    const captureEscape = (event: KeyboardEvent) => {
      if (!isPlainEscape(event)) return
      // A popup may disappear before this event bubbles to the group handler.
      // Remember its presence so closing it never also interrupts a reply.
      if ([...document.querySelectorAll(overlaySelector)].some((element) =>
        element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }))) overlayEscapes.add(event)
    }
    const interruptOnEscape = (event: KeyboardEvent) => {
      if (!latest.current.enabled || !isPlainEscape(event) || overlayEscapes.has(event)) return
      if (composerRef.current?.closeOpenMenu() || composerRef.current?.cancelQueuedEdit()) {
        event.preventDefault()
        return
      }
      if (!latest.current.replying) return
      event.preventDefault()
      latest.current.onInterrupt()
    }
    window.addEventListener('keydown', captureEscape, true)
    document.addEventListener('keydown', interruptOnEscape)
    return () => {
      window.removeEventListener('keydown', captureEscape, true)
      document.removeEventListener('keydown', interruptOnEscape)
    }
  }, [enabled, composerRef])
}
