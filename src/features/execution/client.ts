import type { ActionCollection, ExecutionClient, ExecutionTarget, RunSnapshot } from './types'

export class ExecutionApiError extends Error {
  constructor(public code: string, message: string, public status: number | null) { super(message) }
}

/** No implicit write retries. The panel retains requestId after an ambiguous response. */
export function createExecutionClient(token: string, base = '/api/v1/execution'): ExecutionClient {
  async function request<T>(path: string, body: object, method = 'POST', signal?: AbortSignal): Promise<T> {
    let response: Response
    try {
      response = await fetch(`${base}${path}`, { method, signal, headers: {
        Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
      }, body: JSON.stringify(body) })
    } catch (error) {
      if (signal?.aborted) throw error
      throw new ExecutionApiError('network_unknown', '连接中断，结果待确认。重试会使用原请求。', null)
    }
    const value = await response.json().catch(() => null)
    if (!response.ok) throw new ExecutionApiError(value?.detail?.code ?? 'request_failed', value?.detail?.message ?? value?.detail ?? `HTTP ${response.status}`, response.status)
    if (value === null) throw new ExecutionApiError('network_unknown', '回执不完整，结果待确认。', null)
    return value as T
  }
  return {
    actions: (target, signal) => request<ActionCollection>('/actions/read', { target }, 'POST', signal),
    saveActions: (target, value) => request<ActionCollection>('/actions', { target, ...value }, 'PUT'),
    runs: async (target, signal) => (await request<{ runs: RunSnapshot[] }>('/runs/read', { target }, 'POST', signal)).runs,
    run: (target, actionId, requestId, allowParallel = false) => request<RunSnapshot>('/runs', { target, actionId, requestId, allowParallel }),
    stop: (target, runId) => request<RunSnapshot>(`/runs/${encodeURIComponent(runId)}/stop`, { target }),
    logs: (target: ExecutionTarget, runId, cursor = 0, signal) => request(`/runs/${encodeURIComponent(runId)}/logs`, { target, cursor }, 'POST', signal),
  }
}
