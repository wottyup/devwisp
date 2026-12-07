import { ArrowLeft, ArrowRight, ExternalLink, RefreshCw, X } from '../../components/common/Icons'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { PreviewRequestError, previewRequestId, previewTargetKey, readPreviewMessage, type PreviewClient, type PreviewSession, type PreviewTarget } from './client'
import { previewErrorText, usePreviewCopy } from './copy'
import { PreviewFeedback } from './PreviewFeedback'
import type { PreviewFeedbackHost } from './feedback'
import type { PreviewCaptureBridge } from './capture'
import './preview.css'

interface BoundSession { value: PreviewSession; client: PreviewClient; key: string }
type Phase = 'idle' | 'opening' | 'loading' | 'ready' | 'unconfirmed' | 'failed' | 'disconnected'

export function PreviewPanel({ target, client, connected, initialAddress = '', onClose, returnFocusTo, feedbackHost, captureBridge }: {
  target: PreviewTarget; client: PreviewClient; connected: boolean; initialAddress?: string
  onClose?: () => void; returnFocusTo?: HTMLElement | null
  feedbackHost?: PreviewFeedbackHost; captureBridge?: PreviewCaptureBridge
}) {
  const t = usePreviewCopy(), key = previewTargetKey(target)
  const [addresses, setAddresses] = useState<Record<string, string>>({ [key]: initialAddress })
  const [session, setSession] = useState<BoundSession | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [size, setSize] = useState('auto')
  const [frameRevision, setFrameRevision] = useState(0)
  const frame = useRef<HTMLIFrameElement>(null)
  const current = useRef<BoundSession | null>(null)
  const generation = useRef(0)
  const live = useRef({ key, client, connected })
  live.current = { key, client, connected }
  const pending = useRef(new Map<string, { address: string; requestId: string }>())
  const address = addresses[key] ?? initialAddress
  const shown = session?.key === key && session.client === client && connected ? session : null

  useEffect(() => {
    generation.current++
    const old = current.current
    if (old && (old.key !== key || old.client !== client || !connected)) {
      current.current = null; setSession(null)
      void old.client.revoke(old.value.id).catch(() => {})
    }
    setError(null); setPhase(connected ? 'idle' : 'disconnected')
  }, [key, client, connected])
  useEffect(() => () => {
    generation.current++
    const old = current.current
    if (old) void old.client.revoke(old.value.id).catch(() => {})
  }, [])

  useEffect(() => {
    if (!shown) return
    const receive = (event: MessageEvent) => {
      const message = readPreviewMessage(event, frame.current?.contentWindow ?? null, shown.value)
      if (!message) return
      if (message.type === 'document-ready') { setPhase('ready'); setError(null) }
      else if (message.type === 'navigating') setPhase('loading')
      else { setError(previewErrorText(message.code ?? 'request-failed')); setPhase('failed') }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [shown])
  useEffect(() => {
    if (phase !== 'loading') return
    const timer = setTimeout(() => setPhase(value => value === 'loading' ? 'unconfirmed' : value), 12_000)
    return () => clearTimeout(timer)
  }, [phase, shown?.value.id])

  async function open(event: FormEvent) {
    event.preventDefault()
    if (!connected || !address.trim() || phase === 'opening') return
    const sequence = ++generation.current
    const saved = pending.current.get(key)
    const request = saved?.address === address.trim() ? saved : { address: address.trim(), requestId: previewRequestId() }
    pending.current.set(key, request)
    setError(null); setPhase('opening')
    try {
      const value = await client.create(request.address, target, request.requestId)
      if (generation.current !== sequence || live.current.key !== key || live.current.client !== client || !live.current.connected) {
        void client.revoke(value.id).catch(() => {}); return
      }
      const old = current.current
      if (old && old.value.id !== value.id) void old.client.revoke(old.value.id).catch(() => {})
      const next = { value, client, key }
      current.current = next; setSession(next); setFrameRevision(value => value + 1); setPhase('loading')
    } catch (failure) {
      if (generation.current !== sequence) return
      const code = failure instanceof PreviewRequestError ? failure.code : 'request-failed'
      if (code !== 'result-unconfirmed' && code !== 'invalid-session') pending.current.delete(key)
      setError(previewErrorText(code)); setPhase('failed')
    }
  }

  async function navigate(action: 'back' | 'forward' | 'reload') {
    if (!shown) return
    const sequence = generation.current
    try {
      await shown.client.status(shown.value.id)
      if (generation.current !== sequence || current.current !== shown) return
      setPhase('loading'); setError(null)
      frame.current?.contentWindow?.postMessage({ channel: 'devwisp-preview-control', sessionId: shown.value.id, token: shown.value.bridgeToken, action }, '*')
    } catch (failure) {
      if (generation.current !== sequence) return
      const code = failure instanceof PreviewRequestError ? failure.code : 'request-failed'
      if (code === 'session-expired' || code === 'session-not-found') { pending.current.delete(key); current.current = null; setSession(null) }
      setError(previewErrorText(code)); setPhase('failed')
    }
  }

  const status = phase === 'disconnected' ? '连接已断开，地址已保留' : phase === 'opening' ? '正在连接服务…' : phase === 'loading' ? '正在载入页面…' : phase === 'ready' ? '页面已载入' : phase === 'unconfirmed' ? '页面未确认载入。站点可能限制了嵌入或脚本，可刷新或在新窗口中打开。' : '尚未打开站点'
  return <section className="preview-panel" aria-label={t('网页预览')}>
    <header className="preview-panel__heading"><strong>{t('网页预览')}</strong><span className="preview-panel__target">{target.label ?? target.connectionId}</span>
      {onClose ? <button type="button" aria-label={t('关闭预览')} data-tooltip={t('关闭预览')} onClick={() => { onClose(); queueMicrotask(() => returnFocusTo?.focus()) }}><X size={16} /></button> : null}
    </header>
    <form className="preview-panel__address" onSubmit={event => void open(event)}>
      <input aria-label={t('开发服务地址')} type="url" inputMode="url" placeholder="http://localhost:3000" spellCheck={false} autoComplete="off" value={address} onChange={event => { const value = event.currentTarget.value; setAddresses(values => ({ ...values, [key]: value })) }} />
      <button type="submit" disabled={!connected || !address.trim() || phase === 'opening'}>{t('打开预览')}</button>
    </form>
    <nav className="preview-panel__toolbar" aria-label={t('网页预览')}>
      <button type="button" aria-label={t('返回')} data-tooltip={t('返回')} disabled={!shown} onClick={() => void navigate('back')}><ArrowLeft size={16} /></button>
      <button type="button" aria-label={t('前进')} data-tooltip={t('前进')} disabled={!shown} onClick={() => void navigate('forward')}><ArrowRight size={16} /></button>
      <button type="button" aria-label={t('刷新预览')} data-tooltip={t('刷新预览')} disabled={!shown} onClick={() => void navigate('reload')}><RefreshCw size={16} /></button>
      <select aria-label={t('预览尺寸')} value={size} onChange={event => setSize(event.currentTarget.value)}>
        <option value="auto">{t('跟随面板')}</option><option value="390">{t('手机')} · 390</option><option value="768">{t('平板')} · 768</option><option value="1280">{t('桌面')} · 1280</option>
      </select>
      {shown ? <a href={shown.client.resourceUrl(shown.value)} target="_blank" rel="noopener noreferrer" aria-label={t('在新窗口中打开预览')} data-tooltip={t('在新窗口中打开预览')}><ExternalLink size={16} /></a> : null}
    </nav>
    <p className={`preview-panel__status preview-panel__status--${phase}`} role={error ? 'alert' : 'status'}>{t(error ?? status)}</p>
    <div className="preview-panel__canvas">
      {shown ? <iframe key={`${shown.value.id}:${frameRevision}`} ref={frame} className="preview-panel__frame" title={t('网页预览')} src={shown.client.resourceUrl(shown.value)} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" style={{ width: size === 'auto' ? '100%' : Number(size) }} />
        : <p className="preview-panel__empty">{t('输入开发电脑上运行的网站地址。')}</p>}
    </div>
    <PreviewFeedback session={shown?.value ?? null} frame={frame} ready={phase === 'ready'} host={feedbackHost} capture={captureBridge} />
  </section>
}
