import { reviewScope, type ChangeSnapshot, type ReviewComment, type ReviewDraftCommand, type ReviewTarget } from './model'

interface Entry { key: string; scope: string; kind: 'snapshot' | 'comment' | 'read' | 'delivery' | 'applied'; value: unknown }

/** Private module DB. Read/compare/write occur inside one IndexedDB transaction. */
export class ReviewStore {
  private database: Promise<IDBDatabase>
  constructor(name = 'devwisp.review.v1') {
    this.database = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1)
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('entries', { keyPath: 'key' })
        store.createIndex('scope', 'scope')
      }
      request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result) }
      request.onerror = () => reject(request.error)
      request.onblocked = () => reject(new Error('批注存储升级被另一页面阻塞，请关闭旧页面。'))
    })
  }
  async close() { (await this.database).close() }
  private async update(entry: Entry, transform: (current: unknown) => unknown) {
    const database = await this.database
    return new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('entries', 'readwrite')
      const store = transaction.objectStore('entries')
      let failure: unknown
      const request = store.get(entry.key)
      request.onsuccess = () => {
        try {
          const value = transform(request.result?.value)
          if (value === undefined) store.delete(entry.key)
          else store.put({ ...entry, value })
        } catch (error) { failure = error; transaction.abort() }
      }
      transaction.oncomplete = () => resolve()
      transaction.onabort = transaction.onerror = () => reject(failure ?? transaction.error ?? new Error('批注保存失败，内容未清空。'))
    })
  }
  async entries(target: ReviewTarget) {
    const database = await this.database
    return new Promise<Entry[]>((resolve, reject) => {
      const transaction = database.transaction('entries', 'readonly')
      const request = transaction.objectStore('entries').index('scope').getAll(reviewScope(target))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = transaction.onerror = () => reject(transaction.error)
    })
  }
  async load(target: ReviewTarget) {
    const entries = await this.entries(target)
    const snapshots = entries.filter(e => e.kind === 'snapshot').map(e => e.value as ChangeSnapshot)
    const ordered = snapshots.every(snapshot => snapshot.source.sequence != null)
    snapshots.sort((a, b) => (ordered ? a.source.sequence! - b.source.sequence! : a.capturedAt.localeCompare(b.capturedAt)) || a.id.localeCompare(b.id))
    return {
      snapshots,
      comments: entries.filter(e => e.kind === 'comment').map(e => e.value as ReviewComment).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id)),
      read: new Set(entries.filter(e => e.kind === 'read' && e.value === true).map(e => e.key.split(':').slice(-2).join(':'))),
      applied: new Map(entries.filter(e => e.kind === 'applied').map(e => [(e.value as { id: string; revision: number }).id, (e.value as { revision: number }).revision])),
      deliveries: entries.filter(e => e.kind === 'delivery').map(e => e.value as ReviewDraftCommand),
    }
  }
  async capture(snapshot: ChangeSnapshot) {
    const entry: Entry = { key: `snapshot:${reviewScope(snapshot.target)}:${snapshot.id}`, scope: reviewScope(snapshot.target), kind: 'snapshot', value: snapshot }
    await this.update(entry, current => {
      if (current && JSON.stringify({ ...current as ChangeSnapshot, capturedAt: '' }) !== JSON.stringify({ ...snapshot, capturedAt: '' })) throw new Error('已有快照不可覆盖。')
      return current ?? snapshot
    })
  }
  async saveComment(comment: ReviewComment) {
    const entry: Entry = { key: `comment:${reviewScope(comment.target)}:${comment.id}`, scope: reviewScope(comment.target), kind: 'comment', value: comment }
    const next = { ...comment, revision: comment.revision + 1, updatedAt: new Date().toISOString() }
    await this.update(entry, current => {
      const existing = current as ReviewComment | undefined
      if ((existing?.revision ?? 0) !== comment.revision) throw new Error('此批注已在另一页面修改，请重新读取；当前编辑内容已保留。')
      return next
    })
    return next
  }
  async deleteComment(comment: ReviewComment) {
    await this.update({ key: `comment:${reviewScope(comment.target)}:${comment.id}`, scope: reviewScope(comment.target), kind: 'comment', value: null }, current => {
      if ((current as ReviewComment | undefined)?.revision !== comment.revision) throw new Error('此批注已改变，请重新读取后删除。')
      return undefined
    })
  }
  async setRead(snapshot: ChangeSnapshot, fileId: string, read: boolean) {
    await this.update({ key: `read:${reviewScope(snapshot.target)}:${snapshot.id}:${fileId}`, scope: reviewScope(snapshot.target), kind: 'read', value: read }, () => read)
  }
  async saveDelivery(command: ReviewDraftCommand) {
    await this.update({ key: `delivery:${reviewScope(command.target)}:${command.requestId}`, scope: reviewScope(command.target), kind: 'delivery', value: command }, current => {
      if (current && JSON.stringify(current) !== JSON.stringify(command)) throw new Error('待确认批注请求不能被替换。')
      return command
    })
  }
  async acknowledgeDelivery(command: ReviewDraftCommand) {
    const database = await this.database
    const scope = reviewScope(command.target)
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('entries', 'readwrite')
      const store = transaction.objectStore('entries')
      for (const id of command.commentIds) store.put({ key: `applied:${scope}:${id}`, scope, kind: 'applied', value: { id, revision: command.commentRevisions[id] } })
      store.delete(`delivery:${scope}:${command.requestId}`)
      transaction.oncomplete = () => resolve()
      transaction.onabort = transaction.onerror = () => reject(transaction.error)
    })
    // Keep annotations as review history; adding an attachment never deletes work.
  }
}
