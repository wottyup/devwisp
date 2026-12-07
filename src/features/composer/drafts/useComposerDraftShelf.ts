import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { compareAndSetComposerImageDraft, localComposerImageRevision, publishImageDraft, readComposerImageDraftSnapshot, sameComposerImages } from '../../../lib/composerImageDrafts'
import { useDraftShelfBinding, useDraftShelfTarget } from './DraftShelfContext'
import { appendWorkingDraft, checkpointWorkingText, copyDraft, draftId, draftTargetKey, forgetWorkingImages, hasDraft, readDraftItem, readWorkingDraft, sameDraft, saveDraftItem, saveWorkingDraft, workingTextCheckpoint, type DraftPayload } from './draftShelfStore'

interface WorkingDraftAdapter {
  capture: () => DraftPayload
  apply: (next: DraftPayload, expected: DraftPayload, source?: { id: string; revision: string }) => Promise<boolean>
}

let documentTab: string | undefined
export function tabIdentity() {
  if (documentTab) return documentTab
  try {
    let value = sessionStorage.getItem('devwisp.draft-tab')
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    // A newly opened/duplicated tab can inherit sessionStorage from its opener.
    // Keep the copied checkpoint as its initial draft, but allocate its own ID.
    if (!value || navigation?.type === 'navigate') { value = draftId(); sessionStorage.setItem('devwisp.draft-tab', value) }
    return documentTab = value
  } catch { return documentTab = draftId() }
}
interface Options {
  scope: string
  submissionTarget?: string
  generation: number
  payload: DraftPayload
  blocked: boolean
  persistBlocked: boolean
  preferCurrent: () => boolean
  imagesReady: boolean
  commit: (payload: DraftPayload, focus?: boolean) => boolean
  onError: (error: string) => void
}
export function useComposerDraftShelf(options: Options) {
  const capturedTarget = useDraftShelfTarget({ scope: options.scope, submissionTarget: options.submissionTarget })
  const target = capturedTarget?.scope === options.scope && capturedTarget.ownerId && capturedTarget.version && capturedTarget.paneId ? { ...capturedTarget } : undefined
  const [tab] = useState(tabIdentity)
  const [hydrated, setHydrated] = useState(false)
  const bind = useDraftShelfBinding()
  const [appending, setAppending] = useState(false)
  const externalWrite = useRef(false)
  const mounted = useRef(true), latest = useRef(options)
  latest.current = options
  const key = target ? draftTargetKey(target) + ':' + target.paneId + ':' + tab + ':' + target.version : ''
  const checkpointKey = target ? 'devwisp.working-text:' + JSON.stringify([target.ownerId, target.scope, target.paneId, target.version]) : ''
  const epoch = key + ':' + options.generation
  const loaded = useRef('')
  const currentEpoch = useRef(epoch); currentEpoch.current = epoch
  const isCurrent = () => mounted.current && currentEpoch.current === epoch
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    let active = true
    setHydrated(false)
    loaded.current = ''
    if (!target || !options.imagesReady) return () => { active = false }
    const before = copyDraft(latest.current.payload)
    const checkpoint = workingTextCheckpoint(checkpointKey)
    void Promise.all([readWorkingDraft(checkpoint?.key ?? key), readComposerImageDraftSnapshot(options.scope)]).then(async ([saved, images]) => {
      if (!active || !isCurrent()) return
      if (saved) {
        const local = localComposerImageRevision(options.scope)
        const restored = { ...saved, text: checkpoint?.text ?? saved.text,
          images: local && local.revision === images.revision ? images.images : saved.images }
        // Reading this browser's scoped draft is local. Remote validation is
        // reserved for explicit restores/appends, never automatic hydration.
        if (!active || !isCurrent()) return
        if (latest.current.preferCurrent() || !sameDraft(before, latest.current.payload) || latest.current.blocked) {
          // Editing while the local read was in flight wins. Preserve the
          // recovered version separately before the new working draft replaces it.
          if (hasDraft(restored) && !sameDraft(restored, latest.current.payload)) await saveDraftItem(target, restored)
        } else {
          // Rebind the legacy image adapter to this tab's own working snapshot.
          // Other tabs keep their independent durable snapshots.
          if (!sameComposerImages(images.images, restored.images)) await compareAndSetComposerImageDraft(options.scope, images, restored.images,
            () => active && isCurrent() && !latest.current.blocked && sameDraft(before, latest.current.payload))
          if (!active || !isCurrent() || !sameDraft(before, latest.current.payload) || latest.current.blocked) return
          if (!latest.current.commit(restored, false)) throw new Error('输入草稿恢复失败。')
          publishImageDraft(options.scope, restored.images)
        }
      }
      if (active && isCurrent()) loaded.current = epoch
    }).catch((reason) => { if (active) latest.current.onError(reason instanceof Error ? reason.message : '输入草稿恢复失败。') })
      .finally(() => { if (active) setHydrated(true) })
    return () => { active = false; forgetWorkingImages(key) }
  }, [epoch, options.imagesReady])
  useLayoutEffect(() => {
    if (!target || !hydrated || loaded.current !== epoch || options.persistBlocked || externalWrite.current) return
    const captured = copyDraft(options.payload)
    checkpointWorkingText(checkpointKey, key, captured.text)
    void saveWorkingDraft(key, captured).catch((reason) => {
      if (isCurrent()) latest.current.onError(reason instanceof Error ? reason.message : '输入草稿保存失败，当前内容保留。')
    })
  }, [epoch, hydrated, options.payload.text, options.payload.images, options.payload.documents, options.payload.translation.preferences, options.persistBlocked])
  useEffect(() => {
    if (!target || !hydrated || !bind) return
    bind(target, async command => {
      if (externalWrite.current) throw new Error('原草稿正在处理另一项追加，请稍后重试。')
      externalWrite.current = true
      if (isCurrent()) setAppending(true)
      try {
        if (!await target.validate()) throw new Error('原目标已不可用，内容仍保留。')
        if (isCurrent()) {
          if (latest.current.blocked) throw new Error('原输入框正在编辑队列或处理附件，请稍后重试。')
          await saveWorkingDraft(key, latest.current.payload)
        }
        const next = await appendWorkingDraft(key, command)
        checkpointWorkingText(checkpointKey, key, next.text)
        if (command.images.length) {
          // This tab's durable working row now owns the newer image snapshot.
          // A legacy per-scope revision must not override it when reopened.
          try { sessionStorage.removeItem('devwisp.image-write:' + options.scope) } catch { /* IndexedDB remains authoritative. */ }
        }
        if (isCurrent()) {
          latest.current.commit(next, false)
          checkpointWorkingText(checkpointKey, key, next.text)
          publishImageDraft(options.scope, next.images)
        }
      } finally { externalWrite.current = false; if (isCurrent()) setAppending(false) }
    })
  }, [epoch, hydrated, bind])
  const adapter: WorkingDraftAdapter = {
    capture: () => copyDraft(latest.current.payload),
    async apply(next, expected, source) {
      if (!target || !isCurrent() || !hydrated || latest.current.blocked || !sameDraft(expected, latest.current.payload)) return false
      const images = await readComposerImageDraftSnapshot(options.scope)
      const local = localComposerImageRevision(options.scope)
      if (!isCurrent() || !sameDraft(expected, latest.current.payload)
        || (local?.revision === images.revision && !sameComposerImages(images.images, expected.images))) return false
      await saveWorkingDraft(key, next)
      let changed: Awaited<ReturnType<typeof compareAndSetComposerImageDraft>> | undefined
      try {
        changed = await compareAndSetComposerImageDraft(options.scope, images, next.images, () => isCurrent() && !latest.current.blocked && sameDraft(expected, latest.current.payload))
        if (source) {
          const stored = await readDraftItem(source.id)
          if (!stored || stored.revision !== source.revision) throw new Error('草稿已被修改或删除，请重新打开。')
        }
        if (!isCurrent() || latest.current.blocked || !sameDraft(expected, latest.current.payload)) throw new Error('当前稿已变化，请重试。')
        if (!latest.current.commit(next)) throw new Error('保存失败，当前内容保留。')
        checkpointWorkingText(checkpointKey, key, next.text)
        publishImageDraft(options.scope, next.images)
        return true
      } catch (reason) {
        const retained = copyDraft(isCurrent() ? latest.current.payload : expected)
        if (changed) await compareAndSetComposerImageDraft(options.scope, changed, retained.images).catch(() => undefined)
        await saveWorkingDraft(key, isCurrent() ? latest.current.payload : retained).catch(() => undefined)
        throw reason
      }
    },
  }
  return { target, adapter, hydrated, appending, workingKey: key }
}
