import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowUp, Bot, Download, Menu, Plus, Square } from 'lucide-react'
import { MessageContent } from '../../components/MessageContent'
import { request, RemoteApiError } from '../../lib/devwispClient'
import { createId } from '../../lib/createId'
import { uiMessage, useUiLanguage } from '../../lib/uiLanguage'
import { agentChatUi as ui } from './strings'
import { AgentConnections } from '../workgroups/AgentConnections'
import { ExternalTaskView, type ExternalTask } from '../workgroups/ExternalTaskView'
import { useAgentChats, type AgentChat } from './context'

interface ChatMessage {
  messageId: string
  sequence: number
  text: string
  task: ExternalTask
}
interface ChatPage {
  chat: AgentChat
  available: boolean
  messages: ChatMessage[]
  previousCursor: number | null
}
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'interrupted'])
const labels: Record<string, string> = { queued: '等待回复', running: '正在处理', waiting_input: '等待答复', cancelling: '正在停止',
  succeeded: '回复完成', failed: '存在未完成的步骤', cancelled: '已停止', interrupted: '执行中断' }

function message(error: unknown) {
  if (error instanceof RemoteApiError && error.status === 404) return ui('当前后端尚未加载 Agent 单聊接口，请更新并重启 DevWisp 后端。')
  return error instanceof Error ? uiMessage(error.message) : ui('连接失败，请重试')
}
function mergePages(current: ChatPage | null, next: ChatPage): ChatPage {
  if (current?.chat.chatId !== next.chat.chatId) return next
  const merged = new Map(current.messages.map(item => [item.messageId, item]))
  for (const item of next.messages) {
    const previous = merged.get(item.messageId)
    if (!previous || (previous.task.snapshot?.revision || 0) <= (item.task.snapshot?.revision || 0)) merged.set(item.messageId, item)
  }
  const messages = [...merged.values()].sort((a, b) => a.sequence - b.sequence)
  const earlier = next.messages[0] && current.messages[0] && next.messages[0].sequence < current.messages[0].sequence
  return { ...next, messages, previousCursor: earlier ? next.previousCursor : current.previousCursor }
}

export function AgentChatSidebar({ onSelect }: { onSelect?: () => void }) {
  const context = useAgentChats()
  useUiLanguage()
  if (!context) return null
  return <section className="agent-direct-sidebar" aria-label={ui('Agent 单聊')}>
    <div className="thread-list-heading"><span>{ui('Agent 单聊')}</span><button className="icon-button" type="button" aria-label={ui('新建 Agent 单聊')}
      onClick={() => { context.open('new');onSelect?.() }}><Plus size={14} /></button></div>
    {context.chats.map(chat => <button key={chat.chatId} type="button" className={'agent-direct-sidebar__item' + (context.active === chat.chatId ? ' agent-direct-sidebar__item--active' : '')}
      aria-current={context.active === chat.chatId ? 'page' : undefined} title={chat.title} aria-label={chat.title + ' · ' + chat.providerName}
      onClick={() => { context.open(chat.chatId);onSelect?.() }}><Bot size={15} aria-hidden="true" /><span>{chat.title}</span></button>)}
  </section>
}

export function AgentChatOutlet({ onSidebar, onOpen }: { onSidebar: () => void; onOpen: () => void }) {
  const context = useAgentChats()
  useUiLanguage()
  useEffect(() => {
    window.addEventListener('devwisp:open-agent-chat', onOpen)
    return () => window.removeEventListener('devwisp:open-agent-chat', onOpen)
  }, [onOpen])
  return context?.active ? <SingleAgentChat key={context.active} onSidebar={onSidebar} /> : null
}

function SingleAgentChat({ onSidebar }: { onSidebar: () => void }) {
  const context = useAgentChats()!
  const { token, active, close, open, reload } = context
  const [page, setPage] = useState<ChatPage | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [creating, setCreating] = useState(false)
  const [projectId, setProjectId] = useState('')
  const [resourceIds, setResourceIds] = useState('')
  const [details, setDetails] = useState<string | null>(null)
  const pending = useRef<{ id: string; text: string } | null>(null)
  const pendingChat = useRef<{ id: string; providerId: string; body: string } | null>(null)
  const panel = useRef<HTMLElement>(null)
  const stream = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const selected = active!
  const latest = page?.messages.at(-1)?.task
  const running = Boolean(latest && (!latest.snapshot || !terminal.has(latest.snapshot.state)))
  const draftKey = 'devwisp-agent-draft:' + selected
  const pendingKey = draftKey + ':pending'
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(pendingKey) || 'null')
      if (saved && typeof saved.id === 'string' && typeof saved.text === 'string') pending.current = saved
      setText(sessionStorage.getItem(draftKey) || pending.current?.text || '')
    } catch { /* Storage is optional. */ }
  }, [draftKey, pendingKey])
  useEffect(() => { try { if (text) sessionStorage.setItem(draftKey, text);else sessionStorage.removeItem(draftKey) } catch { /* Keep input available. */ } }, [text, draftKey])
  useLayoutEffect(() => {
    const parent = panel.current?.parentElement
    if (!parent) return
    const previous = new Map<HTMLElement, boolean>()
    const update = () => Array.from(parent.children).forEach(child => {
      if (child instanceof HTMLElement && child !== panel.current) {
        if (!previous.has(child)) previous.set(child, child.inert)
        child.inert = true
      }
    })
    update()
    const observer = new MutationObserver(update);observer.observe(parent, { childList: true })
    return () => { observer.disconnect();previous.forEach((inert, node) => { node.inert = inert }) }
  }, [])
  const load = useCallback(async (before?: number) => {
    const value = await request<ChatPage>(token, '/api/v1/agent-chats/' + selected + (before ? '?before=' + before : ''))
    setPage(current => mergePages(current, value));setError('')
  }, [token, selected])
  useEffect(() => {
    if (selected === 'new') return
    let disposed = false, timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const value = await request<ChatPage>(token, '/api/v1/agent-chats/' + selected)
        if (disposed) return
        setPage(current => mergePages(current, value));setError('')
      } catch (reason) { if (!disposed) setError(message(reason)) }
      if (!disposed) timer = setTimeout(poll, 1600)
    }
    void poll()
    return () => { disposed = true;clearTimeout(timer) }
  }, [token, selected])
  useEffect(() => {
    const element = stream.current
    if (element && element.scrollHeight - element.scrollTop - element.clientHeight < 250) element.scrollTop = element.scrollHeight
  }, [page])
  useEffect(() => {
    const request = pending.current
    if (!request || !page?.messages.some(item => item.messageId === request.id)) return
    pending.current = null
    try { sessionStorage.removeItem(pendingKey) } catch { /* Receipt is still visible in history. */ }
    setText(current => current.trim() === request.text ? '' : current)
  }, [page, pendingKey])
  async function create(providerId: string) {
    if (creating) return
    setCreating(true);setError('')
    const body = JSON.stringify({ providerId, projectId: projectId.trim() || null,
      resourceIds: [...new Set(resourceIds.split(/[,，\s]+/).filter(Boolean))] })
    if (pendingChat.current?.body !== body) pendingChat.current = { id: createId(), providerId, body }
    try {
      const value = await request<AgentChat>(token, '/api/v1/agent-chats/' + pendingChat.current.id, { method: 'PUT', body })
      await reload();open(value.chatId)
    } catch (reason) { setError(message(reason)) } finally { setCreating(false) }
  }
  async function send(event: FormEvent) {
    event.preventDefault()
    if (sending || running || !text.trim()) return
    setSending(true);setError('')
    if (!pending.current || pending.current.text !== text.trim()) pending.current = { id: createId(), text: text.trim() }
    try { sessionStorage.setItem(pendingKey, JSON.stringify(pending.current)) } catch { /* The in-memory ID still protects retries. */ }
    try {
      const value = await request<ChatPage>(token, '/api/v1/agent-chats/' + selected + '/messages/' + pending.current.id,
        { method: 'PUT', body: JSON.stringify({ text: pending.current.text }) }, { networkRetries: 0 })
      setPage(current => mergePages(current, value));pending.current = null;setText('')
      try { sessionStorage.removeItem(draftKey);sessionStorage.removeItem(pendingKey) } catch { /* Input is cleared in React. */ }
      await reload();requestAnimationFrame(() => { if (stream.current) stream.current.scrollTop = stream.current.scrollHeight;input.current?.focus() })
    } catch (reason) { setError(message(reason)) } finally { setSending(false) }
  }
  async function stop() {
    if (!latest || sending) return
    setSending(true)
    try { await request(token, '/api/v1/agent-tasks/' + latest.taskId + '/cancel', { method: 'POST' });await load() }
    catch (reason) { setError(message(reason)) } finally { setSending(false) }
  }
  async function download(taskId: string, artifact: { artifactId: string; name: string }) {
    try {
      const blob = await request<Blob>(token, '/api/v1/agent-tasks/' + taskId + '/artifacts/' + encodeURIComponent(artifact.artifactId), undefined, { readResponse: response => response.blob() })
      const url = URL.createObjectURL(blob), link = document.createElement('a');link.href = url;link.download = artifact.name;link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (reason) { setError(message(reason)) }
  }
  return <section className="agent-direct-workspace" ref={panel} aria-label={ui('Agent 单聊')}>
    <header className="agent-direct-header">
      <button className="icon-button agent-direct-header__menu" type="button" onClick={onSidebar} aria-label={ui('打开侧栏')}><Menu size={18} /></button>
      <Bot size={19} aria-hidden="true" /><div><strong>{page?.chat.providerName || ui('Agent 单聊')}</strong><small>{ui('直接对话')}</small></div>
      <button type="button" className="icon-button" onClick={() => open('new')} aria-label={ui('新建 Agent 单聊')}><Plus size={17} /></button>
      <button type="button" className="icon-button" onClick={close} aria-label={ui('返回原对话')}><ArrowLeft size={17} /></button>
    </header>
    <div className="agent-direct-stream" ref={stream} aria-live="polite">
      {selected === 'new' ? <div className="agent-direct-welcome"><h1>{ui('与 Agent 直接对话')}</h1><p>{ui('选择连接后即可发送指令，历史和上下文会保存在当前单聊。')}</p>
        <details className="agent-direct-target"><summary>{ui('限定目标（可选）')}</summary>
          <p>{ui('连接限制了项目或容器范围时，填写已授权的目标 ID；留空使用连接允许的资源发现。')}</p>
          <label>{ui('目标项目 ID')}<input value={projectId} maxLength={512} disabled={creating} onChange={event => setProjectId(event.target.value)} /></label>
          <label>{ui('目标资源 ID（逗号分隔）')}<textarea value={resourceIds} maxLength={15000} rows={2} disabled={creating} onChange={event => setResourceIds(event.target.value)} /></label>
        </details>
        <AgentConnections token={token} disabled={creating} addLabel={ui('开始对话')}
          description={ui('连接自己的 Agent，直接发送指令并接收回复。')}
          credentialHint={ui('令牌仅存于电脑端。保存并探测连接后即可开始对话。')}
          onAdd={member => { if (member.providerId) void create(member.providerId) }} />
      </div> : !page ? <p className="agent-direct-notice" role="status">{error || ui('正在加载对话…')}</p> : <>
        {page.previousCursor !== null && <button className="agent-direct-history" type="button" onClick={() => void load(page.previousCursor!).catch(reason => setError(message(reason)))}>{ui('加载更早消息')}</button>}
        {!page.messages.length && <div className="agent-direct-welcome"><h1>{ui('直接说需要做什么')}</h1><p>{ui('例如：检查本机所有容器的运行与健康状态。')}</p></div>}
        {page.messages.map(item => {
          const snapshot = item.task.snapshot, result = snapshot?.result
          return <article className="agent-direct-turn" key={item.messageId}>
            <div className="agent-direct-user"><span>{ui('你')}</span><p>{item.text}</p></div>
            <div className="agent-direct-answer"><div className="agent-direct-answer__heading"><Bot size={15} /><strong>{page.chat.providerName}</strong>
              <span role="status">{ui(item.task.observation === 'unknown' ? '连接状态未知，原任务可能仍在执行' : snapshot ? labels[snapshot.state] || snapshot.state : '等待回复')}</span></div>
              {result?.summary ? <div className="agent-direct-markdown"><MessageContent text={result.summary} /></div>
                : <p className="agent-direct-notice">{snapshot && terminal.has(snapshot.state) ? ui('本次回复已结束，请查看执行记录。') : ui('正在处理你的指令…')}</p>}
              <button className="agent-direct-details" type="button" aria-expanded={details === item.messageId} onClick={() => setDetails(details === item.messageId ? null : item.messageId)}>{ui(details === item.messageId ? '收起执行记录' : '查看执行记录')}</button>
              {details === item.messageId && <ExternalTaskView token={token} taskId={item.task.taskId} />}
              {result?.artifacts?.map(artifact => <button className="agent-direct-artifact" type="button" key={artifact.artifactId} onClick={() => void download(item.task.taskId, artifact)}><Download size={14} />{artifact.name}</button>)}
            </div>
          </article>
        })}
      </>}
    </div>
    {error && <div className="agent-direct-error" role="alert">{error}<button type="button" disabled={creating}
      onClick={() => { if (selected === 'new' && pendingChat.current) void create(pendingChat.current.providerId);else void load().catch(reason => setError(message(reason))) }}>{ui('重试')}</button></div>}
    {selected !== 'new' && <form className="agent-direct-composer" onSubmit={event => void send(event)}>
      <label className="agent-direct-composer__label" htmlFor="agent-direct-message">{ui('消息')}</label>
      <textarea ref={input} id="agent-direct-message" value={text} rows={3} maxLength={30000} placeholder={ui('向 Agent 发送消息…')}
        disabled={!page || !page.available || sending} onChange={event => setText(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault();if (!running) event.currentTarget.form?.requestSubmit() }
        }} />
      <div className="agent-direct-composer__footer"><small>{ui(page && !page.available ? '该 Agent 连接已禁用或尚未探测' : 'Enter 发送 · Shift + Enter 换行')}</small>
        {running ? <button type="button" className="agent-direct-send" disabled={sending} onClick={() => void stop()}><Square size={14} />{ui('停止')}</button>
          : <button className="agent-direct-send" type="submit" disabled={sending || !page?.available || !text.trim()}><ArrowUp size={16} />{ui('发送')}</button>}
      </div>
    </form>}
  </section>
}
