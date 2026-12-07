import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { configureComposerDraftNamespace, migrateLegacyComposerDrafts } from '../lib/composerScope'
export interface WorkbenchIdentity { ownerId: string; machineId: string; connectionId: string; workspace: string; label: string }
export async function workbenchRequest<T>(token: string, path: string, body?: unknown, signal?: AbortSignal, timeoutMs?: number): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort(signal?.reason)
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  const timeout = timeoutMs === undefined ? undefined : setTimeout(() => controller.abort(new DOMException('确认对话连接超时，请重试。', 'TimeoutError')), timeoutMs)
  try {
    const response = await fetch('/api/v1/workbench/' + path, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: controller.signal, cache: 'no-store' })
    if (!response.ok) { const data = await response.json().catch(() => null); throw Object.assign(new Error(typeof data?.detail === 'string' ? data.detail : `工作台连接失败 (${response.status})`), { status: response.status }) }
    return await response.json()
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason ?? error
    throw error
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', abort)
  }
}
const Identity = createContext<WorkbenchIdentity | null>(null)
export const useWorkbenchIdentity = () => useContext(Identity)
export function WorkbenchBootstrap({ token, children, onUnauthorized }: { token: string; children: ReactNode; onUnauthorized: () => void }) {
  const [state, setState] = useState<{ identity?: WorkbenchIdentity; error?: string; legacy?: boolean }>({})
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController(); setState({})
    void workbenchRequest<WorkbenchIdentity>(token, 'context', undefined, controller.signal).then(async identity => {
      if (!identity.ownerId || !identity.machineId || !identity.connectionId || !identity.workspace) throw new Error('服务端未返回有效的工作台身份。')
      await migrateLegacyComposerDrafts(identity.ownerId)
      if (!controller.signal.aborted) { configureComposerDraftNamespace(identity.ownerId); setState({ identity }) }
    }).catch(error => {
      if (controller.signal.aborted) return
      if (error.status === 401) { onUnauthorized(); return }
      if (error.status === 404) { configureComposerDraftNamespace(''); setState({ legacy: true }); return }
      setState({ error: error.message })
    })
    return () => { controller.abort() }
  }, [token, attempt, onUnauthorized])
  if (state.identity || state.legacy) return <Identity.Provider value={state.identity ?? null}>{children}</Identity.Provider>
  return <div className="workbench-connect" role={state.error ? 'alert' : 'status'}>{state.error ?? '正在连接工作台…'}{state.error ? <button type="button" onClick={() => retry(value => value+1)}>重试</button> : null}</div>
}
