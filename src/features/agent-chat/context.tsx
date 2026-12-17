import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { request } from '../../lib/devwispClient'
import { useWorkbenchIdentity } from '../../integration/workbenchContext'
import './singleChat.css'

export interface AgentChat {
  chatId: string
  providerId: string
  providerName: string
  title: string
  updatedAt: string
}

interface AgentChatContext {
  token: string
  active: string | null
  chats: AgentChat[]
  error: string
  open: (id: string) => void
  close: () => void
  reload: () => Promise<void>
}
const Context = createContext<AgentChatContext | null>(null)
export const useAgentChats = () => useContext(Context)

export function AgentChatHost({ token, children }: { token: string; children: ReactNode }) {
  const identity = useWorkbenchIdentity()
  const storageKey = 'devwisp-agent-chat:' + (identity?.ownerId || 'paired')
  const [active, setActive] = useState<string | null>(() => { try { return sessionStorage.getItem(storageKey) } catch { return null } })
  const [chats, setChats] = useState<AgentChat[]>([])
  const [error, setError] = useState('')
  const reload = useCallback(async () => {
    try { const value = await request<AgentChat[]>(token, '/api/v1/agent-chats');setChats(value);setError('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : '无法读取 Agent 对话') }
  }, [token])
  useEffect(() => { void reload() }, [reload])
  useEffect(() => {
    try { if (active) sessionStorage.setItem(storageKey, active);else sessionStorage.removeItem(storageKey) } catch { /* State is still kept in React. */ }
  }, [active, storageKey])
  const open = useCallback((id: string) => {
    setActive(id)
    window.dispatchEvent(new Event('devwisp:open-agent-chat'))
  }, [])
  return <Context.Provider value={{ token, active, chats, error, open, close: () => setActive(null), reload }}>{children}</Context.Provider>
}
