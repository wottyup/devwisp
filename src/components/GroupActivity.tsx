import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { CollaborationTask } from '../lib/devwispClient'
import { groupMergedFiles } from '../lib/groupActivity'
import { groupFileSummary, groupRelativeFile } from '../lib/groupFileSummary'
import { useGroupActivity, type GroupTurnActivity } from '../hooks/useGroupActivity'
import { summarizeFileChanges, CollaborationOperationLog, CollaborationFileChangeCard, type FileChangeSummary } from './CollaborationStatusBar'
import { GroupMemberProgress } from './GroupMemberProgress'
import { ui, useUiLanguage } from '../lib/uiLanguage'
import './groupActivity.css'

interface GroupActivityValue {
  entries: GroupTurnActivity[]
  errors: Record<string, string>
  retry: () => void
  fileSummary: FileChangeSummary | null
}
const Context = createContext<GroupActivityValue>({ entries: [], errors: {}, retry: () => {}, fileSummary: null })
export const useGroupActivityContext = () => useContext(Context)

export function GroupActivityProvider({ task, token, visible, onUnauthorized, children }: {
  task: CollaborationTask; token: string; visible: boolean; onUnauthorized: () => void; children: ReactNode
}) {
  const state = useGroupActivity(token, task, visible, onUnauthorized)
  const value = useMemo(() => {
    const entries = state.sources.map((source) => ({ ...state.entries[source.key], source })).filter((entry): entry is GroupTurnActivity => Boolean(entry.operations))
    const current = entries.filter((entry) => entry.source.current)
    const summary = summarizeFileChanges(current.flatMap((entry) => entry.changes.map((change) => ({
      ...change, changes: change.changes.map((file) => ({ ...file, cwd: entry.source.cwd })),
    }))))
    const pendingCwds = new Map<string, string>()
    const pendingPaths = current.filter((entry) => entry.source.active && !entry.finished).flatMap((entry) => {
      const nativePaths = new Set(entry.changes.flatMap((change) => change.changes.map((file) => file.path)))
      return entry.progress.editedPaths.flatMap((path) => {
        const relative = groupRelativeFile(path, entry.source.cwd)
        if (relative) pendingCwds.set(relative, entry.source.cwd)
        return relative && !nativePaths.has(relative) ? [relative] : []
      })
    })
    return { entries, errors: state.errors, retry: state.retry, fileSummary: groupFileSummary(summary, pendingPaths, groupMergedFiles(task), { projectCwd: task.cwd, pendingCwds }) }
  }, [state.sources, state.entries, state.errors, task])
  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function GroupActivityPanel({ task, onOpenFile, onOpenImage }: {
  task: CollaborationTask; onOpenFile: (path: string, cwd?: string, diff?: string) => void; onOpenImage?: (path: string, cwd?: string) => void
}) {
  useUiLanguage()
  const state = useGroupActivityContext()
  const active = Object.entries(task.activeMemberThreads ?? {})
  return <section className="group-live-activity" aria-label={ui('成员实时状态')}>
    {active.map(([role, threadId]) => {
      const entry = state.entries.find((entry) => entry.source.threadId === threadId && entry.source.active)
      if (entry?.finished) return null
      const member = task.members[role] || task.departedMembers?.[role]
      return <div className="group-live-activity__member" key={threadId}>
        <GroupMemberProgress name={member?.name || ui('群成员')} entry={entry} status={task.status} syncError={Boolean(entry && state.errors[entry.source.key])} />
        {entry && <CollaborationOperationLog operations={entry.operations} fileChanges={entry.changes} onOpenFile={(path, diff) => onOpenFile(path, entry.source.cwd, diff)} onOpenImage={(path) => onOpenImage?.(path, entry.source.cwd)} />}
      </div>
    })}
    {Object.keys(state.errors).length > 0 && <p className="group-live-activity__error" role="status">{ui('部分成员状态暂未加载，已有记录保留。')}<button type="button" onClick={state.retry}>{ui('重试')}</button></p>}
    {state.entries.filter((entry) => entry.source.current && !entry.source.active && !entry.source.eventIds.length && entry.operations.length > 0).map((entry) => <div className="group-live-activity__member" key={entry.source.key}>
      <strong>{entry.source.member.name || ui('群成员')}</strong>
      <CollaborationOperationLog operations={entry.operations} fileChanges={entry.changes} onOpenFile={(path, diff) => onOpenFile(path, entry.source.cwd, diff)} onOpenImage={(path) => onOpenImage?.(path, entry.source.cwd)} />
    </div>)}
    {!task.run && groupMergedFiles(task).length > 0 && <CollaborationFileChangeCard changes={[{ id: task.id, status: 'completed', changes: groupMergedFiles(task).map((path) => state.fileSummary?.files.find((file) => file.path === path) ?? { path, additions: 0, deletions: 0 }) }]} onOpenFile={(path, diff) => onOpenFile(path, task.cwd, diff)} />}
  </section>
}
