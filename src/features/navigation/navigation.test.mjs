import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NavigationRegistry, NavigationSearch, commandItems, highlightRanges, rankItems, threadItems } from './navigation.ts'
import { workspaceSearchProvider } from './workspaceSearchProvider.ts'

const context = { connectionId: 'machine-a', cwd: '/project' }
const item = (id, label, detail = '') => ({ id, label, description: detail, category: 'conversation', target: { kind: 'thread', connectionId: 'machine-a', threadId: id, cwd: '/project' } })

test('Chinese, fullwidth filenames and phrases rank deterministically without searching message bodies', () => {
  assert.deepEqual(rankItems([item('1', '修复中文搜索'), item('2', '中文', '搜索'), item('3', 'English')], '中文 搜索').map((item) => item.id), ['1', '2'])
  assert.equal(rankItems([item('1', 'ＡＰＩ.ts'), item('2', 'other')], 'api.ts')[0].id, '1')
  assert.equal(rankItems([item('a', 'No match')], 'anything').length, 0)
  const threads = threadItems([{ id: 't', name: 'Title', messages: [{ text: 'hidden-body' }], updatedAt: 12 }], context)
  assert.equal(rankItems(threads, 'hidden-body').length, 0)
  assert.equal(threads[0].target.connectionId, 'machine-a')
  assert.equal(threads[0].updatedAt, 12000)
})

test('highlights use original offsets for Chinese, fullwidth text, emoji and overlapping terms', () => {
  assert.deepEqual(highlightRanges('😀中文 ＡＰＩ.ts', '中文 api'), [{ start: 2, end: 4 }, { start: 5, end: 8 }])
  assert.deepEqual(highlightRanges('abab', 'ab bab'), [{ start: 0, end: 4 }])
  assert.deepEqual(highlightRanges('<script>', 'script'), [{ start: 1, end: 7 }])
})

test('command contributions have stable IDs, availability, subscriptions and safe disposal', () => {
  const registry = new NavigationRegistry()
  let calls = 0
  const unsubscribe = registry.subscribe(() => calls++)
  const command = { id: 'test', label: 'Test', available: () => 'Permission denied', run() {} }
  const dispose = registry.registerCommand(command)
  assert.equal(calls, 1)
  assert.throws(() => registry.registerCommand(command), /Duplicate/)
  assert.equal(commandItems(registry.getSnapshot().commands, context)[0].unavailableReason, 'Permission denied')
  dispose(); dispose()
  assert.equal(calls, 2)
  assert.equal(registry.getSnapshot().commands.length, 0)
  registry.registerCommand(command); dispose()
  assert.equal(registry.getSnapshot().commands.length, 1, 'an old disposer cannot remove a new registration of the same object')
  unsubscribe()
})

test('late provider results cannot overwrite new queries, scopes or cancelled searches', async () => {
  const search = new NavigationSearch(), updates = [], resolvers = []
  const provider = { id: 'delayed', search(query, context, signal) { return new Promise((resolve) => resolvers.push({ resolve, signal, context, query })) } }
  const old = search.search('old', context, [], [provider], (result) => updates.push(result))
  const newerContext = { ...context, connectionId: 'machine-b' }
  const newer = search.search('new', newerContext, [], [provider], (result) => updates.push(result))
  assert.equal(resolvers[0].signal.aborted, true)
  resolvers[1].resolve({ items: [{ ...item('new', 'new'), target: { ...item('new', 'new').target, connectionId: 'machine-b' } }] })
  await newer
  resolvers[0].resolve({ items: [item('old', 'old')] })
  await old
  assert.equal(updates.at(-1).query, 'new')
  assert.equal(updates.at(-1).items[0].label, 'new')
  const cancelled = search.search('gone', context, [], [provider], (result) => updates.push(result))
  const count = updates.length
  search.cancel(); resolvers[2].resolve({ items: [item('gone', 'gone')] }); await cancelled
  assert.equal(updates.length, count)
})

test('provider failures and mismatched target identities retain local results and mark incomplete', async () => {
  let last
  const providers = [
    { id: 'denied', async search() { throw new Error('Permission denied') } },
    { id: 'other', async search() { return { items: [{ ...item('a', 'find'), target: { ...item('a', 'find').target, connectionId: 'other-machine' } }] } } },
  ]
  await new NavigationSearch().search('find', context, [item('local', 'find local')], providers, (result) => last = result)
  assert.equal(last.incomplete, true)
  assert.equal(last.loading, false)
  assert.deepEqual(last.items.map((item) => item.id), ['local'])
  assert.match(last.messages.join(), /Permission denied/)
})

test('each category has a bounded result budget, retaining actions beside long thread lists', async () => {
  let last
  const conversations = Array.from({ length: 100 }, (_, index) => ({ ...item(`${index}`, `Thread ${index}`), updatedAt: index }))
  const actions = commandItems([{ id: 'settings', label: 'Settings', run() {} }], context)
  await new NavigationSearch().search('', context, [...conversations, ...actions], [], (result) => last = result)
  assert.equal(last.items.filter((item) => item.category === 'conversation').length, 20)
  assert.equal(last.items.filter((item) => item.category === 'action').length, 1)
  assert.equal(last.incomplete, true)
})

test('workspace adapter retains exact source revision and line and rejects a different workspace', async () => {
  const page = { cwd: '/project', files: [{ path: 'src/a.ts', revision: 'hash-a', matches: [{ line: 12, column: 3, before: 'const ', text: 'needle', after: ' = 1' }], complete: true }], skippedFiles: 0 }
  const provider = workspaceSearchProvider(async (cwd, query, signal) => {
    assert.equal(cwd, '/project'); assert.equal(query, 'needle'); assert.equal(signal.aborted, false); return page
  })
  const result = await provider.search('needle', context, new AbortController().signal)
  assert.deepEqual(result.items[0].target, { kind: 'file', connectionId: 'machine-a', cwd: '/project', path: 'src/a.ts', line: 12, column: 3, revision: 'hash-a' })
  page.cwd = '/other'
  const wrong = await provider.search('needle', context, new AbortController().signal)
  assert.equal(wrong.items.length, 0)
  assert.equal(wrong.incomplete, true)
})
