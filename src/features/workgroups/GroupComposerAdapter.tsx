import { memberKey } from './client'
import { useCallback, useEffect, useRef, useState, type Ref } from 'react'
import type { ChatEngine, ComposerHandle, ComposerMenuOption, ComposerPreferences, MessageComposerProps } from '../../components/chatTypes'
import { MessageComposer } from '../../components/MessageComposer'
import { TranslationSelect } from '../../components/TranslationSelect'
import { createId } from '../../lib/createId'
import { saveComposerDraft } from '../../components/chatShared'
import { scopedComposerDraft } from '../../lib/composerScope'
import { WEB_TOOLS_DEFAULT } from '../../lib/webToolsPolicy'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../../lib/uiLanguage'
import { MemberPreferences } from './MemberPreferences'
import { GroupQueue } from './GroupQueue'
import { useGroupComposerQueue } from './groupComposerQueue'
import { editQueuedMessage, queuedMessage, type QueuedMessage } from './queuedClient'
import { groupComposerSentEvent } from './GroupComposer'
import { useGroupComposerFiles } from './groupComposerFiles'
import { RecordPreview } from './TaskProgress'
import { refreshGroups, sendMessage, type Group, type Member, type MemberReasoningCatalogs, type MemberSettings, type Round, type Submission } from './client'
import './GroupComposer.css'

type PendingSubmission = { signature: string; submission: Submission }
const pendingSubmissions = new Map<string, PendingSubmission>()

export type GroupComposerState = { mode: Round['mode']; recipient?: string }

export function groupComposerScope(groupId: string) {
  return scopedComposerDraft(`workgroup:${groupId}`)
}

function groupDraftScope(groupId: string) {
  const scope = groupComposerScope(groupId)
  const legacyKey = `devwisp.workgroups.draft.${groupId}`
  const storedKey = `devwisp.composer-draft.${encodeURIComponent(scope)}`
  try {
    if (window.localStorage.getItem(storedKey) === null) {
      const legacyDraft = window.sessionStorage.getItem(legacyKey)
      if (legacyDraft && saveComposerDraft(scope, legacyDraft)) window.sessionStorage.removeItem(legacyKey)
    }
  } catch { /* Keep an existing in-memory draft if browser storage is unavailable. */ }
  return scope
}

function memberSettingsFor(group: Group, settings: MemberSettings, reasoning: MemberReasoningCatalogs) {
  return Object.fromEntries(group.members.map((member: Member) => {
    if (member.engine === 'external-agent') return [memberKey(member), {}]
    const preferences: ComposerPreferences = { ...settings(member) }
    const modelKey = member.engine === 'claude-code' ? 'claudeModel' : 'model'
    const effortKey = member.engine === 'claude-code' ? 'claudeEffort' : 'effort'
    const model = member.model ?? preferences[modelKey] ?? reasoning[member.engine].defaultModel
    const capability = model ? reasoning[member.engine].models[model] : undefined
    const selectedEffort = member.effort ?? preferences[effortKey]
    const compatibleMemberEffort = capability && member.effort
      ? capability.options.some(option => option.value === member.effort)
        ? member.effort
        : capability.options.some(option => option.value === capability.defaultEffort)
          ? capability.defaultEffort ?? null
          : capability.options[0]?.value ?? null
      : member.effort
    if (capability && selectedEffort && !capability.options.some(option => option.value === selectedEffort)) {
      preferences[effortKey] = capability.options.some(option => option.value === capability.defaultEffort)
        ? capability.defaultEffort
        : capability.options[0]?.value
    }
    return [memberKey(member), { ...preferences,
      ...(member.effort !== undefined && member.effort !== null ? { memberEffort: compatibleMemberEffort } : {}),
    }]
  }))
}

export function GroupComposerAdapter({ group, ready = true, token, settings, models, reasoning, composerState, onComposerStateChange, composerProps, composerRef, onSent, editRequest }: {
  group: Group
  ready?: boolean
  token: string
  settings: MemberSettings
  models: Record<ChatEngine, ComposerMenuOption[]>
  reasoning: MemberReasoningCatalogs
  composerState: GroupComposerState
  onComposerStateChange: (state: GroupComposerState) => void
  composerProps: MessageComposerProps
  composerRef: Ref<ComposerHandle>
  onSent: () => void
  editRequest?: { round: Round; serial: number }
}) {
  useUiLanguage()
  const [scope] = useState(() => groupDraftScope(group.id))
  const [activeGroup, setActiveGroup] = useState(group)
  const rounds = useGroupComposerQueue(token, group.id)
  const localComposer = useRef<ComposerHandle | null>(null)
  const [editing, setEditing] = useState<{ round: Round; message: QueuedMessage }>()
  const editingRef = useRef(editing)
  editingRef.current = editing
  const [editError, setEditError] = useState('')
  const pendingEdit = useRef<{ signature: string; id: string } | undefined>(undefined)
  const openingEdit = useRef<{ round: Round; message: QueuedMessage } | undefined>(undefined)
  const loadingEdit = useRef(false)
  const { mode, recipient } = composerState
  const [savingPreferences, setSavingPreferences] = useState(false)
  const files = useGroupComposerFiles(token, group.id)
  const [filePreview, setFilePreview] = useState<{ path: string; diff?: string; cwd?: string } | null>(null)
  const handleDraftChange = useCallback((draft: string) => {
    if (composerProps.activePane) composerProps.onDraftChange(draft)
  }, [composerProps.activePane, composerProps.onDraftChange])

  useEffect(() => {
    if (editRequest) void beginGroupEdit(editRequest.round)
  }, [editRequest?.serial])

  useEffect(() => {
    setActiveGroup(group)
  }, [group.revision])


  useEffect(() => {
    if (ready && recipient && !group.members.some(member => memberKey(member) === recipient)) {
      onComposerStateChange({ ...composerState, recipient: undefined })
    }
  }, [group.revision, ready, recipient, composerState, onComposerStateChange])

  const leader = activeGroup.members.find(member => memberKey(member) === activeGroup.leaderId)
  const choices = activeGroup.members.filter(member => mode !== 'develop' || memberKey(member) !== activeGroup.leaderId)
  const target = recipient ?? (mode === 'chat' ? activeGroup.leaderId ?? '' : '')
  const validTarget = !target || choices.some(member => memberKey(member) === target)
  const submissionTarget = `${scope}:${activeGroup.revision}:${mode}:${target || 'default'}`

  async function sendGroupMessage(input: Parameters<MessageComposerProps['onSend']>[0]) {
    if (!ready || !activeGroup.leaderId || !validTarget || !choices.length || savingPreferences) return false
    const submission: Submission = {
      id: createId(),
      revision: activeGroup.revision,
      mode,
      text: input.prompt,
      targetId: target || null,
      settings: memberSettingsFor(activeGroup, settings, reasoning),
      images: input.images,
      documents: (input.documents ?? []).map(({ name, content, sourceFileId }) => ({ name, content, sourceFileId })),
    }
    const signature = JSON.stringify([activeGroup.id, activeGroup.revision, mode, target, submission.text,
      submission.settings, submission.images, submission.documents])
    const pending = pendingSubmissions.get(scope)
    const queued = pending?.signature === signature
      ? pending.submission
      : submission
    pendingSubmissions.set(scope, { signature, submission: queued })
    try {
      await sendMessage(token, activeGroup.id, queued)
      if (pendingSubmissions.get(scope)?.signature === signature) pendingSubmissions.delete(scope)
      refreshGroups()
      onSent()
      window.dispatchEvent(new CustomEvent(groupComposerSentEvent, { detail: { groupId: activeGroup.id } }))
      return true
    } catch (reason) {
      throw new Error(reason instanceof Error ? uiMessage(reason.message) : ui('发送失败'))
    }
  }

  const editGroup = editing ? { ...activeGroup, revision: editing.message.revision,
    leaderId: editing.message.members[editing.message.leader - 1]?.threadId ?? null,
    members: editing.message.members.map(member => {
      const preference = editing.message.settings[memberKey(member)] ?? {}
      return { ...member, model: member.engine === 'claude-code' ? preference.claudeModel : preference.model,
        effort: member.engine === 'claude-code' ? preference.claudeEffort : preference.effort }
    }) } : activeGroup
  const controlMode = editing?.message.mode ?? mode
  const controlChoices = editGroup.members.filter(member => controlMode !== 'develop' || memberKey(member) !== editGroup.leaderId)
  const controlTarget = editing ? editing.message.targetId ?? '' : target
  const controls = <div className="wg-shared-composer-controls">
    <div className="wg-modes" role="group" aria-label={ui('群聊')}>
      {(['chat', 'develop'] as const).map(value => <button type="button" key={value}
        aria-pressed={controlMode === value} disabled={Boolean(editing) || savingPreferences || !ready} onClick={() => {
          if (mode !== value) onComposerStateChange({ mode: value, recipient: undefined })
        }}>{ui(value === 'chat' ? '群聊' : '派任务')}</button>)}
    </div>
    <TranslationSelect label={ui('消息接收人')} hideLabel className={`wg-recipient-select${!controlTarget ? ' wg-recipient-select--default' : ''}`}
      value={controlTarget} disabled={savingPreferences || !ready} options={[
        { value: '', label: ui(controlMode === 'develop' ? '负责人分工' : '@全体成员') },
        ...controlChoices.map(member => ({ value: memberKey(member), label: `@${member.name}` })),
      ]} onChange={value => editing
        ? setEditing(current => current ? { ...current, message: { ...current.message, targetId: value || null } } : current)
        : onComposerStateChange({ ...composerState, recipient: value })} menuWidth={240} />
    {ready && <MemberPreferences key={editing ? `edit:${editing.round.id}` : 'normal'} group={editGroup} token={token} settings={settings} models={models} reasoning={reasoning}
      onSaved={editing ? () => {} : setActiveGroup} onSavingChange={setSavingPreferences}
      onSaveMembers={editing ? async members => {
        setEditing(current => {
          if (!current) return current
          const next = { ...current.message.settings }
          for (const member of members) {
            const original = editGroup.members.find(item => item.threadId === memberKey(member))
            if (original && (original.model ?? null) === (member.model ?? null)
              && (original.effort ?? null) === (member.effort ?? null)) continue
            const modelKey = member.engine === 'claude-code' ? 'claudeModel' : 'model'
            const effortKey = member.engine === 'claude-code' ? 'claudeEffort' : 'effort'
            // Explicit null clears an existing override; omitted fields are merged by the queue API.
            next[memberKey(member)] = { ...next[memberKey(member)], [modelKey]: member.model ?? null, [effortKey]: member.effort ?? null } as ComposerPreferences
          }
          return { ...current, message: { ...current.message, settings: next } }
        })
        return { ...editGroup, members }
      } : undefined} />}
    {editing && <details className="wg-queued-inline-settings">
      <summary>{ui('更多设置')}</summary>
      <div className="wg-queued-inline-settings__panel">
        {editGroup.members.map(member => {
          const preference = editing.message.settings[memberKey(member)] ?? {}
          const update = (changes: Partial<ComposerPreferences>) => setEditing(current => current ? {
            ...current, message: { ...current.message, settings: { ...current.message.settings,
              [memberKey(member)]: { ...current.message.settings[memberKey(member)], ...changes } } },
          } : current)
          return <fieldset key={memberKey(member)}><legend>{member.name}</legend>
            {member.engine === 'codex' && <label>{ui('审批方式')}<select value={preference.approvalPolicy ?? 'on-request'}
              onChange={event => update({ approvalPolicy: event.currentTarget.value as ComposerPreferences['approvalPolicy'] })}>
              <option value="on-request">{ui('按需确认')}</option><option value="never">{ui('不请求确认')}</option>
            </select></label>}
            {member.engine === 'claude-code' && <label>{ui('权限模式')}<select value={preference.claudePermissionMode ?? 'default'}
              onChange={event => update({ claudePermissionMode: event.currentTarget.value as ComposerPreferences['claudePermissionMode'] })}>
              {['default', 'manual', 'acceptEdits', 'auto', 'bypassPermissions', 'dontAsk', 'plan'].map(value => <option key={value}>{value}</option>)}
            </select></label>}
            {member.engine === 'deepseek-harness' && <>
              <label>{ui('代理预设')}<select value={preference.deepseekAgentPreset ?? ''} onChange={event => update({ deepseekAgentPreset: (event.currentTarget.value || undefined) as ComposerPreferences['deepseekAgentPreset'] })}>
                <option value="">{ui('自动')}</option>{['standard', 'ptc', 'minimal', 'cordis', 'legacy'].map(value => <option key={value}>{value}</option>)}
              </select></label>
              <label>{ui('权限模式')}<select value={preference.deepseekPermissionMode ?? ''} onChange={event => update({ deepseekPermissionMode: (event.currentTarget.value || undefined) as ComposerPreferences['deepseekPermissionMode'] })}>
                <option value="">{ui('跟随会话设置')}</option>{['read-only', 'workspace-write', 'full-access-ask', 'danger-full-access', 'plan'].map(value => <option key={value}>{value}</option>)}
              </select></label>
              <label><input type="checkbox" checked={Boolean(preference.deepseekTeamEnabled)} onChange={event => update({ deepseekTeamEnabled: event.currentTarget.checked })} />{ui('启用团队模式')}</label>
            </>}
            {preference.webTools && <>
              <label><input type="checkbox" checked={preference.webTools.search} onChange={event => update({ webTools: { ...preference.webTools!, search: event.currentTarget.checked } })} />{ui('搜索')}</label>
              <label><input type="checkbox" checked={preference.webTools.fetch} onChange={event => update({ webTools: { ...preference.webTools!, fetch: event.currentTarget.checked } })} />{ui('读取网页')}</label>
            </>}
          </fieldset>
        })}
      </div>
    </details>}
  </div>

  const currentEditRound = editing ? rounds.find(round => round.id === editing.round.id) : undefined
  const editWarning = editing && currentEditRound && currentEditRound.status !== 'queued'
    ? ui('这条群消息已开始，无法编辑；本地草稿仍保留。')
    : editing && currentEditRound && currentEditRound.revision > editing.message.revision
      ? uiFormat('群消息已更新到版本 {0}。本地草稿和基准版本 {1} 已保留；保存时会提示版本冲突。', currentEditRound.revision, editing.message.revision)
      : ''
  const status = editWarning ? <p role="alert">{editWarning}</p> : composerProps.composerStatus ?? (!validTarget
    ? <p className="wg-composer-error" role="alert">{ui('被 @ 的成员已不在群里，请编辑消息重新选择。')}</p>
    : !choices.length ? <p className="wg-composer-error">{ui('请先在群聊设置中添加执行成员。')}</p>
      : null)
  const previewMember = leader ?? activeGroup.members[0]

  async function beginGroupEdit(round: Round) {
    if (editingRef.current || loadingEdit.current) return
    loadingEdit.current = true
    setEditError('')
    try {
      const message = await queuedMessage(token, round)
      if (message.status !== 'queued') throw new Error(ui('这条群消息已开始，无法编辑；本地草稿仍保留。'))
      openingEdit.current = { round, message }
      if (!localComposer.current) throw new Error(ui('读取排队消息失败'))
      await localComposer.current.beginQueuedEdit({ id: round.id, text: message.text,
        images: message.images, documents: message.documents, createdAt: message.createdAt })
    } catch (reason) {
      setEditError(reason instanceof Error ? uiMessage(reason.message) : ui('读取排队消息失败'))
    } finally {
      openingEdit.current = undefined
      loadingEdit.current = false
    }
  }

  async function saveGroupEdit(id: string, input: Parameters<MessageComposerProps['onUpdateQueuedMessage']>[1]) {
    const current = editingRef.current
    if (!current || current.round.id !== id) return false
    const latest = rounds.find(round => round.id === id)
    if (latest && latest.status !== 'queued') throw new Error(ui('这条群消息已开始，无法编辑；本地草稿仍保留。'))
    const payload = { revision: current.message.revision, targetId: current.message.targetId,
      settings: current.message.settings, text: input.prompt, images: input.images, documents: input.documents ?? [] }
    const signature = JSON.stringify(payload)
    if (pendingEdit.current?.signature !== signature) pendingEdit.current = { signature, id: createId() }
    await editQueuedMessage(token, current.round, { ...payload, requestId: pendingEdit.current.id })
    pendingEdit.current = undefined
    refreshGroups()
    return true
  }

  return <><div className="wg-chat wg-shared-composer-adapter" data-group-id={activeGroup.id}>
    <MessageComposer {...composerProps}
      key={scope}
      ref={node => {
        localComposer.current = node
        if (typeof composerRef === 'function') composerRef(node)
        else if (composerRef) composerRef.current = node
      }}
      usageConversations={undefined}
      threadId={undefined}
      translationEnabled={false}
      translation={{ ...composerProps.translation, enabled: false }}
      webTools={WEB_TOOLS_DEFAULT}
      draftScope={scope}
      onDraftChange={handleDraftChange}
      submissionTarget={submissionTarget}
      connection="connected"
      isRunning={false}
      isReplying={false}
      canInterrupt={false}
      fileChangeSummary={files.summary}
      fileChangeSummaryKey={files.key}
      onOpenChangedFile={previewMember ? (path, diff, cwd) => setFilePreview({ path, diff, cwd }) : undefined}
      reserveFileChangeSummarySpace={false}
      stableQueueHeight={composerProps.stableQueueHeight}
      composerEngine={leader?.engine === 'external-agent' ? 'codex' : leader?.engine ?? 'codex'}
      showCodexPreferences={leader?.engine !== 'claude-code'}
      writerConflict={false}
      modelSupportsImages
      selectedModel=""
      selectedEffort="default"
      onSend={sendGroupMessage}
      queuedMessages={[]}
      composerQueueContent={<GroupQueue token={token} rounds={rounds} compact={composerProps.stableQueueHeight} onEdit={round => void beginGroupEdit(round)} />}
      onSendQueuedNow={async () => false}
      onRetryQueuedTranslation={async () => false}
      onBeginQueuedEdit={() => {
        if (!openingEdit.current) return false
        setEditing(openingEdit.current)
        return true
      }}
      onUpdateQueuedMessage={saveGroupEdit}
      onEndQueuedEdit={() => { setEditing(undefined); return true }}
      onRemoveQueued={() => false}
      onMoveQueued={async () => false}
      canContinue={false}
      continuationPending={false}
      onRefresh={() => {}}
      onCreateThread={() => {}}
      createThreadDisabled
      createThreadUnavailable={{}}
      showModelPreferences={false}
      composerFooterControls={controls}
      composerStatus={editError ? <p role="alert">{editError}</p> : status}
      composerVariant="group"
      allowScheduling={false}
      allowNewThread={false}
      showTokenUsage={false}
      allowImageAnnotation={false}
      submissionAllowed={ready && Boolean(activeGroup.leaderId) && validTarget && choices.length > 0 && !savingPreferences}
      editorPlaceholder={ui(mode === 'develop' ? '描述开发目标和验收条件…' : '发消息给群里的助手…')}
      editorAriaLabel={ui(mode === 'develop' ? '派任务' : '发送群消息')}
      sendButtonLabel={ui(mode === 'develop' ? '派任务' : '发送群消息')}
    />
  </div>
    {filePreview && previewMember && <RecordPreview token={token} member={{ ...previewMember,
      cwd: filePreview.cwd ?? previewMember.cwd }} preview={filePreview} onClose={() => setFilePreview(null)} />}
  </>
}
