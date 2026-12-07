import { Check, Expand, ImageOff, LoaderCircle, RotateCcw, X } from 'lucide-react'
import { useContext, useEffect, useMemo, useRef, useState, type ContextType } from 'react'
import type { CodexImageAttachment } from '../../lib/devwispClient'
import { createId } from '../../lib/createId'
import { useUiLanguage } from '../../lib/uiLanguage'
import { PlanMessageContext } from './PlanMessageContext'
import { checkedPlanImage, maxPlanCommentCharacters, planImageRevision, planRevision, planSelectionDocument, readPlanSelection, type Plan, type PlanSet } from './planModel'
import { markPlanApplied, preparePlanSelection, readPlanCommand, readPlanState, savePlanDraft, subscribePlanSelections, type PlanSelectionSummary } from './planSelectionStore'
import { staticPlanHtml } from './staticPlanHtml'
import './PlanPreview.css'

function useCopy() { const language = useUiLanguage(); return (zh: string, en: string) => language === 'en' ? en : zh }
type MessageHost = NonNullable<ContextType<typeof PlanMessageContext>>

function PlanTile({ plan, index, host, selected, visible, disabled, onSelect, onImage, onExpand }: {
  plan: Plan; index: number; host: MessageHost; selected: boolean; visible: boolean; disabled: boolean
  onSelect: () => void; onImage: (image: CodexImageAttachment | undefined) => void; onExpand: () => void
}) {
  const t = useCopy(), element = useRef<HTMLElement>(null)
  const [near, setNear] = useState(false), [attempt, setAttempt] = useState(0)
  const [resource, setResource] = useState<{ image?: CodexImageAttachment; status: 'loading' | 'ready' | 'error'; error?: string }>({ status: 'loading' })
  const previewKey = JSON.stringify(plan.preview)
  const source = useMemo(() => plan.preview.kind === 'html' ? staticPlanHtml(plan.preview.content) : '', [previewKey])
  useEffect(() => {
    const node = element.current
    if (!node) return
    if (!('IntersectionObserver' in window)) { setNear(true); return }
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setNear(true); observer.disconnect() } }, { rootMargin: '160px' })
    observer.observe(node); return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!near || plan.preview.kind !== 'image') return
    const controller = new AbortController(); setResource({ status: 'loading' }); onImage(undefined)
    if (!host.draft) { setResource({ status: 'error', error: t('连接原会话后可读取预览图片。', 'Connect the source conversation to load this preview.') }); return }
    void host.draft.readImage(plan.preview.path, controller.signal).then(value => {
      const image = checkedPlanImage(value, `plan-${plan.id}.${value.mediaType === 'image/jpeg' ? 'jpg' : value.mediaType.split('/')[1]}`)
      if (!controller.signal.aborted) setResource({ status: 'loading', image })
    }).catch(reason => { if (!controller.signal.aborted) setResource({ status: 'error', error: String(reason instanceof Error ? reason.message : reason) }) })
    return () => controller.abort()
  }, [near, previewKey, host.draft?.ownerId, host.draft?.machineId, host.draft?.threadId, host.draft?.paneId, host.draft?.version, attempt])
  const unavailable = plan.preview.kind === 'none'
  return <section ref={element} className="plan-tile" data-visible={visible} data-selected={selected} data-plan-id={plan.id}>
    <div className="plan-tile__preview" data-preview-state={unavailable ? 'unavailable' : resource.status}>
      {!unavailable && (!near || resource.status === 'loading') ? <span className="plan-tile__loading" role="status"><LoaderCircle size={15} className="spin" />{t('正在载入预览…', 'Loading preview…')}</span> : null}
      {near && plan.preview.kind === 'html' ? <iframe key={attempt} title={`${t('静态方案', 'Static plan')}: ${plan.title}`} sandbox="" referrerPolicy="no-referrer" srcDoc={source} onLoad={() => setResource({ status: 'ready' })} /> : null}
      {near && resource.image ? <img src={`data:${resource.image.mediaType};base64,${resource.image.data}`} alt={plan.title} onLoad={() => { setResource(current => ({ ...current, status: 'ready' })); onImage(resource.image) }} onError={() => { setResource({ status: 'error', error: t('图片内容无法显示。', 'The image could not be displayed.') }); onImage(undefined) }} /> : null}
      {unavailable ? <div className="plan-tile__unavailable"><ImageOff size={22} /><span>{plan.preview.kind === 'none' ? plan.preview.reason : ''}</span></div> : null}
      {resource.status === 'error' ? <div className="plan-tile__unavailable"><span role="alert">{resource.error}</span><button type="button" onClick={() => { setResource({ status: 'loading' }); setAttempt(value => value + 1) }}><RotateCcw size={13} />{t('重新加载', 'Reload preview')}</button></div> : null}
      {!unavailable && resource.status === 'ready' ? <button className="plan-tile__expand" type="button" onClick={onExpand} aria-label={`${t('放大预览', 'Enlarge preview')}: ${plan.title}`}><Expand size={14} /></button> : null}
    </div>
    <div className="plan-tile__body"><small>{String(index + 1).padStart(2, '0')}</small><h4>{plan.title}</h4><p>{plan.description}</p>
      <button className="plan-tile__select" type="button" disabled={disabled} aria-pressed={selected} onClick={onSelect}>{selected ? <Check size={14} /> : null}{selected ? t('已选择', 'Selected') : t('选择此方案', 'Choose this plan')}</button>
    </div>
  </section>
}

function ExpandedPlan({ plan, image, onClose }: { plan: Plan; image?: CodexImageAttachment; onClose: () => void }) {
  const t = useCopy(), dialog = useRef<HTMLDialogElement>(null)
  const html = useMemo(() => plan.preview.kind === 'html' ? staticPlanHtml(plan.preview.content) : '', [plan.preview])
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="plan-expanded" aria-label={`${t('方案预览', 'Plan preview')}: ${plan.title}`} onClose={onClose} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}>
    <header><strong>{plan.title}</strong><button type="button" autoFocus aria-label={t('关闭方案预览', 'Close plan preview')} onClick={() => dialog.current?.close()}><X size={18} /></button></header>
    {html ? <iframe title={plan.title} sandbox="" referrerPolicy="no-referrer" srcDoc={html} /> : image ? <img alt={plan.title} src={`data:${image.mediaType};base64,${image.data}`} /> : null}
  </dialog>
}

function PlanComparison({ set, host }: { set: PlanSet; host: MessageHost }) {
  const t = useCopy(), binding = host.draft
  const [view, setView] = useState(set.plans[0].id), [selected, setSelected] = useState(set.plans[0].id), [comment, setComment] = useState('')
  const [identity, setIdentity] = useState<{ sourceKey: string; paneKey: string; revision: string }>()
  const [records, setRecords] = useState<PlanSelectionSummary[]>([]), [pending, setPending] = useState<PlanSelectionSummary>()
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [applied, setApplied] = useState(false)
  const [expanded, setExpanded] = useState<string>(), [imageEpoch, setImageEpoch] = useState(0)
  const images = useRef(new Map<string, CodexImageAttachment>()), processing = useRef(false)
  const canonical = JSON.stringify(set)
  const sourceIdentity = JSON.stringify([canonical, binding?.ownerId, binding?.machineId, binding?.paneId, binding?.version, host.source.threadId, host.source.messageId])
  const liveSource = useRef(sourceIdentity); liveSource.current = sourceIdentity
  useEffect(() => {
    let active = true; setIdentity(undefined); setError(''); setApplied(false); setPending(undefined); setExpanded(undefined); images.current.clear()
    if (!binding) return
    void planRevision(set).then(async revision => {
      const sourceKey = JSON.stringify([binding.ownerId, binding.machineId, host.source.threadId, host.source.messageId, set.id, set.version, revision])
      const paneKey = JSON.stringify([binding.paneId, binding.version])
      const state = await readPlanState(sourceKey, paneKey)
      if (!active) return
      const unresolved = state.pending
      const choice = unresolved ?? state.draft
      const restoredPlan = set.plans.some(plan => plan.id === choice?.planId) ? choice!.planId : set.plans[0].id
      setSelected(restoredPlan); setView(restoredPlan)
      setComment(choice?.comment ?? ''); setPending(unresolved); setRecords(state.records)
      setIdentity({ sourceKey, paneKey, revision })
    }).catch(reason => { if (active) setError(String(reason instanceof Error ? reason.message : reason)) })
    return () => { active = false }
  }, [canonical, binding?.ownerId, binding?.machineId, binding?.paneId, binding?.version, host.source.threadId, host.source.messageId])
  useEffect(() => {
    if (!identity) return
    let active = true
    const refresh = () => { void readPlanState(identity.sourceKey, identity.paneKey).then(state => { if (active) setRecords(state.records) }).catch(reason => { if (active) setError(String(reason)) }) }
    const stop = subscribePlanSelections(refresh); return () => { active = false; stop() }
  }, [identity])
  useEffect(() => {
    let active = true
    if (identity && !pending) void savePlanDraft(identity.sourceKey, identity.paneKey, { planId: selected, comment }).catch(reason => { if (active) setError(String(reason)) })
    return () => { active = false }
  }, [identity, selected, comment, pending])
  const plan = set.plans.find(plan => plan.id === selected) ?? set.plans[0]
  const count = Array.from(comment).length
  const imageReady = plan.preview.kind !== 'image' || images.current.has(plan.id)
  async function appendSelection() {
    if (processing.current || !binding || !identity || host.streaming || count > maxPlanCommentCharacters) return
    processing.current = true; setBusy(true); setError('')
    try {
      let record = pending
      let command
      if (record) command = await readPlanCommand(record.id)
      else {
        const image = images.current.get(plan.id)
        if (plan.preview.kind === 'image' && !image) throw new Error(t('请先加载所选方案的图片。', 'Load the chosen image preview first.'))
        const requestId = createId()
        const previewRevision = image ? await planImageRevision(image) : undefined
        command = { requestId, images: image ? [image] : [], documents: [planSelectionDocument(set, plan, host.source, identity.revision, comment, requestId, previewRevision)] }
        record = { id: requestId, ...identity, planId: plan.id, title: plan.title, comment, createdAt: Date.now(), status: 'prepared' }
        await preparePlanSelection({ ...record, command })
        if (liveSource.current === sourceIdentity) setPending(record)
      }
      if (liveSource.current !== sourceIdentity) throw new Error(t('方案来源已变化，原选择已保存，请回看来源版本。', 'The proposal source changed. Your original choice is saved; review its source version.'))
      await binding.append(command)
      await markPlanApplied(record.id)
      if (liveSource.current === sourceIdentity) { setPending(undefined); setApplied(true) }
    } catch (reason) { if (liveSource.current === sourceIdentity) setError(String(reason instanceof Error ? reason.message : reason)) }
    finally { processing.current = false; setBusy(false) }
  }
  const expandedPlan = set.plans.find(plan => plan.id === expanded)
  return <section className="plan-comparison" aria-label={`${t('方案预览', 'Plan previews')}: ${set.title}`} data-plan-set={set.id} data-plan-version={set.version}>
    <header><span>{t('方案预览', 'PLAN PREVIEWS')}</span><h3>{set.title}</h3><small>v{set.version}</small></header>
    <div className="plan-comparison__tabs" role="group" aria-label={t('切换预览方案', 'Switch preview')}>
      {set.plans.map((value, i) => <button type="button" key={value.id} aria-pressed={view === value.id} onClick={() => setView(value.id)}>{i + 1}. {value.title}</button>)}
    </div>
    <div className="plan-comparison__grid">
      {set.plans.map((value, index) => <PlanTile key={value.id} plan={value} index={index} host={host} visible={view === value.id} selected={selected === value.id} disabled={busy || Boolean(pending) || host.streaming || Boolean(binding && !identity)}
        onSelect={() => { if (!busy && !pending) { setSelected(value.id); setView(value.id); setApplied(false) } }}
        onImage={image => { if (image) images.current.set(value.id, image); else images.current.delete(value.id); setImageEpoch(value => value + 1) }} onExpand={() => setExpanded(value.id)} />)}
    </div>
    <div className="plan-comparison__feedback" data-image-epoch={imageEpoch}>
      <label><strong>{t('补充意见', 'Feedback')} <span>· {plan.title}</span></strong><textarea rows={2} value={comment} disabled={busy || Boolean(pending) || applied || !identity} onChange={event => { setComment(event.target.value); setApplied(false) }} placeholder={t('例如：保留这个布局，导航再紧凑一点。', 'For example: keep this layout and make the navigation more compact.')} /></label>
      <div className="plan-comparison__submit"><small aria-live="polite">{count.toLocaleString()} / 5,000</small>
        <button type="button" disabled={busy || !binding || !identity || host.streaming || count > maxPlanCommentCharacters || !pending && (!imageReady || applied)} onClick={() => void appendSelection()}>
          {busy ? <LoaderCircle className="spin" size={14} /> : applied ? <Check size={14} /> : null}
          {busy ? t('正在加入…', 'Adding…') : pending ? t('重试追加', 'Retry adding') : applied ? t('已加入草稿', 'Added to draft') : t('添加到输入框', 'Add to composer')}
        </button>
      </div>
      {applied ? <p role="status">{t('已加入原会话草稿，确认后再发送。', 'Added to the source draft. Review it before sending.')}{' '}<button className="plan-comparison__again" type="button" onClick={() => setApplied(false)}>{t('再补充意见', 'Add more feedback')}</button></p> : null}
      {pending && !busy ? <p role="status">{t('追加尚未确认，方案与意见已保存。重试会核对同一次追加。', 'Adding has not been confirmed. Your choice and feedback are saved; retry checks the same operation.')}</p> : null}
      {host.streaming ? <p role="status">{t('回复完成后可以选择并添加方案。', 'You can add a plan once the reply is complete.')}</p> : !binding ? <p>{t('连接原会话后可把方案加入草稿。', 'Connect the source conversation to add a plan.')}</p> : !imageReady && !pending ? <p>{t('请先加载所选方案的图片。', 'Load the chosen image preview first.')}</p> : null}
      {count > maxPlanCommentCharacters ? <p role="alert">{t('方案意见不能超过 5,000 个字符。', 'Feedback cannot exceed 5,000 characters.')}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </div>
    {records.length ? <details className="plan-comparison__history"><summary>{t('选择记录', 'Selection history')} · {records.length}</summary><ol>{records.map(record => <li key={record.id}><strong>{record.title}</strong><small>{record.status === 'applied' ? t('已加入草稿', 'Added to draft') : t('待确认', 'Awaiting confirmation')}</small>{record.comment ? <p>{record.comment}</p> : null}</li>)}</ol></details> : null}
    {expandedPlan ? <ExpandedPlan plan={expandedPlan} image={images.current.get(expandedPlan.id)} onClose={() => setExpanded(undefined)} /> : null}
  </section>
}

export function MessagePlanPreviews() {
  const host = useContext(PlanMessageContext)
  return host?.sets.map(set => <PlanComparison key={`${set.id}:${set.version}`} set={set} host={host} />) ?? null
}
export function PlanSelectionCard({ document }: { document: Parameters<typeof readPlanSelection>[0] }) {
  const t = useCopy(), selection = readPlanSelection(document)
  return selection ? <details className="plan-selection-card"><summary><Check size={14} /><strong>{t('选择的方案', 'Selected plan')} · {selection.title}</strong><small>v{selection.version}</small></summary>
    {selection.comment ? <p>{selection.comment}</p> : <p>{t('按此方案继续细化。', 'Continue refining this plan.')}</p>}
    <small>{t('来源消息', 'Source message')}: {selection.messageId}</small>
  </details> : null
}
