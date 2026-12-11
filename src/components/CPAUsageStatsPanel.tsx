import { UsageTrendChart } from './UsageTrendChart'
import { getUiLanguage, ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Activity, ArrowDown, ArrowUp, BookOpen, ChartLine, ChartNoAxesColumnIncreasing, CircleX, DollarSign, Globe, ImagePlus, KeyRound, RotateCcw, Settings2, UsersRound } from './common/Icons'
import { TranslationSelect } from './TranslationSelect'
import { UsageError, UsageMetric, UsageNote, UsagePage, UsageRangeTabs, UsageSection, UsageState } from './UsageStatsPrimitives'
import {
  fetchCodexProxyUsageAnalytics,
  fetchCodexProxyClientKeys,
  fetchCPAUsageAnalytics,
  fetchNewAPIUsageAnalytics,
  type CPAUsageAccountStat,
  type CPAUsageAnalyticsSummary,
  type CPAUsageAnalyticsResponse,
  type CPAUsageRange,
  type CPAUsageSettings,
  type CPAUsageSource,
  type CPAUsageTimelinePoint,
  type CodexProxyClientKeyStat,
} from '../lib/cpaUsageStats'

const numberFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })
const moneyFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const percentFormatter = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const dateTimeFormatters = {
  'zh-CN': new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
  en: new Intl.DateTimeFormat('en', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
}

function count(value: number | undefined) {
  return numberFormatter.format(Number.isFinite(value) ? Math.max(0, value ?? 0) : 0)
}

function cachedTokenTotal(summary: CPAUsageAnalyticsSummary | undefined) {
  const cacheFields = [summary?.cached_tokens, summary?.cache_read_tokens, summary?.cache_creation_tokens]
  return cacheFields.reduce<number>(
    (total, value) => total + (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0),
    0,
  )
}

function accountLabel(account: CPAUsageAccountStat) {
  return account.auth_label_snapshot || account.account_snapshot || account.id || ui('未命名账号')
}

function timelineTokens(point: CPAUsageTimelinePoint) {
  return point.total_tokens ?? point.tokens ?? null
}

function clientKeyLastUsed(value: string | null) {
  if (!value) return '—'
  const time = Date.parse(value)
  return Number.isFinite(time) ? dateTimeFormatters[getUiLanguage()].format(new Date(time)) : '—'
}

function UsageTimeline({ points }: { points: CPAUsageTimelinePoint[] }) {
  useUiLanguage()
  return <UsageTrendChart points={points.map((point, index) => ({
    id: `${point.bucket_ms}-${index}`, time: point.bucket_ms,
    label: dateTimeFormatters[getUiLanguage()].format(new Date(point.bucket_ms)),
    shortLabel: point.label || dateTimeFormatters[getUiLanguage()].format(new Date(point.bucket_ms)),
    totalTokens: timelineTokens(point), inputTokens: point.input_tokens, outputTokens: point.output_tokens,
  }))} />
}

export function CPAUsageStatsPanel({
  settings,
  token,
  onSourceChange,
  onOpenSettings,
  onClose,
  navigation,
}: {
  settings: CPAUsageSettings
  token: string
  onSourceChange: (source: CPAUsageSource) => void
  onOpenSettings: () => void
  onClose: () => void
  navigation?: ReactNode
}) {
  useUiLanguage()
  const [range, setRange] = useState<CPAUsageRange>('today')
  const [selectedApiKeyHash, setSelectedApiKeyHash] = useState('')
  const [apiKeyHashes, setApiKeyHashes] = useState<string[]>([])
  const [filterLoading, setFilterLoading] = useState(false)
  const [filterError, setFilterError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [data, setData] = useState<CPAUsageAnalyticsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [clientKeys, setClientKeys] = useState<CodexProxyClientKeyStat[] | null>(null)
  const [clientKeysLoading, setClientKeysLoading] = useState(false)
  const [clientKeysError, setClientKeysError] = useState<string | null>(null)

  useEffect(() => {
    setSelectedApiKeyHash('')
    setApiKeyHashes([])
  }, [settings.source, settings.baseUrl, settings.managementKey, settings.codexProxyBaseUrl, settings.codexProxyApiKey, settings.newAPIBaseUrl, settings.newAPIAccessToken, settings.newAPIUserId])

  useEffect(() => {
    if (settings.source !== 'codex-proxy' || !settings.codexProxyBaseUrl.trim() || !settings.codexProxyApiKey.trim()) {
      setClientKeys(null)
      setClientKeysLoading(false)
      setClientKeysError(null)
      return
    }
    const controller = new AbortController()
    setClientKeys(null)
    setClientKeysLoading(true)
    setClientKeysError(null)
    fetchCodexProxyClientKeys(settings, token, controller.signal)
      .then(setClientKeys)
      .catch((reason) => {
        if (!controller.signal.aborted) setClientKeysError(reason instanceof Error ? reason.message : '读取 Client Key 用量失败。')
      })
      .finally(() => {
        if (!controller.signal.aborted) setClientKeysLoading(false)
      })
    return () => controller.abort()
  }, [settings.source, settings.codexProxyBaseUrl, settings.codexProxyApiKey, token, refreshKey])

  useEffect(() => {
    if (settings.source !== 'cpamp' || !settings.baseUrl.trim() || !settings.managementKey.trim()) {
      setApiKeyHashes([])
      setFilterLoading(false)
      setFilterError(null)
      return
    }
    const controller = new AbortController()
    setFilterLoading(true)
    setFilterError(null)
    fetchCPAUsageAnalytics(settings, range, controller.signal, { filterSelectorsOnly: true })
      .then((response) => {
        const hashes = response.filter_options?.api_key_hashes ?? []
        setApiKeyHashes([...new Set(hashes.filter((hash) => typeof hash === 'string' && hash.trim()).map((hash) => hash.trim()))])
      })
      .catch((reason) => {
        if (!controller.signal.aborted) {
          setFilterError(reason instanceof Error ? reason.message : '读取调用方密钥筛选项失败。')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setFilterLoading(false)
      })
    return () => controller.abort()
  }, [range, refreshKey, settings.source, settings.baseUrl, settings.managementKey])

  useEffect(() => {
    const configured = settings.source === 'cpamp'
      ? Boolean(settings.baseUrl.trim() && settings.managementKey.trim())
      : settings.source === 'codex-proxy'
        ? Boolean(settings.codexProxyBaseUrl.trim() && settings.codexProxyApiKey.trim())
        : Boolean(settings.newAPIBaseUrl.trim() && settings.newAPIAccessToken.trim())
    if (!configured) {
      setData(null)
      setLoading(false)
      setError(null)
      return
    }
    const controller = new AbortController()
    setData(null)
    setLoading(true)
    setError(null)
    const request = settings.source === 'codex-proxy'
      ? fetchCodexProxyUsageAnalytics(settings, token, range, controller.signal)
      : settings.source === 'new-api'
        ? fetchNewAPIUsageAnalytics(settings, token, range, controller.signal)
      : fetchCPAUsageAnalytics(settings, range, controller.signal, {
        apiKeyHashes: selectedApiKeyHash ? [selectedApiKeyHash] : undefined,
      })
    request
      .then(setData)
      .catch((reason) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : '读取用量统计失败。')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [range, refreshKey, selectedApiKeyHash, settings.source, settings.baseUrl, settings.managementKey, settings.codexProxyBaseUrl, settings.codexProxyApiKey, settings.newAPIBaseUrl, settings.newAPIAccessToken, settings.newAPIUserId, token])

  const models = useMemo(
    () => [...(data?.model_stats ?? [])].sort((a, b) => b.total_tokens - a.total_tokens),
    [data?.model_stats],
  )
  const accounts = useMemo(
    () => [...(data?.account_stats ?? [])].sort((a, b) => b.total_tokens - a.total_tokens),
    [data?.account_stats],
  )
  const sortedClientKeys = useMemo(() => [...(clientKeys ?? [])].sort((a, b) => b.used_tokens - a.used_tokens), [clientKeys])
  const clientKeyTotals = useMemo(() => (clientKeys ?? []).reduce(
    (total, key) => ({ requests: total.requests + key.request_count, tokens: total.tokens + key.used_tokens, cost: total.cost + key.used_cost_usd }),
    { requests: 0, tokens: 0, cost: 0 },
  ), [clientKeys])
  const summary = data?.summary
  const isCodexProxy = settings.source === 'codex-proxy'
  const isNewAPI = settings.source === 'new-api'
  const hasNewAPICacheBreakdown = typeof summary?.cache_read_tokens === 'number' && typeof summary?.cache_creation_tokens === 'number'
  const isCPAMP = settings.source === 'cpamp'
  const sourceName = isCodexProxy ? 'Codex Proxy' : isNewAPI ? 'New API' : 'CPA-Manager-Plus'
  const configured = isCodexProxy
    ? Boolean(settings.codexProxyBaseUrl.trim() && settings.codexProxyApiKey.trim())
    : isNewAPI
      ? Boolean(settings.newAPIBaseUrl.trim() && settings.newAPIAccessToken.trim())
      : Boolean(settings.baseUrl.trim() && settings.managementKey.trim())
  const hasStats = Boolean(summary?.total_calls || summary?.total_tokens || summary?.total_cost || models.length || accounts.length)
  const visibleApiKeyHashes = selectedApiKeyHash && !apiKeyHashes.includes(selectedApiKeyHash)
    ? [selectedApiKeyHash, ...apiKeyHashes]
    : apiKeyHashes

  return <UsagePage description={uiFormat('数据来自 {0}。', sourceName)} navigation={navigation}
    loading={loading || clientKeysLoading} refreshDisabled={!configured}
    onRefresh={() => setRefreshKey((value) => value + 1)} onClose={onClose}>
    <div className="usage-stats__sources" role="group" aria-label={ui('Token 用量数据源')}>
      <span><Globe size={14} />{ui('数据源')}</span>
      <button type="button" aria-pressed={isCPAMP} onClick={() => onSourceChange('cpamp')}>CPA-Manager-Plus</button>
      <button type="button" aria-pressed={isCodexProxy} onClick={() => onSourceChange('codex-proxy')}>Codex Proxy</button>
      <button type="button" aria-pressed={isNewAPI} onClick={() => onSourceChange('new-api')}>New API</button>
    </div>
    {!configured ? <section className="usage-stats__connect">
      <UsageState title={uiFormat('先连接 {0}', isCPAMP ? 'Manager Server' : sourceName)}>
        {ui('在设置中填写服务地址和')}{isCodexProxy ? ui('控制面板登录密码') : isNewAPI ? ui('面板访问令牌（旧版还需用户 ID）') : ui('Manager 密钥')}{ui('后，这里会显示记录到的 Token 用量。')}
      </UsageState>
      <button className="usage-stats__button" type="button" onClick={onOpenSettings}><Settings2 size={15} />{ui('前往设置')}</button>
    </section> : <>
      <section className="usage-stats__toolbar" aria-label={ui('筛选')}>
        <div className="usage-stats__filters">
          <UsageRangeTabs value={range} ranges={[
            ['today', '今天'], ['yesterday', '昨天'], ['7d', '近 7 天'], ['30d', '近 30 天'],
          ]} onChange={setRange} />
          {isCPAMP ? <TranslationSelect label={ui('调用方密钥')} value={selectedApiKeyHash} className="usage-stats__select" menuWidth={260}
            options={[{ value: '', label: ui('全部调用方密钥') }, ...visibleApiKeyHashes.map((hash) => ({ value: hash, label: `${ui('密钥 ·')} ${hash.slice(0, 8)}` }))]}
            onChange={setSelectedApiKeyHash} /> : null}
          {isCPAMP && filterLoading && !apiKeyHashes.length ? <span className="usage-stats__filter-status">{ui('正在读取密钥…')}</span> : null}
          {isCPAMP && filterError ? <span className="usage-stats__filter-status usage-stats__filter-status--error" data-tooltip={uiMessage(filterError)}>{ui('密钥筛选项加载失败')}</span> : null}
        </div>
        {data?.generated_at_ms ? <span className="usage-stats__updated">{ui('更新于')} {dateTimeFormatters[getUiLanguage()].format(new Date(data.generated_at_ms))}</span> : null}
      </section>
      {error ? <UsageError message={error} onRetry={() => setRefreshKey((value) => value + 1)} /> : null}
      {loading && !data ? <UsageState loading>{ui('正在读取统计…')}</UsageState> : null}
      {!error && !loading && !hasStats ? <UsageState title={ui('暂无用量记录')}>
        {isCodexProxy ? ui('这个时间段还没有历史用量。Codex Proxy 只能统计启用快照记录后的请求。') : isNewAPI ? ui('这个时间段还没有用量。New API 按小时汇总，当前小时可能延后写入。') : ui('这个时间段还没有统计数据。确认 CPAMP Full Mode 已开启 usage collector，并且已有请求经过 CLIProxyAPI。')}
      </UsageState> : null}
      {summary && hasStats ? <>
        <section className="usage-stats__overview" aria-label={ui('Token 用量概览')}>
          <div className={`usage-stats__metrics${isNewAPI ? '' : ' usage-stats__metrics--platform'}`}>
            <UsageMetric icon={Activity} tone="total" label={isCodexProxy ? ui('总 Token（含图片）') : ui('总 Token')}
              value={count(summary.total_tokens)} hint={uiFormat('{0} 次请求', count(summary.total_calls))} />
            <UsageMetric icon={DollarSign} tone="cost" label={isCodexProxy ? ui('估算金额') : ui('金额')}
              value={moneyFormatter.format(Number.isFinite(summary.total_cost) ? summary.total_cost : 0)}
              hint={isCodexProxy ? ui('Codex Proxy 估算值') : isNewAPI ? ui('按 New API 额度换算') : ui('已配置单价模型')} />
            {isNewAPI ? <UsageMetric icon={Activity} label={ui('请求数')} value={count(summary.total_calls)} hint={ui('New API 记录的调用次数')} /> : <>
              <UsageMetric icon={ArrowDown} tone="input" label={isCodexProxy ? ui('文本输入') : ui('输入')} value={count(summary.input_tokens)} hint={ui('输入 Token')} />
              <UsageMetric icon={ArrowUp} tone="output" label={isCodexProxy ? ui('文本输出') : ui('输出')} value={count(summary.output_tokens)} hint={ui('输出 Token')} />
            </>}
          </div>
          <div className="usage-stats__details">
            <UsageMetric compact icon={RotateCcw} label={ui('缓存')} value={isNewAPI && !hasNewAPICacheBreakdown ? '—' : count(cachedTokenTotal(summary))}
              hint={typeof summary.cache_hit_rate === 'number' && Number.isFinite(summary.cache_hit_rate)
                ? uiFormat('命中率 {0}', percentFormatter.format(Math.max(0, Math.min(1, summary.cache_hit_rate))))
                : isNewAPI ? hasNewAPICacheBreakdown ? ui('读取 + 创建 Token，已包含在总量') : ui('上游未提供完整缓存明细') : ui('缓存 Token')} />
            {isCodexProxy ? <>
              <UsageMetric compact icon={ImagePlus} label={ui('图片 Token')} value={count((data?.proxy_image_stats?.input_tokens ?? 0) + (data?.proxy_image_stats?.output_tokens ?? 0))}
                hint={uiFormat('图片请求：成功 {0} · 失败 {1}', count(data?.proxy_image_stats?.success_requests), count(data?.proxy_image_stats?.failed_requests))} />
              <UsageMetric compact icon={UsersRound} label={ui('活跃账号')} value={`${count(data?.proxy_account_summary?.active_accounts)} / ${count(data?.proxy_account_summary?.total_accounts)}`}
                hint={ui('当前状态，不受时间筛选影响')} />
            </> : !isNewAPI ? <>
              <UsageMetric compact icon={BookOpen} label={ui('推理')} value={count(summary.reasoning_tokens)} hint={ui('思考 Token')} />
              <UsageMetric compact icon={CircleX} label={ui('失败请求')} value={count(summary.failure_calls)} hint={uiFormat('{0} 次成功', count(summary.success_calls))} />
            </> : null}
          </div>
        </section>
        <UsageSection icon={ChartLine} title={ui('Token 趋势')} description={ui('按小时或天汇总，时间范围使用当前设备时区。')}
          meta={<span className="usage-stats__legend">{ui('总 Token')}</span>}>
          <div className="usage-stats__chart"><UsageTimeline points={data?.timeline ?? []} /></div>
        </UsageSection>
        {!isCodexProxy ? <div className={`usage-stats__breakdowns${isNewAPI ? ' usage-stats__breakdowns--single' : ''}`}>
          <UsageSection icon={ChartNoAxesColumnIncreasing} title={ui('按模型')} meta={uiFormat('{0} 个模型', count(models.length))}>
            {models.length ? <div className="usage-stats__table-wrap" role="region" aria-label={ui('按模型')} tabIndex={0}>
              <table className="usage-stats__table"><thead><tr><th>{ui('模型')}</th><th>{ui('请求')}</th><th>{ui('金额')}</th><th>Token</th></tr></thead>
                <tbody>{models.map((model) => <tr key={model.model}>
                  <td data-tooltip={model.model}>{model.model || ui('未知模型')}
                    <span className="usage-stats__share" aria-hidden="true"><i style={{ width: `${Math.max(0, model.total_tokens) / Math.max(1, models[0]?.total_tokens ?? 0) * 100}%` }} /></span>
                  </td><td>{count(model.calls)}</td><td>{typeof model.cost === 'number' && Number.isFinite(model.cost) ? moneyFormatter.format(model.cost) : '—'}</td><td className="usage-stats__total">{count(model.total_tokens)}</td>
                </tr>)}</tbody>
              </table></div> : <UsageState>{ui('暂无模型数据。')}</UsageState>}
          </UsageSection>
          {!isNewAPI ? <UsageSection icon={UsersRound} title={ui('按账号')} meta={uiFormat('{0} 个接入账号', count(accounts.length))}>
            {accounts.length ? <div className="usage-stats__table-wrap" role="region" aria-label={ui('按账号')} tabIndex={0}>
              <table className="usage-stats__table"><thead><tr><th>{ui('账号')}</th><th>{ui('请求')}</th><th>Token</th></tr></thead><tbody>{accounts.map((account) => <tr key={account.id}>
                <td data-tooltip={accountLabel(account)}><span>{accountLabel(account)}</span>{account.auth_provider_snapshot ? <small>{account.auth_provider_snapshot}</small> : null}</td>
                <td>{count(account.calls)}</td><td className="usage-stats__total">{count(account.total_tokens)}</td>
              </tr>)}</tbody></table></div> : <UsageState>{ui('暂无账号数据。')}</UsageState>}
          </UsageSection> : null}
        </div> : null}
      </> : null}
      {isCodexProxy ? <UsageSection icon={KeyRound} title={ui('各 Client Key 用量')}
        description={ui('当前 Key 自创建或上次重置以来的累计，不随上方时间范围变化；不包含主 Key 和已删除的 Key。')}>
        {clientKeysLoading ? <UsageState loading>{ui('正在读取各 Key 用量…')}</UsageState> : null}
        {clientKeysError ? <UsageError message={clientKeysError} onRetry={() => setRefreshKey((value) => value + 1)} /> : null}
        {clientKeys && !clientKeysError ? <>
          <p className="usage-stats__key-summary">{uiFormat('当前 {0} 个 Key 合计：{1} Token · {2} 次请求 · 估算 {3}', count(clientKeys.length), count(clientKeyTotals.tokens), count(clientKeyTotals.requests), moneyFormatter.format(clientKeyTotals.cost))}</p>
          {clientKeys.length ? <div className="usage-stats__table-wrap" role="region" aria-label={ui('各 Client Key 累计用量')} tabIndex={0}>
            <table className="usage-stats__table"><thead><tr><th>{ui('Key 名称')}</th><th>{ui('累计请求')}</th><th>{ui('累计 Token')}</th><th>{ui('估算金额')}</th><th>{ui('最近使用')}</th></tr></thead><tbody>{sortedClientKeys.map((key) => <tr key={key.id}>
              <td><strong>{key.name || ui('未命名')}</strong><small>{key.id}</small></td><td>{count(key.request_count)}</td><td className="usage-stats__total">{count(key.used_tokens)}</td><td>{moneyFormatter.format(key.used_cost_usd)}</td><td>{clientKeyLastUsed(key.last_used_at)}</td>
            </tr>)}</tbody></table></div> : <UsageState>{ui('当前没有 Client Key。')}</UsageState>}
        </> : null}
      </UsageSection> : null}
      <UsageNote>{isCodexProxy
        ? ui('时间段汇总来自 Codex Proxy 的历史快照；各 Client Key 显示上游累计值。上游未提供按 Key 的时间段明细，已删除或重置前的 Key 用量无法在列表中恢复。')
        : isNewAPI
          ? ui('总 Token、请求数和模型明细来自 New API 的小时汇总；缓存明细在接口提供时显示，金额按额度单位换算成美元。当前小时可能延后写入；该接口不提供输入、输出及失败请求明细。')
          : ui('Token 数量直接显示 CPAMP 收到的用量统计，不在 Dev Wisp 中推算；金额按 Manager 中已配置的模型单价统计。若上游没有回报 Token 字段，或统计服务启用前的请求，不会出现在结果里。')}</UsageNote>
    </>}
  </UsagePage>
}
