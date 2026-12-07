import { ArrowUpRight, Hand, LoaderCircle, Minus, Pencil, Plus, Redo2, RotateCcw, Square, Trash2, Type, Undo2, X } from '../../../components/common/Icons'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Drawer } from '../../../components/common/Drawer'
import { useUiLanguage } from '../../../lib/uiLanguage'
import { annotationUi as ui, annotationUiFormat as uiFormat } from './annotationCopy'
import { arrowPath, changeAnnotations, emptyAnnotationHistory, imagePoint, rectanglePath, redoAnnotation, undoAnnotation, type AnnotationMark, type AnnotationPoint, type AnnotationTool } from './annotationGeometry'
import { exportAnnotatedImage, loadAnnotationImage, textAnnotation } from './annotationImage'
import { addStrokePoint, openStrokePath, startStroke, type StrokeGeometry } from './annotationStroke'
import './ImageAnnotationEditor.css'

/** The host binds save to the original draft and attachment before opening. No sending occurs here. */
export interface ImageAnnotationTarget {
  src: string
  name: string
  save: (file: File) => Promise<void>
  restoreFocus?: () => void
}
interface Props {
  target: ImageAnnotationTarget
  onClose: () => void
  theme?: string
  themeStyle?: CSSProperties
}
interface ActiveStroke {
  pointer: number
  tool: 'rectangle' | 'arrow' | 'brush'
  from: AnnotationPoint
  color: string
  width: number
  geometry: StrokeGeometry
  paths: string[]
  mark: AnnotationMark
}
const tools = [
  { id: 'rectangle', label: '矩形', icon: Square },
  { id: 'arrow', label: '箭头', icon: ArrowUpRight },
  { id: 'brush', label: '画笔', icon: Pencil },
  { id: 'text', label: '文字', icon: Type },
  { id: 'pan', label: '移动图片', icon: Hand },
] as const
const colors = [
  { value: '#ef4444', label: '红色' }, { value: '#f59e0b', label: '橙色' },
  { value: '#22c55e', label: '绿色' }, { value: '#2563eb', label: '蓝色' },
  { value: '#ffffff', label: '白色' }, { value: '#000000', label: '黑色' },
]

function Mark({ mark }: { mark: AnnotationMark }) {
  return mark.kind === 'path'
    ? mark.segments
      ? <g fill="none" stroke={mark.color} strokeWidth={mark.width} strokeLinecap="round" strokeLinejoin="round">{mark.segments.map((path, index) => <path key={index} d={path} />)}<path d={mark.path} /></g>
      : <path d={mark.path} fill="none" stroke={mark.color} strokeWidth={mark.width} strokeLinecap="round" strokeLinejoin="round" />
    : <text x={mark.x} y={mark.y} fill={mark.color} stroke="#191b20" strokeWidth={mark.size / 7} style={{ paintOrder: 'stroke', whiteSpace: 'pre' }} fontFamily="system-ui, sans-serif" fontWeight="600" fontSize={mark.size} dominantBaseline="text-before-edge" direction="ltr">{mark.text}</text>
}

export function ImageAnnotationEditor({ target, onClose, theme = 'dark', themeStyle }: Props) {
  useUiLanguage()
  const [open, setOpen] = useState(true)
  const viewport = useRef<HTMLDivElement>(null)
  const surface = useRef<SVGSVGElement>(null)
  const textInput = useRef<HTMLInputElement>(null)
  const active = useRef<ActiveStroke | null>(null)
  const pan = useRef<{ pointer: number; x: number; y: number; left: number; top: number } | null>(null)
  const [tool, setTool] = useState<AnnotationTool>('rectangle')
  const [color, setColor] = useState(colors[0].value)
  const [width, setWidth] = useState(4)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const mounted = useRef(true)
  const [history, setHistory] = useState(emptyAnnotationHistory)
  const [provisional, setProvisional] = useState<AnnotationMark | null>(null)
  const [label, setLabel] = useState<{ anchor: AnnotationPoint; color: string; size: number; text: string } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [available, setAvailable] = useState({ width: 1, height: 1 })
  const scale = image ? Math.min(1, available.width / image.naturalWidth, available.height / image.naturalHeight) * zoom : 1

  useEffect(() => {
    mounted.current = true
    const previous = document.activeElement
    return () => {
      mounted.current = false
      if (target.restoreFocus) target.restoreFocus()
      else if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    let current = true
    setLoadError(null)
    void loadAnnotationImage(target.src).then((loaded) => { if (current) setImage(loaded) })
      .catch((reason: unknown) => { if (current) setLoadError(reason instanceof Error ? reason.message : '图片读取失败。') })
    return () => { current = false }
  }, [target.src, attempt])

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    const measure = () => setAvailable({ width: Math.max(1, element.clientWidth - 32), height: Math.max(1, element.clientHeight - 32) })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [image])

  function pendingLabel() {
    return label && image ? textAnnotation(label.text, label.anchor, label.size, label.color, { width: image.naturalWidth, height: image.naturalHeight }) : null
  }
  function commitLabel() {
    const mark = pendingLabel()
    if (mark) setHistory((current) => changeAnnotations(current, [...current.present, mark]))
    setLabel(null)
  }
  function point(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    return imagePoint({ x: event.clientX, y: event.clientY }, bounds, { width: image!.naturalWidth, height: image!.naturalHeight })
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    if (!image || saving || event.button !== 0 || !event.isPrimary || active.current) return
    if (tool === 'pan') {
      // Touch uses native scrolling; mouse users can drag with the hand tool.
      if (event.pointerType !== 'touch' && viewport.current) {
        pan.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.current.scrollLeft, top: viewport.current.scrollTop }
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      return
    }
    event.preventDefault()
    const from = point(event)
    if (label) commitLabel()
    if (tool === 'text') {
      setLabel({ anchor: from, size: 24 / scale, color, text: '' })
      requestAnimationFrame(() => textInput.current?.focus())
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    active.current = { pointer: event.pointerId, tool, from, color, width: width / scale, geometry: startStroke(from), paths: [], mark: { kind: 'path', path: '', color, width: width / scale } }
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    if (pan.current?.pointer === event.pointerId && viewport.current) {
      viewport.current.scrollLeft = pan.current.left + pan.current.x - event.clientX
      viewport.current.scrollTop = pan.current.top + pan.current.y - event.clientY
      return
    }
    const stroke = active.current
    if (!stroke || stroke.pointer !== event.pointerId) return
    const to = point(event)
    let path = ''
    if (stroke.tool === 'brush') {
      const closed = addStrokePoint(stroke.geometry, to)
      if (closed) stroke.paths.push(closed)
      path = openStrokePath(stroke.geometry)
    } else path = stroke.tool === 'arrow' ? arrowPath(stroke.from, to, stroke.width) : rectanglePath(stroke.from, to)
    stroke.mark = { kind: 'path', path, segments: stroke.tool === 'brush' ? [...stroke.paths] : undefined, color: stroke.color, width: stroke.width }
    setProvisional(stroke.mark)
  }
  function finish(event: PointerEvent<SVGSVGElement>, cancel = false) {
    if (pan.current?.pointer === event.pointerId) {
      pan.current = null
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      return
    }
    const stroke = active.current
    if (!stroke || stroke.pointer !== event.pointerId) return
    if (!cancel) {
      move(event)
      const mark = stroke.mark
      if (mark.kind === 'path' && mark.path) setHistory((current) => changeAnnotations(current, [...current.present, mark]))
    }
    active.current = null
    setProvisional(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  async function save() {
    if (!image || savingRef.current || active.current) return
    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      const last = pendingLabel()
      const file = await exportAnnotatedImage(image, target.name, last ? [...history.present, last] : history.present)
      await target.save(file)
      if (mounted.current) setOpen(false)
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : '保存标注失败，编辑内容仍保留。')
    } finally {
      savingRef.current = false
      if (mounted.current) setSaving(false)
    }
  }

  return createPortal(<div className={`image-annotation-theme remote-shell--theme-${theme}`} style={{ ...themeStyle, display: 'contents' }}>
    <Drawer open={open} placement="center" title={ui('图片标注')} closeLabel={ui('取消标注')} closeDisabled={saving}
      onClose={() => { if (!savingRef.current) setOpen(false) }} onCloseComplete={onClose}
      className="app-drawer--panel image-annotation-drawer" defaultWidth={1100} widthStorageKey="devwisp.drawer-width.image-annotation.v1" maximizable
      header={<div className="image-annotation__heading"><strong>{ui('图片标注')}</strong><span data-tooltip={target.name}>{target.name}</span></div>}
      onKeyDown={(event) => {
        if (event.target instanceof HTMLInputElement || event.nativeEvent.isComposing || saving) return
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
          event.preventDefault()
          event.stopPropagation()
          setHistory((current) => event.shiftKey ? redoAnnotation(current) : undoAnnotation(current))
        }
      }}>
      <div className="image-annotation" aria-busy={saving}>
      <div className="image-annotation__toolbar">
        <div className="image-annotation__tools" role="group" aria-label={ui('标注工具')}>
          {tools.map(({ id, label: title, icon: Icon }) => <button type="button" key={id} disabled={saving || !image} aria-pressed={tool === id} onClick={() => { commitLabel(); setTool(id) }} title={ui(title)}><Icon size={17} /><span>{ui(title)}</span></button>)}
        </div>
        <div className="image-annotation__options">
          <div className="image-annotation__colors" role="group" aria-label={ui('标注颜色')}>
            {colors.map((item) => <button type="button" key={item.value} disabled={saving} style={{ '--annotation-swatch': item.value } as CSSProperties} aria-pressed={color === item.value} aria-label={ui(item.label)} title={ui(item.label)} onClick={() => setColor(item.value)} />)}
          </div>
          <label>{ui('粗细')}<select aria-label={ui('标注粗细')} disabled={saving} value={width} onChange={(event) => setWidth(Number(event.target.value))}><option value="2">{ui('细')}</option><option value="4">{ui('中')}</option><option value="8">{ui('粗')}</option></select></label>
          <div className="image-annotation__history" role="group" aria-label={ui('标注历史')}>
            <button type="button" disabled={saving || !history.past.length} title={ui('撤销')} aria-label={ui('撤销')} onClick={() => { setLabel(null); setHistory(undoAnnotation) }}><Undo2 size={18} /></button>
            <button type="button" disabled={saving || !history.future.length} title={ui('重做')} aria-label={ui('重做')} onClick={() => { setLabel(null); setHistory(redoAnnotation) }}><Redo2 size={18} /></button>
            <button type="button" disabled={saving || (!history.present.length && !label)} title={ui('清除标注')} aria-label={ui('清除标注')} onClick={() => { setLabel(null); setHistory((current) => changeAnnotations(current, [])) }}><Trash2 size={17} /></button>
          </div>
        </div>
      </div>
      {label ? <form className="image-annotation__text" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); commitLabel() }}>
        <input ref={textInput} aria-label={ui('标注文字')} placeholder={ui('输入标注文字')} disabled={saving} maxLength={500} value={label.text} onChange={(event) => setLabel({ ...label, text: event.target.value })} />
        <button type="submit" disabled={saving || !label.text.trim()}>{ui('添加文字')}</button>
        <button type="button" disabled={saving} aria-label={ui('取消文字')} onClick={() => setLabel(null)}><X size={17} /></button>
      </form> : null}
      <div className="image-annotation__viewport" ref={viewport} onPointerDown={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()}>
        {loadError ? <div className="image-annotation__load-error" role="alert"><p>{ui(loadError)}</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>{ui('重新读取图片')}</button></div> : !image ? <p role="status">{ui('正在读取图片…')}</p> :
          <div className="image-annotation__surface" style={{ width: image.naturalWidth * scale, height: image.naturalHeight * scale }}>
            <img src={target.src} alt={target.name} draggable={false} />
            <svg ref={surface} viewBox={`0 0 ${image.naturalWidth} ${image.naturalHeight}`} className={tool === 'pan' ? 'image-annotation__drawing--pan' : ''} aria-label={ui('图片标注画布')} role="img" onPointerDown={start} onPointerMove={move} onPointerUp={(event) => finish(event)} onPointerCancel={(event) => finish(event, true)} onLostPointerCapture={(event) => finish(event, true)}>
              {history.present.map((mark, index) => <Mark key={index} mark={mark} />)}
              {provisional ? <Mark mark={provisional} /> : null}
            </svg>
          </div>}
      </div>
      {error ? <p className="image-annotation__error" role="alert">{ui(error)}</p> : null}
      <footer className="image-annotation__footer">
        <div className="image-annotation__zoom" role="group" aria-label={ui('图片缩放')}>
          <button type="button" disabled={saving || zoom <= 0.5} title={ui('缩小')} aria-label={ui('缩小')} onClick={() => setZoom((current) => Math.max(.5, current / 1.5))}><Minus size={17} /></button>
          <output>{Math.round(scale * 100)}%</output>
          <button type="button" disabled={saving || zoom >= 16} title={ui('放大')} aria-label={ui('放大')} onClick={() => setZoom((current) => Math.min(16, current * 1.5))}><Plus size={17} /></button>
          <button type="button" disabled={saving} title={ui('适应窗口')} aria-label={ui('适应窗口')} onClick={() => setZoom(1)}><RotateCcw size={16} /></button>
        </div>
        <p>{target.src.startsWith('data:image/gif') ? ui('GIF 将保存为静态 PNG。') : uiFormat('原图 {0} × {1}', image?.naturalWidth ?? '—', image?.naturalHeight ?? '—')}<span>{ui('保存到原草稿，原图保持不变。')}</span></p>
        <div className="image-annotation__actions"><button type="button" disabled={saving} onClick={() => setOpen(false)}>{ui('取消')}</button><button type="button" className="image-annotation__save" disabled={saving || !image || Boolean(loadError)} onClick={() => void save()}>{saving ? <LoaderCircle className="spin" size={16} /> : null}{ui(saving ? '正在保存…' : '保存标注')}</button></div>
      </footer>
      </div>
    </Drawer>
  </div>, document.body)
}
