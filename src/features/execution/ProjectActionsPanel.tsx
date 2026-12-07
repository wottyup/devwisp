import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useUiLanguage } from '../../lib/uiLanguage'
import { createId } from '../../lib/createId'
import { ExecutionApiError } from './client'
import { executionRequestIdentity } from './requestIdentity'
import { activeRunStates, type ActionCollection, type ExecutionClient, type ExecutionTarget, type ProjectAction, type RunSnapshot } from './types'
import './execution.css'

interface Props {
  target: ExecutionTarget
  client: ExecutionClient
  active?: boolean
  /** Must append to the supplied original target, without sending. */
  onAppendLog?: (target: ExecutionTarget, text: string) => Promise<void>
  onOpenTerminal?: (run: RunSnapshot) => void
}

const labels = {
  starting: ['启动中', 'Starting'], running: ['运行中', 'Running'], stopping: ['停止中', 'Stopping'],
  stopped: ['已停止', 'Stopped'], succeeded: ['成功', 'Succeeded'], failed: ['失败', 'Failed'], unknown: ['结果待确认', 'Unconfirmed'],
} as const

export function ProjectActionsPanel(props: Props) {
  // Remount on any target change, so late requests cannot replace the new target.
  return <ActionsScope key={JSON.stringify(props.target)} {...props} />
}

function ActionsScope({ target, client, onAppendLog, onOpenTerminal, active = true }: Props) {
  const language = useUiLanguage()
  const t = (...[zh, en]: readonly [string, string]) => language === 'en' ? en : zh
  const [collection, setCollection] = useState<ActionCollection>({ revision: 0, actions: [] })
  const [runs, setRuns] = useState<RunSnapshot[]>([])
  const [editor, setEditor] = useState<ProjectAction | null>(null)
  const [selectedRun, setSelectedRun] = useState<string | null>(null)
  const [log, setLog] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const mounted = useRef(true)
  const writing = useRef(false)
  const cursor = useRef(0)
  useEffect(() => {
    mounted.current = true
    if (!active) return
    const controller = new AbortController()
    client.actions(target, controller.signal).then(value => { setCollection(value); setLoaded(true) }).catch(e => { if (!controller.signal.aborted) setError(String(e)) })
    return () => { mounted.current = false; controller.abort() }
  }, [client, target, active])
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const value = await client.runs(target, controller.signal)
        if (!controller.signal.aborted) setRuns(value)
      } catch (e) { if (!controller.signal.aborted) setError(String(e)) }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1500)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [client, target, active])
  useEffect(() => {
    if (!active || !selectedRun) return
    setLog(''); cursor.current = 0
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const page = await client.logs(target, selectedRun, cursor.current, controller.signal)
        if (controller.signal.aborted) return
        cursor.current = page.nextCursor
        setLog(previous => previous + page.text)
        if (page.hasMore || activeRunStates.has(page.state)) timer = setTimeout(poll, page.hasMore ? 30 : 1000)
      } catch (e) { if (!controller.signal.aborted) setError(String(e)) }
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [client, target, selectedRun, active])

  async function mutate(operation: () => Promise<void>) {
    if (writing.current) return
    writing.current = true; setBusy(true); setError(''); setNotice('')
    try { await operation() } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { writing.current = false; if (mounted.current) setBusy(false) }
  }
  async function save(actions: ProjectAction[]) {
    const value = await client.saveActions(target, { revision: collection.revision, actions })
    if (mounted.current) { setCollection(value); setEditor(null) }
  }
  function run(action: ProjectAction, parallel = false) {
    void mutate(async () => {
      const identity = executionRequestIdentity(target, action.id, parallel)
      try {
        const result = await client.run(target, action.id, identity.requestId, parallel)
        identity.acknowledge()
        if (mounted.current) { setRuns(previous => [result, ...previous.filter(r => r.runId !== result.runId)]); setSelectedRun(result.runId) }
      } catch (e) {
        // Definite validation failures may be corrected; ambiguous writes keep the ID.
        if (e instanceof ExecutionApiError && e.status !== null && e.status < 500) identity.acknowledge()
        throw e
      }
    })
  }
  const selected = runs.find(r => r.runId === selectedRun)
  function submit(event: FormEvent) {
    event.preventDefault()
    if (editor) void mutate(() => save(collection.actions.some(a => a.id === editor.id) ? collection.actions.map(a => a.id === editor.id ? editor : a) : [...collection.actions, editor]))
  }
  return <section className="execution-panel" aria-label={t('项目快捷动作', 'Project actions')}>
    <header className="execution-panel__heading"><strong>{t('项目动作', 'Project actions')}</strong>
      <button disabled={!loaded || busy} onClick={() => setEditor({ id: createId(), name: '', command: '', cwd: '.', platform: 'any', environmentRef: null })}>{t('新增动作', 'New action')}</button></header>
    <p className="execution-panel__directory" title={target.cwd}>{target.cwd}</p>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {!loaded && <p role="status">{t('读取项目动作…', 'Loading actions…')}</p>}
    {loaded && collection.actions.length === 0 && <p>{t('保存启动、测试或构建命令，在此查看运行结果。', 'Save a start, test, or build command to track its result here.')}</p>}
    <ol className="execution-panel__actions">{collection.actions.map((action, index) => {
      const running = runs.find(r => r.action.id === action.id && activeRunStates.has(r.state))
      return <li key={action.id}><div><strong>{action.name}</strong><code>{action.command}</code><small>{action.cwd} · {action.platform}</small></div>
        <div className="execution-panel__controls">
          <button disabled={busy || !loaded} onClick={() => running ? setSelectedRun(running.runId) : run(action)}>{running ? labels[running.state][language === 'en' ? 1 : 0] : t('运行', 'Run')}</button>
          {running && <button disabled={busy} onClick={() => run(action, true)}>{t('并行运行', 'Run in parallel')}</button>}
          <button disabled={busy} onClick={() => setEditor({ ...action })}>{t('编辑', 'Edit')}</button>
          <button disabled={busy || index === 0} aria-label={`${t('上移动作', 'Move action up')}: ${action.name}`} onClick={() => { const items = [...collection.actions]; [items[index - 1], items[index]] = [items[index], items[index - 1]]; void mutate(() => save(items)) }}>↑</button>
          <button disabled={busy} onClick={() => void mutate(() => save(collection.actions.filter(a => a.id !== action.id)))}>{t('删除', 'Delete')}</button>
        </div></li>
    })}</ol>
    {editor && <form className="execution-panel__editor" onSubmit={submit}>
      <label>{t('名称', 'Name')}<input required value={editor.name} onChange={e => setEditor({ ...editor, name: e.target.value })} /></label>
      <label>{t('命令', 'Command')}<textarea required value={editor.command} onChange={e => setEditor({ ...editor, command: e.target.value })} /></label>
      <label>{t('相对工作目录', 'Relative directory')}<input required value={editor.cwd} onChange={e => setEditor({ ...editor, cwd: e.target.value })} /></label>
      <label>{t('平台', 'Platform')}<select value={editor.platform} onChange={e => setEditor({ ...editor, platform: e.target.value as ProjectAction['platform'] })}>{['any', 'linux', 'darwin', 'win32'].map(value => <option key={value}>{value}</option>)}</select></label>
      <label>{t('环境引用（可选）', 'Environment reference (optional)')}<input value={editor.environmentRef ?? ''} onChange={e => setEditor({ ...editor, environmentRef: e.target.value || null })} /></label>
      <div className="execution-panel__controls"><button disabled={busy} type="submit">{t('保存', 'Save')}</button><button disabled={busy} type="button" onClick={() => setEditor(null)}>{t('取消', 'Cancel')}</button></div>
    </form>}
    {runs.length > 0 && <><h3>{t('运行记录', 'Runs')}</h3><ul className="execution-panel__runs">{runs.map(run => <li key={run.runId}>
      <button aria-pressed={selectedRun === run.runId} onClick={() => setSelectedRun(run.runId)}><span>{run.action.name}</span><span>{labels[run.state][language === 'en' ? 1 : 0]}{run.exitCode !== null ? ` · ${run.exitCode}` : ''}</span></button>
    </li>)}</ul></>}
    {selected && <section aria-label={t('运行日志', 'Run log')}>
      <p className="execution-panel__directory">{selected.cwd} · {selected.runId}</p>
      {selected.error && <p role="status">{selected.error}</p>}
      <div className="execution-panel__controls">
        {activeRunStates.has(selected.state) && <button disabled={busy} onClick={() => void mutate(async () => { const result = await client.stop(target, selected.runId); if (mounted.current) setRuns(items => items.map(r => r.runId === result.runId ? result : r)) })}>{t('停止', 'Stop')}</button>}
        {onOpenTerminal && <button onClick={() => onOpenTerminal(selected)}>{t('打开关联终端', 'Open related terminal')}</button>}
        {onAppendLog && <button disabled={busy || !log} onClick={() => void mutate(async () => {
          const selection = window.getSelection()?.toString()
          await onAppendLog(selected.target, selection && log.includes(selection) ? selection : log)
          if (mounted.current) setNotice(t('已添加到输入框', 'Added to composer'))
        })}>{t('添加日志到输入框', 'Add log to composer')}</button>}
      </div>
      <pre className="execution-panel__log" tabIndex={0}>{log || t('等待日志…', 'Waiting for output…')}</pre>
    </section>}
  </section>
}
