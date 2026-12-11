import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Activity, AlertTriangle, CalendarClock, ChartNoAxesColumnIncreasing, Info, RefreshCw, X } from './common/Icons'
import { ui, uiMessage } from '../lib/uiLanguage'
import './UsageStats.css'

export function UsagePage({ description, navigation, loading, refreshDisabled, onRefresh, onClose, children }: {
  description: ReactNode
  navigation?: ReactNode
  loading: boolean
  refreshDisabled?: boolean
  onRefresh: () => void
  onClose: () => void
  children: ReactNode
}) {
  return <main className="theme-settings-panel usage-stats" aria-label={ui('Token 用量统计')}>
    <header className="theme-settings-panel__header usage-stats__header">
      <div className="usage-stats__identity">
        <ChartNoAxesColumnIncreasing size={22} className="usage-stats__page-icon" />
        <div><h1>{ui('Token 用量统计')}</h1><p>{description}</p></div>
      </div>
      <div className="usage-stats__actions">
        <button className="usage-stats__button" type="button" aria-label={ui('刷新统计')}
          disabled={refreshDisabled || loading} onClick={onRefresh}>
          <RefreshCw size={15} className={loading ? 'spin' : undefined} /><span>{ui('刷新')}</span>
        </button>
        <button className="usage-stats__button usage-stats__button--icon" type="button"
          aria-label={ui('返回对话')} data-tooltip={ui('返回对话')} onClick={onClose}><X size={18} /></button>
      </div>
    </header>
    <div className="theme-settings-panel__content usage-stats__content">
      {navigation}
      {children}
    </div>
  </main>
}

export function UsageRangeTabs<T extends string>({ value, ranges, onChange }: {
  value: T
  ranges: ReadonlyArray<readonly [T, string]>
  onChange: (value: T) => void
}) {
  return <div className="usage-stats__range" role="group" aria-label={ui('时间范围')}>
    <CalendarClock size={15} />
    <div>{ranges.map(([range, label]) => <button key={range} type="button" aria-pressed={value === range}
      onClick={() => onChange(range)}>{ui(label)}</button>)}</div>
  </div>
}

export function UsageMetric({ icon: Icon, label, value, hint, tone = 'neutral', compact = false }: {
  icon: LucideIcon
  label: string
  value: ReactNode
  hint: ReactNode
  tone?: 'neutral' | 'total' | 'input' | 'output' | 'cost'
  compact?: boolean
}) {
  return <article className={`usage-metric usage-metric--${tone}${compact ? ' usage-metric--compact' : ''}`} aria-label={label}>
    <span className="usage-metric__label"><Icon size={15} />{label}</span>
    <strong className="usage-metric__value">{value}</strong>
    <small className="usage-metric__hint">{hint}</small>
  </article>
}

export function UsageSection({ icon: Icon, title, description, meta, children, className = '' }: {
  icon: LucideIcon
  title: string
  description?: ReactNode
  meta?: ReactNode
  children: ReactNode
  className?: string
}) {
  return <section className={`usage-section ${className}`}>
    <div className="usage-section__heading">
      <div><h2><Icon size={16} />{title}</h2>{description ? <p>{description}</p> : null}</div>
      {meta != null ? <span className="usage-section__meta">{meta}</span> : null}
    </div>
    {children}
  </section>
}

export function UsageError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="usage-stats__error" role="alert">
    <AlertTriangle size={18} /><div><strong>{ui('读取失败')}</strong><span>{uiMessage(message)}</span></div>
    <button type="button" className="usage-stats__button" onClick={onRetry}><RefreshCw size={14} />{ui('重试')}</button>
  </div>
}

export function UsageState({ loading = false, title, children }: { loading?: boolean; title?: string; children: ReactNode }) {
  return <div className={`usage-stats__state${loading ? ' usage-stats__state--loading' : ''}`} role={loading ? 'status' : undefined}>
    {loading ? <RefreshCw size={22} className="spin" /> : <Activity size={24} />}
    <div>{title ? <h2>{title}</h2> : null}<p>{children}</p></div>
  </div>
}

export function UsageNote({ children }: { children: ReactNode }) {
  return <div className="usage-stats__note"><Info size={15} /><p>{children}</p></div>
}
