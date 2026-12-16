export const sidebarThreadSectionOrder = ['置顶', '今天', '最近 7 天', '15 天内', '30 天内', '更早']

function threadDate(thread) {
  const value = thread.updatedAt ?? thread.createdAt
  if (typeof value === 'number') return new Date(value > 10_000_000_000 ? value : value * 1000)
  if (typeof value === 'string') {
    const numeric = Number(value)
    if (value.trim() && Number.isFinite(numeric)) return new Date(numeric > 10_000_000_000 ? numeric : numeric * 1000)
    return new Date(value)
  }
  return new Date(NaN)
}

function localCalendarDay(date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
}

export function sidebarThreadSection(thread, pinnedThreadIds, now = new Date()) {
  if (pinnedThreadIds.has(thread.id)) return '置顶'
  const updated = threadDate(thread)
  if (Number.isNaN(updated.getTime())) return '更早'
  const days = Math.max(0, localCalendarDay(now) - localCalendarDay(updated))
  if (days === 0) return '今天'
  if (days < 7) return '最近 7 天'
  if (days < 15) return '15 天内'
  if (days < 30) return '30 天内'
  return '更早'
}

export function groupSidebarThreads(threads, pinnedThreadIds, now = new Date(), expandPinned = true) {
  const sections = new Map(sidebarThreadSectionOrder.map((label) => [label, []]))
  for (const thread of threads) {
    sections.get(sidebarThreadSection(thread, pinnedThreadIds, now)).push(thread)
  }
  return sidebarThreadSectionOrder
    .map((label) => {
      const items = sections.get(label)
      const collapsed = label === '置顶' && !expandPinned
      return { label, threads: collapsed ? [] : items, count: items.length, collapsed }
    })
    .filter((section) => section.count > 0)
}

function historicalWorkgroupMember(thread) {
  const engine = thread.engine ?? (thread.id.startsWith('claude:') ? 'claude-code'
    : thread.id.startsWith('deepseek:') ? 'deepseek-harness'
      : thread.id.startsWith('antigravity:') ? 'antigravity' : 'codex')
  const engineName = { codex: 'Codex', 'claude-code': 'Claude', 'deepseek-harness': 'DeepSeek', antigravity: 'Antigravity' }[engine]
  for (const text of [thread.name, thread.preview]) {
    if (typeof text !== 'string') continue
    // Native titles/previews can be truncated. Require the generated envelope's
    // identifying fields so ordinary mentions of a group remain normal chats.
    const current = /^你在 DevWisp 开发群中，身份为成员 ([1-9]\d*)。只处理本轮用户授权的目标[，。]/.exec(text)
    const legacy = /^你是协同群聊成员 ([^\n]+?)。群内成员：/.exec(text)
      ?? /^你是协同群聊成员 ([^\n，]+)，ID=[\da-f-]{36}，经理 ID=[\da-f-]+/i.exec(text)
      ?? /^你是本次群聊操作的唯一执行者 ([^\n。]+)。用户要求已经明确。/.exec(text)
    if (current || legacy) return {
      threadId: thread.id,
      name: current ? `${engineName} ${current[1]}` : legacy[1],
      engine,
      cwd: thread.cwd ?? '',
    }
  }
  return null
}

export function sidebarWorkgroupMemberThreadIds(groups, threads = []) {
  const ids = new Set(groups.flatMap((group) => (Array.isArray(group.members) ? group.members : []).map((member) => member.threadId).filter(Boolean)))
  for (const thread of threads) {
    if (historicalWorkgroupMember(thread)) ids.add(thread.id)
  }
  return ids
}

export function ungroupedSidebarThreads(threads, groups) {
  const memberThreadIds = sidebarWorkgroupMemberThreadIds(groups, threads)
  return threads.filter((thread) => !memberThreadIds.has(thread.id))
}

/**
 * Build the folded workgroup member list without changing ordinary thread
 * records. Membership is counted per group, while conversations are counted
 * by unique thread id so cross-group membership does not inflate totals.
 */
export function groupSidebarWorkgroupMembers(groups, threads = [], {
  search = '',
  engineFilter = null,
  pinnedThreadIds = new Set(),
} = {}) {
  const normalizedSearch = String(search).trim().toLocaleLowerCase()
  const threadById = new Map(threads.map((thread) => [thread.id, thread]))
  const threadOrder = new Map(threads.map((thread, index) => [thread.id, index]))
  const memberIds = new Set()
  const currentMemberIds = sidebarWorkgroupMemberThreadIds(groups)
  const historicalMembers = threads
    .filter(thread => !currentMemberIds.has(thread.id))
    .map(historicalWorkgroupMember)
    .filter(Boolean)
  const memberGroups = historicalMembers.length ? [...groups, {
    id: '__devwisp-historical-members__',
    name: '历史群成员',
    historical: true,
    members: historicalMembers,
  }] : groups

  const filteredGroups = []
  for (const group of memberGroups) {
    const members = (Array.isArray(group.members) ? group.members : []).filter(member => member.threadId)
    const groupMatches = !normalizedSearch || String(group.name ?? '').toLocaleLowerCase().includes(normalizedSearch)
    const filteredMembers = members
      .filter((member) => !engineFilter || member.engine === engineFilter)
      .filter((member) => {
        if (!normalizedSearch || groupMatches) return true
        const thread = threadById.get(member.threadId)
        const searchable = [member.name, member.cwd, member.engine, thread?.name, thread?.preview, thread?.cwd, thread?.engine]
          .filter(Boolean).join(' ').toLocaleLowerCase()
        return searchable.includes(normalizedSearch)
      })
      .map((member) => {
        const thread = threadById.get(member.threadId) ?? {
          id: member.threadId,
          engine: member.engine,
          cwd: member.cwd,
          name: member.name,
        }
        return {
          member,
          thread,
          pinned: pinnedThreadIds.has(member.threadId),
          threadOrder: threadOrder.get(member.threadId) ?? Number.MAX_SAFE_INTEGER,
        }
      })
      .sort((left, right) => Number(right.pinned) - Number(left.pinned) || left.threadOrder - right.threadOrder)

    if (filteredMembers.length === 0) continue
    for (const member of filteredMembers) memberIds.add(member.member.threadId)
    filteredGroups.push({
      id: group.id,
      name: group.name,
      historical: group.historical === true,
      status: group.status ?? null,
      members: filteredMembers,
      memberCount: members.length,
      conversationCount: new Set(members.map((member) => member.threadId)).size,
      threadIds: [...new Set(members.map((member) => member.threadId))],
    })
  }

  const conversationIds = new Set(filteredGroups.flatMap((group) => group.threadIds))
  return {
    groups: filteredGroups,
    memberCount: filteredGroups.reduce((count, group) => count + group.memberCount, 0),
    conversationCount: conversationIds.size,
    threadIds: [...memberIds],
  }
}
