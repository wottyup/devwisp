import type { CodexImageAttachment } from './devwispClient'
import { maxImagesPerTurn } from './imageAttachmentRules'

const databaseName = 'devwisp-composer-drafts'
const storeName = 'image-drafts'
const maxEncodedImageLength = Math.ceil((8 * 1024 * 1024 * 4) / 3) + 8
const supportedImageTypes = new Set<CodexImageAttachment['mediaType']>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

interface ComposerImageDraftRecord {
  scope: string
  images: CodexImageAttachment[]
  revision?: string
}

export interface ComposerImageDraftSnapshot {
  images: CodexImageAttachment[]
  revision: string | null
}

export function sameComposerImages(left: readonly CodexImageAttachment[], right: readonly CodexImageAttachment[]) {
  return left.length === right.length && left.every((image, index) => image.name === right[index].name && image.mediaType === right[index].mediaType && image.data === right[index].data)
}

let databasePromise: Promise<IDBDatabase> | null = null
let imageDraftWriteQueue: Promise<void> = Promise.resolve()
let nextImageDraftWrite = 0
const latestImageDraftWriteByScope = new Map<string, number>()
const pendingImageDraftMoves = new Map<string, Promise<CodexImageAttachment[]>>()
const imageDraftSubscribers = new Map<string, Set<(images: CodexImageAttachment[]) => void>>()
const pendingImageDraftTargets = new Map<string, string>()

function newDraftRevision() {
  // LAN HTTP pages may expose IndexedDB but not crypto.randomUUID.
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

// A tag local to this tab lets the draft shelf distinguish its own late history
// annotation from another tab's writes to the legacy, scope-wide image record.
export function localComposerImageRevision(scope: string): { revision: string | null } | undefined {
  try { return JSON.parse(sessionStorage.getItem('devwisp.image-write:' + scope) ?? 'null') ?? undefined }
  catch { return undefined }
}
function rememberLocalImageRevision(scope: string, revision: string | null) {
  try { sessionStorage.setItem('devwisp.image-write:' + scope, JSON.stringify({ revision })) } catch { /* Draft shelf still retains its own snapshot. */ }
}

export function publishImageDraft(scope: string, images: CodexImageAttachment[]) {
  for (const listener of imageDraftSubscribers.get(scope) ?? []) listener(images)
}

export function subscribeToComposerImageDraft(scope: string, listener: (images: CodexImageAttachment[]) => void) {
  const listeners = imageDraftSubscribers.get(scope) ?? new Set<(images: CodexImageAttachment[]) => void>()
  listeners.add(listener)
  imageDraftSubscribers.set(scope, listeners)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) imageDraftSubscribers.delete(scope)
  }
}

export function rememberComposerImageDraftTarget(sourceScope: string, targetScope: string) {
  pendingImageDraftTargets.set(sourceScope, targetScope)
}

export function pendingComposerImageDraftTarget(sourceScope: string) {
  return pendingImageDraftTargets.get(sourceScope) ?? null
}

export function forgetComposerImageDraftTarget(sourceScope: string) {
  pendingImageDraftTargets.delete(sourceScope)
}

function openDatabase() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('当前浏览器不支持 IndexedDB。'))
  if (!databasePromise) {
    databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) {
          request.result.createObjectStore(storeName, { keyPath: 'scope' })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('无法打开图片草稿存储。'))
      request.onblocked = () => reject(new Error('图片草稿存储正在升级，请关闭其他应用页面后重试。'))
    }).catch((reason: unknown) => {
      databasePromise = null
      throw reason
    })
  }
  return databasePromise
}

function transactionComplete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('保存图片草稿失败。'))
    transaction.onabort = () => reject(transaction.error ?? new Error('图片草稿保存已取消。'))
  })
}

function validImages(value: unknown): CodexImageAttachment[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, maxImagesPerTurn).filter((image): image is CodexImageAttachment => {
    if (!image || typeof image !== 'object') return false
    const candidate = image as Partial<CodexImageAttachment>
    return typeof candidate.name === 'string'
      && candidate.name.length <= 512
      && typeof candidate.mediaType === 'string'
      && supportedImageTypes.has(candidate.mediaType as CodexImageAttachment['mediaType'])
      && typeof candidate.data === 'string'
      && candidate.data.length > 0
      && candidate.data.length <= maxEncodedImageLength
  })
}

export async function readComposerImageDraftSnapshot(scope: string): Promise<ComposerImageDraftSnapshot> {
  await imageDraftWriteQueue
  const database = await openDatabase()
  const transaction = database.transaction(storeName, 'readonly')
  const request = transaction.objectStore(storeName).get(scope) as IDBRequest<ComposerImageDraftRecord | undefined>
  return new Promise<ComposerImageDraftSnapshot>((resolve, reject) => {
    request.onsuccess = () => resolve({ images: validImages(request.result?.images), revision: request.result?.revision ?? null })
    request.onerror = () => reject(request.error ?? new Error('读取图片草稿失败。'))
    transaction.onabort = () => reject(transaction.error ?? new Error('读取图片草稿失败。'))
  })
}

async function readRecord(scope: string) {
  return (await readComposerImageDraftSnapshot(scope)).images
}

export async function readComposerImageDraft(scope: string) {
  const pendingMove = pendingImageDraftMoves.get(scope)
  if (pendingMove) await pendingMove
  return readRecord(scope)
}

export function saveComposerImageDraft(scope: string, value: CodexImageAttachment[]) {
  const images = validImages(value)
  const writeId = ++nextImageDraftWrite
  latestImageDraftWriteByScope.set(scope, writeId)
  const write = imageDraftWriteQueue.then(async () => {
    const database = await openDatabase()
    const transaction = database.transaction(storeName, 'readwrite')
    const completed = transactionComplete(transaction)
    const store = transaction.objectStore(storeName)
    const revision = images.length ? newDraftRevision() : null
    if (images.length > 0) store.put({ scope, images, revision: revision! } satisfies ComposerImageDraftRecord)
    else store.delete(scope)
    await completed
    rememberLocalImageRevision(scope, revision)
  }).then(() => {
    if (latestImageDraftWriteByScope.get(scope) !== writeId) return
    latestImageDraftWriteByScope.delete(scope)
    publishImageDraft(scope, images)
  }, (reason: unknown) => {
    if (latestImageDraftWriteByScope.get(scope) === writeId) latestImageDraftWriteByScope.delete(scope)
    throw reason
  })
  imageDraftWriteQueue = write.then(() => undefined, () => undefined)
  return write
}

/** Atomic compare-and-replace: never resurrect a deleted image or overwrite a newer draft. */
export function replaceComposerImageDraftImage(scope: string, expected: ComposerImageDraftSnapshot, index: number, image: CodexImageAttachment) {
  if (!expected.images[index] || validImages([image]).length !== 1) return Promise.reject(new Error('标注图片无效，原附件未修改。'))
  const images = expected.images.map((source, position) => position === index ? image : source)
  const writeId = ++nextImageDraftWrite
  latestImageDraftWriteByScope.set(scope, writeId)
  const write = imageDraftWriteQueue.then(async () => {
    const database = await openDatabase()
    const transaction = database.transaction(storeName, 'readwrite')
    const completed = transactionComplete(transaction)
    const store = transaction.objectStore(storeName)
    const request = store.get(scope) as IDBRequest<ComposerImageDraftRecord | undefined>
    const revision = newDraftRevision()
    let conflict = false
    let failure: unknown
    request.onsuccess = () => {
      const record = request.result
      if ((record?.revision ?? null) !== expected.revision || !sameComposerImages(validImages(record?.images), expected.images)) {
        conflict = true
        transaction.abort()
        return
      }
      try { store.put({ scope, images, revision } satisfies ComposerImageDraftRecord) }
      catch (reason) { failure = reason; transaction.abort() }
    }
    try { await completed } catch (reason) {
      if (conflict) throw new Error('原草稿的图片已变更或移除。标注仍保留，请取消后重新选择图片。')
      if (failure) throw failure
      throw reason
    }
    rememberLocalImageRevision(scope, revision)
  }).then(() => {
    if (latestImageDraftWriteByScope.get(scope) === writeId) {
      latestImageDraftWriteByScope.delete(scope)
      publishImageDraft(scope, images)
    }
    return images
  }, (reason: unknown) => {
    if (latestImageDraftWriteByScope.get(scope) === writeId) latestImageDraftWriteByScope.delete(scope)
    throw reason
  })
  imageDraftWriteQueue = write.then(() => undefined, () => undefined)
  return write
}

/** Compare-and-set for a complete draft transition; guards concurrent tabs without trimming. */
export function compareAndSetComposerImageDraft(scope: string, expected: ComposerImageDraftSnapshot, images: CodexImageAttachment[], stillCurrent: () => boolean = () => true) {
  if (validImages(images).length !== images.length) return Promise.reject(new Error('图片草稿无效，原内容保留。'))
  const write = imageDraftWriteQueue.then(async () => {
    const database = await openDatabase()
    const transaction = database.transaction(storeName, 'readwrite')
    const completed = transactionComplete(transaction)
    const store = transaction.objectStore(storeName)
    const request = store.get(scope) as IDBRequest<ComposerImageDraftRecord | undefined>
    const revision = newDraftRevision()
    let conflict = false
    let failure: unknown
    request.onsuccess = () => {
      if (!stillCurrent() || (request.result?.revision ?? null) !== expected.revision || !sameComposerImages(validImages(request.result?.images), expected.images)) {
        conflict = true; transaction.abort(); return
      }
      try { store.put({ scope, images, revision } satisfies ComposerImageDraftRecord) }
      catch (reason) { failure = reason; transaction.abort() }
    }
    try { await completed } catch (reason) {
      if (conflict) throw new Error('当前稿已变化，请重试。')
      throw failure ?? reason
    }
    rememberLocalImageRevision(scope, revision)
    return { images, revision }
  })
  imageDraftWriteQueue = write.then(() => undefined, () => undefined)
  // The caller applies the matching text/documents before publishing to its UI.
  return write
}

/** Append to the captured scope in one transaction, preserving every newer attachment. */
export function appendComposerImageDraft(scope: string, image: CodexImageAttachment) {
  if (!scope || validImages([image]).length !== 1) return Promise.reject(new Error('标注图片或目标草稿无效，原草稿未修改。'))
  const writeId = ++nextImageDraftWrite
  latestImageDraftWriteByScope.set(scope, writeId)
  const write = imageDraftWriteQueue.then(async () => {
    const database = await openDatabase()
    const transaction = database.transaction(storeName, 'readwrite')
    const completed = transactionComplete(transaction)
    const store = transaction.objectStore(storeName)
    const request = store.get(scope) as IDBRequest<ComposerImageDraftRecord | undefined>
    const revision = newDraftRevision()
    let images: CodexImageAttachment[] = []
    let failure: unknown
    request.onsuccess = () => {
      try {
        const existing = validImages(request.result?.images)
        if (existing.length >= maxImagesPerTurn) throw new Error('原草稿的图片数量已达上限，请先移除部分图片再保存标注。')
        images = [...existing, image]
        const bytes = images.reduce((sum, item) => sum + Math.floor(item.data.length * 3 / 4) - (item.data.endsWith('==') ? 2 : item.data.endsWith('=') ? 1 : 0), 0)
        if (bytes > 24 * 1024 * 1024) throw new Error('原草稿的图片总大小将超过 24 MB，请先移除部分图片再保存标注。')
        store.put({ scope, images, revision } satisfies ComposerImageDraftRecord)
      } catch (reason) { failure = reason; transaction.abort() }
    }
    try { await completed } catch (reason) { throw failure ?? reason }
    rememberLocalImageRevision(scope, revision)
    return images
  }).then((images) => {
    if (latestImageDraftWriteByScope.get(scope) === writeId) {
      latestImageDraftWriteByScope.delete(scope)
      publishImageDraft(scope, images)
    }
    return images
  }, (reason: unknown) => {
    if (latestImageDraftWriteByScope.get(scope) === writeId) latestImageDraftWriteByScope.delete(scope)
    throw reason
  })
  imageDraftWriteQueue = write.then(() => undefined, () => undefined)
  return write
}

export function moveComposerImageDraft(sourceScope: string, targetScope: string) {
  if (sourceScope === targetScope) return readComposerImageDraft(sourceScope)
  const move = (async () => {
    const images = await readRecord(sourceScope)
    const existingTargetImages = await readRecord(targetScope)
    const mergedImages = [...images, ...existingTargetImages]
      .filter((image, index, all) => all.findIndex((candidate) => candidate.name === image.name && candidate.data === image.data) === index)
      .slice(0, maxImagesPerTurn)
    await saveComposerImageDraft(targetScope, mergedImages)
    await saveComposerImageDraft(sourceScope, [])
    return mergedImages
  })()
  pendingImageDraftMoves.set(targetScope, move)
  void move.finally(() => {
    if (pendingImageDraftMoves.get(targetScope) === move) pendingImageDraftMoves.delete(targetScope)
  }).catch(() => undefined)
  return move
}
