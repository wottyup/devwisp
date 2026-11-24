import { useEffect, useLayoutEffect, useCallback, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { devwispClient, RemoteApiError, type CodexModel, type CodexQueuedMessage, type CollaborationEngine, type CollaborationEngineSettings, type CollaborationTask } from '../lib/devwispClient'
import { collaborationId } from '../lib/collaborationId'
import { collaborationUsageConversations } from '../lib/conversationUsage'
import { useCollaborationEscape } from '../hooks/useCollaborationEscape'
import { collaborationRoundState } from '../lib/collaborationRoundState'
import { queuedRequestText } from '../lib/threadMessageMerge'
import { ui } from '../lib/uiLanguage'
import { CollaborationNotice } from './CollaborationNotice'
import { useGroupActivityContext } from './GroupActivity'
import { groupMergedFiles } from '../lib/groupActivity'
import type { ComposerHandle, ComposerSendInput, MessageComposerProps } from './DevWispPage'

type Settings = Partial<Record<CollaborationEngine, CollaborationEngineSettings>>
interface Props {
  task: CollaborationTask; token: string; visible: boolean; activePane?: boolean
  sendRef?: RefObject<((input: ComposerSendInput) => Promise<boolean>) | null>
  onDraftChange?: (id: string, draft: string) => void
  composerRef: RefObject<ComposerHandle | null>; base: MessageComposerProps
  onFileChangeSummaryChange?: (groupId: string, hasFiles: boolean) => void
  catalogs: Record<CollaborationEngine, CodexModel[]>
  permissions: Pick<MessageComposerProps, 'authorizationOptions'>['authorizationOptions']
  onRefresh: () => Promise<void>; onCreate: () => void; onUnauthorized: () => void
  onErrorChange?: (message: string) => void
  render: (props: Partial<MessageComposerProps>, ref: RefObject<ComposerHandle | null>) => ReactNode
}
const labels = { codex: 'Codex', 'claude-code': 'Claude', 'deepseek-harness': 'DeepSeek' }

export function CollaborationComposer({ task, token, visible, activePane = true, composerRef, sendRef, onDraftChange, base, onFileChangeSummaryChange, catalogs, permissions, onRefresh, onCreate, onUnauthorized, onErrorChange, render }: Props) {
  const syncDraft = useCallback((draft: string) => onDraftChange?.(task.id, draft), [onDraftChange, task.id])
  const queueId = `collaboration:${task.id}`
  const storageKey = `devwisp.group-composer-settings:${task.id}`
  const engines = [...new Set(Object.values(task.members).map((member) => member.engine))]
  const [selectedEngine, setSelectedEngine] = useState<CollaborationEngine | null>(null)
  const settingsEngine = selectedEngine && engines.includes(selectedEngine) ? selectedEngine : engines[0] ?? null
  const engine = settingsEngine ?? engines[0] ?? 'codex'
  const [settings, setSettings] = useState<Settings>(() => {
    try { return JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {} } catch { return {} }
  })
  const [temporary, setTemporary] = useState(false)
  const [temporaryModels, setTemporaryModels] = useState<Settings>({})
  const [queue, setQueue] = useState<CodexQueuedMessage[]>([])
  const queueRef = useRef(queue)
  const [error, setError] = useState('')
  const [queueError, setQueueError] = useState('')
  const [controlling, setControlling] = useState(false)
  const controlPending = useRef(false)
  const [editing, setEditing] = useState(false)
  const owner = useRef(collaborationId())
  const pending = useRef<{ fingerprint: string; payload: CodexQueuedMessage } | null>(null)
  const edits = useRef(new Map<string, symbol>())
  const queueRevision = useRef(0)
  const latest = useRef({ onRefresh, onUnauthorized }); latest.current = { onRefresh, onUnauthorized }
  useEffect(() => { onErrorChange?.(error || queueError) }, [error, queueError, onErrorChange])
  useEffect(() => {
    if (!activePane) composerRef.current?.closeOpenMenu()
  }, [activePane, composerRef])
  const active = task.status === 'running' || task.status === 'waiting'
  const paused = task.status === 'paused' || task.status === 'failed'
  // Pausing the group does not guarantee that every native reply has stopped.
  // Keep the shared stop control until those replies have been released.
  const replying = active || (paused && Object.keys(task.activeMemberThreads ?? {}).length > 0)
  const roundState = collaborationRoundState(task)
  const resumable = paused && !replying && roundState.canResume
  useCollaborationEscape({
    enabled: visible && activePane && task.kind === 'group', replying, composerRef,
    onInterrupt: () => void control('pause'),
  })
  const modelSettings = Object.fromEntries(engines.map((id) => [id, {
    ...(id === 'codex' ? { approvalPolicy: 'on-request' } : id === 'claude-code' ? { claudePermissionMode: 'default' } : { deepseekPermissionMode: 'workspace-write' }),
    ...settings[id], ...temporaryModels[id],
  }])) as Settings
  const activity = useGroupActivityContext()
  const mergedFiles = groupMergedFiles(task)
  const groupFileSummary = activity.fileSummary ?? (mergedFiles.length ? { files: mergedFiles.map((path) => ({ path, additions: 0, deletions: 0 })), additions: 0, deletions: 0 } : null)
  const hasFileChanges = Boolean(groupFileSummary?.files.length)
  useLayoutEffect(() => {
    onFileChangeSummaryChange?.(task.id, hasFileChanges)
    return () => onFileChangeSummaryChange?.(task.id, false)
  }, [task.id, hasFileChanges, onFileChangeSummaryChange])
  const chosen = modelSettings[engine] ?? {}
  const models = catalogs[engine]
  const defaultModel = models.find((item) => item.isDefault) ?? models[0]
  const model = chosen.model ?? (engine === 'claude-code' ? 'default' : defaultModel?.model || defaultModel?.id || '')
  const effort = chosen.effort ?? 'default'
  const currentModel = models.find((item) => (item.model || item.id) === model)
  const reasoningByModel = useMemo(() => Object.fromEntries(models.map((item) => [item.model || item.id || '', {
    options: (item.supportedReasoningEfforts ?? []).map((option) => ({ value: option.reasoningEffort, label: option.reasoningEffort })),
    defaultEffort: item.defaultReasoningEffort,
  }])), [models])
  function update(changes: CollaborationEngineSettings, modelOnly = false) {
    if (!settingsEngine) return
    if (temporary && modelOnly) { setTemporaryModels((current) => ({ ...current, [engine]: { ...current[engine], ...changes } })); return }
    setSettings((current) => {
      const next = { ...current, [engine]: { ...current[engine], ...changes } }
      try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { /* Keep the working session usable. */ }
      return next
    })
  }
  function changeModel(value: string) {
    if (engine === 'claude-code') { update({ model: value }, true); return }
    const reasoning = reasoningByModel[value]
    update({ model: value, effort: reasoning?.options.some((option) => option.value === effort)
      ? effort : reasoning?.defaultEffort ?? reasoning?.options[0]?.value ?? 'default' }, true)
  }
  function messageFor(cause: unknown) {
    if (cause instanceof RemoteApiError && cause.status === 401) latest.current.onUnauthorized()
    return cause instanceof Error ? cause.message : ui('请求失败，请重试')
  }
  function report(cause: unknown) {
    setError(messageFor(cause))
    return false
  }
  async function refreshQueue() {
    const revision = ++queueRevision.current
    try {
      const result = await devwispClient.queuedMessages(token, queueId)
      if (revision === queueRevision.current) { queueRef.current = result.queue; setQueue(result.queue); setQueueError('') }
    } catch (cause) {
      if (revision === queueRevision.current) setQueueError(messageFor(cause))
    }
  }
  useEffect(() => {
    if (!visible || task.kind !== 'group') return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      await refreshQueue()
      if (live) timer = setTimeout(() => void poll(), 2000)
    }
    void poll()
    return () => { live = false; clearTimeout(timer); ++queueRevision.current }
    // Each group owns its queue; changing native chat never selects this queue.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, queueId, visible, task.kind])
  useEffect(() => {
    const timer = setInterval(() => {
      for (const [id, lease] of edits.current) void devwispClient.renewQueuedEdit(token, queueId, id, owner.current).catch((cause) => {
        if (edits.current.get(id) !== lease) return
        if (cause instanceof RemoteApiError && cause.status === 409) {
          edits.current.delete(id)
          setEditing(edits.current.size > 0)
        }
        report(cause)
      })
    }, 10000)
    const editing = edits.current, ownerId = owner.current
    return () => {
      clearInterval(timer)
      for (const id of editing.keys()) void devwispClient.queueAction(token, queueId, 'edit/end', id, ownerId).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, queueId])
  async function mutate(action: () => Promise<{ queue: CodexQueuedMessage[]; sent?: boolean }>, requireSent = false, messageId?: string) {
    ++queueRevision.current
    try {
      const result = await action()
      ++queueRevision.current; queueRef.current = result.queue; setQueue(result.queue)
      setError(requireSent && !result.sent
        ? result.queue.find((item) => item.id === messageId)?.blockedReason || ui('插队发送未确认成功，消息仍在队列中；请查看错误提示或核对聊天记录。')
        : '')
      // The queue acknowledgement owns the send state. Refreshing the group
      // and sidebar can be slow and must not keep delivery controls spinning.
      // The conversation owns read failures and clears them when polling
      // recovers. A sidebar refresh cannot turn an accepted send into failure.
      void latest.current.onRefresh().catch(() => {})
      return requireSent ? Boolean(result.sent) : true
    } catch (cause) {
      // The server may have accepted the submission before a later delivery
      // request failed. Recover its queue state without hiding that failure.
      void refreshQueue()
      return report(cause)
    }
  }
  async function beginEdit(id: string) {
    const ok = await mutate(() => devwispClient.queueAction(token, queueId, 'edit/begin', id, owner.current))
    if (ok) { edits.current.set(id, Symbol()); setEditing(true) }
    return ok
  }
  function payloadFor(input: ComposerSendInput, previous?: CodexQueuedMessage): CodexQueuedMessage {
    const { prompt, sendDirectly: _direct, continuePaused: _continue, onDeliveryStatus: _delivery, ...values } = input
    const text = prompt.trim()
    const snapshot = previous?.collaborationSettings ?? modelSettings
    const normalizedSettings = Object.fromEntries(Object.entries(snapshot).map(([id, value]) => [id, {
      ...value, model: !value.model || value.model === 'default' ? undefined : value.model,
      effort: !value.effort || value.effort === 'default' ? undefined : value.effort,
    }]))
    if (settingsEngine) {
      const modelKey = settingsEngine === 'claude-code' ? 'claudeModel' : 'model'
      const effortKey = settingsEngine === 'claude-code' ? 'claudeEffort' : 'effort'
      normalizedSettings[settingsEngine] = { ...normalizedSettings[settingsEngine],
        model: Object.hasOwn(input, modelKey) ? input[modelKey] || undefined : previous ? normalizedSettings[settingsEngine]?.model : model,
        effort: Object.hasOwn(input, effortKey) ? input[effortKey] || undefined : previous ? normalizedSettings[settingsEngine]?.effort : effort,
      }
      if (normalizedSettings[settingsEngine].model === 'default') normalizedSettings[settingsEngine].model = undefined
      if (normalizedSettings[settingsEngine].effort === 'default') normalizedSettings[settingsEngine].effort = undefined
    }
    return { ...previous, originalText: undefined, translation: undefined, translationStatus: undefined, translationError: undefined,
      ...values, id: previous?.id ?? collaborationId(), createdAt: previous?.createdAt ?? new Date().toISOString(),
      text, requestText: queuedRequestText(text, input.documents) || ui('请查看附件。'), collaborationSettings: normalizedSettings }
  }
  async function send(input: ComposerSendInput) {
    if (task.kind !== 'group') {
      try {
        await devwispClient.noteCollaboration(token, task.id, input.prompt)
        void latest.current.onRefresh().catch(() => {})
        return true
      } catch (cause) { return report(cause) }
    }
    const payload = payloadFor(input)
    const { id: _id, createdAt: _at, ...content } = payload
    const fingerprint = JSON.stringify(content)
    if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, payload }
    const request = pending.current.payload
    let accepted = false
    let delivery: 'sent' | 'queued' = 'queued'
    if (input.translationStatus === 'pending') accepted = await mutate(() => devwispClient.enqueueTranslatingMessage(token, queueId, request))
    else if (input.scheduledAt) accepted = await mutate(() => devwispClient.scheduleMessage(token, queueId, request))
    else {
      const immediate = Boolean(input.sendDirectly) || task.status === 'paused' || task.status === 'failed'
      let submitted = false
      accepted = await mutate(async () => {
        const result = await devwispClient.submitMessage(token, queueId, request)
        submitted = true
        const delivered = !result.sent && immediate ? await devwispClient.queueAction(token, queueId, 'send-now', request.id) : result
        delivery = delivered.sent ? 'sent' : 'queued'
        return delivered
      }, immediate, request.id)
      // A confirmed queue receipt owns the message even if steering fails.
      // Restoring that draft would offer a second copy while the first waits
      // in the queue; the error and queue controls own the retry instead.
      accepted ||= submitted
    }
    if (accepted) { input.onDeliveryStatus?.(delivery); pending.current = null; setTemporaryModels({}) }
    return accepted
  }
  useLayoutEffect(() => {
    if (!sendRef) return
    sendRef.current = send
    return () => { if (sendRef.current === send) sendRef.current = null }
  })
  async function control(action: 'pause' | 'resume') {
    if (controlPending.current) return
    controlPending.current = true
    setControlling(true)
    try {
      await devwispClient.controlCollaboration(token, task.id, action)
      setError('')
      void latest.current.onRefresh().catch(() => {})
      void refreshQueue()
    }
    catch (cause) { report(cause) } finally { controlPending.current = false; setControlling(false) }
  }
  return <div className="collaboration-composer">
    {!onErrorChange && (error || queueError) && <CollaborationNotice title={task.title} message={error || queueError} dismissible />}
    {render({
      activePane: activePane && visible,
      mentionSuggestions: task.kind === 'group' ? [...Object.values(task.members).map((member) => member.name!).filter(Boolean), ui('所有人')] : undefined,
      groupConversation: task.kind === 'group',
      threadId: queueId, draftScope: `thread:${queueId}`, onDraftChange: syncDraft,
      usageConversations: collaborationUsageConversations(task),
      connection: task.status === 'completed' || !engines.length ? 'disconnected' : 'connected', managedTask: false,
      isRunning: replying, isReplying: replying, canInterrupt: true, isInterrupting: controlling, writerConflict: false,
      fileChangeSummary: groupFileSummary, fileChangeSummaryKey: `${task.id}:${task.round}`,
      reserveFileChangeSummarySpace: base.reserveFileChangeSummarySpace, stableQueueHeight: base.stableQueueHeight,
      memberSettings: engines.length ? {
        value: settingsEngine ?? 'all',
        options: engines.map((id) => ({ value: id, label: labels[id] })),
        onChange: (value) => { if (!editing) setSelectedEngine(engines.find((id) => id === value) ?? null) },
      } : undefined,
      composerEngine: engine, showCodexPreferences: engine !== 'claude-code', showModelPreferences: settingsEngine !== null,
      modelSupportsImages: task.kind === 'group' && (!currentModel?.inputModalities || currentModel.inputModalities.includes('image')),
      modelOptions: models.flatMap((item) => item.model || item.id ? [{ value: item.model || item.id!, label: item.displayName || item.model || item.id! }] : []),
      selectedModel: model, selectedEffort: effort,
      reasoningOptions: reasoningByModel[model]?.options ?? [], reasoningOptionsByModel: reasoningByModel,
      selectedApprovalPolicy: chosen.approvalPolicy ?? 'on-request', selectedClaudePermissionMode: chosen.claudePermissionMode ?? 'default',
      selectedDeepseekPermissionMode: chosen.deepseekPermissionMode ?? 'workspace-write', selectedDeepseekAgentPreset: chosen.deepseekAgentPreset ?? 'standard',
      deepseekAgentPresetLocked: Object.values(task.members).some((member) => member.engine === 'deepseek-harness' && Boolean(member.threadId)),
      deepseekAgentPresetsAvailable: true, authorizationOptions: engine === 'deepseek-harness' ? permissions : base.authorizationOptions,
      onModelChange: changeModel, onEffortChange: (value) => update({ effort: value }, true),
      onApprovalPolicyChange: (value) => update({ approvalPolicy: value }), onClaudePermissionModeChange: (value) => update({ claudePermissionMode: value }),
      onDeepseekPermissionModeChange: (value) => update({ deepseekPermissionMode: value }), onDeepseekAgentPresetChange: (value) => update({ deepseekAgentPreset: value }),
      temporaryPreferences: temporary, onTemporaryPreferencesChange: (enabled) => { setTemporary(enabled); setTemporaryModels({}) },
      approvalPolicyUpdating: false, onSend: send, queuedMessages: queue.map((item) => {
        const preferences = item.collaborationSettings?.[engine]
        return { ...item, ...(engine === 'claude-code'
          ? { claudeModel: preferences?.model, claudeEffort: preferences?.effort }
          : { model: preferences?.model, effort: preferences?.effort }) }
      }),
      // A paused group still owns its unfinished round. An explicit send adds
      // to that round and resumes it; start-if-idle would leave it stuck.
      onSendQueuedNow: (id, mode) => mutate(() => task.kind === 'group' || mode === 'steer' ? devwispClient.queueAction(token, queueId, 'send-now', id) : devwispClient.startQueuedIfIdle(token, queueId, id), true, id),
      onRetryQueuedTranslation: (id) => mutate(() => devwispClient.retryQueuedTranslation(token, queueId, id)),
      onBeginQueuedEdit: beginEdit,
      onEndQueuedEdit: (id) => {
        // A locally closed editor must not keep renewing a failed release.
        edits.current.delete(id); setEditing(edits.current.size > 0)
        return mutate(() => devwispClient.queueAction(token, queueId, 'edit/end', id, owner.current))
      },
      onUpdateQueuedMessage: async (id, input) => {
        // Reacquire expired leases and read the acknowledgement immediately;
        // the caller may still hold callbacks from an older render.
        if (!await beginEdit(id)) return false
        const previous = queueRef.current.find((item) => item.id === id)
        return previous ? mutate(() => devwispClient.updateQueuedMessage(token, queueId, payloadFor(input, previous))) : Promise.resolve(false)
      },
      onRemoveQueued: async (id) => { const ok = await mutate(() => devwispClient.queueAction(token, queueId, 'remove', id, owner.current)); if (ok) { edits.current.delete(id); setEditing(edits.current.size > 0) } return ok },
      onMoveQueued: (id, adjacent, direction) => mutate(() => devwispClient.moveQueuedMessage(token, queueId, id, adjacent, direction)),
      onInterrupt: () => void control('pause'), onContinue: () => void control('resume'), canContinue: resumable && !controlling, continuationPending: resumable,
      continuationLabel: ui(roundState.resumeLabel), continuationHint: ui(roundState.resumeHint),
      onRefresh: () => { void latest.current.onRefresh().catch(() => {}); void refreshQueue() }, onCreateThread: onCreate, createThreadDisabled: false, createThreadTitle: ui('新建协同群'),
    }, composerRef)}
  </div>
}
