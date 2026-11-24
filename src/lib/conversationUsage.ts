import type { CollaborationTask } from './devwispClient'
import { LOCAL_USAGE_PAGE_SIZE, type LocalUsageFilter, type LocalUsageResponse, type UsageConversation, type UsageCounters } from './localUsage'

export const usageConversationKey = ({ engine, threadId }: UsageConversation) => JSON.stringify([engine, threadId])

export function uniqueUsageConversations(sources: UsageConversation[]): UsageConversation[] {
  return [...new Map(sources.filter((source) => source.threadId).map((source) => [usageConversationKey(source), source])).values()]
    .sort((left, right) => usageConversationKey(left).localeCompare(usageConversationKey(right)))
}

export function collaborationUsageConversations(task: CollaborationTask): UsageConversation[] {
  const members = { ...task.departedMembers, ...task.members }
  const sources = [...Object.values(members), ...Object.values(task.workerMembers ?? {})]
    .flatMap((member) => member.threadId ? [{ engine: member.engine, threadId: member.threadId }] : [])
  for (const [role, threadId] of Object.entries(task.activeMemberThreads ?? {})) {
    const member = members[role]
    if (member && threadId) sources.push({ engine: member.engine, threadId })
  }
  return uniqueUsageConversations(sources)
}

const counters: Array<keyof UsageCounters> = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens']
const sum = (values: Array<number | null>) => values.every((value) => value === null) ? null : values.reduce<number>((total, value) => total + (value ?? 0), 0)

export function sumUsageTotals(totals: LocalUsageResponse['totals'][]): LocalUsageResponse['totals'] {
  const result = { turns: totals.reduce((total, row) => total + row.turns, 0) } as LocalUsageResponse['totals']
  for (const key of [...counters, 'reportedTurns', 'missingTurns', 'partialTurns', 'activeTurns'] as const) {
    result[key] = sum(totals.map((row) => row[key]))
  }
  return result
}

/** Complete model aggregates are returned by each native conversation query. */
export function mergeConversationUsage(sources: UsageConversation[], responses: LocalUsageResponse[], threadId?: string): LocalUsageResponse {
  const groupRows = <K extends 'models' | 'engines' | 'daily'>(kind: K, key: 'model' | 'engine' | 'day') => {
    const grouped = new Map<string, Record<string, string | number | null>>()
    for (const response of responses) for (const row of response[kind]) {
      const name = (row as unknown as Record<string, string>)[key]
      const previous = grouped.get(name)
      grouped.set(name, { ...row, ...(previous ? {
        turns: (previous.turns as number) + row.turns,
        ...Object.fromEntries(counters.map((counter) => [counter, sum([previous[counter] as number | null, row[counter]])])),
      } : {}) })
    }
    return [...grouped.values()].sort((a, b) => key === 'day' ? String(a[key]).localeCompare(String(b[key]))
      : Number(b.totalTokens ?? 0) - Number(a.totalTokens ?? 0) || String(a[key]).localeCompare(String(b[key]))) as unknown as LocalUsageResponse[K]
  }
  return {
    enabledAt: Math.min(...responses.map((response) => response.enabledAt), Date.now()),
    revision: Math.max(0, ...responses.map((response) => response.revision ?? 0)), threadId,
    totals: sumUsageTotals(responses.map((response) => response.totals)),
    engines: groupRows('engines', 'engine'), models: groupRows('models', 'model'), daily: groupRows('daily', 'day'),
    turns: responses.flatMap((response) => response.turns).sort((a, b) => b.startedAt - a.startedAt || a.threadId.localeCompare(b.threadId)).slice(0, LOCAL_USAGE_PAGE_SIZE),
    modelOptions: [...new Set(responses.flatMap((response) => response.modelOptions))].sort(), offset: 0, limit: LOCAL_USAGE_PAGE_SIZE,
    conversations: sources.map((source, index) => ({ ...source, revision: responses[index].revision ?? 0, totals: responses[index].totals,
      measuredAt: responses[index].measuredAt, turn: responses[index].turns[0] ?? null })),
  }
}

export async function loadConversationUsage(filter: LocalUsageFilter, load: (source: UsageConversation) => Promise<LocalUsageResponse>, signal?: AbortSignal) {
  const sources = uniqueUsageConversations(filter.conversations ?? [])
  const responses: LocalUsageResponse[] = new Array(sources.length)
  let next = 0
  let failed = false
  await Promise.all(Array.from({ length: Math.min(4, sources.length) }, async () => {
    try {
      while (!failed && next < sources.length) {
        signal?.throwIfAborted()
        const index = next++, source = sources[index]
        const response = await load(source)
        // Old backends must never silently substitute project-wide usage.
        if (response.threadId !== source.threadId || response.engines.some((row) => row.engine !== source.engine)) throw new Error('Conversation usage filtering is unavailable')
        responses[index] = response
      }
    } catch (cause) { failed = true; throw cause }
  }))
  return mergeConversationUsage(sources, responses, filter.threadId)
}
