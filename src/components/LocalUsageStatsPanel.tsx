import { useEffect, useState, type ReactNode } from 'react'
import { Activity, ArrowDown, ArrowUp, BookOpen, ChartLine, ChartNoAxesColumnIncreasing, ChevronLeft, ChevronRight, ExternalLink, List, MessageSquare, RotateCcw, Save, Terminal } from './common/Icons'
import type { LucideIcon } from 'lucide-react'
import { devwispClient } from '../lib/devwispClient'
import { UsageTrendChart } from './UsageTrendChart'
import { TranslationSelect } from './TranslationSelect'
import { getUiLanguage, ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { LOCAL_USAGE_PAGE_SIZE, subscribeLocalUsage, usageEngineLabels, type LocalUsageRange, type LocalUsageResponse, type UsageCounters, type UsageEngine } from '../lib/localUsage'
import { UsageError, UsageMetric, UsageNote, UsagePage, UsageRangeTabs, UsageSection, UsageState } from './UsageStatsPrimitives'

function count(value: number | null | undefined) {
  return value == null ? '—' : value.toLocaleString(getUiLanguage())
}

function date(value: number) {
  return new Date(value).toLocaleString(getUiLanguage(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

const ranges: Array<[LocalUsageRange, string]> = [['today', '今天'], ['yesterday', '昨天'], ['7d', '近 7 天'], ['30d', '近 30 天'], ['all', '全部']]

function Breakdown({ title, icon, rows }: { title: string; icon: LucideIcon; rows: Array<UsageCounters & { label: string; turns: number }> }) {
  const sorted = [...rows].sort((a, b) => (b.totalTokens ?? -1) - (a.totalTokens ?? -1))
  const maximum = Math.max(1, ...rows.map((row) => row.totalTokens ?? 0))
  return <UsageSection icon={icon} title={ui(title)} meta={uiFormat(title === '按引擎统计' ? '{0} 个引擎' : '{0} 个模型', count(rows.length))}>
    <div className="usage-stats__table-wrap" role="region" aria-label={ui(title)} tabIndex={0}><table className="usage-stats__table">
      <thead><tr><th>{ui('名称')}</th><th>{ui('总 Token')}</th><th>{ui('输入')}</th><th>{ui('输出')}</th><th>{ui('轮次')}</th></tr></thead>
      <tbody>{sorted.map((row) => <tr key={row.label}><td data-tooltip={row.label}>
        {row.label === 'unknown' ? ui('未提供模型') : row.label}
        {row.totalTokens != null ? <span className="usage-stats__share" aria-hidden="true"><i style={{ width: `${row.totalTokens / maximum * 100}%` }} /></span> : null}
      </td><td className="usage-stats__total">{count(row.totalTokens)}</td><td>{count(row.inputTokens)}</td><td>{count(row.outputTokens)}</td><td>{count(row.turns)}</td></tr>)}</tbody>
    </table></div>
  </UsageSection>
}

export function LocalUsageStatsPanel({ token, onClose, navigation }: { token: string; onClose: () => void; navigation: ReactNode }) {
  useUiLanguage()
  const [range, setRange] = useState<LocalUsageRange>('today')
  const [engine, setEngine] = useState<UsageEngine | ''>('')
  const [model, setModel] = useState('')
  const [offset, setOffset] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const [data, setData] = useState<LocalUsageResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)

  useEffect(() => {
    let active = true
    let controller: AbortController | undefined
    setData(null)
    setUpdatedAt(null)
    const load = async () => {
      controller?.abort()
      const pending = new AbortController()
      controller = pending
      setLoading(true)
      setError(null)
      try {
        const response = await devwispClient.localUsage(token, { range, engine, model, offset }, pending.signal)
        if (!active || pending.signal.aborted) return
        setData(response)
        setUpdatedAt(Date.now())
      } catch (reason) {
        if (active && !pending.signal.aborted) setError(reason instanceof Error ? reason.message : '读取本项目用量失败。')
      } finally {
        if (active && !pending.signal.aborted) setLoading(false)
      }
    }
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 30_000)
    let updateTimer: number | undefined
    const unsubscribe = subscribeLocalUsage(token, (update) => {
      if (document.visibilityState !== 'visible' || update && engine && update.engine !== engine) return
      if (updateTimer !== undefined) return
      updateTimer = window.setTimeout(() => { updateTimer = undefined; void load() }, 100)
    })
    const visible = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', visible)
    return () => { active = false; unsubscribe(); window.clearTimeout(updateTimer); controller?.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
  }, [token, range, engine, model, offset, refresh])

  const totals = data?.totals
  const days = data?.daily ?? []
  const selectedRows = data?.turns ?? []
  const statusLabel = (row: LocalUsageResponse['turns'][number]) => row.status === 'inProgress' ? ui('进行中')
    : row.status === 'failed' ? ui('失败') : row.status === 'stopped' || row.status === 'interrupted' ? ui('已停止') : ui('已完成')
  const coverageLabel = (row: LocalUsageResponse['turns'][number]) => row.totalTokens == null
    ? row.inputTokens != null || row.outputTokens != null ? ui('部分用量') : row.status === 'inProgress' ? ui('等待回传') : ui('未提供用量')
    : row.partial > 0 ? ui('部分用量') : ui('已记录')
  const metrics = [
    { label: '已记录 Token', value: totals?.totalTokens, hint: uiFormat('{0} 轮已回传用量', count(totals?.reportedTurns)), icon: Activity, tone: 'total' },
    { label: '输入', value: totals?.inputTokens, hint: ui('包含缓存读取和写入'), icon: ArrowDown, tone: 'input' },
    { label: '输出', value: totals?.outputTokens, hint: ui('包含已回传的思考 Token'), icon: ArrowUp, tone: 'output' },
  ] as const
  const details = [
    { label: '缓存读取', value: totals?.cacheReadTokens, hint: '输入中的其中项，不重复累加', icon: RotateCcw },
    { label: '缓存写入', value: totals?.cacheWriteTokens, hint: '输入中的其中项，不重复累加', icon: Save },
    { label: '思考 Token', value: totals?.reasoningTokens, hint: '输出中的其中项，不重复累加', icon: BookOpen },
  ]
  return <UsagePage description={ui('统计通过 Dev Wisp 聊天产生的用量。')} navigation={navigation}
    loading={loading} onRefresh={() => setRefresh((value) => value + 1)} onClose={onClose}>
    <section className="usage-stats__toolbar" aria-label={ui('筛选')}>
      <div className="usage-stats__filters">
        <UsageRangeTabs value={range} ranges={ranges} onChange={(value) => { setRange(value); setOffset(0) }} />
        <TranslationSelect label={ui('引擎')} value={engine} className="usage-stats__select" menuWidth={208}
          options={[{ value: '', label: ui('全部') }, ...Object.entries(usageEngineLabels).map(([value, label]) => ({ value, label }))]}
          onChange={(value) => { setEngine(value as UsageEngine | ''); setOffset(0) }} />
        <TranslationSelect label={ui('模型')} value={model} className="usage-stats__select" menuWidth={260}
          options={[{ value: '', label: ui('全部') }, ...[...new Set([...(data?.modelOptions ?? []), ...(model ? [model] : [])])].map((value) => ({ value, label: value === 'unknown' ? ui('未提供模型') : value }))]}
          onChange={(value) => { setModel(value); setOffset(0) }} />
      </div>
      {updatedAt ? <span className="usage-stats__updated">{ui('更新于')} {date(updatedAt)}</span> : null}
    </section>
    {error ? <UsageError message={error} onRetry={() => setRefresh((value) => value + 1)} /> : null}
    {loading && !data ? <UsageState loading>{ui('正在读取统计…')}</UsageState> : null}
    {data && totals ? <>
      <div className="usage-stats__coverage" role="status">
        <span><MessageSquare size={13} />{ui('轮次')} <b>{count(totals.turns)}</b></span>
        <span>{ui('未提供用量')} <b>{count(totals.missingTurns ?? 0)}</b></span>
        <span>{ui('部分用量')} <b>{count(totals.partialTurns ?? 0)}</b></span>
        <span>{ui('进行中')} <b>{count(totals.activeTurns ?? 0)}</b></span>
      </div>
      {totals.turns === 0 ? <UsageState title={ui('暂无用量记录')}>{ui('这个时间范围还没有聊天记录。通过本项目发送消息后，用量会自动记录，无需配置统计平台。')}</UsageState> : <>
        <section className="usage-stats__overview" aria-label={ui('Token 用量概览')}>
          <div className="usage-stats__metrics">{metrics.map((metric) => <UsageMetric key={metric.label}
            icon={metric.icon} label={ui(metric.label)} value={count(metric.value)} hint={metric.hint} tone={metric.tone} />)}</div>
          <div className="usage-stats__details">{details.map((metric) => <UsageMetric compact key={metric.label}
            icon={metric.icon} label={ui(metric.label)} value={count(metric.value)} hint={ui(metric.hint)} />)}</div>
        </section>
        <UsageSection icon={ChartLine} title={ui('Token 趋势')} description={ui('按轮次开始日期汇总，使用当前设备时区。')}
          meta={<span className="usage-stats__legend">{ui('已记录 Token')}</span>}>
          <div className="usage-stats__chart"><UsageTrendChart points={days.map((day) => ({
            id: day.day, time: Date.parse(day.day), label: day.day, shortLabel: day.day.slice(5),
            totalTokens: day.totalTokens, inputTokens: day.inputTokens, outputTokens: day.outputTokens,
          }))} /></div>
        </UsageSection>
        <div className="usage-stats__breakdowns">
          <Breakdown title="按引擎统计" icon={Terminal} rows={data.engines.map((row) => ({ ...row, label: usageEngineLabels[row.engine] }))} />
          <Breakdown title="按模型统计" icon={ChartNoAxesColumnIncreasing} rows={data.models.map((row) => ({ ...row, label: row.model }))} />
        </div>
        <UsageSection icon={List} title={ui('轮次明细')} description={ui('失败或停止的轮次，已回传的消耗仍会保留。')}>
          <div className="usage-stats__table-wrap" role="region" aria-label={ui('轮次明细')} tabIndex={0}>
            <table className="usage-stats__table"><thead><tr>
              {['对话 / 模型', '开始时间', '状态', '用量记录', '总 Token', '输入', '输出', '缓存读取', '缓存写入', '思考 Token'].map((label) => <th key={label}>{ui(label)}</th>)}
            </tr></thead><tbody>{selectedRows.map((row) => <tr key={`${row.engine}:${row.threadId}:${row.turnId}`}>
              <td><button className="usage-stats__thread" type="button" data-tooltip={row.threadId} onClick={() => window.DevWispOpenThread?.(row.threadId)}>
                <span>{usageEngineLabels[row.engine]} · {row.threadId.replace(/^(claude|deepseek):/, '').slice(0, 8)}</span><ExternalLink size={12} />
              </button><small data-tooltip={row.models ?? row.model}>{!row.models || row.models === 'unknown' ? row.model === 'unknown' || row.model === 'default' ? ui('未提供模型') : row.model : row.models}</small></td>
              <td>{date(row.startedAt)}</td>
              <td><span className={`usage-stats__badge usage-stats__badge--${row.status === 'inProgress' ? 'active' : row.status === 'failed' ? 'danger' : row.status === 'stopped' || row.status === 'interrupted' ? 'neutral' : 'success'}`}>{statusLabel(row)}</span></td>
              <td><span className={`usage-stats__badge${row.partial > 0 || row.totalTokens == null && (row.inputTokens != null || row.outputTokens != null) ? ' usage-stats__badge--warning' : ''}`}>{coverageLabel(row)}</span></td>
              <td className="usage-stats__total">{count(row.totalTokens)}</td><td>{count(row.inputTokens)}</td><td>{count(row.outputTokens)}</td><td>{count(row.cacheReadTokens)}</td><td>{count(row.cacheWriteTokens)}</td><td>{count(row.reasoningTokens)}</td>
            </tr>)}</tbody></table>
          </div>
          <div className="usage-stats__pagination"><span>{uiFormat('第 {0}–{1} 轮，共 {2} 轮', count(Math.min(offset + 1, totals.turns)), count(Math.min(offset + selectedRows.length, totals.turns)), count(totals.turns))}</span>
            <button type="button" className="usage-stats__button usage-stats__button--icon" aria-label={ui('上一页')} disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - LOCAL_USAGE_PAGE_SIZE))}><ChevronLeft size={16} /></button>
            <button type="button" className="usage-stats__button usage-stats__button--icon" aria-label={ui('下一页')} disabled={offset + selectedRows.length >= totals.turns || loading} onClick={() => setOffset(offset + LOCAL_USAGE_PAGE_SIZE)}><ChevronRight size={16} /></button>
          </div>
        </UsageSection>
      </>}
      <UsageNote>{uiFormat('从 {0} 起记录本项目发起的聊天。', new Date(data.enabledAt).toLocaleString(getUiLanguage()))} {ui('仅统计引擎实际回传的用量；未提供的字段显示为 —。历史 CLI 聊天不会导入，平台账单不会重复相加。')}</UsageNote>
    </> : null}
  </UsagePage>
}
