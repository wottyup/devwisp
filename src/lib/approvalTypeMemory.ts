import type { ApprovalRequest } from '../hooks/useDevWisp'
import type { ClaudePermissionRequest } from './devwispClient'

export interface ApprovalType { id: string; label: string }
export interface ApprovalTypeGrant extends ApprovalType { createdAt: string }
export const approvalTypeStorageKey = 'devwisp-approval-types-v1'
const changeEvent = 'devwisp:approval-types-changed'
const claimPrefix = 'devwisp-approval-attempt:'
const attempted = new Set<string>()
let claimsDatabase: Promise<IDBDatabase> | undefined

export function codexApprovalType(request: Pick<ApprovalRequest, 'method'>): ApprovalType | null {
  if (['item/commandExecution/requestApproval', 'execCommandApproval'].includes(request.method)) {
    return { id: 'codex:command', label: 'Codex · 命令执行' }
  }
  if (['item/fileChange/requestApproval', 'applyPatchApproval'].includes(request.method)) {
    return { id: 'codex:file-change', label: 'Codex · 文件修改' }
  }
  return null
}

export function permissionApprovalType(request: Pick<ClaudePermissionRequest, 'threadId' | 'toolName'>): ApprovalType | null {
  const engine = request.threadId.startsWith('deepseek:') ? 'deepseek-harness'
    : request.threadId.startsWith('claude:') ? 'claude-code'
      : request.threadId.startsWith('antigravity:') ? 'antigravity' : null
  const tool = request.toolName
  if (!engine || !tool || tool.length > 128 || tool.trim() !== tool || /[\u0000-\u001f\u007f]/.test(tool)) return null
  const action = tool.split('/').at(-1)?.replace(/[_-]/g, '').toLowerCase()
  if (action && ['askuserquestion', 'requestuserinput', 'exitplanmode'].includes(action)) return null
  return { id: `${engine}:tool:${tool}`, label: `${engine === 'claude-code' ? 'Claude' : engine === 'antigravity' ? 'Antigravity' : 'DeepSeek'} · ${tool}` }
}

function knownType(id: string): ApprovalType | null {
  if (id === 'codex:command') return codexApprovalType({ method: 'execCommandApproval' })
  if (id === 'codex:file-change') return codexApprovalType({ method: 'applyPatchApproval' })
  for (const [engine, prefix] of [['claude-code', 'claude:'], ['deepseek-harness', 'deepseek:'], ['antigravity', 'antigravity:']]) {
    if (id.startsWith(`${engine}:tool:`)) return permissionApprovalType({ threadId: prefix, toolName: id.slice(engine.length + 6) })
  }
  return null
}

export function parseApprovalTypeGrants(raw: string | null): ApprovalTypeGrant[] {
  try {
    const items: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(items)) return []
    const grants = new Map<string, ApprovalTypeGrant>()
    for (const item of items) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.createdAt !== 'string') continue
      const type = knownType(item.id)
      if (type) grants.set(type.id, { ...type, createdAt: item.createdAt })
    }
    return [...grants.values()]
  } catch { return [] }
}

export function approvalTypeSnapshot(): string | null {
  try { return window.localStorage.getItem(approvalTypeStorageKey) } catch { return null }
}

export function subscribeApprovalTypes(notify: () => void): () => void {
  const storage = (event: StorageEvent) => {
    if (event.key === approvalTypeStorageKey || event.key === null) notify()
  }
  window.addEventListener('storage', storage)
  window.addEventListener(changeEvent, notify)
  return () => { window.removeEventListener('storage', storage); window.removeEventListener(changeEvent, notify) }
}

function save(grants: ApprovalTypeGrant[]) {
  window.localStorage.setItem(approvalTypeStorageKey, JSON.stringify(grants))
  window.dispatchEvent(new Event(changeEvent))
}

export function rememberApprovalType(type: ApprovalType): void {
  const known = knownType(type.id)
  if (!known) throw new Error('这项请求不支持始终允许')
  const grants = parseApprovalTypeGrants(approvalTypeSnapshot())
  if (!grants.some((grant) => grant.id === known.id)) save([...grants, { ...known, createdAt: new Date().toISOString() }])
}

export function revokeApprovalType(id: string): void {
  save(parseApprovalTypeGrants(approvalTypeSnapshot()).filter((grant) => grant.id !== id))
}

export function codexApprovalAttemptKey(request: ApprovalRequest): string {
  return JSON.stringify(['codex', typeof request.requestId, request.requestId])
}

export function permissionApprovalAttemptKey(request: ClaudePermissionRequest): string {
  return JSON.stringify(['permission', request.threadId, request.permissionId])
}

export function automaticApprovalKeys(approvals: readonly ApprovalRequest[], permissions: readonly ClaudePermissionRequest[], grants: readonly ApprovalTypeGrant[]): Set<string> {
  const allowed = new Set(grants.map((grant) => grant.id))
  const keys = new Set<string>()
  for (const request of approvals) {
    const type = codexApprovalType(request)
    if (type && allowed.has(type.id)) keys.add(codexApprovalAttemptKey(request))
  }
  for (const request of permissions) {
    const type = permissionApprovalType(request)
    if (type && allowed.has(type.id)) keys.add(permissionApprovalAttemptKey(request))
  }
  return keys
}

export function markApprovalAttempt(key: string): void {
  attempted.add(key)
  // Share a short acknowledgement window with other tabs before publishing a
  // new grant. Failed/manual attempts remain available for an explicit retry.
  try { window.localStorage.setItem(claimPrefix + key, String(Date.now() + 8000)) } catch { /* A one-time decision does not require storage. */ }
}

export function claimAutomaticApproval(key: string): boolean {
  if (attempted.has(key)) return false
  attempted.add(key)
  try {
    if (Number(window.localStorage.getItem(claimPrefix + key)) > Date.now()) return false
    window.localStorage.setItem(claimPrefix + key, String(Date.now() + 8000))
    return true
  } catch { return false }
}

function openClaimsDatabase(): Promise<IDBDatabase> {
  if (!claimsDatabase) claimsDatabase = new Promise((resolve, reject) => {
    const opening = window.indexedDB.open('devwisp-approval-claims', 1)
    opening.onupgradeneeded = () => {
      const store = opening.result.createObjectStore('claims', { keyPath: 'key' })
      store.createIndex('expiresAt', 'expiresAt')
    }
    opening.onsuccess = () => {
      const database = opening.result
      database.onversionchange = () => { database.close(); claimsDatabase = undefined }
      resolve(database)
    }
    opening.onerror = () => reject(opening.error)
    opening.onblocked = () => reject(new Error('Approval claim storage is unavailable'))
  })
  return claimsDatabase
}

export async function claimAutomaticApprovalWithoutLocks(key: string): Promise<boolean> {
  if (attempted.has(key)) return false
  attempted.add(key)
  try {
    if (Number(window.localStorage.getItem(claimPrefix + key)) > Date.now()) return false
    const database = await openClaimsDatabase()
    // Read/write transactions over the same store serialize across tabs,
    // including HTTP LAN pages where the Web Locks API is unavailable.
    const reserved = await new Promise<boolean>((resolve, reject) => {
      const transaction = database.transaction('claims', 'readwrite')
      const store = transaction.objectStore('claims')
      let granted = false
      const old = store.index('expiresAt').openCursor(IDBKeyRange.upperBound(Date.now()))
      old.onsuccess = () => { const cursor = old.result; if (cursor) { cursor.delete(); cursor.continue() } }
      const existing = store.get(key)
      existing.onsuccess = () => {
        if (existing.result?.expiresAt > Date.now()) return
        store.put({ key, expiresAt: Date.now() + 8000 })
        granted = true
      }
      transaction.oncomplete = () => resolve(granted)
      transaction.onabort = () => reject(transaction.error)
      transaction.onerror = () => reject(transaction.error)
    })
    // A manual click in another tab takes precedence while the transaction
    // commits. Only the winner publishes a shared acknowledgement window.
    if (!reserved || Number(window.localStorage.getItem(claimPrefix + key)) > Date.now()) return false
    markApprovalAttempt(key)
    return true
  } catch { return false }
}

export function pruneApprovalAttempts(live: Set<string>): void {
  for (const key of attempted) if (!live.has(key)) {
    attempted.delete(key)
    // Claims expire on their own; removing another tab's claim here could
    // race its still-pending subscription snapshot.
  }
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(claimPrefix) && Number(window.localStorage.getItem(key)) <= Date.now()) window.localStorage.removeItem(key)
    }
  } catch { /* Storage may be disabled. */ }
}
