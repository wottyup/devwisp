import { useState } from 'react'
import { ui, useUiLanguage } from '../lib/uiLanguage'
import type { CPAUsageSettings, CPAUsageSource } from '../lib/cpaUsageStats'
import { CPAUsageStatsPanel } from './CPAUsageStatsPanel'
import { LocalUsageStatsPanel } from './LocalUsageStatsPanel'
import { Globe, MessageSquare } from './common/Icons'

export function UsageStatsPanel(props: {
  settings: CPAUsageSettings
  token: string
  onSourceChange: (source: CPAUsageSource) => void
  onOpenSettings: () => void
  onClose: () => void
}) {
  useUiLanguage()
  const [scope, setScope] = useState<'local' | 'platform'>('local')
  const navigation = <nav className="usage-stats__nav" aria-label={ui('用量统计范围')}>
    {(['local', 'platform'] as const).map((value) => <button key={value} type="button"
      aria-pressed={scope === value}
      onClick={() => setScope(value)}>{value === 'local' ? <MessageSquare size={16} /> : <Globe size={16} />}{ui(value === 'local' ? '本项目用量' : '平台用量')}</button>)}
  </nav>
  return scope === 'local'
    ? <LocalUsageStatsPanel token={props.token} onClose={props.onClose} navigation={navigation} />
    : <CPAUsageStatsPanel {...props} navigation={navigation} />
}
