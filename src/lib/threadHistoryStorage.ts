const databaseName = 'devwisp-thread-history'
const legacyDatabaseName = 'codex-remote-thread-history'
const databaseVersion = 3
const cacheMetadataIndex = 'cacheMetadata'
type CacheStore = 'threads' | 'transport'

export const threadHistoryCacheMaxEntries = 5
export const threadHistoryCacheMaxBytes = 50 * 1024 * 1024

export function serializedCacheSizeBytes(value: unknown) {
  try {
    const serialized = JSON.stringify(value)
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(serialized).byteLength
    return serialized.length * 2
  } catch {
    return 0
  }
}

interface ThreadHistoryCacheMetadata {
  threadId: string
  lastAccessedAt: number
  sizeBytes: number
}

export interface ThreadHistoryCacheRecord<T> extends ThreadHistoryCacheMetadata {
  snapshot: T
}

let databasePromise: Promise<IDBDatabase | null> | null = null
const pendingWrites = new Map<string, Promise<boolean>>()

export function retainThreadHistoryCacheRecords<T extends ThreadHistoryCacheMetadata>(records: T[]) {
  const retained: T[] = []
  const evicted: T[] = []
  let totalBytes = 0

  for (const record of [...records].sort((left, right) => right.lastAccessedAt - left.lastAccessedAt)) {
    if (retained.length < threadHistoryCacheMaxEntries
      && record.sizeBytes > 0
      && record.sizeBytes <= threadHistoryCacheMaxBytes
      && totalBytes + record.sizeBytes <= threadHistoryCacheMaxBytes) {
      retained.push(record)
      totalBytes += record.sizeBytes
    } else {
      evicted.push(record)
    }
  }

  return { retained, evicted }
}

function openDatabase() {
  if (databasePromise) return databasePromise
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)

  databasePromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (database: IDBDatabase | null) => {
      if (settled) {
        database?.close()
        return
      }
      settled = true
      clearTimeout(timer)
      resolve(database)
    }
    // Browser storage can stop delivering events after a refresh or while
    // another tab holds an upgrade. This optional cache must not gate HTTP.
    timer = setTimeout(() => finish(null), 1500)
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(databaseName, databaseVersion)
    } catch {
      finish(null)
      return
    }

    request.onupgradeneeded = () => {
      if (settled) { request.transaction?.abort(); return }
      const database = request.result
      for (const name of ['threads', 'transport']) {
        const store = database.objectStoreNames.contains(name)
          ? request.transaction!.objectStore(name)
          : database.createObjectStore(name, { keyPath: 'threadId' })
        if (!store.indexNames.contains(cacheMetadataIndex)) {
          // Backfill the index in IndexedDB; eviction needs keys, never payloads.
          store.createIndex(cacheMetadataIndex, ['lastAccessedAt', 'sizeBytes'])
        }
      }
    }
    request.onsuccess = () => {
      const database = request.result
      if (settled) { database.close(); return }
      database.onversionchange = () => {
        database.close()
        databasePromise = null
      }
      void migrateLegacyDatabase(database).finally(() => finish(database))
    }
    request.onerror = () => finish(null)
    request.onblocked = () => finish(null)
  }).catch(() => {
    databasePromise = null
    return null
  })

  return databasePromise
}

function validRecord<T>(value: unknown): value is ThreadHistoryCacheRecord<T> {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return typeof record.threadId === 'string'
    && typeof record.lastAccessedAt === 'number'
    && Number.isFinite(record.lastAccessedAt)
    && typeof record.sizeBytes === 'number'
    && Number.isFinite(record.sizeBytes)
    && record.sizeBytes > 0
    && 'snapshot' in record
}

function openLegacyDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(legacyDatabaseName)
    } catch {
      resolve(null)
      return
    }
    request.onupgradeneeded = () => {
      if (request.result.objectStoreNames.length === 0) request.transaction?.abort()
    }
    request.onsuccess = () => {
      const database = request.result
      if (!database.objectStoreNames.contains('threads') && !database.objectStoreNames.contains('transport')) {
        database.close()
        resolve(null)
        return
      }
      resolve(database)
    }
    request.onerror = () => resolve(null)
    request.onblocked = () => resolve(null)
  })
}

function readAllRecords(database: IDBDatabase, storeName: CacheStore): Promise<ThreadHistoryCacheRecord<unknown>[]> {
  if (!database.objectStoreNames.contains(storeName)) return Promise.resolve([])
  return new Promise((resolve) => {
    try {
      const request = database.transaction(storeName, 'readonly').objectStore(storeName).getAll()
      request.onsuccess = () => resolve(Array.isArray(request.result)
        ? request.result.filter((record): record is ThreadHistoryCacheRecord<unknown> => validRecord(record))
        : [])
      request.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

async function migrateLegacyDatabase(database: IDBDatabase): Promise<void> {
  const legacy = await openLegacyDatabase()
  if (!legacy) return
  try {
    for (const storeName of ['threads', 'transport'] as const) {
      const [currentRecords, legacyRecords] = await Promise.all([
        readAllRecords(database, storeName),
        readAllRecords(legacy, storeName),
      ])
      if (legacyRecords.length === 0) continue
      const byThread = new Map<string, ThreadHistoryCacheRecord<unknown>>()
      for (const record of [...legacyRecords, ...currentRecords]) {
        const previous = byThread.get(record.threadId)
        if (!previous || record.lastAccessedAt > previous.lastAccessedAt) byThread.set(record.threadId, record)
      }
      const { retained } = retainThreadHistoryCacheRecords([...byThread.values()])
      await new Promise<void>((resolve) => {
        try {
          const transaction = database.transaction(storeName, 'readwrite')
          const store = transaction.objectStore(storeName)
          const retainedIds = new Set(retained.map((record) => record.threadId))
          for (const record of currentRecords) {
            if (!retainedIds.has(record.threadId)) store.delete(record.threadId)
          }
          for (const record of retained) store.put(record)
          transaction.oncomplete = () => resolve()
          transaction.onerror = () => resolve()
          transaction.onabort = () => resolve()
        } catch {
          resolve()
        }
      })
    }
  } finally {
    legacy.close()
  }
}

async function writeRecord<T>(threadId: string, snapshot: T, sizeBytes: number, objectStoreName: CacheStore) {
  if (!threadId || !Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > threadHistoryCacheMaxBytes) return false
  const database = await openDatabase()
  if (!database) return false

  return new Promise<boolean>((resolve) => {
    let stored = false
    let transaction: IDBTransaction
    try {
      transaction = database.transaction(objectStoreName, 'readwrite')
    } catch {
      resolve(false)
      return
    }
    const store = transaction.objectStore(objectStoreName)
    const existing: ThreadHistoryCacheMetadata[] = []
    const readMetadata = store.index(cacheMetadataIndex).openKeyCursor()
    readMetadata.onsuccess = () => {
      const cursor = readMetadata.result
      if (cursor) {
        const [lastAccessedAt, existingSize] = cursor.key as number[]
        if (typeof cursor.primaryKey === 'string' && typeof lastAccessedAt === 'number'
          && Number.isFinite(lastAccessedAt) && typeof existingSize === 'number'
          && Number.isFinite(existingSize) && existingSize > 0) {
          existing.push({ threadId: cursor.primaryKey, lastAccessedAt, sizeBytes: existingSize })
        }
        cursor.continue()
        return
      }
      const incoming: ThreadHistoryCacheRecord<T> = {
        threadId,
        lastAccessedAt: Date.now(),
        sizeBytes,
        snapshot,
      }
      const next = [
        { threadId, lastAccessedAt: incoming.lastAccessedAt, sizeBytes },
        ...existing.filter((record) => record.threadId !== threadId),
      ]
      const { retained, evicted } = retainThreadHistoryCacheRecords(next)
      stored = retained.some((record) => record.threadId === threadId)
      try {
        if (stored) store.put(incoming)
        else store.delete(threadId)
        for (const record of evicted) store.delete(record.threadId)
      } catch {
        stored = false
        transaction.abort()
      }
    }
    readMetadata.onerror = () => transaction.abort()
    transaction.oncomplete = () => resolve(stored)
    transaction.onerror = () => resolve(false)
    transaction.onabort = () => resolve(false)
  })
}

export function writeThreadHistoryCache<T>(threadId: string, snapshot: T, sizeBytes: number, store: CacheStore = 'threads') {
  const key = JSON.stringify([store, threadId])
  const previous = pendingWrites.get(key) ?? Promise.resolve(true)
  const next = previous
    .catch(() => false)
    .then(() => writeRecord(threadId, snapshot, sizeBytes, store))
    .catch(() => false)
  pendingWrites.set(key, next)
  void next.then(() => {
    if (pendingWrites.get(key) === next) pendingWrites.delete(key)
  })
  return next
}

export async function readThreadHistoryCache<T>(threadId: string, objectStoreName: CacheStore = 'threads'): Promise<T | null> {
  await pendingWrites.get(JSON.stringify([objectStoreName, threadId]))?.catch(() => false)
  const database = await openDatabase()
  if (!database) return null

  return new Promise<T | null>((resolve) => {
    let snapshot: T | null = null
    let transaction: IDBTransaction
    try {
      transaction = database.transaction(objectStoreName, 'readwrite')
    } catch {
      resolve(null)
      return
    }
    const store = transaction.objectStore(objectStoreName)
    const request = store.get(threadId)
    request.onsuccess = () => {
      if (!validRecord<T>(request.result)) return
      snapshot = request.result.snapshot
      try {
        store.put({ ...request.result, lastAccessedAt: Date.now() })
      } catch {
        // A cache read still succeeds if refreshing its LRU timestamp fails.
      }
    }
    request.onerror = () => transaction.abort()
    transaction.oncomplete = () => resolve(snapshot)
    transaction.onerror = () => resolve(null)
    transaction.onabort = () => resolve(null)
  })
}

export async function deleteThreadHistoryCache(threadId: string, objectStoreName: CacheStore = 'threads'): Promise<boolean> {
  await pendingWrites.get(JSON.stringify([objectStoreName, threadId]))?.catch(() => false)
  const database = await openDatabase()
  if (!database) return false

  return new Promise<boolean>((resolve) => {
    let transaction: IDBTransaction
    try {
      transaction = database.transaction(objectStoreName, 'readwrite')
      transaction.objectStore(objectStoreName).delete(threadId)
    } catch {
      resolve(false)
      return
    }
    transaction.oncomplete = () => resolve(true)
    transaction.onerror = () => resolve(false)
    transaction.onabort = () => resolve(false)
  })
}
