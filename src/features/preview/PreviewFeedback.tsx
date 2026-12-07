import { useEffect, useRef, useState, type RefObject } from 'react'
import { previewRequestId, type PreviewSession } from './client'
import { createCurrentTabCapture, validatePreviewCapture, type PreviewCaptureBridge } from './capture'
import { bindFeedbackDraft, feedbackClip, feedbackCommand, PreviewFeedbackError, readFeedbackMessage,
  type FeedbackDraftBinding, type PreviewDocument, type PreviewFeedbackCommand, type PreviewFeedbackHost, type PreviewSelection } from './feedback'
import { feedbackErrorText, usePreviewCopy } from './copy'
import './feedback.css'

export function PreviewFeedback({ session, frame, host, capture, ready }: {
  session: PreviewSession | null; frame: RefObject<HTMLIFrameElement | null>; ready: boolean
  host?: PreviewFeedbackHost; capture?: PreviewCaptureBridge
}) {
  const t = usePreviewCopy()
  const [native] = useState(createCurrentTabCapture)
  const bridge = capture ?? native
  const [document, setDocument] = useState<PreviewDocument | null>(null)
  const [selection, setSelection] = useState<PreviewSelection | null>(null)
  const [comment, setComment] = useState('')
  const [notice, setNotice] = useState('先选择元素或框选区域。')
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [command, setCommand] = useState<PreviewFeedbackCommand | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [unknown, setUnknown] = useState(false)
  const active = useRef<{ requestId: string; documentId: string; binding: FeedbackDraftBinding; trigger: HTMLElement | null } | null>(null)
  const pending = useRef<{ command: PreviewFeedbackCommand; binding: FeedbackDraftBinding } | null>(null)
  const doc = useRef<PreviewDocument | null>(null)
  const selected = useRef<PreviewSelection | null>(null)
  const ack = useRef<{ requestId: string; resolve: () => void; reject: (error: Error) => void } | null>(null)
  const busy = useRef(false), abort = useRef<AbortController | null>(null), mounted = useRef(true)
  const live = useRef({ session, host, bridge }); live.current = { session, host, bridge }

  function control(action: string, detail = {}) {
    const current = live.current.session
    if (current) frame.current?.contentWindow?.postMessage({ channel: 'devwisp-preview-control', sessionId: current.id, token: current.bridgeToken, action, ...detail }, '*')
  }
  function invalidate() {
    abort.current?.abort(); ack.current?.reject(new PreviewFeedbackError('selection-changed')); ack.current = null
    active.current = null; selected.current = null; setSelection(null)
    // A completed screenshot is an immutable historical snapshot, not a live selection.
    if (!pending.current) setNotice('页面或视口已变化，请重新选择；意见已保留。')
  }
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; abort.current?.abort(); ack.current?.reject(new PreviewFeedbackError('selection-changed')) }
  }, [])
  useEffect(() => {
    if (doc.current || active.current) invalidate()
    else if (!pending.current) setNotice('先选择元素或框选区域。')
    doc.current = null; setDocument(null)
  }, [session?.id])
  useEffect(() => {
    const moved = () => { if (active.current && selected.current && !pending.current) { control('stop-feedback'); invalidate() } }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !active.current || pending.current) return
      event.preventDefault()
      const trigger = active.current.trigger
      control('stop-feedback'); invalidate(); setNotice('已取消选择，意见已保留。'); trigger?.focus({ preventScroll: true })
    }
    window.addEventListener('scroll', moved, true); window.addEventListener('resize', moved)
    window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('scroll', moved, true); window.removeEventListener('resize', moved); window.removeEventListener('keydown', escape) }
  }, [])
  useEffect(() => {
    if (!command) { setImageUrl(null); return }
    const url = URL.createObjectURL(command.image); setImageUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [command])
  useEffect(() => {
    if (!session) return
    const receive = (event: MessageEvent) => {
      const value = readFeedbackMessage(event, frame.current?.contentWindow ?? null, session)
      if (!value) return
      if (value.type === 'feedback-ready') {
        if (doc.current && doc.current.documentId !== value.document.documentId) invalidate()
        doc.current = value.document; setDocument(value.document)
      } else if (value.type === 'feedback-invalidated') {
        invalidate(); doc.current = value.document; setDocument(value.document)
      } else if (value.document.documentId === doc.current?.documentId && value.type === 'feedback-selection'
        && value.selection && value.selection.requestId === active.current?.requestId) {
        selected.current = value.selection; setSelection(value.selection); setError(null); setNotice('已选中。补充意见后确认截图。')
      } else if (value.type === 'feedback-cancelled' && value.requestId === active.current?.requestId) {
        const trigger = active.current?.trigger; invalidate(); setNotice('已取消选择，意见已保留。'); trigger?.focus({ preventScroll: true })
      } else if (value.type === 'feedback-prepared' && value.document.documentId === doc.current?.documentId && value.requestId === ack.current?.requestId) {
        ack.current?.resolve(); ack.current = null
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [session])

  function choose(mode: 'element' | 'region', trigger: HTMLElement) {
    if (!session || !doc.current || !host || busy.current || unknown) return
    try {
      const binding = bindFeedbackDraft(host.captureDraft(), session.connectionId)
      pending.current = null; selected.current = null; setCommand(null); setSelection(null); setError(null)
      const requestId = previewRequestId()
      active.current = { requestId, documentId: doc.current.documentId, binding, trigger }
      control('choose-feedback', { mode, requestId, documentId: doc.current.documentId })
      setNotice(mode === 'element' ? '点击页面中的元素；按 Esc 取消。' : '在页面内拖动框选；按 Esc 取消。')
      frame.current?.focus()
    } catch (reason) { setError(feedbackErrorText(reason)) }
  }

  async function confirm() {
    if (busy.current || (!session && !pending.current)) return
    if (!pending.current && (!selection || !active.current || !frame.current)) return
    busy.current = true; setWorking(true); setError(null)
    const controller = new AbortController(); abort.current = controller
    const before = active.current, source = selection, originalSession = session?.id ?? ''
    try {
      let saved = pending.current
      if (!saved && source && before && frame.current) {
        const clip = feedbackClip(source, frame.current)
        const image = await bridge.capture({ sessionId: originalSession, source, clip, signal: controller.signal,
          prepare: () => new Promise<void>((resolve, reject) => {
            if (controller.signal.aborted || doc.current?.documentId !== source.documentId || active.current !== before) { reject(new PreviewFeedbackError('selection-changed')); return }
            const timer = setTimeout(() => { ack.current = null; reject(new PreviewFeedbackError('bridge-unavailable')) }, 2500)
            ack.current = { requestId: source.requestId, resolve: () => { clearTimeout(timer); resolve() }, reject: error => { clearTimeout(timer); reject(error) } }
            control('prepare-feedback', { requestId: source.requestId, documentId: source.documentId })
          }) })
        await validatePreviewCapture(image)
        if (controller.signal.aborted || live.current.session?.id !== originalSession || doc.current?.documentId !== source.documentId || active.current !== before) throw new PreviewFeedbackError('selection-changed')
        saved = { command: feedbackCommand(before.binding, source, comment, image), binding: before.binding }
        pending.current = saved; setCommand(saved.command); control('stop-feedback')
      }
      if (!saved) return
      if (!await saved.binding.validate()) throw new PreviewFeedbackError('feedback-target-invalid')
      setNotice('正在追加到原草稿…')
      let receipt
      try { receipt = await saved.binding.append(saved.command) }
      catch { receipt = { status: 'unconfirmed' as const } }
      if (!mounted.current) return
      if (receipt.status === 'accepted') {
        pending.current = null; selected.current = null; setCommand(null); setSelection(null); setComment(''); setUnknown(false)
        setNotice('已追加到原草稿，尚未发送。'); active.current?.trigger?.focus({ preventScroll: true }); active.current = null
      } else if (receipt.status === 'unconfirmed') { setUnknown(true); setError(feedbackErrorText(new PreviewFeedbackError('append-unconfirmed'))) }
      else { setUnknown(false); setError(feedbackErrorText(new PreviewFeedbackError('append-rejected'))) }
    } catch (reason) {
      if (mounted.current) setError(feedbackErrorText(controller.signal.aborted ? new PreviewFeedbackError('selection-changed') : reason))
    } finally {
      busy.current = false
      if (mounted.current) setWorking(false)
      if (abort.current === controller) abort.current = null
    }
  }

  if (!host) return null
  const support = bridge.availability()
  return <section className="preview-feedback" aria-label={t('网页反馈')}>
    <div className="preview-feedback__controls">
      <button type="button" disabled={!ready || !session || !document || working || unknown} onClick={event => choose('element', event.currentTarget)}>{t('选元素')}</button>
      <button type="button" disabled={!ready || !session || !document || working || unknown} onClick={event => choose('region', event.currentTarget)}>{t('框选区域')}</button>
      <button type="button" disabled={unknown || working} onClick={() => { control('stop-feedback'); invalidate(); pending.current = null; setCommand(null); setError(null); setNotice('已取消选择，意见已保留。') }}>{t('取消选择')}</button>
    </div>
    <p className="preview-feedback__selection" title={selection?.selector}>{selection ? `${selection.kind === 'element' ? t('元素') : t('区域')} · ${selection.selector ?? `${Math.round(selection.rect.width)} × ${Math.round(selection.rect.height)}`}` : t(notice)}</p>
    <textarea aria-label={t('反馈意见')} placeholder={t('例如：这里加宽一些')} maxLength={3500} value={comment} disabled={!!command || working} onChange={event => setComment(event.currentTarget.value)} />
    <div className="preview-feedback__controls">
      {imageUrl ? <img src={imageUrl} alt={t('已保存的页面截图')} /> : null}
      <button type="button" disabled={working || (!command && (!selection || !support.available || !session))} onClick={() => void confirm()}>{t(working ? '正在处理…' : unknown ? '核对追加结果' : command ? '重试追加原草稿' : '截图并追加草稿')}</button>
      <span className="preview-feedback__notice" role={error ? 'alert' : 'status'}>{t(error ?? (!support.available ? feedbackErrorText(new PreviewFeedbackError(support.reason!)) : notice))}</span>
    </div>
  </section>
}
