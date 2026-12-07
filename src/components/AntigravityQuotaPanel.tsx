import { useEffect, useState } from 'react'
import { LoaderCircle, RefreshCw } from './common/Icons'
import { devwispClient, type AntigravityQuota } from '../lib/devwispClient'
import { getUiLanguage, ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import './AntigravityQuotaPanel.css'

function percent(value: number | null) {
  return value === null ? '—' : `${value.toLocaleString(getUiLanguage(), { maximumFractionDigits: 2 })}%`
}

function localTime(value: string | number) {
  return new Date(value).toLocaleString(getUiLanguage(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function groupName(name: string) {
  if (name === 'Gemini Models') return ui('Gemini 模型')
  if (name === 'Claude and GPT models') return ui('Claude / GPT 模型')
  return name
}

function bucketName(bucket: AntigravityQuota['groups'][number]['buckets'][number]) {
  if (bucket.id === 'gemini-5h' || bucket.id === '3p-5h') return ui('5 小时额度')
  if (bucket.id === 'gemini-weekly' || bucket.id === '3p-weekly') return ui('每周额度')
  return bucket.name
}

export function AntigravityQuotaPanel({ token }: { token: string }) {
  useUiLanguage()
  const [data, setData] = useState<AntigravityQuota | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    void devwispClient.antigravityQuota(token, revision > 0, controller.signal)
      .then((value) => { if (!controller.signal.aborted) setData(value) })
      .catch(() => { if (!controller.signal.aborted) {
        setError(ui('额度查询失败，请稍后重试；聊天功能不受本次查询影响。'))
        setData((value) => value ? { ...value, stale: true } : value)
      } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [token, revision])
  return <section className="antigravity-quota" id="antigravity-account-quota" aria-label={ui('账户额度')} aria-busy={loading}>
    <header className="antigravity-quota__header">
      <div><h3>{ui('账户额度')}{data?.plan && <span>{data.plan}</span>}</h3>
        <p>{ui('同组模型共享额度；百分比由官方账户服务返回。')}</p></div>
      <button type="button" className="theme-notification-toggle" onClick={() => setRevision((value) => value + 1)} disabled={loading}>
        {loading ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />}{ui(loading ? '查询中…' : '刷新额度')}
      </button>
    </header>
    {(error || data?.error) && <p className="antigravity-quota__error" role="alert">{uiMessage(error || data!.error!)}</p>}
    {loading && !data && <p role="status">{ui('正在读取官方额度…')}</p>}
    {data?.stale && <p className="antigravity-quota__stale" role="status">{ui('当前显示上次成功查询的额度，尚未刷新。')}</p>}
    {data?.groups.map((group) => <section key={group.id} className="antigravity-quota__group" aria-label={groupName(group.name)}>
      <h4>{groupName(group.name)}</h4>
      <div className="antigravity-quota__buckets">{group.buckets.map((bucket) => <div key={bucket.id} className="antigravity-quota__bucket">
        <div className="antigravity-quota__numbers"><span>{bucketName(bucket)}</span>
          <strong>{ui('剩余')} {percent(bucket.remainingPercent)}</strong></div>
        {bucket.remainingPercent !== null && <progress max={100} value={bucket.remainingPercent}
          aria-label={uiFormat('{0} · {1}剩余额度', groupName(group.name), bucketName(bucket))} />}
        <div className="antigravity-quota__detail"><span>{ui('已用')} {percent(bucket.usedPercent)}</span>
          <span>{bucket.resetAt ? <>{ui('重置：')}<time dateTime={bucket.resetAt} data-tooltip={new Date(bucket.resetAt).toLocaleString(getUiLanguage())}>{localTime(bucket.resetAt)}</time></> : ui('重置时间未提供')}</span></div>
      </div>)}</div>
    </section>)}
    <footer>{data?.updatedAt && <span>{ui('更新于')} <time dateTime={new Date(data.updatedAt).toISOString()}>{localTime(data.updatedAt)}</time></span>}
      <span>{ui('账户额度与聊天 Token 统计分别计算；未提供的数据以 — 显示。')}</span></footer>
  </section>
}
