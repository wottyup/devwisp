import { useEffect, useMemo, useRef, useState } from 'react'
import { devwispClient, RemoteApiError, type CollaborationTask } from '../lib/devwispClient'
import { groupActivitySources, type GroupActivitySource } from '../lib/groupActivity'
import { latestTurnState } from '../lib/turnTiming'
import { groupMemberProgress, type GroupMemberProgressState } from '../lib/groupMemberProgress'
import { activityForItem, fileChangesFromThread, operationsFromThread, type CodexActivity, type CodexFileChange, type CodexOperation } from './useDevWisp'

export interface GroupTurnActivity {
  source: GroupActivitySource
  operations: CodexOperation[]
  changes: CodexFileChange[]
  activity: CodexActivity
  startedAt: number
  finished: boolean
  progress: GroupMemberProgressState
}

/** Read-only snapshots: no native selection, queue delivery, approvals or model calls. */
export function useGroupActivity(token: string, task: CollaborationTask, visible: boolean, onUnauthorized: () => void) {
  const key = JSON.stringify(groupActivitySources(task))
  const sources: GroupActivitySource[] = useMemo(() => JSON.parse(key), [key])
  const [entries, setEntries] = useState<Record<string, GroupTurnActivity>>({})
  const cached = useRef(entries)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [retry, setRetry] = useState(0)
  const [foreground, setForeground] = useState(() => document.visibilityState !== 'hidden')
  const unauthorized = useRef(onUnauthorized); unauthorized.current = onUnauthorized
  useEffect(() => {
    const changed = () => setForeground(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', changed)
    return () => document.removeEventListener('visibilitychange', changed)
  }, [])
  useEffect(() => {
    cached.current = {}; setEntries({}); setErrors({})
  }, [token, task.id])
  useEffect(() => {
    const keep = new Set(sources.map((source) => source.key))
    cached.current = Object.fromEntries(Object.entries(cached.current).filter(([key]) => keep.has(key)))
    setEntries(cached.current)
    setErrors((errors) => Object.fromEntries(Object.entries(errors).filter(([key]) => keep.has(key))))
    if (!visible || !foreground) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const pending = sources.filter((source) => source.turnId && (source.active || !cached.current[source.key]
        || cached.current[source.key].source.active || !cached.current[source.key].finished
        || source.eventIds.some((id) => !cached.current[source.key].source.eventIds.includes(id))))
      let next = 0
      await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
        while (next < pending.length && !controller.signal.aborted) {
          const source = pending[next++]
          try {
            const snapshot = await devwispClient.readThreadActivity(token, source.threadId, source.turnId, controller.signal)
            if (controller.signal.aborted) return
            const turn = snapshot.turns?.find((value) => value && typeof value === 'object' && (!source.turnId || (value as Record<string, unknown>).id === source.turnId)) as Record<string, unknown> | undefined
            if (!turn) throw new Error('成员回合记录暂不可用，请稍后重试。')
            const state = latestTurnState({ turns: [turn] }), turnId = state.turnId ?? ''
            const stopped = !source.active && ['paused', 'failed'].includes(task.status)
            const finished = stopped || ['completed', 'failed', 'interrupted', 'cancelled', 'canceled', 'stopped', 'error'].includes(state.status ?? '')
            const items = Array.isArray(turn.items) ? turn.items : []
            const operations = operationsFromThread({ turns: [turn] })[turnId] ?? []
            const changes = fileChangesFromThread({ ...snapshot, turns: [turn] })[turnId] ?? []
            const latest = items.at(-1)
            const itemStatus = latest && typeof latest === 'object' ? (latest as Record<string, unknown>).status : null
            const entry: GroupTurnActivity = { source, operations: !finished ? operations : operations.map((op) => op.status === 'running' ? { ...op, status: state.status === 'completed' ? 'completed' : 'stopped' } : op),
              changes: finished ? changes.map((change) => ({ ...change, status: 'completed' })) : changes,
              activity: latest && itemStatus !== 'completed' ? activityForItem(latest) : { label: '正在思考' }, startedAt: state.startedAt ?? cached.current[source.key]?.startedAt ?? Date.now(), finished,
              progress: groupMemberProgress(items, cached.current[source.key]?.progress) }
            // Keep only this group's visible/native references, never whole histories.
            const keep = new Set(sources.map((source) => source.key))
            cached.current = { ...Object.fromEntries(Object.entries(cached.current).filter(([key]) => keep.has(key))), [source.key]: entry }
            setEntries(cached.current)
            setErrors((errors) => { if (!errors[source.key]) return errors; const next = { ...errors }; delete next[source.key]; return next })
          } catch (cause) {
            if (controller.signal.aborted) return
            if (cause instanceof RemoteApiError && cause.status === 401) unauthorized.current()
            setErrors((errors) => ({ ...errors, [source.key]: cause instanceof Error ? cause.message : '读取成员状态失败，请重试。' }))
          }
        }
      }))
      if (!controller.signal.aborted && sources.some((source) => source.active)) timer = setTimeout(() => void poll(), 1500)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [token, task.id, task.status, sources, visible, foreground, retry])
  return { sources, entries, errors, retry: () => { cached.current = {}; setRetry((value) => value + 1) } }
}
