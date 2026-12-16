import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { summarizeFileChanges, type FileChangeSummary } from '../../components/ChatStatusBar'
import { fileChangesFromThread, type CodexFileChange } from '../../hooks/useDevWisp'
import { watchRemoteRead } from '../../lib/watchRemoteRead'
import { workspaceAbsolutePath } from '../../lib/workspacePaths'
import { branches, jobDetail, type Round } from './client'

// Reuse the history already loaded by the group pane, without polling it again
// or re-rendering the entire workspace for member file updates.
const rounds = new Map<string, Round>()
const listeners = new Map<string, Set<() => void>>()
const scopeFor = (token: string, groupId: string) => JSON.stringify([token, groupId])
const fileKey = (cwd: string | undefined, path: string) => {
  const absolute = path.startsWith('/') || path.startsWith('\\\\') || /^[a-z]:[\\/]/i.test(path)
  return (absolute ? path : workspaceAbsolutePath(cwd, path.replace(/^\.\//, ''))).replace(/\\/g, '/')
}

export function publishGroupComposerRound(token: string, groupId: string, round?: Round) {
  const scope = scopeFor(token, groupId)
  if (round) rounds.set(scope, round)
  else rounds.delete(scope)
  listeners.get(scope)?.forEach(listener => listener())
  return () => {
    if (rounds.get(scope) !== round) return
    rounds.delete(scope)
    listeners.get(scope)?.forEach(listener => listener())
  }
}

export function useGroupComposerFiles(token: string, groupId: string) {
  const scope = scopeFor(token, groupId)
  const round = useSyncExternalStore(useCallback(listener => {
    const set = listeners.get(scope) ?? new Set()
    set.add(listener)
    listeners.set(scope, set)
    return () => {
      set.delete(listener)
      if (!set.size) listeners.delete(scope)
    }
  }, [scope]), useCallback(() => rounds.get(scope), [scope]))
  const jobs = round ? (round.mode === 'develop' ? branches(round) : round.jobs.filter(job => job.stage === 'chat'))
    .filter(job => !job.invalidated && job.status !== 'superseded') : []
  const signature = JSON.stringify([scope, round?.id, jobs.map(job => [job.id, job.turnId, job.status, job.attempt])])
  const [snapshots, setSnapshots] = useState<Record<string, CodexFileChange[]>>({})
  useEffect(() => {
    if (!round) return
    const controller = new AbortController()
    const keys = new Set(jobs.map(job => `${scope}:${round.id}:${job.id}:${job.turnId}`))
    const stops = jobs.filter(job => job.turnId).map(job => {
      const key = `${scope}:${round.id}:${job.id}:${job.turnId}`
      let finalSnapshotRead = false
      return watchRemoteRead(() => jobDetail(token, round, job, controller.signal), {
        events: [`devwisp:workgroups.detail:${job.id}`],
        isPaused: () => finalSnapshotRead,
        onValue: detail => {
          if (controller.signal.aborted || !detail.thread) return
          finalSnapshotRead = job.status === 'done' || job.status === 'stopped'
          const changes = fileChangesFromThread(detail.thread)[job.turnId!] ?? []
          setSnapshots(current => ({ ...Object.fromEntries(Object.entries(current).filter(([id]) => keys.has(id))), [key]: changes }))
        },
      })
    })
    return () => { controller.abort(); stops.forEach(stop => stop()) }
  }, [signature])

  const summary = useMemo<FileChangeSummary | null>(() => {
    if (!round) return null
    const files = new Map<string, FileChangeSummary['files'][number]>()
    for (const job of jobs) {
      const cwd = job.workspace?.cwd ?? round.members[job.member - 1]?.cwd
      const changes = snapshots[`${scope}:${round.id}:${job.id}:${job.turnId}`]
      for (const file of summarizeFileChanges(changes ?? []).files) {
        files.set(fileKey(cwd, file.path), { ...file, cwd, lineStatsKnown: Boolean(file.diff || file.additions || file.deletions) })
      }
      // Receipts can name files before their full diff becomes available.
      for (const path of job.changedFiles ?? []) {
        const key = fileKey(cwd, path)
        if (!files.has(key)) files.set(key, { path, cwd, additions: 0, deletions: 0, lineStatsKnown: false })
      }
    }
    const entries = [...files.values()]
    return {
      files: entries,
      additions: entries.reduce((total, file) => total + file.additions, 0),
      deletions: entries.reduce((total, file) => total + file.deletions, 0),
      pendingLineStats: entries.filter(file => file.lineStatsKnown === false).length,
    }
  }, [round, snapshots, scope])
  return { summary, key: round ? `${groupId}:${round.id}` : null }
}
