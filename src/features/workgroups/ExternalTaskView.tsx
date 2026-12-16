import { useEffect, useRef, useState } from 'react'
import { request, RemoteApiError } from '../../lib/devwispClient'
import { createId } from '../../lib/createId'
import { ui, uiMessage } from '../../lib/uiLanguage'
import './AgentConnections.css'

interface Decision {
  decisionId: string
  title: string
  kind: string
  operation?: string
  resourceIds?: string[]
  expiresAt?: string | null
  schema: { properties?: Record<string, { type: string; enum?: string[] }>; required?: string[] }
}
export interface ExternalTask {
  taskId: string
  observation: string
  historyGap?: boolean
  lastError?: { message: string }
  snapshot?: {
    revision: number
    state: string
    phase?: string
    pendingDecisions?: Decision[]
    result?: { summary?: string; artifacts?: { artifactId: string; name: string; bytes: number }[]; [key: string]: unknown }
  }
}
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'interrupted'])
const stateLabels: Record<string, string> = { queued: '排队中', running: '执行中', waiting_input: '等待答复', cancelling: '正在停止', succeeded: '已交付', failed: '执行失败', cancelled: '已停止', interrupted: '执行中断' }

function DecisionForm({ token, taskId, decision, revision, onSaved }: { token: string; taskId: string; decision: Decision; revision: number; onSaved: () => void }) {
  const [answer, setAnswer] = useState<Record<string, string | boolean>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submission = useRef<{ signature: string; body: string } | null>(null)
  const expired = Boolean(decision.expiresAt && Date.parse(decision.expiresAt) <= Date.now())
  async function submit() {
    const signature = JSON.stringify(answer)
    if (!submission.current || submission.current.signature !== signature) submission.current = { signature,
      body: JSON.stringify({ requestId: createId(), expectedRevision: revision, answer }) }
    setBusy(true)
    setError('')
    try {
      await request(token, `/api/v1/agent-tasks/${taskId}/decisions/${encodeURIComponent(decision.decisionId)}`, { method: 'POST', body: submission.current.body })
      onSaved()
    } catch (reason) {
      setError(reason instanceof Error ? uiMessage(reason.message) : ui('答复失败'))
      if (reason instanceof RemoteApiError && reason.status === 409) { submission.current = null; onSaved() }
    } finally { setBusy(false) }
  }
  return <form className="wg-agents__form" onSubmit={event => { event.preventDefault(); void submit() }}>
    <strong>{decision.title}</strong>
    {decision.kind === 'approval' && <p>{decision.operation} · {decision.resourceIds?.join(', ')}</p>}
    {Object.entries(decision.schema.properties ?? {}).map(([name, field]) => <label key={name}>{name}
      {field.type === 'boolean' ? <select aria-label={name} disabled={busy || expired} required={decision.schema.required?.includes(name)} value={answer[name] === undefined ? '' : String(answer[name])}
        onChange={event => setAnswer({ ...answer, [name]: event.target.value === 'true' })}>
        <option value="">{ui('请选择')}</option><option value="true">{ui('允许')}</option><option value="false">{ui('拒绝')}</option>
      </select> : field.enum ? <select aria-label={name} disabled={busy || expired} required={decision.schema.required?.includes(name)} value={String(answer[name] ?? '')}
        onChange={event => setAnswer({ ...answer, [name]: event.target.value })}><option value="">{ui('请选择')}</option>
        {field.enum.map(value => <option key={value} value={value}>{value}</option>)}
      </select> : <input aria-label={name} disabled={busy || expired} required={decision.schema.required?.includes(name)} maxLength={4000} value={String(answer[name] ?? '')}
        onChange={event => setAnswer({ ...answer, [name]: event.target.value })} />}
    </label>)}
    <button className="wg-button" type="submit" disabled={busy || expired}>{ui(expired ? '问题已过期' : '提交答复')}</button>
    {error && <p role="alert">{error}</p>}
  </form>
}

export function ExternalTaskView({ token, taskId }: { token: string; taskId: string }) {
  const [task, setTask] = useState<ExternalTask>()
  const [events, setEvents] = useState<{ eventId: string; sequence: number; type: string; data: unknown }[]>([])
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    let after = 0
    setTask(undefined)
    setEvents([])
    async function load() {
      try {
        const value = await request<ExternalTask>(token, `/api/v1/agent-tasks/${taskId}`)
        let more = true
        while (active && more) {
          const page = await request<{ events: typeof events; nextSequence: number; hasMore: boolean }>(token, `/api/v1/agent-tasks/${taskId}/events?after=${after}&limit=200`)
          if (!active) return
          setEvents(current => [...new Map([...current, ...page.events].map(event => [event.eventId, event])).values()])
          if (page.nextSequence <= after) break
          after = page.nextSequence
          more = page.hasMore
        }
        if (active) { setTask(value); setError('') }
      } catch (reason) { if (active) setError(reason instanceof Error ? uiMessage(reason.message) : ui('加载失败')) }
      if (active) timer = setTimeout(load, 2000)
    }
    void load()
    return () => { active = false; clearTimeout(timer) }
  }, [token, taskId, refresh])

  async function download(artifact: { artifactId: string; name: string }) {
    setBusy(true)
    try {
      const blob = await request<Blob>(token, `/api/v1/agent-tasks/${taskId}/artifacts/${encodeURIComponent(artifact.artifactId)}`, undefined, { readResponse: response => response.blob() })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url; link.download = artifact.name; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (reason) { setError(reason instanceof Error ? uiMessage(reason.message) : ui('下载失败')) }
    finally { setBusy(false) }
  }

  async function stop() {
    setBusy(true)
    try { await request(token, `/api/v1/agent-tasks/${taskId}/cancel`, { method: 'POST' }); setRefresh(value => value + 1) }
    catch (reason) { setError(reason instanceof Error ? uiMessage(reason.message) : ui('停止失败')) }
    finally { setBusy(false) }
  }
  const snapshot = task?.snapshot
  return <section className="wg-agents" aria-label={ui('外部任务')}>
    <p role="status">{task?.observation === 'unknown' ? ui('连接状态未知，原任务可能仍在执行') : snapshot ? ui(stateLabels[snapshot.state] ?? snapshot.state) : ui('加载中…')}</p>
    {task?.lastError && <p>{uiMessage(task.lastError.message)}</p>}
    {task?.historyGap && <p>{ui('部分远端事件已过期，已保留本地记录。')}</p>}
    {snapshot?.result?.summary && <p>{snapshot.result.summary}</p>}
    {snapshot && !terminal.has(snapshot.state) && <button type="button" className="wg-button" disabled={busy} onClick={() => void stop()}>{ui('停止任务')}</button>}
    {snapshot?.pendingDecisions?.map(decision => <DecisionForm key={decision.decisionId} token={token} taskId={taskId} decision={decision} revision={snapshot.revision} onSaved={() => setRefresh(value => value + 1)} />)}
    {!!events.length && <details open><summary>{ui('过程记录')}</summary><pre className="wg-external-log">{events.map(event => `${event.sequence} · ${event.type}\n${JSON.stringify(event.data)}\n`).join('\n')}</pre></details>}
    {snapshot?.result && <details><summary>{ui('交付结果')}</summary><pre className="wg-external-log">{JSON.stringify(snapshot.result, null, 2)}</pre></details>}
    {snapshot?.result?.artifacts?.map(artifact => <button type="button" className="wg-button" key={artifact.artifactId} disabled={busy} onClick={() => void download(artifact)}>{artifact.name} · {artifact.bytes} B</button>)}
    {error && <p role="alert">{error}</p>}
  </section>
}
