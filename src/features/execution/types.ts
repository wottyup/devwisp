/** The host supplies verified identity; absent connection/workspace IDs stay absent. */
export interface ExecutionTarget {
  connectionId: string
  machineId: string
  workspaceId: string
  cwd: string
  targetVersion: string
  threadId: string | null
  windowId: string | null
}

export interface ProjectAction {
  id: string
  name: string
  command: string
  /** Relative to the verified workspace root. */
  cwd: string
  platform: 'any' | 'linux' | 'darwin' | 'win32'
  environmentRef: string | null
}

export type RunState = 'starting' | 'running' | 'stopping' | 'stopped' | 'succeeded' | 'failed' | 'unknown'
export const activeRunStates: ReadonlySet<RunState> = new Set(['starting', 'running', 'stopping', 'unknown'])

export interface RunSnapshot {
  runId: string
  requestId: string
  target: ExecutionTarget
  action: ProjectAction
  cwd: string
  state: RunState
  exitCode: number | null
  logCursor: number
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  error: string | null
}

export interface ActionCollection { revision: number; actions: ProjectAction[] }
export interface RunLog { runId: string; cursor: number; nextCursor: number; text: string; state: RunState; hasMore: boolean }

export interface ExecutionClient {
  actions(target: ExecutionTarget, signal?: AbortSignal): Promise<ActionCollection>
  saveActions(target: ExecutionTarget, value: ActionCollection): Promise<ActionCollection>
  runs(target: ExecutionTarget, signal?: AbortSignal): Promise<RunSnapshot[]>
  run(target: ExecutionTarget, actionId: string, requestId: string, allowParallel?: boolean): Promise<RunSnapshot>
  stop(target: ExecutionTarget, runId: string): Promise<RunSnapshot>
  logs(target: ExecutionTarget, runId: string, cursor?: number, signal?: AbortSignal): Promise<RunLog>
}
