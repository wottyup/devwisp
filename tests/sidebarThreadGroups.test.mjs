import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupSidebarThreads, groupSidebarWorkgroupMembers, sidebarThreadSection, sidebarWorkgroupMemberThreadIds, ungroupedSidebarThreads } from '../src/lib/sidebarThreadGroups.mjs'

const now = new Date(2026, 9, 17, 12)
const daysAgo = (days) => new Date(2026, 9, 17 - days, 23, 59).toISOString()
const thread = (id, days) => ({ id, updatedAt: daysAgo(days) })

test('groups by local calendar day at every sidebar boundary', () => {
  const cases = [
    [0, '今天'], [1, '最近 7 天'], [6, '最近 7 天'],
    [7, '15 天内'], [14, '15 天内'],
    [15, '30 天内'], [29, '30 天内'], [30, '更早'],
  ]
  for (const [days, expected] of cases) {
    assert.equal(sidebarThreadSection(thread(String(days), days), new Set(), now), expected)
  }
})

test('pinned threads lead and each section preserves incoming order', () => {
  const threads = [thread('today-1', 0), thread('pinned', 30), thread('today-2', 0), thread('week', 2)]
  assert.deepEqual(groupSidebarThreads(threads, new Set(['pinned']), now).map(({ label, threads: items }) => [label, items.map(({ id }) => id)]), [
    ['置顶', ['pinned']], ['今天', ['today-1', 'today-2']], ['最近 7 天', ['week']],
  ])
})

test('invalid timestamps fall back to the older section; createdAt works when updatedAt is absent', () => {
  assert.equal(sidebarThreadSection({ id: 'bad', updatedAt: 'not-a-date' }, new Set(), now), '更早')
  assert.equal(sidebarThreadSection({ id: 'created', createdAt: daysAgo(1) }, new Set(), now), '最近 7 天')
  assert.equal(sidebarThreadSection({ id: 'future', updatedAt: daysAgo(-1) }, new Set(), now), '今天')
})

const history = { ...thread('old-member', 1), name: '你是协同群聊成员 Claude 3。群内成员：Codex 1, Claude 3。' }

test('date grouping retains former member records for native chat management', () => {
  const entries = [history, thread('ordinary', 0)]
  const sections = groupSidebarThreads(entries, new Set(), now)
  assert.deepEqual(sections.flatMap(section => section.threads).map(entry => entry.id), ['ordinary', 'old-member'])
  assert.equal(sections[1].collapsed, false)
  assert.equal(sections[1].threads[0], history)
})

test('pinned, renamed, running and ordinary collaboration mentions keep normal navigation', () => {
  assert.equal(sidebarThreadSection(history, new Set([history.id]), now), '置顶')
  assert.equal(sidebarThreadSection({ ...history, name: 'My saved analysis' }, new Set(), now), '最近 7 天')
  assert.equal(sidebarThreadSection({ ...history, status: { type: 'active' } }, new Set(), now), '最近 7 天')
  assert.equal(sidebarThreadSection({ ...history, name: '你是协同群聊成员是什么意思？' }, new Set(), now), '最近 7 天')
  assert.equal(sidebarThreadSection({ ...history, collaboration: { id: 'group' } }, new Set(), now), '最近 7 天')
})

const generatedPrompt = number => `你在 DevWisp 开发群中，身份为成员 ${number}。只处理本轮用户授权的目标，遵守本会话的权限和审批。`
const historicalThreads = [
  { ...thread('past-codex', 0), preview: generatedPrompt(2) },
  { ...thread('deepseek:past', 1), name: generatedPrompt(4), preview: '执行结果' },
  { ...thread('claude:past', 2), name: '你是协同群聊成员 Claude 1，ID=88816ee4-5bf3-444c-861a-4d3ccbbc68ae，经理 ID=0366c4a6' },
  { ...history, id: 'legacy-member' },
  { ...thread('legacy-operation', 3), name: '你是本次群聊操作的唯一执行者 Codex 1。用户要求已经明确。' },
]

test('past generated member conversations share the existing collapsed member collection', () => {
  const ordinary = thread('ordinary', 0)
  const entries = [...historicalThreads, ordinary]
  const result = groupSidebarWorkgroupMembers([], entries)
  assert.equal(result.groups.length, 1)
  assert.equal(result.groups[0].historical, true)
  assert.equal(result.conversationCount, historicalThreads.length)
  assert.deepEqual(result.threadIds, historicalThreads.map(thread => thread.id))
  assert.equal(result.groups[0].members[0].member.name, 'Codex 2')
  assert.equal(result.groups[0].members[1].member.engine, 'deepseek-harness')
  assert.equal(result.groups[0].members[2].member.name, 'Claude 1')
  assert.deepEqual(ungroupedSidebarThreads(entries, []).map(thread => thread.id), ['ordinary'])
})

test('current membership takes precedence and generated history stays folded after removal', () => {
  const current = { threadId: historicalThreads[0].id, name: '负责人', engine: 'codex', cwd: '/workspace' }
  const group = { id: 'active', name: '当前开发群', members: [current] }
  const result = groupSidebarWorkgroupMembers([group], historicalThreads)
  assert.equal(result.groups.length, 2)
  assert.equal(result.groups[0].members[0].member, current)
  assert.equal(result.groups[1].members.some(row => row.thread.id === current.threadId), false)
  assert.equal(result.conversationCount, historicalThreads.length)
  assert.equal(sidebarWorkgroupMemberThreadIds([group], historicalThreads).size, historicalThreads.length)
  assert.equal(ungroupedSidebarThreads(historicalThreads, []).length, 0)
  const ordinary = thread('removed-ordinary-member', 1)
  assert.deepEqual(ungroupedSidebarThreads([ordinary], []), [ordinary])
})

test('past members retain search, engine filtering, pinning and the original thread record', () => {
  const renamed = { ...historicalThreads[0], name: '保留的验收记录' }
  const entries = [renamed, ...historicalThreads.slice(1)]
  const search = groupSidebarWorkgroupMembers([], entries, { search: '验收记录' })
  assert.deepEqual(search.threadIds, [renamed.id])
  assert.equal(search.groups[0].members[0].thread, renamed)
  const filtered = groupSidebarWorkgroupMembers([], entries, { engineFilter: 'deepseek-harness' })
  assert.deepEqual(filtered.threadIds, ['deepseek:past'])
  const pinned = groupSidebarWorkgroupMembers([], entries, { pinnedThreadIds: new Set(['claude:past']) })
  assert.equal(pinned.groups[0].members[0].member.threadId, 'claude:past')
})

test('ordinary discussions, quoted prompts and incomplete envelopes stay in the ordinary list', () => {
  const entries = [
    { id: 'question', name: '你在 DevWisp 开发群中是什么意思？' },
    { id: 'quote', preview: `示例：\n${generatedPrompt(2)}` },
    { id: 'partial', name: '你在 DevWisp 开发群中，身份为成员 2。这个要怎么使用？' },
    { id: 'legacy-question', name: '你是协同群聊成员是什么意思？' },
    { id: 'ordinary', preview: '讨论 DevWisp 开发群和群内成员的消息' },
  ]
  assert.deepEqual(ungroupedSidebarThreads(entries, []), entries)
  assert.equal(groupSidebarWorkgroupMembers([], entries).groups.length, 0)
})
