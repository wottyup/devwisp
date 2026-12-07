import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NavigationSearch } from './navigation.ts'
import { MessageSearchClient, MessageSearchError, messageNavigator, messageSearchProvider } from './messageSearch.ts'

const context = { connectionId: 'connection-a', machineId: 'machine-a', cwd: '/project' }
const hit = { source: { machineId: 'machine-a', sourceId: 'codex', threadId: 'thread', branchId: null, kind: 'native' },
  messageId: 'real-message', turnId: 'real-turn', revision: 'content-rev', sourceRevision: 'source-rev', variant: 'original', role: 'assistant', cwd: '/project', title: 'Conversation', snippet: 'original needle', stale: false }
const page = { hits: [hit], nextCursor: 'next', indexRevision: 1, coverage: { machineId: 'machine-a', state: 'complete', catalogComplete: true, totalSources: 1, readySources: 1 } }
const response = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const client = (fetch) => new MessageSearchClient({ headers: () => ({ Authorization: 'Bearer test-only' }), fetch })

test('message requests preserve auth, query, project, cursor and cancellation without fetching history', async () => {
  let request
  const controller = new AbortController()
  const api = client(async (url, options) => { request = { url: new URL(url, 'http://fixture'), options }; return response(page) })
  await api.search('中文 phrase', { ...context, messageProject: 'all' }, controller.signal, 'next')
  assert.equal(request.url.pathname, '/api/v1/navigation/messages/search')
  assert.equal(request.url.searchParams.get('project'), 'all')
  assert.equal(request.url.searchParams.get('q'), '中文 phrase')
  assert.equal(request.url.searchParams.get('cursor'), 'next')
  assert.equal(request.options.signal, controller.signal)
  assert.equal(request.options.headers.Authorization, 'Bearer test-only')
})

test('wrong-machine and malformed responses are rejected, HTTP authorization failures stay failures', async () => {
  for (const value of [{ ...page, coverage: { ...page.coverage, machineId: 'machine-b' } }, { ...page, hits: [{ ...hit, source: { ...hit.source, machineId: 'machine-b' } }] }]) {
    await assert.rejects(client(async () => response(value)).search('needle', context, new AbortController().signal), (error) => error.status === 409)
  }
  await assert.rejects(client(async () => response({ detail: 'Unauthorized' }, 401)).search('needle', context, new AbortController().signal), (error) => error.status === 401)
  await assert.rejects(client(async () => response({ ...page, hits: [{ ...hit, snippet: undefined }] })).search('needle', context, new AbortController().signal), (error) => error.status === 502)
})

test('original and translation hits keep the same message source, archives remain explicitly read-only', async () => {
  const api = client(async () => response({ ...page, hits: [hit, { ...hit, variant: 'translation', snippet: 'translated needle' }, { ...hit, source: { ...hit.source, sourceId: 'archive:one', kind: 'archive' } }] }))
  const result = await messageSearchProvider(api).search('needle', context, new AbortController().signal)
  assert.equal(result.items[0].target.messageId, result.items[1].target.messageId)
  assert.equal(result.items[1].target.variant, 'translation')
  assert.equal(result.items[2].target.sourceKind, 'archive')
  assert.equal(new Set(result.items.map((item) => item.id)).size, 3)
  assert.equal(result.nextCursor, 'next')
  assert.equal((await messageSearchProvider(api).search('needle', { connectionId: null, cwd: '/project' }, new AbortController().signal)).incomplete, true)
})

test('paged results append once, duplicate clicks do not issue duplicate page requests', async () => {
  const search = new NavigationSearch(), calls = []
  let last, finish
  const provider = { id: 'messages', categories: ['message'], async search(_query, _context, _signal, cursor) {
    calls.push(cursor)
    const target = { kind: 'message', connectionId: 'connection-a', machineId: 'machine-a', cwd: '/project' }
    if (cursor) await new Promise((resolve) => { finish = resolve })
    return { items: [{ id: cursor ? 'two' : 'one', category: 'message', label: 'needle', target }], nextCursor: cursor ? null : 'next' }
  } }
  await search.search('needle', context, [], [provider], (value) => last = value)
  const pending = search.loadMore('messages')
  await search.loadMore('messages')
  assert.deepEqual(calls, [undefined, 'next'])
  finish(); await pending
  assert.deepEqual(last.items.map((item) => item.id), ['messages:one', 'messages:two'])
  assert.equal(last.pages.length, 0)
})

test('index changes disable stale paginated hits without silently restarting or dropping the query', async () => {
  let last
  const provider = { id: 'messages', categories: ['message'], async search(_q, _c, _s, cursor) {
    if (cursor) throw new MessageSearchError(409, 'Index changed')
    return { items: [{ id: 'one', label: 'needle', category: 'message', target: { kind: 'message', connectionId: 'connection-a', machineId: 'machine-a', cwd: '/project' } }], nextCursor: 'old' }
  } }
  const search = new NavigationSearch()
  await search.search('needle', context, [], [provider], (value) => last = value)
  await search.loadMore('messages')
  assert.equal(last.items[0].unavailableReason, 'Index changed')
  assert.equal(last.pages.length, 0)
  assert.equal(last.query, 'needle')
})

test('message navigation loads a bounded window, rechecks the source, and preserves variant', async () => {
  const calls = []
  const api = client(async (url) => { calls.push(new URL(url, 'http://fixture').pathname); return response({ ...hit, variant: 'translation', snippet: undefined }) })
  const target = { kind: 'message', connectionId: 'connection-a', machineId: 'machine-a', sourceId: 'codex', sourceKind: 'native', threadId: 'thread', branchId: null, messageId: 'real-message', turnId: 'real-turn', revision: 'content-rev', variant: 'translation', cwd: '/project', projectScope: 'current' }
  let revealed
  const navigate = messageNavigator(api, {
    current: () => context,
    loadAround: async (actual) => { assert.equal(actual.messageId, 'real-message'); return { machineId: 'machine-a', sourceId: 'codex', threadId: 'thread', branchId: null, messages: [{ id: 'real-message', revision: 'content-rev' }] } },
    reveal: async (actual) => { revealed = actual },
  })
  assert.equal((await navigate(target, new AbortController().signal)).status, 'opened')
  assert.equal(revealed.variant, 'translation')
  assert.deepEqual(calls, ['/api/v1/navigation/messages/locate', '/api/v1/navigation/messages/locate'])
})

test('connection switching during a history read cannot reveal a stale message', async () => {
  let active = context, revealed = 0
  const api = client(async () => response({ ...hit, snippet: undefined }))
  const target = { kind: 'message', connectionId: 'connection-a', machineId: 'machine-a', sourceId: 'codex', sourceKind: 'native', threadId: 'thread', branchId: null, messageId: 'real-message', turnId: 'real-turn', revision: 'content-rev', variant: 'original', cwd: '/project', projectScope: 'current' }
  const navigate = messageNavigator(api, {
    current: () => active,
    loadAround: async () => { active = { ...context, machineId: 'machine-b' }; return { machineId: 'machine-a', sourceId: 'codex', threadId: 'thread', branchId: null, messages: [{ id: 'real-message', revision: 'content-rev' }] } },
    reveal: async () => { revealed++ },
  })
  assert.equal((await navigate(target, new AbortController().signal)).status, 'cancelled')
  assert.equal(revealed, 0)
})

test('source deletion after loading history is rechecked before revealing the result', async () => {
  let loaded = false, revealed = false
  const api = client(async () => loaded ? response({ detail: 'Message was deleted' }, 404) : response({ ...hit, snippet: undefined }))
  const target = (await messageSearchProvider(client(async () => response(page))).search('needle', context, new AbortController().signal)).items[0].target
  const navigate = messageNavigator(api, {
    current: () => context,
    loadAround: async () => { loaded = true; return { machineId: 'machine-a', sourceId: 'codex', threadId: 'thread', branchId: null, messages: [{ id: 'real-message', revision: 'content-rev' }] } },
    reveal: async () => { revealed = true },
  })
  assert.equal((await navigate(target, new AbortController().signal)).status, 'stale')
  assert.equal(loaded, true)
  assert.equal(revealed, false)
})
