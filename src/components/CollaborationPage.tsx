import { forwardRef, useEffect, useLayoutEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { FolderOpen, LoaderCircle, Menu, Plus, Terminal, UsersRound, X } from 'lucide-react'
import { devwispClient, RemoteApiError, type CodexDocumentAttachment, type CodexThread, type CollaborationEvent, type CollaborationEngine, type CollaborationMember, type CollaborationTask } from '../lib/devwispClient'
import { collaborationId } from '../lib/collaborationId'
import { CollaborationNotice } from './CollaborationNotice'
import { visibleCollaborationEvents } from '../lib/collaborationEvents'
import { CollaborationModelIcons } from './CollaborationModelIcons'
import { ClaudeReplyText } from './ClaudeReplyText'
import { GroupReplyContent } from './GroupReplyContent'
import { CollaborationRoundResume, CollaborationRoundStatus } from './CollaborationRoundStatus'
import { GroupActivityProvider } from './GroupActivity'
import { ImagePreviewButton } from './ImagePreviewButton'
import type { ComposerHandle, ComposerSendInput } from './DevWispPage'
import { ui, useUiLanguage } from '../lib/uiLanguage'
import './collaboration.css'
import './groupChatParity.css'

interface Props {
  token: string; visible: boolean; selectedId: string | null
  onSelect: (id: string | null) => void; onRefresh: () => Promise<void>
  onCreate: () => void; creating: boolean
  onOpenChat: (thread?: CodexThread) => void; onUnauthorized: () => void
  onOpenSidebar: () => void; onOpenWorkspace: () => void; onOpenTerminal: () => void
  onDraftCwdChange: (cwd: string) => void
  activePane?: boolean; showPaneFrame?: boolean; onClosePane?: () => void
  renderMessage?: (task: CollaborationTask, entry: CollaborationEvent, ref: RefObject<ComposerHandle | null>, send: (input: ComposerSendInput) => Promise<boolean>) => ReactNode
  renderMemberDetails?: (task: CollaborationTask) => ReactNode
  renderComposer: (task: CollaborationTask, ref: RefObject<ComposerHandle | null>, refresh: () => Promise<void>, onErrorChange: (message: string) => void, sendRef?: RefObject<((input: ComposerSendInput) => Promise<boolean>) | null>) => ReactNode
}
const engines: Array<{ id: CollaborationEngine; name: string }> = [
  { id: 'codex', name: 'Codex' }, { id: 'claude-code', name: 'Claude' }, { id: 'deepseek-harness', name: 'DeepSeek' },
]
const roles: Record<string, string> = { coder: '实现者', reviewer: '审查者', system: '任务动态', human: '你' }
export interface CollaborationHandle {
  focusInput: () => void
  appendText: (text: string, focus?: boolean) => void
  addDocument: (document: CodexDocumentAttachment, focus?: boolean) => boolean
}

// Approvals stay in GlobalRequests: a separate group observer would bypass
// the primary controller's synchronous filtering of remembered approvals.
export const CollaborationPage = forwardRef<CollaborationHandle, Props>(function CollaborationPage({ token, visible, selectedId, onRefresh, onCreate, creating, onOpenChat, onUnauthorized, onOpenSidebar, onOpenWorkspace, onOpenTerminal, onDraftCwdChange, activePane = true, showPaneFrame = false, onClosePane, renderMessage, renderMemberDetails, renderComposer }, ref) {
  useUiLanguage()
  const [task, setTask] = useState<CollaborationTask | null>(null)
  const events = useMemo(() => visibleCollaborationEvents(task?.events ?? [], task?.kind === 'group' && (task.status === 'paused' || task.status === 'failed') ? task.reason : undefined), [task?.events, task?.kind, task?.status, task?.reason])
  const [error, setError] = useState('')
  const [readError, setReadError] = useState('')
  const [composerError, setComposerError] = useState('')
  const readRevision = useRef(0)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const composer = useRef<ComposerHandle>(null)
  const sendRef = useRef<((input: ComposerSendInput) => Promise<boolean>) | null>(null)
  const [historyLimit, setHistoryLimit] = useState(40)
  const [awayFromBottom, setAwayFromBottom] = useState(false)
  const historyAnchor = useRef<{ height: number; top: number } | null>(null)
  const follow = useRef(true)
  const historyStart = useRef<{ scope: string | null; id?: number }>({ scope: null })
  const retainedStart = !follow.current && historyStart.current.scope === selectedId && historyStart.current.id !== undefined
    ? events.findIndex((entry) => entry.id === historyStart.current.id) : -1
  const startIndex = retainedStart >= 0 ? retainedStart : Math.max(0, events.length - historyLimit)
  const shownEvents = events.slice(startIndex)
  useLayoutEffect(() => { historyStart.current = { scope: selectedId, id: shownEvents[0]?.id } }, [selectedId, shownEvents[0]?.id])
  const feed = useRef<HTMLDivElement>(null)
  const selected = useRef(selectedId); selected.current = selectedId
  const pendingMember = useRef<{ group: string; engine: CollaborationEngine; requestId: string } | null>(null)
  const group = task?.kind === 'group'
  const active = task?.status === 'running' || task?.status === 'waiting'
  const workflowLabels = { discussion: '正在同时讨论…', planning: '正在整理方案与分工…', developing: '正在按分工开发…', summarizing: '正在核实并汇总…', executing: '正在执行操作…', verifying: '正在只读复核…' }
  const canChangeMembers = group && task.status === 'idle' && !busy
  const canRemoveMembers = group && !busy
  const members = Object.entries(task?.members ?? {})
  function name(id: string) { return task?.members[id]?.name || task?.departedMembers?.[id]?.name || ui(roles[id] ?? '群成员') }
  function handleError(cause: unknown) {
    if (cause instanceof RemoteApiError && cause.status === 401) onUnauthorized()
    return cause instanceof Error ? cause.message : ui('请求失败，请重试')
  }
  useImperativeHandle(ref, () => ({ focusInput() { composer.current?.focusInput() }, appendText(text, focus = true) {
    composer.current?.appendDraft(text, focus)
  }, addDocument(document, focus = true) {
    return composer.current?.addDocumentAttachment(document, focus) ?? false
  } }), [])
  async function refreshSelected() {
    if (!selectedId) return
    const revision = ++readRevision.current
    try {
      const next = await devwispClient.collaborationTask(token, selectedId)
      if (selected.current === selectedId && revision === readRevision.current) { setTask(next); setReadError('') }
    } catch (cause) {
      if (selected.current === selectedId && revision === readRevision.current) setReadError(handleError(cause))
    }
    void onRefresh().catch(() => {})
  }

  useEffect(() => {
    let live = true
    void devwispClient.status(token).then((status) => { if (live && !selected.current) onDraftCwdChange(status.workspace ?? '') }).catch(() => {})
    return () => { live = false }
  }, [token, onDraftCwdChange])
  useEffect(() => {
    ++readRevision.current
    setHistoryLimit(40); setAwayFromBottom(false); historyAnchor.current = null; sendRef.current = null; setTask(null); setError(''); setReadError(''); setComposerError(''); setAdding(false); follow.current = true
  }, [token, selectedId])
  useEffect(() => {
    if (!visible || !selectedId) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const controller = new AbortController()
    const refresh = async () => {
      const revision = ++readRevision.current
      try {
        const next = await devwispClient.collaborationTask(token, selectedId, controller.signal)
        if (live && revision === readRevision.current) { setTask(next); setReadError('') }
      } catch (cause) { if (live && revision === readRevision.current) setReadError(handleError(cause)) }
      finally { if (live) timer = setTimeout(() => void refresh(), 2000) }
    }
    void refresh()
    return () => { live = false; clearTimeout(timer); controller.abort() }
    // Poll only the selected conversation and cancel reads on navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, selectedId, visible])
  useLayoutEffect(() => {
    const anchor = historyAnchor.current, element = feed.current
    if (anchor && element) { element.scrollTop = anchor.top + element.scrollHeight - anchor.height; historyAnchor.current = null }
  }, [historyLimit])
  useEffect(() => { if (follow.current && feed.current) feed.current.scrollTop = feed.current.scrollHeight }, [events.length, error, readError, composerError, task?.reason])
  useEffect(() => {
    if (!adding) return
    const close = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) setAdding(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setAdding(false) }
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape) }
  }, [adding])

  async function apply(action: () => Promise<CollaborationTask>, id: string) {
    if (busy) return
    setBusy(true); setError(''); ++readRevision.current
    try {
      const next = await action()
      ++readRevision.current
      if (selected.current === id) { setTask(next); setReadError('') }
      void onRefresh().catch(() => {})
    } catch (cause) { if (selected.current === id) setError(handleError(cause)) }
    finally { setBusy(false) }
  }
  async function add(engine: CollaborationEngine) {
    if (!task || !canChangeMembers) return
    const id = task.id
    const previous = pendingMember.current
    const input = previous?.group === id && previous.engine === engine ? previous : { group: id, engine, requestId: collaborationId() }
    pendingMember.current = input
    setAdding(false)
    await apply(async () => {
      const next = await devwispClient.addCollaborationMember(token, id, { requestId: input.requestId, engine })
      pendingMember.current = null
      return next
    }, id)
  }
  async function openMember(member: CollaborationMember, id: string) {
    const threadId = task?.activeMemberThreads?.[id] || member.threadId
    const worker = Object.values(task?.workerMembers ?? {}).find((entry) => entry.threadId === threadId)
    if (!threadId || !task) return
    try {
      // Register newly created worker sessions in the shared sidebar state
      // before opening them, so their native composer stays group-managed.
      await onRefresh()
      onOpenChat({ id: threadId, engine: member.engine, cwd: worker?.cwd || task.cwd, name: name(id) })
    } catch (cause) { setError(handleError(cause)) }
  }
  return <section className={`collaboration-main conversation-pane${activePane ? ' conversation-pane--selected' : ''}${activePane && showPaneFrame ? ' conversation-pane--active' : ''}${active ? ' conversation-pane--replying' : ''}`} hidden={!visible} aria-label={task?.title || ui('协同会话')}>
    {showPaneFrame && <span className="conversation-pane__breath" aria-hidden="true" />}
    <header className="remote-chat__header collaboration-header">
      <div className="remote-chat__title-wrap">
        <button className="icon-button menu-button" type="button" aria-label={ui('打开对话列表')} onClick={onOpenSidebar}><Menu size={20} /></button>
        <div className="remote-chat__title"><div className="collaboration-title-line"><CollaborationModelIcons members={task?.members ?? {}} /><strong title={task?.title || ui('协同群聊')}>{task?.title || ui('协同群聊')}</strong></div><span title={task?.cwd}>{task?.cwd}</span></div>
      </div>
      <div className="remote-chat__controls">
        {group && <div className="collaboration-add" ref={menu}><button className="icon-button" type="button" disabled={!canChangeMembers} aria-label={ui('添加群成员')} title={ui('添加群成员')} aria-expanded={adding} aria-haspopup="menu" onClick={() => setAdding(!adding)}><Plus size={18} /></button>{adding && <div className="collaboration-add-menu" role="menu">{engines.map((engine) => <button type="button" role="menuitem" key={engine.id} onClick={() => void add(engine.id)}><span className={`engine-brand-icon engine-brand-icon--${engine.id}`} aria-hidden="true" />{engine.name}</button>)}</div>}</div>}
        <button type="button" className="icon-button" aria-label={ui('新建协同群')} title={ui('新建协同群')} disabled={creating} onClick={onCreate}><UsersRound size={18} /></button>
        <button type="button" className="icon-button terminal-open-button" aria-label={ui('本机终端')} onClick={onOpenTerminal}><Terminal size={17} /></button>
        <button type="button" className="icon-button workspace-button" aria-label={ui('打开文件树')} onClick={onOpenWorkspace}><FolderOpen size={18} /></button>
        {onClosePane && <button type="button" className="icon-button pane-close-button" aria-label={ui('关闭并发窗口')} title={ui('关闭并发窗口')} onClick={(event) => { event.stopPropagation(); onClosePane() }}><X size={15} /></button>}
      </div>
    </header>
    {!selectedId ? <div className="collaboration-empty"><UsersRound size={30} /><p>{ui('建个群，让助手一起聊。')}</p><button className="collaboration-primary" disabled={creating} onClick={onCreate}><Plus size={16} />{ui(creating ? '正在创建…' : '新建协同群')}</button></div> : !task ? <div className="collaboration-loading" role="status">{readError || error || <LoaderCircle className="spin" size={22} />}</div> : <GroupActivityProvider key={task.id} task={task} token={token} visible={visible && group} onUnauthorized={onUnauthorized}>
      {members.length > 0 && <div className="collaboration-group-members" role="group" aria-label={ui('群成员')}>
        {members.map(([id, member]) => <div className="collaboration-group-member" key={id}>
          <button type="button" disabled={!member.threadId && !task.activeMemberThreads?.[id]} onClick={() => openMember(member, id)} title={ui('打开成员会话')}>
            <span className={`engine-brand-icon engine-brand-icon--${member.engine}`} aria-hidden="true" />{name(id)}
          </button>
          {group && <button type="button" className="collaboration-member-remove" disabled={!canRemoveMembers}
            title={ui(task.status === 'idle' ? '移出群聊' : '移出成员并结束本轮，保留已有记录')}
            aria-label={`${ui('移出群聊')} ${name(id)}`}
            aria-description={ui(task.status === 'idle' ? '移出群聊' : '移出成员并结束本轮，保留已有记录')}
            onClick={() => void apply(() => devwispClient.removeCollaborationMember(token, task.id, id), task.id)}><X size={12} /></button>}
        </div>)}
      </div>}
      <div className="collaboration-feed" ref={feed} onScroll={() => { const element = feed.current; if (element) follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 90; setAwayFromBottom(!follow.current) }} >
        <div className="collaboration-feed__content">
        {!members.length && group ? <div className="collaboration-empty"><p>{ui('添加助手，开始群聊')}</p><div className="collaboration-quick-add">{engines.map((engine) => <button type="button" key={engine.id} disabled={!canChangeMembers} onClick={() => void add(engine.id)}><Plus size={14} /><span className={`engine-brand-icon engine-brand-icon--${engine.id}`} aria-hidden="true" />{engine.name}</button>)}</div><small>{ui('已有单聊可在左侧右键加入。')}</small></div> : !events.length ? <div className="collaboration-empty"><p>{ui('发送消息，开始协同。')}</p></div> : null}
        {!group && <details className="collaboration-goal"><summary>{ui('任务目标')}</summary><p>{task.goal}</p></details>}
        {startIndex > 0 && <button type="button" className="group-history-more" onClick={() => { const element = feed.current; if (element) historyAnchor.current = { height: element.scrollHeight, top: element.scrollTop }; historyStart.current = { scope: null }; follow.current = false; setHistoryLimit(shownEvents.length + 40) }}>{ui('加载更早消息')}</button>}
        {shownEvents.map((entry) => renderMessage ? renderMessage(task, entry, composer, (input) => selected.current === task.id ? sendRef.current?.(input) ?? Promise.resolve(false) : Promise.resolve(false)) : <article key={entry.id} className={`collaboration-event collaboration-event--${entry.role === 'human' ? 'human' : entry.role === 'system' ? 'system' : 'assistant'}`}><div><strong>{entry.role === 'human' ? ui('你') : name(entry.role)}</strong><time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}</time></div>{entry.images?.length ? <div className="chat-message__images">{entry.images.map((attachment, index) => <ImagePreviewButton key={`${attachment.name}-${index}`} src={`data:${attachment.mediaType};base64,${attachment.data}`} name={attachment.name} />)}</div> : null}{entry.documents?.map((document, index) => <div className="message-document" key={`${document.name}-${index}`}>{document.name}</div>)}{group && entry.role !== 'human' && entry.role !== 'system' ? <GroupReplyContent text={entry.text} /> : <ClaudeReplyText text={group ? entry.text : entry.text.replace(/\n?(DEVWISP_HANDOFF|DEVWISP_REVIEW: (APPROVED|CHANGES_REQUESTED))\s*$/, '')} />}</article>)}
        {active && !group && <div className="collaboration-working" role="status"><LoaderCircle className="spin" size={16} />{task.status === 'waiting' ? ui('成员需要你的回答或审批，请在全局弹窗中处理。') : task.preparation ? `${ui('正在准备开发目录…')}${task.preparation.totalFiles ? ` ${task.preparation.files}/${task.preparation.totalFiles}` : ''}` : task.workflowPhase ? `${ui(workflowLabels[task.workflowPhase])}${Object.keys(task.activeMemberThreads ?? {}).length ? ` · ${Object.keys(task.activeMemberThreads!).map(name).join(', ')}` : ''}` : `${name(task.phase)} · ${ui('正在回复…')}`}</div>}
      {group && renderMemberDetails?.(task)}
      {group && <CollaborationRoundStatus task={task} />}
      {(error || readError || composerError) && <CollaborationNotice title={task.title} message={error || readError || composerError} onRetry={() => void refreshSelected()} dismissible />}
      {!group && task.status !== 'waiting' && task.reason && <CollaborationNotice title={task.title} message={task.reason} />}
        </div>
      </div>
      {awayFromBottom && <button type="button" className="group-scroll-bottom" onClick={() => { follow.current = true; setAwayFromBottom(false); feed.current?.scrollTo({ top: feed.current.scrollHeight }) }}>{ui('回到最新消息')}</button>}
      {group && <CollaborationRoundResume task={task} busy={busy} onResume={() => void apply(() => devwispClient.controlCollaboration(token, task.id, 'resume'), task.id)} />}
      {renderComposer(task, composer, refreshSelected, setComposerError, sendRef)}
    </GroupActivityProvider>}
  </section>
})
