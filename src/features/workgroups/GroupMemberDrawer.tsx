import { useEffect, useMemo, useRef, useState } from 'react'
import { MessageBubble } from '../../components/MessageBubble'
import { Drawer } from '../../components/common/Drawer'
import { ArrowUpRight, LoaderCircle, MessageSquare } from '../../components/common/Icons'
import { ChatActivityLine, ChatFileChangeCard, ChatOperationLog } from '../../components/ChatStatusBar'
import { EngineBrandIcon, emptyOperations, engineLabel } from '../../components/chatShared'
import type { ChatEngine } from '../../components/chatTypes'
import { activityTimelineFromThread, fileChangesFromThread, operationsFromThread, threadIsRunning } from '../../hooks/useDevWisp'
import { devwispClient, messagesFromThread, type CodexMessage, type CodexThreadDetails } from '../../lib/devwispClient'
import { readTranslationPreferences } from '../../lib/translationPreferences'
import { ui, uiMessage, useUiLanguage } from '../../lib/uiLanguage'
import type { Member } from './client'
import './GroupMembers.css'
import { request } from '../../lib/devwispClient'
import { ExternalTaskView, type ExternalTask } from './ExternalTaskView'

type ReadState = 'loading' | 'ready' | 'error'
type NativeMember = Member & { threadId: string; engine: ChatEngine }

function nativeMember(member: Member): member is NativeMember {
  return Boolean(member.threadId) && member.engine !== 'external-agent'
}

export function GroupMemberDrawer(props: { token: string; member: Member; onClose: () => void; onOpenInPane: (member: Member) => void }) {
  if (props.member.kind === 'external_agent') return <ExternalMemberDrawer {...props} />
  return nativeMember(props.member) ? <NativeGroupMemberDrawer {...props} member={props.member} /> : null
}

function ExternalMemberDrawer({ token, member, onClose }: { token: string; member: Member; onClose: () => void }) {
  const [tasks, setTasks] = useState<ExternalTask[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void request<ExternalTask[]>(token, `/api/v1/agent-providers/${member.providerId}/tasks`)
      .then(value => { if (active) setTasks(value) }).catch(reason => { if (active) setError(uiMessage(reason.message)) })
    return () => { active = false }
  }, [token, member.providerId])
  return <Drawer open placement="right" title={member.name} defaultWidth={760} onClose={onClose}>
    {error && <p role="alert">{error}</p>}
    {!error && !tasks.length && <p>{ui('该 Agent 尚无任务。')}</p>}
    {tasks.map(task => <details key={task.taskId}><summary>{task.snapshot?.result?.summary ?? task.taskId}</summary><ExternalTaskView token={token} taskId={task.taskId} /></details>)}
  </Drawer>
}

function NativeGroupMemberDrawer({ token, member, onClose, onOpenInPane }: {
  token: string
  member: NativeMember
  onClose: () => void
  onOpenInPane: (member: Member) => void
}) {
  useUiLanguage()
  const [thread, setThread] = useState<CodexThreadDetails | null>(null)
  const [state, setState] = useState<ReadState>('loading')
  const [error, setError] = useState('')
  const [translation] = useState(readTranslationPreferences)
  const generation = useRef(0)
  const threadRef = useRef<CodexThreadDetails | null>(null)
  threadRef.current = thread

  useEffect(() => {
    let live = true
    const current = ++generation.current
    let timer: number | undefined
    const load = async (initial = false) => {
      if (initial) {
        setState('loading')
        setError('')
        setThread(null)
        threadRef.current = null
      }
      try {
        const latest = await devwispClient.readThread(token, member.threadId)
        if (!live || generation.current !== current) return
        setThread(latest)
        threadRef.current = latest
        setState('ready')
        setError('')
      } catch (reason) {
        if (!live || generation.current !== current) return
        setError(reason instanceof Error ? uiMessage(reason.message) : ui('读取对话失败'))
        if (initial || threadRef.current?.id !== member.threadId) setState('error')
      }
    }
    void load(true)
    timer = window.setInterval(() => { void load() }, 15_000)
    return () => {
      live = false
      generation.current += 1
      if (timer !== undefined) window.clearInterval(timer)
    }
  }, [member.threadId, token])

  const messages = useMemo(() => thread ? messagesFromThread(thread) : [], [thread])
  const operationsByTurn = useMemo(() => thread ? operationsFromThread(thread) : {}, [thread])
  const fileChangesByTurn = useMemo(() => thread ? fileChangesFromThread(thread) : {}, [thread])
  const activityTimelineByTurn = useMemo(() => thread ? activityTimelineFromThread(thread) : {}, [thread])
  const lastAssistantIndexByTurn = useMemo(() => {
    const indexes = new Map<string, number>()
    messages.forEach((message, index) => {
      if (message.role === 'assistant' && message.turnId) indexes.set(message.turnId, index)
    })
    return indexes
  }, [messages])
  const running = Boolean(thread && (threadIsRunning(thread) || thread.continuationTurnId))
  const latestTurn = thread?.turns?.at(-1)
  const latestTurnId = latestTurn && typeof latestTurn === 'object' && typeof (latestTurn as { id?: unknown }).id === 'string'
    ? (latestTurn as { id: string }).id
    : null
  const activeTurnId = thread?.continuationTurnId ?? latestTurnId
  const runningOperations = activeTurnId ? operationsByTurn[activeTurnId] ?? [] : Object.values(operationsByTurn).flat().filter(operation => operation.status === 'running')
  const runningOperation = [...runningOperations].reverse().find(operation => operation.status === 'running') ?? null
  const runningChanges = activeTurnId ? fileChangesByTurn[activeTurnId]?.filter(change => change.status === 'inProgress') ?? [] : []
  const canShowThread = state === 'ready' && thread

  async function copyMessage(message: CodexMessage, displayedText?: string) {
    const value = displayedText ?? message.text
    if (!value || !navigator.clipboard?.writeText) return
    try { await navigator.clipboard.writeText(value) } catch { /* Browser clipboard access is optional. */ }
  }

  return <Drawer open placement="right" className="group-member-drawer" title={member.name} defaultWidth={760}
    onClose={onClose} footer={<div className="group-member-drawer__footer">
      <button className="group-member-drawer__continue" type="button" onClick={() => { onOpenInPane(member); onClose() }}>
        <ArrowUpRight size={15} />{ui('在并窗继续单聊')}
      </button>
    </div>}>
    <div className="group-member-drawer__layout">
      <header className="group-member-drawer__identity">
        <EngineBrandIcon engine={member.engine as ChatEngine} size={17} />
        <span className="group-member-drawer__identity-copy"><strong>{member.name}</strong><small>{engineLabel(member.engine)}{thread?.cwd ? ` · ${thread.cwd}` : member.cwd ? ` · ${member.cwd}` : ''}</small></span>
        <span className="group-member-drawer__status" data-running={running} role="status" aria-live="polite">
          <i aria-hidden="true" />{running ? ui('正在运行') : ui('空闲')}
        </span>
      </header>
      <div className="group-member-drawer__transcript" aria-label={ui('单聊消息记录')}>
        {state === 'loading' ? <div className="group-member-drawer__loading" role="status"><LoaderCircle className="spin" size={18} />{ui('正在读取单聊消息')}</div>
          : state === 'error' ? <div className="group-member-drawer__error" role="alert"><span>{error}</span><button className="group-member-drawer__retry" type="button" onClick={() => {
            setState('loading')
            setError('')
            const current = generation.current
            void devwispClient.readThread(token, member.threadId).then(value => {
              if (generation.current !== current) return
              setThread(value)
              threadRef.current = value
              setState('ready')
            }).catch(reason => {
              if (generation.current !== current) return
              setState('error')
              setError(reason instanceof Error ? uiMessage(reason.message) : ui('读取对话失败'))
            })
          }}>{ui('重试')}</button></div>
              : canShowThread && messages.length === 0 ? <div className="group-member-drawer__empty"><MessageSquare size={22} /><span>{ui('这条单聊还没有消息')}</span></div>
              : canShowThread ? <div className="group-member-drawer__messages">
                {running ? <div className="running-indicator" role="status" aria-live="polite">
                  <ChatActivityLine className="running-indicator__activity" operation={runningOperation} activity={runningOperation ? null : { label: '正在思考' }} iconSize={15} />
                  <ChatOperationLog operations={runningOperations} fileChanges={activeTurnId ? fileChangesByTurn[activeTurnId] ?? [] : []}
                    defaultCollapsed onOpenFile={() => {}} />
                  {runningChanges.length ? <ChatFileChangeCard changes={runningChanges} readOnly defaultCollapsed onOpenFile={() => {}} /> : null}
                </div> : null}
                {messages.map((message, index) => {
                  const turnId = message.turnId
                  const showOperations = message.role === 'assistant' && (!turnId || lastAssistantIndexByTurn.get(turnId) === index)
                  const operations = showOperations && turnId ? operationsByTurn[turnId] ?? emptyOperations : emptyOperations
                  const changes = showOperations && turnId ? fileChangesByTurn[turnId] ?? [] : []
                  return <div className="group-member-drawer__message" key={`${member.threadId}:${message.id}`}>
                    <MessageBubble token={token} cwd={thread.cwd ?? member.cwd} translation={translation} translationRevision={0}
                      message={message} assistantName={engineLabel(member.engine)} assistantDisplayName={member.name} assistantEngineOverride={member.engine}
                      operations={operations} fileChanges={changes} activityTimeline={showOperations && turnId ? activityTimelineByTurn[turnId] ?? [] : []}
                      showOperations={showOperations} showSources={showOperations} choiceVisible={false} choiceEnabled={false}
                      assistantModelOptions={[]} copyFeedback={null} onCopy={copyMessage} onResend={() => false} resendingMessageId={null}
                      canResend={false} onOpenFile={() => {}} onOpenImage={() => {}} />
                    {changes.length > 0 ? <ChatFileChangeCard changes={changes} readOnly defaultCollapsed onOpenFile={() => {}} /> : null}
                  </div>
                })}
              </div> : null}
      </div>
    </div>
  </Drawer>
}
