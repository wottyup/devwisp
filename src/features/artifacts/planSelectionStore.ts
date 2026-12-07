import type { CodexDocumentAttachment, CodexImageAttachment } from '../../lib/devwispClient'

export interface PlanAppend { requestId: string; images: CodexImageAttachment[]; documents: CodexDocumentAttachment[] }
export interface PlanSelectionRecord {
  id: string; sourceKey: string; paneKey: string; planId: string; title: string; comment: string
  createdAt: number; status: 'prepared' | 'applied'; command: PlanAppend
}
export type PlanSelectionSummary = Omit<PlanSelectionRecord, 'command'>
export interface PlanEditingDraft { planId: string; comment: string }
let database: Promise<IDBDatabase> | undefined
function openDatabase() {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('devwisp-plan-selections', 1)
    request.onupgradeneeded = () => {
      const records = request.result.createObjectStore('records', { keyPath: 'id' })
      records.createIndex('source-time', ['sourceKey', 'createdAt', 'id'])
      records.createIndex('source-pane-status', ['sourceKey', 'paneKey', 'status'])
      request.result.createObjectStore('commands')
      request.result.createObjectStore('drafts')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('方案选择保存失败，意见仍保留。'))
    request.onblocked = () => reject(new Error('请关闭旧页面后重试保存方案选择。'))
  }).catch(reason => { database = undefined; throw reason })
  return database
}
function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('方案选择保存失败，意见仍保留。'))
  })
}
export async function readPlanState(sourceKey: string, paneKey: string) {
  const db = await openDatabase(), tx = db.transaction(['records', 'drafts']), complete = done(tx)
  const draft = tx.objectStore('drafts').get([sourceKey, paneKey])
  const pending = tx.objectStore('records').index('source-pane-status').get([sourceKey, paneKey, 'prepared'])
  // Read only this source's latest records; never copy every stored screenshot to memory.
  const range = IDBKeyRange.bound([sourceKey, 0, ''], [sourceKey, Number.MAX_SAFE_INTEGER, '\uffff'])
  const cursor = tx.objectStore('records').index('source-time').openCursor(range, 'prev')
  const records: PlanSelectionSummary[] = []
  cursor.onsuccess = () => { if (cursor.result && records.length < 20) { records.push(cursor.result.value); cursor.result.continue() } }
  await complete
  return { draft: draft.result as PlanEditingDraft | undefined, pending: pending.result as PlanSelectionSummary | undefined, records }
}
export async function savePlanDraft(sourceKey: string, paneKey: string, value: PlanEditingDraft) {
  const db = await openDatabase(), tx = db.transaction('drafts', 'readwrite'), complete = done(tx)
  tx.objectStore('drafts').put(value, [sourceKey, paneKey]); await complete
}
export async function preparePlanSelection(record: PlanSelectionRecord) {
  const db = await openDatabase(), tx = db.transaction(['records', 'commands'], 'readwrite'), complete = done(tx)
  const { command, ...summary } = record
  try { tx.objectStore('records').add(summary); tx.objectStore('commands').add(command, record.id) }
  catch (reason) { tx.abort(); await complete.catch(() => undefined); throw reason }
  await complete; notify()
}
export async function readPlanCommand(id: string): Promise<PlanAppend> {
  const db = await openDatabase(), tx = db.transaction('commands'), complete = done(tx)
  const request = tx.objectStore('commands').get(id); await complete
  if (!request.result) throw new Error('原方案快照不可用，当前意见仍保留。')
  return request.result
}
export async function markPlanApplied(id: string) {
  const db = await openDatabase(), tx = db.transaction(['records', 'commands'], 'readwrite'), complete = done(tx)
  const request = tx.objectStore('records').get(id)
  let failure: unknown
  request.onsuccess = () => {
    try {
      if (!request.result) tx.abort()
      else { tx.objectStore('records').put({ ...request.result, status: 'applied' }); tx.objectStore('commands').delete(id) }
    } catch (reason) { failure = reason; tx.abort() }
  }
  try { await complete } catch (reason) { throw failure ?? reason }
  notify()
}
function notify() {
  window.dispatchEvent(new Event('devwisp:plan-selections'))
  try { const channel = new BroadcastChannel('devwisp-plan-selections'); channel.postMessage('changed'); channel.close() } catch { /* Local subscribers remain available. */ }
}
export function subscribePlanSelections(listener: () => void) {
  window.addEventListener('devwisp:plan-selections', listener)
  let channel: BroadcastChannel | undefined
  try { channel = new BroadcastChannel('devwisp-plan-selections'); channel.onmessage = listener } catch { /* Optional cross-tab updates. */ }
  return () => { window.removeEventListener('devwisp:plan-selections', listener); channel?.close() }
}
