import type { CodexDocumentAttachment, CodexImageAttachment } from '../../../lib/devwispClient'
import type { TranslationPreferences } from '../../../lib/translationPreferences'
import { maxImagesPerTurn } from '../../../lib/imageAttachmentRules'
import { maxDocumentsPerTurn } from '../../../lib/documentAttachmentRules'
import { pinAttachmentJob } from '../attachments/attachmentJobs'

export interface DraftPayload {
  text: string
  images: CodexImageAttachment[]
  documents: CodexDocumentAttachment[]
  translation: { preferences: TranslationPreferences; preview?: { text?: string; error?: string } }
}
export interface DraftShelfTarget {
  /** Stable, non-secret connection identity supplied by S0. */
  ownerId: string
  scope: string
  paneId: string
  label: string
  version: string
  validate: () => boolean | Promise<boolean>
}
export interface DraftSummary {
  id: string
  targetKey: string
  scope: string
  source: string
  sourcePane: string
  sourceVersion: string
  name: string
  excerpt: string
  imageCount: number
  documentCount: number
  createdAt: number
  revision: string
  kind: 'saved' | 'reading-images'
}
export interface SavedDraft extends DraftSummary {
  payload: DraftPayload
  pendingImages: File[]
}
const listeners = new Set<() => void>()
let database: Promise<IDBDatabase> | undefined
export const draftTargetKey = (target: Pick<DraftShelfTarget, 'ownerId' | 'scope'>) => JSON.stringify([target.ownerId, target.scope])
export const draftId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
export function copyDraft(payload: DraftPayload): DraftPayload {
  return { text: payload.text, images: payload.images.map((image) => ({ ...image })), documents: payload.documents.map((document) => ({ ...document })),
    translation: { preferences: { ...payload.translation.preferences, profileIds: { ...payload.translation.preferences.profileIds } }, ...(payload.translation.preview ? { preview: { ...payload.translation.preview } } : {}) } }
}
export function sameDraft(a: DraftPayload, b: DraftPayload) {
  return a.text === b.text
    && a.images.length === b.images.length && a.images.every((image, i) => sameImage(image, b.images[i]))
    && a.documents.length === b.documents.length && a.documents.every((document, i) => sameDocument(document, b.documents[i]))
    && JSON.stringify(a.translation.preferences) === JSON.stringify(b.translation.preferences)
}
function sameImage(a: CodexImageAttachment, b: CodexImageAttachment) { return a.name === b.name && a.mediaType === b.mediaType && a.data === b.data }
function sameDocument(a: CodexDocumentAttachment, b: CodexDocumentAttachment) { return a.name === b.name && a.content === b.content && a.sourceFileId === b.sourceFileId && a.localId === b.localId }
export function hasDraft(payload: DraftPayload) { return Boolean(payload.text || payload.images.length || payload.documents.length) }
export function validateDraft(payload: DraftPayload) {
  if (payload.images.length > maxImagesPerTurn || payload.documents.length > maxDocumentsPerTurn) throw new Error('附件数量超限，请分成多份草稿。')
  const bytes = payload.images.reduce((sum, image) => sum + Math.floor(image.data.length * 3 / 4) - (image.data.endsWith('==') ? 2 : image.data.endsWith('=') ? 1 : 0), 0)
  if (bytes > 24 * 1024 * 1024) throw new Error('图片总大小超过 24 MB，请分成多份草稿。')
}
export function mergeDraft(current: DraftPayload, saved: DraftPayload): DraftPayload {
  const result = copyDraft(current)
  result.text = !current.text ? saved.text : !saved.text || current.text === saved.text ? current.text : current.text + '\n\n' + saved.text
  result.images = [...current.images, ...saved.images].filter((image, index, all) => all.findIndex((other) => sameImage(other, image)) === index)
  result.documents = [...current.documents, ...saved.documents].filter((document, index, all) => all.findIndex((other) => sameDocument(other, document)) === index)
  if (!hasDraft(current)) result.translation = copyDraft(saved).translation
  else delete result.translation.preview
  validateDraft(result)
  return result
}
function openDatabase() {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('devwisp-saved-drafts', 1)
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('items', { keyPath: 'id' })
      const summaries = db.createObjectStore('summaries', { keyPath: 'id' })
      summaries.createIndex('target-created', ['targetKey', 'createdAt', 'id'])
      db.createObjectStore('working', { keyPath: 'key' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('无法打开本机草稿箱。'))
    request.onblocked = () => reject(new Error('草稿箱正在升级，请关闭其他页面后重试。'))
  }).catch((reason) => { database = undefined; throw reason })
  return database
}
function complete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('草稿保存失败，当前内容未清空。'))
    transaction.onabort = () => reject(transaction.error ?? new Error('草稿操作已取消，原内容保留。'))
  })
}
function summary(item: SavedDraft): DraftSummary {
  const { payload: _payload, pendingImages: _pending, ...value } = item
  return value
}
function notify() {
  listeners.forEach((listener) => listener())
  try {
    const channel = new BroadcastChannel('devwisp-saved-drafts')
    channel.postMessage('changed'); channel.close()
  } catch { /* The storage event also supports browsers without BroadcastChannel. */ }
  try { localStorage.setItem('devwisp.saved-drafts-change', draftId()) } catch { /* Local same-page subscribers remain usable. */ }
}
export function subscribeDraftShelf(listener: () => void) {
  listeners.add(listener)
  const storage = (event: StorageEvent) => { if (event.key === 'devwisp.saved-drafts-change') listener() }
  window.addEventListener('storage', storage)
  let channel: BroadcastChannel | undefined
  try { channel = new BroadcastChannel('devwisp-saved-drafts'); channel.onmessage = listener } catch { /* storage event fallback */ }
  return () => { listeners.delete(listener); channel?.close(); window.removeEventListener('storage', storage) }
}
export async function saveDraftItem(target: DraftShelfTarget, payload: DraftPayload, pendingImages: File[] = []) {
  const id = draftId()
  const ids = [...new Set(payload.documents.flatMap(item => item.localId ? [item.localId] : []))]
  const pinned: string[] = []
  try {
    for (const attachmentId of ids) if (await pinAttachmentJob(attachmentId, id, true)) pinned.push(attachmentId)
    return await saveDraftItemUnlocked(target, payload, pendingImages, id)
  } catch (reason) {
    await Promise.all(pinned.map(attachmentId => pinAttachmentJob(attachmentId, id, false).catch(() => undefined)))
    throw reason
  }
}

async function saveDraftItemUnlocked(target: DraftShelfTarget, payload: DraftPayload, pendingImages: File[] = [], id: string) {
  validateDraft(payload)
  if (payload.images.length + pendingImages.length > maxImagesPerTurn) throw new Error('附件数量超限，请分成多份草稿。')
  const snapshot = copyDraft(payload)
  const item: SavedDraft = { id, targetKey: draftTargetKey(target), scope: target.scope, source: target.label, sourcePane: target.paneId, sourceVersion: target.version,
    name: payload.text.trim().split('\n')[0].slice(0, 60) || payload.documents[0]?.name || payload.images[0]?.name || pendingImages[0]?.name || '未命名草稿',
    excerpt: payload.text.slice(0, 240), imageCount: payload.images.length + pendingImages.length, documentCount: payload.documents.length,
    createdAt: Date.now(), revision: draftId(), kind: pendingImages.length ? 'reading-images' : 'saved', payload: snapshot, pendingImages: [...pendingImages] }
  const db = await openDatabase(), transaction = db.transaction(['items', 'summaries'], 'readwrite'), done = complete(transaction)
  try {
    transaction.objectStore('items').add(item)
    transaction.objectStore('summaries').add(summary(item))
  } catch (reason) { transaction.abort(); await done.catch(() => undefined); throw reason }
  await done; notify()
  return item
}
export async function readDraftItem(id: string): Promise<SavedDraft | undefined> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const request = db.transaction('items').objectStore('items').get(id)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('草稿读取失败。'))
  })
}
export async function listDraftItems(target: DraftShelfTarget, before?: DraftSummary): Promise<DraftSummary[]> {
  const db = await openDatabase(), key = draftTargetKey(target)
  return new Promise((resolve, reject) => {
    const rows: DraftSummary[] = []
    const range = IDBKeyRange.bound([key, 0, ''], before ? [key, before.createdAt, before.id] : [key, Number.MAX_SAFE_INTEGER, '\uffff'], false, Boolean(before))
    const request = db.transaction('summaries').objectStore('summaries').index('target-created').openCursor(range, 'prev')
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor || rows.length >= 50) { resolve(rows); return }
      rows.push(cursor.value); cursor.continue()
    }
    request.onerror = () => reject(request.error ?? new Error('草稿列表读取失败。'))
  })
}
export async function deleteDraftItem(id: string) {
  const item = await readDraftItem(id)
  const db = await openDatabase(), transaction = db.transaction(['items', 'summaries'], 'readwrite'), done = complete(transaction)
  try { transaction.objectStore('items').delete(id); transaction.objectStore('summaries').delete(id) }
  catch (reason) { transaction.abort(); await done.catch(() => undefined); throw reason }
  await done; notify()
  const ids = [...new Set(item?.payload.documents.flatMap(document => document.localId ? [document.localId] : []) ?? [])]
  await Promise.all(ids.map(attachmentId => pinAttachmentJob(attachmentId, id, false).catch(() => undefined)))
}

/** Remove a temporary recovery copy only if it was not edited meanwhile. */
export async function deleteDraftItemIfUnchanged(id: string, revision: string) {
  const db = await openDatabase(), transaction = db.transaction(['items', 'summaries'], 'readwrite'), done = complete(transaction)
  const items = transaction.objectStore('items'), request = items.get(id)
  let removed: SavedDraft | undefined, failure: unknown
  request.onsuccess = () => {
    const item: SavedDraft | undefined = request.result
    if (!item || item.revision !== revision) return
    try {
      items.delete(id)
      transaction.objectStore('summaries').delete(id)
      removed = item
    } catch (reason) { failure = reason; transaction.abort() }
  }
  try { await done } catch (reason) { throw failure ?? reason }
  if (!removed) return false
  notify()
  const ids = [...new Set(removed.payload.documents.flatMap(document => document.localId ? [document.localId] : []))]
  await Promise.all(ids.map(attachmentId => pinAttachmentJob(attachmentId, id, false).catch(() => undefined)))
  return true
}
export async function renameDraftItem(id: string, revision: string, name: string) {
  if (!name.trim() || name.length > 120) throw new Error('名称需为 1–120 个字符。')
  const db = await openDatabase(), transaction = db.transaction(['items', 'summaries'], 'readwrite'), done = complete(transaction)
  let conflict = false, failure: unknown
  const request = transaction.objectStore('items').get(id)
  request.onsuccess = () => {
    const item: SavedDraft | undefined = request.result
    if (!item || item.revision !== revision) { conflict = true; transaction.abort(); return }
    const next = { ...item, name: name.trim(), revision: draftId() }
    try { transaction.objectStore('items').put(next); transaction.objectStore('summaries').put(summary(next)) }
    catch (reason) { failure = reason; transaction.abort() }
  }
  try { await done } catch (reason) { if (conflict) throw new Error('草稿已被修改或删除，请重新打开。'); throw failure ?? reason }
  notify()
}
const workingImages = new Map<string, CodexImageAttachment[]>()
export function forgetWorkingImages(key: string) { workingImages.delete(key) }
// Small, synchronous text checkpoint covers immediate reloads. Large attachments
// stay in IndexedDB, in a separate row written only when their contents change.
export function checkpointWorkingText(checkpointKey: string, key: string, text: string) {
  try { sessionStorage.setItem(checkpointKey, JSON.stringify({ key, text })) } catch { /* IndexedDB remains the durable fallback. */ }
}
export function workingTextCheckpoint(checkpointKey: string): { key: string; text: string } | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(checkpointKey) ?? 'null')
    return value && typeof value.key === 'string' && typeof value.text === 'string' ? value : undefined
  } catch { return undefined }
}
export async function saveWorkingDraft(key: string, payload: DraftPayload) {
  const snapshot = copyDraft(payload)
  const db = await openDatabase(), transaction = db.transaction('working', 'readwrite'), done = complete(transaction)
  const { images, ...working } = snapshot
  const store = transaction.objectStore('working'), previous = workingImages.get(key)
  try {
    store.put({ key, payload: working })
    if (!previous || previous.length !== images.length || previous.some((image, i) => !sameImage(image, images[i]))) store.put({ key: [key, 'images'], images })
  } catch (reason) { transaction.abort(); await done.catch(() => undefined); throw reason }
  await done
  workingImages.set(key, images)
}
export async function readWorkingDraft(key: string): Promise<DraftPayload | undefined> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('working'), store = transaction.objectStore('working')
    const request = store.get(key), images = store.get([key, 'images'])
    transaction.oncomplete = () => resolve(request.result ? { ...request.result.payload, images: images.result?.images ?? [] } : undefined)
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('输入草稿恢复失败。'))
  })
}

export interface DraftAppend { requestId: string; signature: string; images: CodexImageAttachment[]; documents: CodexDocumentAttachment[]; text?: string }
/** The durable working snapshot and append receipt share one transaction. */
export async function appendWorkingDraft(key: string, command: DraftAppend): Promise<DraftPayload> {
  const db = await openDatabase(), transaction = db.transaction('working', 'readwrite'), done = complete(transaction), store = transaction.objectStore('working')
  const working = store.get(key), images = store.get([key, 'images']), receipt = store.get([key, 'append', command.requestId])
  let next: DraftPayload | undefined, failure: unknown
  receipt.onsuccess = () => {
    try {
      if (!working.result) throw new Error('原目标草稿尚未就绪，请打开原对话后重试。')
      next = { ...working.result.payload, images: images.result?.images ?? [] }
      if (receipt.result) {
        if (receipt.result.signature !== command.signature) throw new Error('同一追加请求的内容发生变化。')
        return
      }
      next = mergeDraft(next!, { text: command.text ?? '', images: command.images, documents: command.documents, translation: next!.translation })
      const { images: nextImages, ...payload } = next
      store.put({ key, payload }); store.put({ key: [key, 'images'], images: nextImages })
      store.put({ key: [key, 'append', command.requestId], signature: command.signature })
    } catch (reason) { failure = reason; transaction.abort() }
  }
  try { await done } catch (reason) { throw failure ?? reason }
  workingImages.delete(key)
  return next!
}
