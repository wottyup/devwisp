import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const root = new URL('../../../', import.meta.url)
const temp = await mkdtemp(join(tmpdir(), 'devwisp-h1-'))
after(() => rm(temp, { recursive: true, force: true }))
for (const path of ['src/features/connectivity/notifications', 'src/features/connectivity/onlineNotifications', 'src/lib/systemNotifications']) {
  const source = await readFile(new URL(path + '.ts', root), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
  const destination = join(temp, path + '.mjs')
  await mkdir(dirname(destination), { recursive: true })
  await writeFile(destination, outputText.replace(/from '(\.[^']+)'/g, "from '$1.mjs'"))
}
const { NotificationDelivery } = await import(pathToFileURL(join(temp, 'src/features/connectivity/notifications.mjs')))
const { createOnlineNotificationDelivery, onlineNotificationCapabilities } = await import(pathToFileURL(join(temp, 'src/features/connectivity/onlineNotifications.mjs')))
const event = (overrides = {}) => ({ id: 'event-a', dedupeKey: 'completion:turn-a', kind: 'reply.completed', occurredAt: 1000, title: 'Reply complete', summary: 'Prepared summary', source: { connectionId: 'machine-a', threadId: 'thread-a' }, ...overrides })
const options = { enabled: true }
const storage = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } }

test('only accepted results deduplicate, including across reloads', () => {
  const saved = storage(); let sent = 0
  const make = () => new NotificationDelivery({ storage: saved, send: () => { sent++; return { status: 'accepted', channel: 'browser' } } })
  assert.equal(make().deliver(event(), options).status, 'accepted')
  assert.deepEqual(make().deliver(event(), options).reason, 'duplicate')
  assert.equal(sent, 1)
})
test('identical IDs on different connections or threads remain isolated', () => {
  const delivery = new NotificationDelivery({ send: () => ({ status: 'accepted', channel: 'browser' }) })
  for (const source of [{ connectionId: 'a', threadId: '1' }, { connectionId: 'b', threadId: '1' }, { connectionId: 'b', threadId: '2' }]) assert.equal(delivery.deliver(event({ source }), options).status, 'accepted')
})
test('disabled, permission and foreground suppression do not consume the event', () => {
  let result = { status: 'suppressed', reason: 'foreground' }
  const delivery = new NotificationDelivery({ send: () => result })
  assert.equal(delivery.deliver(event(), { enabled: false }).reason, 'disabled')
  assert.equal(delivery.deliver(event(), options).reason, 'foreground')
  result = { status: 'suppressed', reason: 'permission' }
  assert.equal(delivery.deliver(event(), options).reason, 'permission')
  result = { status: 'accepted', channel: 'browser' }
  assert.equal(delivery.deliver(event(), options).status, 'accepted')
})
test('unknown delivery is never silently retried', () => {
  let sent = 0
  const delivery = new NotificationDelivery({ send: () => { sent++; throw Error('Bridge disconnected') } })
  assert.equal(delivery.deliver(event(), options).status, 'unknown')
  assert.equal(delivery.deliver(event(), options).reason, 'previous-attempt-unconfirmed')
  assert.equal(sent, 1)
  delivery.deliver(event(), { ...options, retryUnknown: true }); assert.equal(sent, 2)
})
test('authoritative handled events suppress redelivery and close local notifications', async () => {
  const saved = storage(), closed = []
  const delivery = new NotificationDelivery({ storage: saved, send: () => ({ status: 'accepted', channel: 'browser' }), close: key => closed.push(key) })
  delivery.deliver(event(), options)
  await delivery.markHandled(event())
  assert.equal(delivery.deliver(event(), options).reason, 'handled')
  assert.equal(new NotificationDelivery({ storage: saved, send: () => assert.fail('Already handled') }).deliver(event(), options).reason, 'handled')
  assert.equal(closed.length, 1)
  assert.equal(delivery.deliver(event({ dedupeKey: 'remote-resolved', handled: true }), options).reason, 'handled')
})
test('receipts store no title, summary, authentication or conversation content', () => {
  const saved = storage()
  const delivery = new NotificationDelivery({ storage: saved, send: () => ({ status: 'accepted', channel: 'browser' }) })
  delivery.deliver(event({ title: 'PRIVATE_TITLE', summary: 'PRIVATE_BODY' }), options)
  assert.doesNotMatch(saved.getItem('devwisp.notification-receipts.v1'), /PRIVATE|title|summary|token/)
})
test('storage failures preserve in-page deduplication and default to title-only', () => {
  const delivery = new NotificationDelivery({ storage: { getItem() { throw Error() }, setItem() { throw Error() } }, send: (_event, content) => { assert.equal(content, 'title-only'); return { status: 'accepted', channel: 'browser' } } })
  assert.equal(delivery.deliver(event(), options).status, 'accepted')
  assert.equal(delivery.deliver(event(), options).reason, 'duplicate')
})
test('receipts expire; concurrent callers use the provided same-origin lock', async () => {
  let now = 1000, tail = Promise.resolve(), sent = 0
  const saved = storage()
  const lock = work => { const next = tail.then(work); tail = next.catch(() => {}); return next }
  const make = () => new NotificationDelivery({ storage: saved, lock, now: () => now, send: () => { sent++; return { status: 'accepted', channel: 'browser' } } })
  const a = make(), b = make()
  const results = await Promise.all([a.notify(event(), options), b.notify(event(), options)])
  assert.equal(results.filter(item => item.status === 'accepted').length, 1)
  now += 8 * 24 * 60 * 60 * 1000
  assert.equal(a.deliver(event(), options).status, 'accepted'); assert.equal(sent, 2)
})
test('browser online adapter preserves summary opt-in, click source and foreground behavior', () => {
  const made = [], opened = []
  class Notification { static permission = 'granted'; constructor(title, options) { Object.assign(this, { title, options }); made.push(this) } close() { this.onclose?.() } }
  const original = { window: globalThis.window, document: globalThis.document, Notification: globalThis.Notification }
  globalThis.window = { isSecureContext: true, Notification, localStorage: storage(), focus() {} }
  globalThis.document = { visibilityState: 'visible' }; globalThis.Notification = Notification
  try {
    const delivery = createOnlineNotificationDelivery(source => opened.push(source))
    assert.equal(delivery.deliver(event(), options).reason, 'foreground')
    document.visibilityState = 'hidden'
    assert.equal(delivery.deliver(event(), options).status, 'accepted')
    assert.equal(made[0].options.body, '')
    made[0].onclick(); assert.deepEqual(opened[0], event().source)
    delivery.deliver(event({ dedupeKey: 'summary' }), { ...options, content: 'summary' })
    assert.equal(made[1].options.body, 'Prepared summary')
    assert.equal(onlineNotificationCapabilities().find(item => item.channel === 'push').support, 'unsupported')
  } finally { Object.assign(globalThis, original) }
})
test('Android permission, foreground and rejection stay distinct from acceptance', () => {
  const original = globalThis.window
  let foreground = true, allowed = false, accepted = false
  globalThis.window = { localStorage: storage(), DevWispAndroid: { isAppInBackground: () => !foreground, hasNotificationPermission: () => allowed, showSystemNotification: () => accepted } }
  try {
    const delivery = createOnlineNotificationDelivery(() => {})
    assert.equal(delivery.deliver(event(), options).reason, 'foreground')
    foreground = false; assert.equal(delivery.deliver(event(), options).reason, 'permission')
    allowed = true; assert.equal(delivery.deliver(event(), options).status, 'failed')
    accepted = true; assert.equal(delivery.deliver(event(), options).status, 'accepted')
  } finally { globalThis.window = original }
})
