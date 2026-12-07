import { useEffect, useMemo, useRef } from 'react'
import { devwispClient, type CodexThread, type CodexThreadDetails } from '../lib/devwispClient'
import type { DevWispController, SelectThreadOptions } from '../hooks/useDevWisp'
import { NavigationRegistry, type NavigationContext, type NavigationTarget } from '../features/navigation/navigation'
import type { NavigationHost } from '../features/navigation/CommandPalette'
import { MessageSearchClient, messageNavigator, messageSearchProvider, type MessageWindow } from '../features/navigation/messageSearch'
import { workspaceSearchProvider } from '../features/navigation/workspaceSearchProvider'
import { workbenchRequest } from './workbenchContext'
import type { useWorkbenchHost } from './useWorkbenchHost'

type FileTarget = Extract<NavigationTarget, { kind: 'file' }>
interface Options {
  token: string; host: ReturnType<typeof useWorkbenchHost>; threads: CodexThread[]; remotes: DevWispController[]; selectedPane: number
  selectThread: (thread: CodexThread, options?: SelectThreadOptions) => Promise<void>
  revealPanels: () => void; openFile: (target: FileTarget) => void
}
export function useWorkbenchNavigation(options: Options): NavigationHost | undefined {
  const { token, host } = options
  const [registry, messages] = useMemo(() => [new NavigationRegistry(), new MessageSearchClient({ headers: () => ({ Authorization: `Bearer ${token}` }) })], [token])
  const opening = useRef<NavigationContext | null>(null)
  const actualContext: NavigationContext = { connectionId: host.identity?.connectionId ?? null, machineId: host.identity?.machineId ?? null,
    machineLabel: host.identity?.label, cwd: host.current?.cwd ?? null }
  const context = opening.current && opening.current.connectionId === actualContext.connectionId ? opening.current : actualContext
  const latest = useRef({ ...options, context }); latest.current = { ...options, context }
  useEffect(() => {
    if (!host.identity) return
    const disposals = [registry.registerProvider(messageSearchProvider(messages)), registry.registerProvider(workspaceSearchProvider((cwd, query, signal) => devwispClient.searchWorkspace(token, cwd, query, false, signal)))]
    return () => disposals.forEach(dispose => dispose())
  }, [registry, messages, token, host.identity])
  if (!host.identity) return undefined
  return { registry, context, threads: options.threads, async navigate(target, signal) {
    const original = latest.current.context
    const originPane = latest.current.selectedPane
    const originThread = latest.current.remotes[originPane]?.activeThread?.id
    const originEngine = latest.current.remotes[originPane]?.activeEngine
    let applying = false
    const valid = () => !signal.aborted && latest.current.host.identity?.connectionId === original.connectionId && latest.current.host.identity?.machineId === original.machineId
      && (applying || latest.current.selectedPane === originPane && latest.current.remotes[originPane]?.activeThread?.id === originThread && latest.current.remotes[originPane]?.activeEngine === originEngine)
    if (target.connectionId !== original.connectionId || !valid()) return { status: 'cancelled', message: '连接已变化，请重新选择。' }
    opening.current = original
    try {
    if (target.kind === 'message') {
      let revealing = false
      const navigate = messageNavigator(messages, {
        current: () => ({ ...(revealing && valid() ? original : latest.current.context), messageProject: target.projectScope }),
        loadAround: (source, abort) => workbenchRequest<MessageWindow & { thread: CodexThreadDetails }>(token,
          `messages/window?${new URLSearchParams({ thread_id: source.threadId, message_id: source.messageId, revision: source.revision })}`, undefined, abort),
        async reveal(source, window, abort) {
          if (!valid() || abort.aborted) throw new Error('连接已变化。')
          const thread = (window as MessageWindow & { thread: CodexThreadDetails }).thread
          if (!thread || thread.id !== source.threadId || !thread.historyPartial) throw new Error('来源窗口无效。')
          revealing = true; applying = true
          latest.current.revealPanels()
          await latest.current.selectThread(thread, { historyWindow: thread })
          if (!valid() || abort.aborted) return
          // The pane owns scrolling and virtualization; it does not infer the source from focus.
          await windowDispatch(source.threadId, source.messageId, abort)
        },
      })
      return navigate(target, signal)
    }
    if (target.kind === 'thread') {
      const thread = latest.current.threads.find(item => item.id === target.threadId)
      if (!thread) return { status: 'stale', message: '原对话已不可用。' }
      applying = true
      latest.current.revealPanels(); await latest.current.selectThread(thread)
      return valid() ? { status: 'opened' } : { status: 'cancelled', message: '连接已变化。' }
    }
    if (target.kind === 'file') {
      try {
        if (target.cwd !== latest.current.context.cwd) return { status: 'stale', message: '项目已变化。' }
        const file = await devwispClient.workspaceFile(token, target.cwd, target.path)
        if (!valid() || signal.aborted || target.cwd !== latest.current.context.cwd) return { status: 'cancelled', message: '目标已变化。' }
        const lines = file.content.replace(/\r\n?/g, '\n').split('\n')
        if (file.revision !== target.revision || target.line < 1 || target.line > lines.length || target.column < 1 || target.column > Array.from(lines[target.line - 1]).length + 1) return { status: 'stale', message: '文件内容或行号已变化，请重新搜索。' }
        latest.current.revealPanels(); latest.current.openFile(target); return { status: 'opened' }
      } catch (reason) { return { status: 'network-error', message: String(reason) } }
    }
    return { status: 'unsupported', message: '此操作暂不可用。' }
    } finally { opening.current = null }
  } }
}
function windowDispatch(threadId: string, messageId: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); window.removeEventListener('devwisp:message-revealed', receive); signal.removeEventListener('abort', cancel) }
    const cancel = () => { cleanup(); reject(new Error('消息定位已取消。')) }
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId: string; messageId: string }>).detail
      if (detail.threadId === threadId && detail.messageId === messageId) { cleanup(); resolve() }
    }
    const timer = setTimeout(() => { cleanup(); reject(new Error('消息尚未显示，请重新定位。')) }, 5000)
    signal.addEventListener('abort', cancel, { once: true })
    window.addEventListener('devwisp:message-revealed', receive)
    if (signal.aborted) cancel()
    else window.dispatchEvent(new CustomEvent('devwisp:reveal-message', { detail: { threadId, messageId } }))
  })
}
