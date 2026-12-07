import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

// Exercise native IndexedDB, including an upgrade from existing v2 caches.
const { chromium } = await import(process.env.DEVWISP_PLAYWRIGHT_MODULE || 'playwright')
const source = await readFile(new URL('../../src/lib/threadHistoryStorage.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
let browser
try {
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.DEVWISP_CHROMIUM ? { executablePath: process.env.DEVWISP_CHROMIUM } : {}) })
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.route('http://history-storage.localhost/**', route => route.fulfill({ body: '<!doctype html><title>History cache regression</title>', contentType: 'text/html' }))
  await page.goto('http://history-storage.localhost/')
  const result = await page.evaluate(async moduleUrl => {
    const checks = []
    const verify = (condition, label) => { if (!condition) throw new Error(label); checks.push(label) }
    const mib = 1024 * 1024
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('devwisp-thread-history', 2)
      request.onupgradeneeded = () => {
        for (const name of ['threads', 'transport']) request.result.createObjectStore(name, { keyPath: 'threadId' })
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction('threads', 'readwrite')
        for (let index = 1; index <= 5; index++) tx.objectStore('threads').put({ threadId: `old-${index}`,
          lastAccessedAt: index, sizeBytes: 10 * mib, snapshot: { body: `History ${index}:` + 'x'.repeat(256 * 1024) } })
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onerror = () => reject(tx.error)
      }
    })
    let fullReads = 0
    const originalGetAll = IDBObjectStore.prototype.getAll
    IDBObjectStore.prototype.getAll = function () { fullReads++; throw new Error('Eviction must not clone stored histories') }
    const cache = await import(moduleUrl)
    const records = async storeName => new Promise((resolve, reject) => {
      const request = indexedDB.open('devwisp-thread-history')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction(storeName), get = tx.objectStore(storeName).openCursor(), found = []
        get.onsuccess = () => { const cursor = get.result; if (cursor) { found.push(cursor.value); cursor.continue() } }
        tx.oncomplete = () => { db.close(); resolve(found) }
        tx.onerror = () => reject(tx.error)
      }
    })
    try {
      const restored = await cache.readThreadHistoryCache('old-1')
      verify(restored?.body === 'History 1:' + 'x'.repeat(256 * 1024), 'v2 upgrade preserves complete history')
      verify(await cache.writeThreadHistoryCache('new', { body: 'new history' }, 10 * mib), 'metadata-only cache writes succeed')
      const first = await records('threads')
      verify(first.length === 5 && first.some(record => record.threadId === 'old-1') && !first.some(record => record.threadId === 'old-2'), 'recent reads affect LRU eviction')
      verify(await cache.writeThreadHistoryCache('large', { body: 'large history' }, cache.threadHistoryCacheMaxBytes), 'a history at the byte limit is accepted')
      verify((await records('threads')).length === 1, 'byte budget evicts older histories')
      verify(!await cache.writeThreadHistoryCache('too-large', {}, cache.threadHistoryCacheMaxBytes + 1), 'oversized histories are skipped')
      verify((await cache.readThreadHistoryCache('large'))?.body === 'large history', 'oversized writes do not corrupt existing history')
      await cache.deleteThreadHistoryCache('large')
      await Promise.all(Array.from({ length: 8 }, (_, index) => cache.writeThreadHistoryCache(`parallel-${index}`, { text: `entry ${index}` }, 10 * mib)))
      const concurrent = await records('threads')
      verify(concurrent.length === 5 && concurrent.reduce((sum, record) => sum + record.sizeBytes, 0) <= cache.threadHistoryCacheMaxBytes, 'concurrent writes obey entry and byte limits')
      const bytes = new Uint8Array([1, 3, 5, 7])
      verify(await cache.writeThreadHistoryCache('transport', bytes, bytes.byteLength, 'transport'), 'compressed transport uses the same metadata-only path')
      verify((await cache.readThreadHistoryCache('transport', 'transport'))?.join(',') === '1,3,5,7', 'transport bytes survive cache round trips')
      const originalPut = IDBObjectStore.prototype.put
      try {
        IDBObjectStore.prototype.put = function () { throw new DOMException('Quota exceeded', 'QuotaExceededError') }
        verify(!await cache.writeThreadHistoryCache('failed', {}, 1), 'storage failures remain non-fatal cache misses')
      } finally { IDBObjectStore.prototype.put = originalPut }
      verify(!(await records('threads')).some(record => record.threadId === 'failed'), 'failed transactions leave no partial record')
      verify(fullReads === 0, 'normal reads and writes never enumerate full cache payloads')
    } finally { IDBObjectStore.prototype.getAll = originalGetAll }
    return checks
  }, moduleUrl)
  assert.equal(result.length, 13)
  console.log(JSON.stringify({ browser: browser.version(), checks: result }))
  await context.close()
} finally { await browser?.close() }
