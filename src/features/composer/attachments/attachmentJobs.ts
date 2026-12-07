import type { CodexDocumentAttachment, CodexImageAttachment } from '../../../lib/devwispClient'

export type AttachmentJobPhase = 'reading' | 'parsing' | 'uploading' | 'paused' | 'failed' | 'ready' | 'applied'
export interface AttachmentJob {
  id: string
  targetKey: string
  kind: 'image' | 'document'
  file: File
  phase: AttachmentJobPhase
  createdAt: number
  error?: string
  ephemeral?: boolean
  pinnedBy?: string[]
  recoveryDraftId?: string
  recoveryRevision?: string
  uploadServerInstance?: string
  image?: CodexImageAttachment
  document?: CodexDocumentAttachment
}

let database: Promise<IDBDatabase> | undefined
const running = new Set<string>()

function openDatabase() {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('devwisp-attachment-jobs', 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('jobs', { keyPath: 'id' })
      store.createIndex('target', 'targetKey')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('无法打开附件恢复存储。'))
    request.onblocked = () => reject(new Error('附件恢复存储正在升级，请关闭其他页面后重试。'))
  }).catch(reason => { database = undefined; throw reason })
  return database
}

function completed(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('附件恢复存储失败。'))
  })
}

export function attachmentJobId() {
  if (!globalThis.crypto?.getRandomValues) throw new Error('当前浏览器无法安全创建附件请求编号。')
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
}
export function beginAttachmentJob(id: string) {
  if (running.has(id)) return false
  running.add(id)
  return true
}
export function endAttachmentJob(id: string) { running.delete(id) }
export function attachmentJobRunning(id: string) { return running.has(id) }

export async function createAttachmentJob(job: AttachmentJob) {
  const db = await openDatabase(), transaction = db.transaction('jobs', 'readwrite'), done = completed(transaction)
  transaction.objectStore('jobs').add(job)
  await done
}

export async function updateAttachmentJob(id: string, patch: Partial<AttachmentJob>): Promise<AttachmentJob | undefined> {
  const db = await openDatabase(), transaction = db.transaction('jobs', 'readwrite'), done = completed(transaction)
  const store = transaction.objectStore('jobs'), request = store.get(id)
  let result: AttachmentJob | undefined
  request.onsuccess = () => {
    const current: AttachmentJob | undefined = request.result
    if (!current) return
    result = { ...current, ...patch, id: current.id, targetKey: current.targetKey, file: current.file, kind: current.kind }
    store.put(result)
  }
  await done
  return result
}

export async function deleteAttachmentJob(id: string): Promise<boolean> {
  const db = await openDatabase(), transaction = db.transaction('jobs', 'readwrite'), done = completed(transaction)
  const store = transaction.objectStore('jobs'), request = store.get(id)
  let retained = false
  request.onsuccess = () => {
    const current = request.result as AttachmentJob | undefined
    // An applied document may also be referenced by a working draft in
    // another tab or by a queued message. Keep its original until those
    // references can be checked safely; unfinished jobs remain removable.
    if (current?.pinnedBy?.length || (current?.kind === 'document' && current.phase === 'applied')) retained = true
    else store.delete(id)
  }
  await done
  return !retained
}

export async function pinAttachmentJob(id: string, draftId: string, pin: boolean) {
  const db = await openDatabase(), transaction = db.transaction('jobs', 'readwrite'), done = completed(transaction)
  const store = transaction.objectStore('jobs'), request = store.get(id)
  let found = false
  request.onsuccess = () => {
    const current = request.result as AttachmentJob | undefined
    if (!current) return
    found = true
    const pinnedBy = new Set(current.pinnedBy ?? [])
    if (pin) pinnedBy.add(draftId)
    else pinnedBy.delete(draftId)
    store.put({ ...current, pinnedBy: [...pinnedBy] })
  }
  await done
  return found
}

export async function readAttachmentJob(id: string): Promise<AttachmentJob | undefined> {
  const db = await openDatabase(), transaction = db.transaction('jobs', 'readonly'), done = completed(transaction)
  const request = transaction.objectStore('jobs').get(id)
  await done
  return request.result as AttachmentJob | undefined
}

export async function readAttachmentJobs(targetKey: string): Promise<AttachmentJob[]> {
  const db = await openDatabase(), transaction = db.transaction('jobs', 'readonly'), done = completed(transaction)
  const request = transaction.objectStore('jobs').index('target').getAll(targetKey)
  await done
  return (request.result as AttachmentJob[]).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

export async function moveAttachmentJobs(from: string, to: string) {
  if (from === to) return
  const db = await openDatabase(), transaction = db.transaction('jobs', 'readwrite'), done = completed(transaction)
  const request = transaction.objectStore('jobs').index('target').openCursor(IDBKeyRange.only(from))
  request.onsuccess = () => {
    const cursor = request.result
    if (!cursor) return
    cursor.update({ ...cursor.value, targetKey: to })
    cursor.continue()
  }
  await done
}
