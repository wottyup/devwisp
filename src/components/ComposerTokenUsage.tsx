import { useEffect, useMemo, useState } from 'react'
import { devwispClient } from '../lib/devwispClient'
import { getUiLanguage, ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { localUsageDayKey, subscribeLocalUsage, type LocalUsageResponse, type LocalUsageUpdate, type UsageConversation, type UsageEngine } from '../lib/localUsage'
import { sumUsageTotals, uniqueUsageConversations, usageConversationKey } from '../lib/conversationUsage'
import { ComposerUsageDetails } from './ComposerUsageDetails'
import { ComposerTokenSpeed } from './ComposerTokenSpeed'

type Totals = LocalUsageResponse['totals']
type Snapshot = { scope: string; totals: Totals | null; failed: boolean; revision: number }
// Memory-only snapshots never cross pairing tokens or local calendar days.
const lastGlobalSnapshots: Partial<Record<'all' | 'today', Snapshot>> = {}

function useUsageDay() {
  const [dayKey, setDayKey] = useState(localUsageDayKey)
  useEffect(() => {
    let midnightTimer: number | undefined
    const check = () => {
      setDayKey(localUsageDayKey())
      window.clearTimeout(midnightTimer)
      const now = new Date(), next = new Date(now)
      next.setDate(next.getDate() + 1)
      next.setHours(0, 0, 0, 0)
      midnightTimer = window.setTimeout(check, next.getTime() - now.getTime() + 25)
    }
    check()
    // Also recover from sleeping tabs and device timezone/clock changes.
    const timer = window.setInterval(check, 30000)
    const visible = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', visible)
    return () => {
      window.clearTimeout(midnightTimer)
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])
  return dayKey
}

function useGlobalUsage(token: string, range: 'all' | 'today', dayKey = '') {
  const scope = JSON.stringify([token, range, dayKey])
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => lastGlobalSnapshots[range]?.scope === scope ? lastGlobalSnapshots[range]! : null)
  useEffect(() => {
    if (!token) return
    let active = true
    let pending: AbortController | undefined
    let refreshAgain = false
    let updateTimer: number | undefined
    let minimumRevision = 0
    const load = async () => {
      // Serialize refreshes so frequent usage events cannot continually abort a slow request.
      if (pending) { refreshAgain = true; return }
      const controller = new AbortController()
      pending = controller
      try {
        const result = await devwispClient.localUsage(token, { range, engine: '', model: '', offset: 0 }, controller.signal)
        const revision = result.revision ?? 0
        if (active && !controller.signal.aborted && revision >= minimumRevision && (range === 'all' || localUsageDayKey() === dayKey)) {
          setSnapshot((previous) => {
            if (previous?.scope === scope && previous.revision > revision) return previous
            const next = { scope, totals: result.totals, revision, failed: false }
            lastGlobalSnapshots[range] = next
            return next
          })
        }
      } catch {
        if (active && !controller.signal.aborted) setSnapshot((previous) =>
          previous?.scope === scope ? { ...previous, failed: true } : { scope, totals: null, failed: true, revision: -1 })
      } finally {
        pending = undefined
        if (active && refreshAgain) {
          refreshAgain = false
          if (document.visibilityState === 'visible') void load()
        }
      }
    }
    const unsubscribe = subscribeLocalUsage(token, (update) => {
      if (update) minimumRevision = Math.max(minimumRevision, update.revision)
      if (document.visibilityState !== 'visible' || updateTimer !== undefined) return
      updateTimer = window.setTimeout(() => { updateTimer = undefined; void load() }, 100)
    })
    if (document.visibilityState === 'visible') void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 30000)
    const visible = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', visible)
    return () => {
      active = false
      unsubscribe()
      pending?.abort()
      window.clearTimeout(updateTimer)
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [token, range, scope, dayKey])

  return snapshot?.scope === scope ? snapshot : null
}

/** Read-only conversation and project totals from the same usage ledger. */
export function ComposerTokenUsage({ token, threadId, engine, isRunning, conversations, conversationLabel }: {
  token: string
  threadId?: string
  engine: UsageEngine
  isRunning: boolean
  conversations?: UsageConversation[]
  conversationLabel?: string
}) {
  useUiLanguage()
  const sourcesKey = conversations ? JSON.stringify(uniqueUsageConversations(conversations)) : ''
  const sources = useMemo<UsageConversation[] | undefined>(() => sourcesKey ? JSON.parse(sourcesKey) : undefined, [sourcesKey])
  const usageEngine = sources ? '' : engine
  const hasConversation = Boolean(threadId || sources?.length)
  const scope = JSON.stringify([token, usageEngine, threadId ?? '', sourcesKey])
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const dayKey = useUsageDay()
  const projectSnapshot = useGlobalUsage(token, 'all')
  const todaySnapshot = useGlobalUsage(token, 'today', dayKey)

  useEffect(() => {
    if (!hasConversation || !token) return
    let active = true
    let pending: AbortController | undefined
    let pushes = 0
    let refreshAgain = false
    const members = new Map<string, LocalUsageUpdate>()
    const sourceKeys = new Set(sources?.map(usageConversationKey))
    const apply = (totals: Totals, revision: number) => setSnapshot((previous) =>
      previous?.scope === scope && previous.revision > revision ? previous : { scope, totals, revision, failed: false })
    const applyMembers = () => {
      if (members.size !== sources?.length) return
      const snapshots = [...members.values()]
      apply(sumUsageTotals(snapshots.map((member) => member.totals)), Math.max(0, ...snapshots.map((member) => member.revision)))
    }
    const updateMember = (update: LocalUsageUpdate) => {
      const key = usageConversationKey(update)
      if (sourceKeys.has(key) && (members.get(key)?.revision ?? -1) <= update.revision) members.set(key, update)
    }
    const load = async () => {
      if (pending) { refreshAgain = true; return }
      const controller = new AbortController()
      pending = controller
      const startedPushes = pushes
      try {
        const result = await devwispClient.localUsage(token, { range: 'all', engine: usageEngine, model: '', offset: 0, threadId, conversations: sources }, controller.signal)
        // Older backends ignore unknown filters and return project totals.
        // Never label that response as consumption for this conversation.
        if (result.threadId !== threadId) throw new Error('Conversation usage filtering is unavailable')
        if (active && !controller.signal.aborted) {
          if (sources) { result.conversations?.forEach(updateMember); applyMembers() }
          else apply(result.totals, result.revision ?? 0)
        }
      } catch {
        if (active && !controller.signal.aborted && pushes === startedPushes) setSnapshot((previous) =>
          previous?.scope === scope ? { ...previous, failed: true } : { scope, totals: null, failed: true, revision: -1 })
      } finally {
        pending = undefined
        if (active && refreshAgain) { refreshAgain = false; if (document.visibilityState === 'visible') void load() }
      }
    }
    const unsubscribe = subscribeLocalUsage(token, (update) => {
      if (!update) { if (document.visibilityState === 'visible') void load(); return }
      if (sources ? !sourceKeys.has(usageConversationKey(update)) : update.engine !== usageEngine || update.threadId !== threadId) return
      pushes += 1
      if (sources) { updateMember(update); applyMembers() }
      else apply(update.totals, update.revision)
    })
    if (document.visibilityState === 'visible') void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 30000)
    const visible = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', visible)
    return () => {
      active = false
      unsubscribe()
      pending?.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [token, threadId, usageEngine, isRunning, scope, sources, hasConversation])

  const number = (value: number | null | undefined) => value == null ? '—' : value.toLocaleString(getUiLanguage())
  const currentLabel = conversationLabel ?? ui('当前对话 Token')
  const renderUsage = (current: Snapshot | null, kind: 'conversation' | 'all' | 'today') => {
    const project = kind !== 'conversation', today = kind === 'today'
    const totals = current?.totals
    const totalTokens = today && totals?.turns === 0 ? 0 : totals?.totalTokens
    const partial = Boolean(totals && ((totals.missingTurns ?? 0) > 0 || (totals.partialTurns ?? 0) > 0 || (totals.activeTurns ?? 0) > 0))
    const title = (current?.failed ? ui('暂时无法读取用量，将自动重试。') : !totals?.turns ? ui('尚无已记录用量；仅统计功能启用后本项目发起的聊天。')
      : `${project ? uiFormat(today ? '今日全部对话累计 · 输入 {0} · 输出 {1}' : '全部对话累计 · 输入 {0} · 输出 {1}', number(totals.inputTokens), number(totals.outputTokens))
        : conversationLabel ? uiFormat('{0} · 输入 {1} · 输出 {2}', currentLabel, number(totals.inputTokens), number(totals.outputTokens))
          : uiFormat('当前对话累计 · 输入 {0} · 输出 {1}', number(totals.inputTokens), number(totals.outputTokens))}${partial ? ` · ${ui('部分轮次尚未提供完整用量')}` : ''} · ${ui('仅统计功能启用后的已回传用量')}`
    ) + (today ? ` · ${ui('按轮次开始日期汇总，使用当前设备时区。')}` : '') + (!project && sources ? ` · ${ui('关联成员及开发子会话累计，包含会话原有用量。')}` : '')
    return <ComposerUsageDetails key={today ? JSON.stringify([token, dayKey]) : project ? token : scope} token={token} range={today ? 'today' : 'all'} engine={project ? '' : usageEngine} threadId={project ? undefined : threadId} conversations={project ? undefined : sources}
      scopeLabel={project ? undefined : conversationLabel}
      description={title} label={`${project ? ui(today ? '今日全部对话 Token 用量' : '全部对话 Token 总用量') : conversationLabel ?? ui('当前对话 Token 用量')}：${number(totalTokens)}${partial ? ` · ${ui('部分用量')}` : ''}`}>
      {project ? ui(today ? '今日用量' : '总用量') : currentLabel}：<span className="composer-token-usage__value">{number(totalTokens)}</span>
    </ComposerUsageDetails>
  }
  return <div className="composer-token-usage">
    {hasConversation ? renderUsage(snapshot?.scope === scope ? snapshot : null, 'conversation') : null}
    <span className="composer-token-usage__aggregate">
      {renderUsage(todaySnapshot, 'today')}
      {renderUsage(projectSnapshot, 'all')}
    </span>
    {hasConversation ? <ComposerTokenSpeed key={`speed:${scope}`} token={token} sources={sources ?? [{ engine, threadId: threadId! }]}
      isRunning={isRunning} /> : null}
  </div>
}
