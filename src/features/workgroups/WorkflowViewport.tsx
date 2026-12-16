import { useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Scan } from 'lucide-react'
import { Minus, Plus } from '../../components/common/Icons'
import { ui } from '../../lib/uiLanguage'

interface Point { x: number; y: number }
interface Size { width: number; height: number }
interface View extends Point { scale: number }

function gesture(points: Map<number, Point>) {
  const [a, b] = points.values()
  if (!b) return { ...a, span: 0 }
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.hypot(a.x - b.x, a.y - b.y) }
}

export function WorkflowViewport({ viewport, graph, children }: {
  viewport: Size
  graph: Size
  children: ReactNode
}) {
  const surface = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const pointerOrigin = useRef<Point>({ x: 0, y: 0 })
  const moved = useRef(false)
  const manual = useRef(false)
  const frame = useRef<number | null>(null)
  const { width, height } = viewport
  const available = height - 52
  const fit = Math.max(.001, Math.min(1, (width - 20) / graph.width, (available - 20) / graph.height))
  const minimum = Math.min(fit, .35)
  const maximum = 2.5
  function centered(scale: number): View {
    return {
      scale, x: (width - graph.width * scale) / 2,
      y: Math.max(10, (available - graph.height * scale) / 2),
    }
  }
  // Large groups open at a legible size. Fit can still show the entire graph.
  const view = useRef(centered(1))
  const [zoom, setZoom] = useState(view.current.scale)
  const paintedZoom = useRef(zoom)
  const previousSize = useRef(viewport)
  function constrain(next: View): View {
    return {
      scale: next.scale,
      x: Math.max(64 - graph.width * next.scale, Math.min(width - 64, next.x)),
      y: Math.max(64 - graph.height * next.scale, Math.min(available - 64, next.y)),
    }
  }
  function paint() {
    frame.current = null
    const next = view.current
    const ratio = window.devicePixelRatio || 1
    const x = pointers.current.size ? next.x : Math.round(next.x * ratio) / ratio
    const y = pointers.current.size ? next.y : Math.round(next.y * ratio) / ratio
    // At rest, render text at its actual scale instead of stretching a cached layer.
    if (world.current) world.current.style.transform = `translate(${x}px, ${y}px) scale(${next.scale})`
    // Move a composited, repeating grid instead of repainting the surface background.
    if (grid.current) grid.current.style.transform = `translate3d(${next.x % 20}px, ${next.y % 20}px, 0)`
    if (paintedZoom.current !== next.scale) {
      paintedZoom.current = next.scale
      setZoom(next.scale)
    }
  }
  function schedulePaint() {
    if (frame.current === null) frame.current = requestAnimationFrame(paint)
  }
  function reset(scale: number) {
    manual.current = true
    view.current = centered(scale)
    schedulePaint()
  }
  useLayoutEffect(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    const previous = previousSize.current
    previousSize.current = viewport
    view.current = manual.current ? constrain({
      ...view.current,
      x: view.current.x + (width - previous.width) / 2,
      y: view.current.y + (height - previous.height) / 2,
      scale: Math.min(maximum, Math.max(minimum, view.current.scale)),
    }) : centered(1)
    paint()
  }, [width, height, graph.width, graph.height])
  useLayoutEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
  }, [])
  function move(dx: number, dy: number, factor = 1, anchor: Point = { x: width / 2, y: available / 2 }) {
    const previous = view.current
    const scale = Math.min(maximum, Math.max(minimum, previous.scale * factor))
    const ratio = scale / previous.scale
    manual.current = true
    view.current = constrain({
      scale,
      x: anchor.x + (previous.x - anchor.x) * ratio + dx,
      y: anchor.y + (previous.y - anchor.y) * ratio + dy,
    })
    schedulePaint()
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pointers.current.size >= 2) return
    if (!pointers.current.size) {
      moved.current = false
      const bounds = event.currentTarget.getBoundingClientRect()
      pointerOrigin.current = { x: bounds.left, y: bounds.top }
    }
    const target = (event.target as Element).closest('button') ?? event.currentTarget
    target.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
  }
  function drag(event: PointerEvent<HTMLDivElement>) {
    const points = pointers.current
    if (!points.has(event.pointerId)) return
    const before = gesture(points)
    const next = { x: event.clientX, y: event.clientY }
    if (points.size === 1 && !moved.current && Math.hypot(next.x - before.x, next.y - before.y) < 4) return
    if (!moved.current) {
      event.currentTarget.dataset.interacting = 'true'
      if (world.current) world.current.style.willChange = 'transform'
    }
    moved.current = true
    points.set(event.pointerId, next)
    const after = gesture(points)
    move(after.x - before.x, after.y - before.y, before.span ? after.span / before.span : 1,
      { x: before.x - pointerOrigin.current.x, y: before.y - pointerOrigin.current.y })
  }
  function end(event: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId)
    if (!pointers.current.size) {
      delete event.currentTarget.dataset.interacting
      world.current?.style.removeProperty('will-change')
      schedulePaint()
    }
  }
  const zoomAtPointer = useEffectEvent((event: WheelEvent) => {
    event.preventDefault()
    const rect = surface.current!.getBoundingClientRect()
    const factor = Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * .002)
    move(0, 0, factor, { x: event.clientX - rect.left, y: event.clientY - rect.top })
  })
  useLayoutEffect(() => {
    const element = surface.current!
    element.addEventListener('wheel', zoomAtPointer, { passive: false })
    return () => element.removeEventListener('wheel', zoomAtPointer)
  }, [])
  return <>
    <div ref={surface} className="wg-surface" role="region" tabIndex={0} aria-label={ui('工作流画布')}
      onPointerDown={start} onPointerMove={drag} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onClickCapture={event => { if (moved.current && event.detail) event.stopPropagation() }}
      onKeyDown={event => {
        switch (event.key) {
          case '+': case '=': move(0, 0, 1.2); break
          case '-': move(0, 0, 1 / 1.2); break
          case '0': reset(fit); break
          case 'ArrowLeft': move(48, 0); break
          case 'ArrowRight': move(-48, 0); break
          case 'ArrowUp': move(0, 48); break
          case 'ArrowDown': move(0, -48); break
          default: return
        }
        event.preventDefault()
      }}
      onFocus={event => {
        if (event.target === event.currentTarget || !event.target.matches(':focus-visible')) return
        const box = event.target.getBoundingClientRect()
        const frame = event.currentTarget.getBoundingClientRect()
        if (box.left < frame.left || box.right > frame.right || box.top < frame.top || box.bottom > frame.top + available) {
          move(frame.left + width / 2 - box.left - box.width / 2, frame.top + available / 2 - box.top - box.height / 2)
        }
      }}>
      <div ref={grid} className="wg-canvas-grid" aria-hidden="true" />
      <div ref={world} className="wg-world" style={graph}>
        {children}
      </div>
    </div>
    <div className="wg-zoom">
      <button type="button" disabled={zoom <= minimum} aria-label={ui('缩小画布')} onClick={() => move(0, 0, 1 / 1.2)}><Minus size={16} /></button>
      <button type="button" aria-label={ui('原始大小')} title={ui('原始大小')} onClick={() => reset(1)}>{Math.round(zoom * 100)}%</button>
      <button type="button" disabled={zoom >= maximum} aria-label={ui('放大画布')} onClick={() => move(0, 0, 1.2)}><Plus size={16} /></button>
      <button type="button" aria-label={ui('适应画布')} title={ui('适应画布')} onClick={() => reset(fit)}><Scan size={16} /></button>
    </div>
  </>
}
