import { useCallback, useEffect, useState } from 'react'
import { Activity, ArrowUpRight, Play, Square } from '../../components/common/Icons'
import { Drawer } from '../../components/common/Drawer'
import { RemoteApiError, type CodexThread } from '../../lib/devwispClient'
import { titleOf } from '../../components/chatShared'
import { watchRemoteRead } from '../../lib/watchRemoteRead'
import { api, changed, type Catalog, type CheckPage, type EventPage, type RunRecord, type Settings, type Source, type Target, type WatchStatus } from './client'
import './watchdog.css'

function time(value?: number | null) {
  return value ? new Date(value * 1000).toLocaleString() : '尚无成功记录'
}

function message(error: unknown) { return error instanceof Error ? error.message : '值班连接失败，请稍后重试。' }
function retryRead() { window.dispatchEvent(new Event(changed)) }

type Props = { token: string; threads: CodexThread[]; collapsed?: boolean; onLocate: (source: Source) => void }

export function WatchdogPanel({ token, threads, collapsed, onLocate }: Props) {
  const [status, setStatus] = useState<WatchStatus | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(Date.now())
  useEffect(() => watchRemoteRead(() => api.status(token), { events: [changed], onValue: value => { setStatus(value); setError(null) }, onError: reason => setError(reason instanceof Error ? reason : new Error(message(reason))) }), [token])
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 15000); return () => window.clearInterval(timer) }, [])
  const stale = Boolean(error || !status || status.stale || !status.lastCheckAt || now / 1000 - status.lastCheckAt > 90)
  const expired = Boolean(status?.settings.until && now / 1000 >= status.settings.until)
  const unsupported = error instanceof RemoteApiError && error.status === 404
  const label = unsupported ? '值班暂不可用' : !status && !error ? '正在连接值班' : stale ? '监控失联' : !status?.settings.instanceId ? '启用 AI 值班' : status.settings.paused ? '值班已暂停' : expired ? '值班已到期' : '值班中'
  return <>
    <button type="button" className="watchdog-entry" onClick={() => setOpen(true)} aria-label={`${label} · ${status?.attention ?? 0} 项待处理`} title={collapsed ? label : undefined}>
      <Activity size={16} aria-hidden="true" /><span className={collapsed ? 'watchdog-sr' : ''}>{label}{status?.attention ? ` · ${status.attention} 项待处理` : ''}</span>
    </button>
    {open && <WatchdogDrawer token={token} threads={threads} status={status} stale={stale} unsupported={unsupported} error={error?.message ?? ''} onStatus={setStatus} onClose={() => setOpen(false)} onLocate={source => { onLocate(source); setOpen(false) }} />}
  </>
}

function WatchdogDrawer({ token, threads, status, stale, unsupported, error, onStatus, onClose, onLocate }: Props & {
  status: WatchStatus | null; stale: boolean; unsupported: boolean; error: string; onStatus: (status: WatchStatus) => void; onClose: () => void
}) {
  const [tab, setTab] = useState('attention')
  const [page, setPage] = useState<EventPage | null>(null)
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [localError, setLocalError] = useState('')
  const [readError, setReadError] = useState('')
  const [catalogError, setCatalogError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [runId, setRunId] = useState<string | null>(null)
  useEffect(() => watchRemoteRead(() => api.catalog(token), { events: [changed], onValue: value => { setCatalog(value); setCatalogError('') }, onError: reason => setCatalogError(message(reason)) }), [token])
  useEffect(() => {
    setPage(null)
    setReadError('')
    if (tab === 'settings' || tab === 'briefings' || tab === 'checks') return
    return watchRemoteRead(() => api.events(token, tab), { events: [changed], onValue: value => { setPage(value); setReadError('') }, onError: reason => setReadError(message(reason)) })
  }, [token, tab])
  const update = useCallback(async (settings: Settings, revision: number) => {
    setBusy(true); setLocalError('')
    try { onStatus(await api.configure(token, settings, revision)) }
    catch (reason) { setLocalError(message(reason)); throw reason }
    finally { setBusy(false) }
  }, [token, onStatus])
  const active = status?.settings.instanceId && !status.settings.paused
  const visibleError = localError || error || (tab === 'settings' ? catalogError : readError) || status?.error
  return <Drawer open title="AI 值班" closeLabel="关闭值班记录" onClose={onClose} placement="right" defaultWidth={680} maximizable
    className="watchdog-drawer" widthStorageKey="devwisp.watchdog.width" freeformStorageKey="devwisp.watchdog.window.v1"
    footer={<div className="watchdog-footer"><span>观察模式 · 关页后仅记录</span>{status?.settings.instanceId && <button type="button" disabled={busy || stale} onClick={() => { void update({ ...status.settings, paused: !status.settings.paused }, status.revision).catch(() => {}) }}>{active ? <Square size={14} /> : <Play size={14} />}{active ? '暂停全部值班' : '恢复值班'}</button>}</div>}>
    <div className="watchdog-layout">
    <div className="watchdog-health" role="status"><strong>{unsupported ? '值班暂不可用' : !status && !error ? '正在连接值班' : stale ? '监控失联' : active ? '正在值班' : '值班未运行'}</strong><span>最后成功巡检：{time(status?.lastSuccessAt)}</span><span>最近心跳：{time(status?.lastCheckAt)}</span></div>
    {visibleError && <p className="watchdog-error" role="alert">{visibleError}</p>}
    <nav className="watchdog-tabs" aria-label="值班记录分类">{[['attention', '待处理'], ['all', '全部记录'], ['resolved', '已结束'], ['completed', '已验收'], ['briefings', '晨报'], ['checks', '巡检日志'], ['settings', '设置']].map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => { setRunId(null); setLocalError(''); setTab(key) }}>{label}{key === 'attention' && status?.attention ? ` ${status.attention}` : ''}</button>)}</nav>
    <div className="watchdog-content">
      {runId ? <RunDetails key={runId} token={token} runId={runId} onBack={() => setRunId(null)} /> : tab === 'checks' ? <CheckLog token={token} /> : tab === 'settings' ? status && catalog ? <WatchdogSettings key={catalog.instanceId} settings={status.settings} revision={status.revision} catalog={catalog} threads={threads} busy={busy} onSave={update} /> : error || catalogError ? <ReadFailure title="值班设置暂不可用" /> : <p role="status">正在读取值班设置…</p> : tab === 'briefings' ? <>
        {!status ? error ? <ReadFailure title="晨报暂不可用" /> : <p role="status">正在读取晨报…</p> : !status.briefings.length && <p className="watchdog-empty">每天按设置时区生成一次晨报，默认 08:00。健康巡检和晨报不调用模型。</p>}
        {status?.briefings.map(brief => <article className="watchdog-brief" key={brief.date}><h3>{brief.date}</h3><p>监控 {brief.targets} 个对象，{brief.accepted} 项需求已验收，{brief.running} 个对象仍在运行，{brief.attention} 项等待处理。</p><p>{brief.unknown} 个对象状态待核对，{brief.gaps} 段监控空档。诊断 {brief.diagnoses} 次，自动重试 {brief.retries} 次。</p></article>)}
      </> : <>
        {!page ? readError || error ? <ReadFailure title="值班记录暂不可用" /> : <p role="status">正在读取值班记录…</p> : !page.events.length ? <div className="watchdog-empty"><h3>{tab === 'attention' ? '当前没有待处理记录' : '暂无记录'}</h3><p>在设置中确认本机实例，并选择要监控的群、单聊和程序。关闭网页后，本机进程继续巡检。</p></div> : <ol className="watchdog-events">{page.events.map(event => {
          const source = event.data.source
          const name = status?.settings.targets.find(target => target.key === event.target)?.name ?? '本机值班进程'
          const canLocate = Boolean(source.groupId || source.threadId || source.runId)
          return <li key={event.id} data-state={event.status}>
            <div className="watchdog-event-meta"><span>{name}{event.data.label ? ` · ${event.data.label}` : ''}</span><time dateTime={new Date(event.updated * 1000).toISOString()}>{time(event.updated)}</time></div>
            <h3>{event.data.title}</h3>
            {event.data.resolution && <p>{event.data.resolution}</p>}
            {event.data.lastProgressAt && <p>最后有效进展：{time(event.data.lastProgressAt)}</p>}
            {event.data.gapStartedAt && <p>空档：{time(event.data.gapStartedAt)} 至 {time(event.data.gapEndedAt)}</p>}
            <div className="watchdog-event-footer"><small>事件 {event.id.slice(0, 8)} · {event.status === 'attention' ? '待处理' : event.status === 'completed' ? '已验收' : event.closed ? '已结束' : '继续观察'}</small>{canLocate && <button type="button" onClick={() => source.runId ? setRunId(source.runId) : onLocate(source)}>打开{source.runId ? '运行记录' : source.jobId ? '原分支' : source.groupId ? '原群' : '原对话'}<ArrowUpRight size={14} /></button>}</div>
          </li>
        })}</ol>}
        {page?.before && <button type="button" className="watchdog-secondary" disabled={loadingMore} onClick={async () => {
          setLoadingMore(true)
          try { const more = await api.events(token, tab, page.before); setPage(current => current ? { before: more.before, events: [...current.events, ...more.events.filter(event => !current.events.some(old => old.id === event.id))] } : more) }
          catch (reason) { setLocalError(message(reason)) }
          finally { setLoadingMore(false) }
        }}>{loadingMore ? '正在读取…' : '加载更早记录'}</button>}
      </>}
    </div>
    </div>
  </Drawer>
}

function ReadFailure({ title }: { title: string }) {
  return <div className="watchdog-empty"><h3>{title}</h3><button type="button" onClick={retryRead}>重新连接</button></div>
}

function CheckLog({ token }: { token: string }) {
  const [page, setPage] = useState<CheckPage | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => watchRemoteRead(() => api.checks(token), { events: [changed], onValue: value => { setPage(value); setError('') }, onError: reason => setError(message(reason)) }), [token])
  return <section><p>每次巡检均由本机进程记录，保留最近 30 天。</p>{error && <p role="alert">{error}</p>}{!page ? error ? <ReadFailure title="巡检日志暂不可用" /> : <p role="status">正在读取巡检日志…</p> : <ol className="watchdog-events">{page.checks.map(check => <li key={check.seq}><div className="watchdog-event-meta"><time>{time(check.checked)}</time><span>{check.mode === 'observing' ? `已检查 ${check.targets} 个对象` : '值班已暂停或到期'}</span></div>{check.error && <p>{check.error}</p>}</li>)}</ol>}{page?.before && <button type="button" disabled={busy} onClick={async () => {
    setBusy(true)
    try { const more = await api.checks(token, page.before); setPage(current => current ? { before: more.before, checks: [...current.checks, ...more.checks] } : more) }
    catch (reason) { setError(message(reason)) }
    finally { setBusy(false) }
  }}>加载更早日志</button>}</section>
}

function WatchdogSettings({ settings, revision, catalog, threads, busy, onSave }: {
  settings: Settings; revision: number; catalog: Catalog; threads: CodexThread[]; busy: boolean; onSave: (settings: Settings, revision: number) => Promise<void>
}) {
  const [draft, setDraft] = useState(settings)
  const [baseRevision, setBaseRevision] = useState(revision)
  const [dirty, setDirty] = useState(false)
  const [confirmed, setConfirmed] = useState(Boolean(settings.instanceId))
  const [saved, setSaved] = useState(false)
  useEffect(() => { if (!dirty) { setDraft(settings); setBaseRevision(revision) } }, [settings, revision, dirty])
  const modify = (next: Settings) => { setDraft(next); setDirty(true); setSaved(false) }
  const options = new Map(catalog.targets.map(target => [target.key, target]))
  threads.forEach(thread => options.set(`thread:${thread.id}`, { key: `thread:${thread.id}`, name: titleOf(thread), kind: '单聊' }))
  draft.targets.forEach(target => { if (!options.has(target.key)) options.set(target.key, { key: target.key, name: target.name, kind: '已选对象' }) })
  const changeTarget = (key: string, patch: Partial<Target>) => modify({ ...draft, targets: draft.targets.map(target => target.key === key ? { ...target, ...patch } : target) })
  return <form className="watchdog-settings" onSubmit={async event => {
    event.preventDefault()
    try { await onSave({ ...draft, instanceId: catalog.instanceId }, baseRevision); setDirty(false); setSaved(true) }
    catch { /* Parent displays the exact save error, retaining this draft. */ }
  }}>
    <fieldset disabled={busy || !catalog.supported}><legend>绑定本机实例</legend><code>{catalog.instanceId}</code><label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} required />确认在此本机容器持续值班</label><p>容器停止、宿主机关机或休眠期间无法巡检；恢复后记录监控空档。</p></fieldset>
    {revision !== baseRevision && <p role="alert">设置已在其他窗口更新，当前输入已保留。<button type="button" disabled={busy} onClick={() => { setDraft(settings); setBaseRevision(revision); setDirty(false) }}>载入最新设置</button></p>}
    <fieldset disabled={busy || !catalog.supported}><legend>值班安排</legend>
      <label><input type="checkbox" checked={!draft.paused} onChange={event => modify({ ...draft, paused: !event.target.checked })} />启用持续观察</label>
      <label>值班截止时间（留空表示持续）<input type="datetime-local" value={draft.until ? new Date(draft.until * 1000 - new Date(draft.until * 1000).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''} onChange={event => modify({ ...draft, until: event.target.value ? new Date(event.target.value).getTime() / 1000 : null })} /></label>
      <div className="watchdog-field-row"><label>晨报时间<input type="time" value={draft.briefingTime} onChange={event => modify({ ...draft, briefingTime: event.target.value })} required /></label><label>时区<input value={draft.timezone} onChange={event => modify({ ...draft, timezone: event.target.value })} placeholder="Asia/Shanghai" required /></label></div>
    </fieldset>
    <fieldset disabled={busy || !catalog.supported}><legend>选择监控对象</legend><p>新建对象默认不加入。当前开放观察模式，诊断、自动恢复和外部通知尚未开放。</p>
      <div className="watchdog-targets">{[...options.values()].map(option => {
        const selected = draft.targets.find(target => target.key === option.key)
        return <div className="watchdog-target" key={option.key}><label><input type="checkbox" checked={Boolean(selected)} onChange={event => modify({ ...draft, targets: event.target.checked ? [...draft.targets, { key: option.key, name: option.name, level: 'observe', paused: false, progressMinutes: 10, diagnoseMinutes: 20, waitMinutes: 5 }] : draft.targets.filter(target => target.key !== option.key) })} /><span>{option.name}<small>{option.kind}</small></span></label>
          {selected && <details><summary>观察设置{selected.paused ? ' · 已暂停' : ''}</summary><label><input type="checkbox" checked={selected.paused} onChange={event => changeTarget(option.key, { paused: event.target.checked })} />暂停此对象</label>{!option.key.startsWith('program:') && <div className="watchdog-field-row"><label>无进展提醒（分钟）<input type="number" min="1" max="1440" required value={selected.progressMinutes} onChange={event => changeTarget(option.key, { progressMinutes: Number(event.target.value) })} /></label><label>升级待处理（分钟）<input type="number" min="2" max="2880" required value={selected.diagnoseMinutes} onChange={event => changeTarget(option.key, { diagnoseMinutes: Number(event.target.value) })} /></label><label>等待提醒（分钟）<input type="number" min="1" max="1440" required value={selected.waitMinutes} onChange={event => changeTarget(option.key, { waitMinutes: Number(event.target.value) })} /></label></div>}</details>}
        </div>
      })}</div>
    </fieldset>
    <div className="watchdog-settings-actions"><button type="submit" disabled={busy || !confirmed || !catalog.supported}>{busy ? '正在保存…' : '保存值班设置'}</button>{saved && <span role="status">已保存</span>}{settings.instanceId && <button type="button" disabled={busy} onClick={async () => { try { await onSave({ ...settings, instanceId: null, paused: true, targets: [] }, revision); setDirty(false); setConfirmed(false) } catch { /* Retain settings. */ } }}>撤销绑定</button>}</div>
  </form>
}

function RunDetails({ token, runId, onBack }: { token: string; runId: string; onBack: () => void }) {
  const [run, setRun] = useState<RunRecord | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    api.run(token, runId).then(record => { if (live) { setRun(record); setText(record.log.text) } }).catch(reason => { if (live) setError(message(reason)) })
    return () => { live = false }
  }, [token, runId])
  return <section className="watchdog-run"><button type="button" onClick={onBack}>返回值班记录</button>{error && <p role="alert">{error}</p>}{run && <><h3>{run.name}</h3><p>{run.state} · 退出码 {run.exitCode ?? '待确认'}</p><p>{run.cwd} · {run.runId}</p><pre>{text || '暂无运行输出'}</pre><button type="button" disabled={busy} onClick={async () => {
    setBusy(true)
    try { const next = await api.run(token, runId, run.log.nextCursor); setRun(next); setText(current => current + next.log.text) }
    catch (reason) { setError(message(reason)) }
    finally { setBusy(false) }
  }}>{run.log.hasMore ? '读取更多输出' : '刷新运行回执'}</button></>}</section>
}
