import { useEffect, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'

const key = 'devwisp.workgroups.split-ratio'
const separator = 8
const minChat = 280
const minPanel = 360

export function useGroupSplitResize(root: RefObject<HTMLElement | null>, enabled: boolean) {
  const [width, setWidth] = useState(0)
  const [ratio, setRatio] = useState(() => {
    try { const saved = Number(localStorage.getItem(key)); return saved > 0 && saved < 1 ? saved : .5 } catch { return .5 }
  })
  useEffect(() => {
    const node = root.current
    if (!node) return
    const update = () => setWidth(node.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [root])
  const available = Math.max(0, width - separator)
  const low = Math.min(minChat, available / 2)
  const high = Math.max(low, available - minPanel)
  const left = Math.max(low, Math.min(high, available * ratio))
  function update(value: number) {
    if (!available) return
    const next = Math.max(low, Math.min(high, value)) / available
    setRatio(next)
    try { localStorage.setItem(key, String(next)) } catch { /* Storage is optional. */ }
  }
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!enabled || event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !root.current) return
    update(event.clientX - root.current.getBoundingClientRect().left)
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowLeft') update(left - 24)
    else if (event.key === 'ArrowRight') update(left + 24)
    else if (event.key === 'Home') update(low)
    else if (event.key === 'End') update(high)
    else return
    event.preventDefault()
  }
  return { left, min: low, max: high, onPointerDown, onPointerMove, onKeyDown }
}
