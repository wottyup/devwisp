import { useCallback, useEffect, useRef, useState } from 'react'
import { createId } from '../lib/createId'
import type { DevWispController } from '../hooks/useDevWisp'
import { composerDraftScopeForThread, newThreadComposerDraftScope, readComposerDraft, saveComposerDraft } from '../components/chatShared'
import { scopedComposerDraft } from '../lib/composerScope'
import { readComposerImageDraftSnapshot, saveComposerImageDraft } from '../lib/composerImageDrafts'
import type { DraftReceiver, DraftShelfSource } from '../features/composer/drafts/DraftShelfContext'
import type { DraftAppend, DraftShelfTarget } from '../features/composer/drafts/draftShelfStore'
import type { ExecutionTarget } from '../features/execution/types'
import { sha256 } from '../features/review/sha256'
import { useWorkbenchIdentity, workbenchRequest } from './workbenchContext'
import type { PlanDraftBinding } from '../features/artifacts/PlanMessageContext'
import { devwispClient } from '../lib/devwispClient'

export interface BoundWorkbenchTarget extends ExecutionTarget { scope: string; paneId: string; label: string; ownerId: string; sourceKey: string }
function tabId() {
  const key = 'devwisp.workbench-tab'
  let id = sessionStorage.getItem(key)
  if (!id || (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'navigate') {
    id = createId(); sessionStorage.setItem(key, id)
  }
  return id
}
const newDraftMigrations = new Map<string, Promise<void>>()
const bindingKey = (scope: string, pane: string) => JSON.stringify([scope, pane])
export function useWorkbenchHost(token: string, remotes: DevWispController[], selectedPane: number, openPanes: number[]) {
  const identity = useWorkbenchIdentity()
  const [tab] = useState(tabId)
  const [resolved, setResolved] = useState<Record<number, BoundWorkbenchTarget>>({})
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt(value => value + 1), [])
  const alive = useRef(true)
  const receivers = useRef(new Map<string, DraftReceiver>())
  const scopeFor = (index: number) => {
    const remote = remotes[index]
    if (!identity || remote.activeThread?.id) return composerDraftScopeForThread(remote.activeThread?.id)
    return scopedComposerDraft(`new:${JSON.stringify([index, remote.activeEngine, remote.runtime.workspace ?? identity.workspace])}`)
  }
  const sources = openPanes.map(index => {
    const remote = remotes[index]
    const source = { index, id: remote.activeThread?.id ?? null, cwd: remote.activeThread?.cwd ?? remote.runtime.workspace ?? identity?.workspace,
      label: remote.activeThread?.name || remote.activeThread?.id || '新对话', scope: scopeFor(index) }
    return { ...source, key: JSON.stringify([source.index, source.id, source.cwd, source.scope]) }
  })
  const signature = JSON.stringify(sources)
  const targets = Object.fromEntries(sources.filter(source => resolved[source.index]?.sourceKey === source.key).map(source => [source.index, resolved[source.index]]))
  const latest = useRef({ identity, targets, selectedPane, openPanes }); latest.current = { identity, targets, selectedPane, openPanes }
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    if (!identity) return
    const controller = new AbortController()
    const timers = new Set<ReturnType<typeof setTimeout>>()
    // Resolve each open pane independently. An unavailable old thread cannot disable another pane.
    for (const source of sources) {
      if (resolved[source.index]?.sourceKey === source.key) continue
      const resolve = async (retryIndex: number) => {
        try {
          if (!source.id) {
            const migrationKey = `devwisp.new-draft-migration:${identity.ownerId}`
            if (!localStorage.getItem(migrationKey)) {
              let migration = newDraftMigrations.get(migrationKey)
              if (!migration) {
                migration = (async () => {
                  const text = readComposerDraft(newThreadComposerDraftScope)
                  const images = await readComposerImageDraftSnapshot(newThreadComposerDraftScope)
                  if (text && !readComposerDraft(source.scope) && !saveComposerDraft(source.scope, text)) throw new Error('旧草稿迁移未完成，请重试。')
                  const destination = await readComposerImageDraftSnapshot(source.scope)
                  if (images.images.length && !destination.images.length) await saveComposerImageDraft(source.scope, images.images)
                  localStorage.setItem(migrationKey, source.scope)
                })()
                newDraftMigrations.set(migrationKey, migration)
                void migration.catch(() => newDraftMigrations.delete(migrationKey))
              }
              await migration
            }
          }
          if (controller.signal.aborted) return
          const paneId = `${tab}:${source.index}`
          const target = await workbenchRequest<ExecutionTarget>(token, 'target', { threadId: source.id, cwd: source.cwd, windowId: paneId }, controller.signal, 10_000)
          if (!controller.signal.aborted) {
            setResolved(current => ({ ...current, [source.index]: { ...target, scope: source.scope, paneId, label: source.label, ownerId: identity.ownerId, sourceKey: source.key } }))
          }
        } catch (reason) {
          if (controller.signal.aborted) return
          const status = (reason as { status?: number } | null)?.status
          // Retry transient failures independently; a failing pane must not
          // cancel another pane's request or keep submitting forever.
          if (retryIndex < 4 && (!status || status >= 500 || status === 408 || status === 429)) {
            const timer = setTimeout(() => { timers.delete(timer); if (!controller.signal.aborted) void resolve(retryIndex + 1) }, 500 * 2 ** retryIndex)
            timers.add(timer)
          }
        }
      }
      void resolve(0)
    }
    return () => { controller.abort(); timers.forEach(clearTimeout) }
  }, [identity, signature, token, tab, attempt])
  useEffect(() => {
    window.addEventListener('online', retry)
    window.addEventListener('focus', retry)
    return () => { window.removeEventListener('online', retry); window.removeEventListener('focus', retry) }
  }, [retry])
  const validate = useCallback(async (target: BoundWorkbenchTarget) => {
    if (!alive.current || latest.current.identity?.ownerId !== target.ownerId || !latest.current.openPanes.some(index => `${tab}:${index}` === target.paneId)) return false
    const actual = await workbenchRequest<ExecutionTarget>(token, 'target', { threadId: target.threadId, cwd: target.cwd, windowId: target.windowId }, undefined, 10_000)
    return alive.current && actual.connectionId === target.connectionId && actual.targetVersion === target.targetVersion && actual.cwd === target.cwd
  }, [token, tab])
  const capture = useCallback((source: DraftShelfSource): DraftShelfTarget | undefined => {
    const target = latest.current.targets[latest.current.selectedPane]
    if (!target || target.scope !== source.scope) return undefined
    return { ownerId: target.ownerId, scope: target.scope, paneId: target.paneId, label: target.label, version: target.targetVersion, validate: () => validate(target) }
  }, [validate])
  const bind = useCallback((target: DraftShelfTarget, receiver: DraftReceiver) => { receivers.current.set(bindingKey(target.scope, target.paneId), receiver) }, [])
  const append = useCallback(async (target: BoundWorkbenchTarget, command: Omit<DraftAppend, 'signature'>) => {
    if (!await validate(target)) throw new Error('原目标已不可用，内容仍保留。')
    const receiver = receivers.current.get(bindingKey(target.scope, target.paneId))
    if (!receiver) throw new Error('请先打开原对话的输入框，再重试追加。')
    const signature = await sha256(JSON.stringify({ scope: target.scope, paneId: target.paneId, version: target.targetVersion, images: command.images, documents: command.documents, text: command.text ?? '' }))
    await receiver({ ...command, signature })
  }, [validate])
  const annotation = useCallback((index: number) => {
    const target = latest.current.targets[index]
    return target ? { scope: target.scope, identity: `${target.connectionId}:${target.paneId}:${target.targetVersion}`, validate: () => validate(target),
      appendImage: async (image: import('../lib/devwispClient').CodexImageAttachment, requestId: string) => append(target, { requestId, images: [image], documents: [] }) } : undefined
  }, [validate, append])
  const plans = useCallback((index: number): PlanDraftBinding | undefined => {
    const target = latest.current.targets[index]
    if (!target?.threadId) return undefined
    return { ownerId: target.ownerId, machineId: target.machineId, threadId: target.threadId, paneId: target.paneId, version: target.targetVersion,
      append: command => append(target, command), async readImage(path, signal) {
        if (!await validate(target)) throw new Error('原目标已不可用，预览未更新。')
        signal.throwIfAborted()
        return devwispClient.workspaceImage(token, target.cwd, path, signal)
      } }
  }, [append, validate, token])
  return { identity, targets, current: targets[selectedPane], capture, bind, append, validate, annotation, plans, scopeFor }
}
