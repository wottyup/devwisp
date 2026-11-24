import { memo, useEffect, useRef, useState, type RefObject } from 'react'
import { devwispClient, messagesFromThread, type CodexImageAttachment, type CodexMessage, type CodexThreadDetails, type CollaborationEvent, type CollaborationMember, type CollaborationTask } from '../lib/devwispClient'
import { activityTimelineFromThread, fileChangesFromThread, operationsFromThread } from '../hooks/useDevWisp'
import { copyTextAndImagesToClipboard } from '../lib/clipboard'
import { containsChinese, defaultTranslationPreferences, readTranslationPreferencesIfAvailable, selectedTranslationProfileId, type TranslationPreferences } from '../lib/translationPreferences'
import { ui, useUiLanguage } from '../lib/uiLanguage'
import { MessageBubble, MessageContent, type ComposerHandle, type ComposerSendInput } from './DevWispPage'
import { CollaborationFileChangeCard, CollaborationOperationLog } from './CollaborationStatusBar'
import { useGroupActivityContext } from './GroupActivity'
import { groupRoundOutcome } from '../lib/collaborationRoundState'
import { isGroupWorkflowChoice, type MessageChoiceGroup } from '../lib/messageChoices'

interface Context {
  task: CollaborationTask
  token: string
  onOpenFile: (path: string, cwd?: string, diff?: string) => void
  onOpenImage: (path: string, cwd?: string) => void
}
const empty: never[] = []
const actionableChoice = (group: MessageChoiceGroup) => !isGroupWorkflowChoice(group)

export function groupEventMessage(taskId: string, entry: CollaborationEvent): CodexMessage {
  return {
    id: `group:${taskId}:${entry.id}`, role: entry.role === 'human' ? 'user' : 'assistant', text: entry.text,
    createdAt: entry.createdAt, ...(entry.role === 'human' ? { sentAt: entry.createdAt } : { replyStartedAt: entry.createdAt }),
    images: entry.images?.map((image) => ({ name: image.name, previewUrl: `data:${image.mediaType};base64,${image.data}` })),
    documents: entry.documents?.map((document) => ({ ...document, charCount: document.content.length })),
  }
}

export const GroupChatMessage = memo(function GroupChatMessage({ task, entry, token, translation, translationRevision, composerRef, send, onOpenFile, onOpenImage }: Context & {
  entry: CollaborationEvent; translation: TranslationPreferences; translationRevision: number
  composerRef: RefObject<ComposerHandle | null>; send: (input: ComposerSendInput) => Promise<boolean>
}) {
  useUiLanguage()
  const [feedback, setFeedback] = useState<string | null>(null)
  const [sendError, setSendError] = useState('')
  const [resending, setResending] = useState<string | null>(null)
  const inFlight = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const message = groupEventMessage(task.id, entry)
  const completed = groupRoundOutcome(task) === 'completed'
  const activity = useGroupActivityContext().entries.find((activity) => activity.source.eventIds.includes(entry.id))
  const cwd = activity?.source.cwd || entry.native?.cwd || task.cwd
  const member = task.members[entry.role] ?? task.departedMembers?.[entry.role]
  const assistantName = member?.engine === 'claude-code' ? 'Claude Code' : member?.engine === 'deepseek-harness' ? 'DeepSeek Harness' : 'Codex'
  const choiceEvents = task.events ?? []
  let currentQuestion = true
  for (let index = choiceEvents.length - 1; index >= 0; index--) {
    if (choiceEvents[index].id === entry.id) break
    if (choiceEvents[index].role === 'human') { currentQuestion = false; break }
  }
  const canSend = task.status !== 'completed' && Object.keys(task.members).length > 0
  const sendTranslated = async (prompt: string, images: CodexImageAttachment[] = [], documents: ComposerSendInput['documents'] = [], direct = false, onDeliveryStatus?: ComposerSendInput['onDeliveryStatus']) => {
    if (!canSend || inFlight.current) return false
    inFlight.current = true
    try {
      let outgoing = prompt
      const preferences = readTranslationPreferencesIfAvailable() ?? translation
      if (preferences.enabled && containsChinese(prompt)) {
        outgoing = (await devwispClient.translateText(token, { provider: preferences.provider, profileId: selectedTranslationProfileId(preferences), source: 'zh', target: 'en', style: preferences.style, text: prompt })).text.trim()
        if (!outgoing) throw new Error(ui('翻译结果为空，消息没有发送。'))
      }
      return await send({ prompt: outgoing, ...(outgoing !== prompt ? { originalText: prompt } : {}), images, documents, onDeliveryStatus, ...(direct ? { sendDirectly: true } : {}) })
    } finally { inFlight.current = false }
  }
  if (entry.role === 'system') return <article className="collaboration-event collaboration-event--system" data-group-event-id={entry.id}><MessageContent text={entry.text} /></article>
  return <div className="group-chat-message" data-group-event-id={entry.id}>
    <MessageBubble token={token} translation={translation} translationRevision={translationRevision} message={message}
      assistantName={assistantName} assistantDisplayName={member?.name ?? ui('群成员')} assistantEngineOverride={member?.engine}
      focusLongReply operations={activity?.operations ?? empty} fileChanges={activity?.changes ?? empty} activityTimeline={empty} showOperations={entry.role !== 'human'}
      assistantModelOptions={empty} choiceVisible={entry.role !== 'human' && !completed} choiceGroupFilter={actionableChoice}
      choiceEnabled={canSend && currentQuestion && Boolean(task.members[entry.role])} onUseChoices={(reply, images) => composerRef.current?.appendReplyDraft(member?.name ? `@${member.name} ${reply}` : reply, images) ?? false}
      onSendChoices={async (reply, images) => {
        let delivery: 'sent' | 'queued' | 'unverified' = 'unverified'
        return await sendTranslated(member?.name ? `@${member.name} ${reply}` : reply, images, [], true, (status) => { delivery = status }) ? delivery : false
      }}
      copyFeedback={feedback} onCopy={async (value, text) => {
        clearTimeout(timer.current)
        try {
          const content = (text ?? value.text) + (value.documents?.map((document) => document.sourceFileId ? `\n\n[原始 PDF 附件：${document.name}]` : `\n\n${document.name}\n${document.content}`).join('') ?? '')
          const result = await copyTextAndImagesToClipboard(content, value.images ?? [])
          setFeedback(!result.copied ? '复制失败' : result.imageCount < (value.images?.length ?? 0) ? '仅复制文字' : '已复制')
        }
        catch { setFeedback('复制失败') }
        timer.current = setTimeout(() => setFeedback(null), 1800)
      }} canResend={canSend} resendingMessageId={resending} onResend={async () => {
        if (inFlight.current) return false
        setSendError(''); setResending(message.id)
        try { return await sendTranslated(entry.text, entry.images, entry.documents) }
        catch (cause) { setSendError(cause instanceof Error ? cause.message : ui('请求失败，请重试')); return false }
        finally { setResending(null) }
      }} onOpenFile={(path, diff) => onOpenFile(path, cwd, diff)} onOpenImage={(path) => onOpenImage(path, cwd)} />
    {activity && activity.changes.length > 0 && <CollaborationFileChangeCard changes={activity.changes}
      onInsertPath={(path) => composerRef.current?.appendDraft(path)} onOpenFile={(path, diff) => onOpenFile(path, cwd, diff)} />}
    {sendError && <p role="alert">{sendError}</p>}
  </div>
})

function MemberHistory({ token, task, member, threadId, visible, onOpenFile, onOpenImage }: Context & { member: CollaborationMember; threadId: string; visible: boolean }) {
  const [snapshot, setSnapshot] = useState<CodexThreadDetails | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!visible) return
    let live = true, timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      try {
        const next = await devwispClient.readThread(token, threadId)
        if (live) { setSnapshot(next); setError('') }
      } catch (cause) { if (live) setError(cause instanceof Error ? cause.message : ui('请求失败，请重试')) }
      if (live && (task.status === 'running' || task.status === 'waiting')) timer = setTimeout(() => void load(), 3000)
    }
    void load()
    return () => { live = false; clearTimeout(timer) }
  }, [token, threadId, visible, task.status, task.updatedAt])
  const messages = snapshot ? messagesFromThread(snapshot).filter((message) => message.role === 'assistant').slice(-8) : []
  const changes = snapshot ? fileChangesFromThread(snapshot) : {}, operations = snapshot ? operationsFromThread(snapshot) : {}, timeline = snapshot ? activityTimelineFromThread(snapshot) : {}
  const lastByTurn = new Map(messages.map((message) => [message.turnId ?? '', message.id]))
  const cwd = member.cwd || snapshot?.cwd || task.cwd
  return <div className="group-member-history">
    {error && <p role="alert">{error}</p>}
    {!snapshot && !error && <p role="status">{ui('正在加载…')}</p>}
    {snapshot && !messages.length && !Object.keys(changes).length && <p>{ui('暂无回复记录')}</p>}
    {messages.map((message) => <MessageBubble key={message.id} token={token} translation={defaultTranslationPreferences} translationRevision={0}
      message={message} assistantName={member.engine === 'claude-code' ? 'Claude Code' : member.engine === 'deepseek-harness' ? 'DeepSeek Harness' : 'Codex'}
      assistantDisplayName={member.name ?? ui('群成员')} assistantEngineOverride={member.engine} assistantModelOptions={empty}
      operations={lastByTurn.get(message.turnId ?? '') === message.id ? operations[message.turnId ?? ''] ?? empty : empty} fileChanges={changes[message.turnId ?? ''] ?? empty} activityTimeline={timeline[message.turnId ?? ''] ?? empty}
      showOperations focusLongReply copyFeedback={null} onCopy={(value, text) => copyTextAndImagesToClipboard(text ?? value.text, value.images ?? []).then(() => {}, () => {})}
      canResend={false} resendingMessageId={null} onResend={() => false} onOpenFile={(path, diff) => onOpenFile(path, cwd, diff)} onOpenImage={(path) => onOpenImage(path, cwd)} />)}
    {Object.entries(operations).slice(-8).filter(([turn]) => !lastByTurn.has(turn)).map(([turn, value]) => <CollaborationOperationLog key={turn} operations={value} fileChanges={changes[turn] ?? empty} onOpenFile={(path, diff) => onOpenFile(path, cwd, diff)} onOpenImage={(path) => onOpenImage(path, cwd)} />)}
    {Object.entries(changes).slice(-8).map(([turn, value]) => <CollaborationFileChangeCard key={turn} changes={value} onOpenFile={(path, diff) => onOpenFile(path, cwd, diff)} />)}
  </div>
}

export function GroupMemberDetails({ task, token, visible, onOpenFile, onOpenImage }: Context & { visible: boolean }) {
  useUiLanguage()
  const [expanded, setExpanded] = useState(false)
  const sources = [...Object.entries(task.members), ...Object.entries(task.workerMembers ?? {})].filter(([id, member], index, entries) => {
    const thread = task.activeMemberThreads?.[id] || member.threadId
    return !thread || entries.findIndex(([key, value]) => (task.activeMemberThreads?.[key] || value.threadId) === thread) === index
  })
  return <details className="group-member-details" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{ui('成员回复、操作与文件')}</summary>
    {expanded && sources.map(([id, member]) => {
      const threadId = task.activeMemberThreads?.[id] || member.threadId
      const worker = Object.values(task.workerMembers ?? {}).find((candidate) => candidate.threadId === threadId)
      return <MemberDetails key={`${id}:${threadId}`} task={task} token={token} member={worker ? { ...member, cwd: worker.cwd } : member} threadId={threadId} visible={visible} onOpenFile={onOpenFile} onOpenImage={onOpenImage} />
    })}
  </details>
}
function MemberDetails({ member, threadId, visible, ...context }: Context & { member: CollaborationMember; threadId: string | null; visible: boolean }) {
  const [expanded, setExpanded] = useState(false)
  return <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{member.name || member.engine}</summary>
    {expanded && (threadId ? <MemberHistory {...context} member={member} threadId={threadId} visible={visible} /> : <p>{ui('暂无回复记录')}</p>)}
  </details>
}
