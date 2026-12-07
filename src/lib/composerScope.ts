let namespace = ''
export let newThreadComposerDraftScope = 'new'
export const scopedComposerDraft = (scope: string) => namespace ? `paired:${namespace}:${scope}` : scope
export function configureComposerDraftNamespace(owner: string) { namespace = owner; newThreadComposerDraftScope = scopedComposerDraft('new') }
/** One-time copy assigns pre-existing origin-local drafts to the first paired identity; originals stay recoverable. */
export async function migrateLegacyComposerDrafts(owner: string) {
  const key = 'devwisp.draft-migration-owner'
  const assigned = localStorage.getItem(key)
  if (assigned) return
  const prefix = `paired:${owner}:`
  const legacy = localStorage.getItem('devwisp.composer-draft')
  const legacyDestination = 'devwisp.composer-draft.' + encodeURIComponent(prefix + 'new')
  if (legacy && localStorage.getItem(legacyDestination) === null) localStorage.setItem(legacyDestination, legacy)
  for (const storageKey of Object.keys(localStorage)) {
    const match = /^(devwisp\.composer-(?:table-)?draft\.)(.+)$/.exec(storageKey)
    if (!match) continue
    const scope = decodeURIComponent(match[2])
    if (scope !== 'new' && !scope.startsWith('thread:')) continue
    const destination = match[1] + encodeURIComponent(prefix + scope)
    if (localStorage.getItem(destination) === null) localStorage.setItem(destination, localStorage.getItem(storageKey)!)
  }
  if (typeof indexedDB !== 'undefined') await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('devwisp-composer-drafts', 1)
    open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains('image-drafts')) open.result.createObjectStore('image-drafts', { keyPath: 'scope' }) }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result, transaction = db.transaction('image-drafts', 'readwrite'), store = transaction.objectStore('image-drafts')
      const cursor = store.openCursor()
      cursor.onsuccess = () => {
        const row = cursor.result
        if (!row) return
        const value = row.value
        if (value.scope === 'new' || value.scope?.startsWith('thread:')) {
          const scope = prefix + value.scope
          const read = store.get(scope)
          read.onsuccess = () => { if (!read.result) store.put({ ...value, scope }) }
        }
        row.continue()
      }
      transaction.oncomplete = () => { db.close(); resolve() }
      transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  })
  localStorage.setItem(key, owner)
}

export const isNewComposerDraft = (scope: string) => scope === newThreadComposerDraftScope || scope.startsWith(scopedComposerDraft("new:"))
