import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { MessagesSquare, Pencil, Settings2 } from '../../components/common/Icons'
import { ui } from '../../lib/uiLanguage'
import type { Group } from './client'
import './GroupContextMenu.css'

interface Props {
  group: Group
  x: number
  y: number
  onOpenConcurrent: () => void
  onRename: () => void
  onEdit: () => void
  onClose: (restoreFocus?: boolean) => void
}

export function GroupContextMenu({ group, x, y, onOpenConcurrent, onRename, onEdit, onClose }: Props) {
  const menu = useRef<HTMLDivElement>(null)
  const items = useRef<Array<HTMLButtonElement | null>>([])
  const [position, setPosition] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const bounds = menu.current?.getBoundingClientRect()
    if (!bounds) return
    setPosition({
      left: Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8)),
    })
  }, [x, y])

  useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(() => items.current[0]?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(frame)
  }, [group.id])

  useEffect(() => {
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) onClose(false)
    }
    document.addEventListener('pointerdown', dismissOutside)
    return () => document.removeEventListener('pointerdown', dismissOutside)
  }, [onClose])

  function run(action: () => void) {
    onClose(false)
    action()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const active = items.current.findIndex(item => item === document.activeElement)
    let next = active
    if (event.key === 'ArrowDown') next = active < 0 ? 0 : (active + 1) % items.current.length
    else if (event.key === 'ArrowUp') next = active < 0 ? items.current.length - 1 : (active - 1 + items.current.length) % items.current.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = items.current.length - 1
    else if (event.key === 'Escape') {
      event.preventDefault()
      onClose(true)
      return
    } else if (event.key === 'Tab') {
      onClose(false)
      return
    } else return
    event.preventDefault()
    items.current[next]?.focus()
  }

  if (typeof document === 'undefined') return null
  const host = document.querySelector('.remote-shell') ?? document.body
  return createPortal(
    <div ref={menu} className="group-context-menu" role="menu" aria-label={ui('协作群聊')}
      style={{ left: position.left, top: position.top }} onKeyDown={handleKeyDown}
      onPointerDown={event => event.stopPropagation()}>
      <button ref={node => { items.current[0] = node }} type="button" role="menuitem" onClick={() => run(onOpenConcurrent)}>
        <MessagesSquare size={15} />{ui('并发打开')}
      </button>
      <button ref={node => { items.current[1] = node }} type="button" role="menuitem" onClick={() => run(onRename)}>
        <Pencil size={15} />{ui('重命名')}
      </button>
      <button ref={node => { items.current[2] = node }} type="button" role="menuitem" onClick={() => run(onEdit)}>
        <Settings2 size={15} />{ui('群聊设置')}
      </button>
    </div>,
    host,
  )
}
