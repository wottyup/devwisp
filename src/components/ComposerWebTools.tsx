import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { devwispClient, type WebToolsCapabilities, type WebToolsSettings } from '../lib/devwispClient'
import { gateWebTools, WEB_TOOLS_DEFAULT, type WebToolsGate, type WebToolsPolicy } from '../lib/webToolsPolicy'
import { ui } from '../lib/uiLanguage'
import './ComposerWebTools.css'

export interface ComposerWebToolsProps {
  token: string
  engine: string
  harnessPreset?: string
  policy: WebToolsPolicy
  onChange: (policy: WebToolsPolicy) => void
  onAvailabilityChange?: (availability: WebToolsAvailability) => void
  /** Policy the server accepted for the current conversation's last turn. */
  acceptedWebTools?: WebToolsPolicy | 'unknown'
  acceptedWebToolsContext?: 'current' | 'interrupted' | 'last'
  disabled?: boolean
  continuationPending?: boolean
}

export interface WebToolsAvailability {
  engine: string
  token: string
  search: boolean
  fetch: boolean
}

interface CapabilitiesState {
  value: WebToolsCapabilities | null
  error: boolean
  loading: boolean
}

interface SettingsState {
  value: WebToolsSettings | null
  error: boolean
}

function initialCapabilities(): CapabilitiesState {
  return { value: null, error: false, loading: true }
}

export function ComposerWebTools({
  token,
  engine,
  harnessPreset,
  policy,
  onChange,
  onAvailabilityChange,
  acceptedWebTools,
  acceptedWebToolsContext = 'last',
  disabled = false,
  continuationPending = false,
}: ComposerWebToolsProps) {
  const [capabilities, setCapabilities] = useState<CapabilitiesState>(initialCapabilities)
  const [settings, setSettings] = useState<SettingsState>({ value: null, error: false })
  const requestGeneration = useRef(0)

  const load = useCallback(() => {
    const generation = ++requestGeneration.current
    setCapabilities(initialCapabilities())
    setSettings({ value: null, error: false })
    devwispClient.webToolsCapabilities(token).then(
      (value) => {
        if (generation !== requestGeneration.current) return
        setCapabilities({ value, error: false, loading: false })
      },
      () => {
        if (generation !== requestGeneration.current) return
        setCapabilities({ value: null, error: true, loading: false })
      },
    )
    devwispClient.webToolsSettings(token).then(
      (value) => {
        if (generation !== requestGeneration.current) return
        setSettings({ value, error: false })
      },
      () => {
        if (generation !== requestGeneration.current) return
        setSettings({ value: null, error: true })
      },
    )
  }, [token])

  useLayoutEffect(() => {
    load()
    return () => { requestGeneration.current += 1 }
  }, [load])

  const gate: WebToolsGate = gateWebTools({
    engine,
      harnessPreset,
    capabilities: capabilities.value,
    capabilitiesError: capabilities.error,
  })
  // DeepSeek uses its native web tools; shared controls stay scoped to
  // the other supported engines when a composer switches conversations.
  const unavailableContext = engine === 'codex' || engine === 'deepseek-harness'
  const displayedPolicy = unavailableContext ? WEB_TOOLS_DEFAULT : policy
  const searchReady = Boolean(gate.searchEnabled && settings.value && !settings.error && settings.value.provider !== 'none')
  useLayoutEffect(() => {
    onAvailabilityChange?.({ engine, token, search: !unavailableContext && searchReady, fetch: !unavailableContext && gate.fetchEnabled })
  }, [engine, token, unavailableContext, searchReady, gate.fetchEnabled, onAvailabilityChange])

  const toggle = (kind: 'search' | 'fetch') => {
    if (disabled || unavailableContext) return
    const enabled = gate[kind === 'search' ? 'searchEnabled' : 'fetchEnabled']
    const current = policy[kind]
    if (!enabled && !current) return
    onChange(kind === 'search' ? { ...policy, search: !current } : { ...policy, fetch: !current })
  }

  const searchDisabled = disabled || unavailableContext || (!gate.searchEnabled && !policy.search)
  const fetchDisabled = disabled || unavailableContext || (!gate.fetchEnabled && !policy.fetch)

  const searchUnconfigured = gate.searchEnabled && !settings.error && settings.value
    && settings.value.provider === 'none'
  const acceptedLabel = unavailableContext ? '' : acceptedWebTools === 'unknown' ? ui('策略未知，无法确认')
    : typeof acceptedWebTools?.search === 'boolean' && typeof acceptedWebTools?.fetch === 'boolean'
      ? (acceptedWebTools.search && acceptedWebTools.fetch ? ui('共享搜索+读取')
        : acceptedWebTools.search ? ui('共享搜索') : acceptedWebTools.fetch ? ui('网页读取') : ui('全关'))
      : ''
  const note = gate.reason === 'codex' ? ui('Codex 暂不支持共享搜索/读取')
      : gate.reason === 'harness-preset' ? ui('当前 Harness 预设不支持共享搜索/读取')
        : gate.reason === 'capabilities-failed' ? ui('读取共享工具能力失败')
          : gate.reason === 'no-capabilities' ? ui('正在读取共享工具能力…')
            : gate.reason === 'engine-unsupported' ? ui('当前引擎不支持共享搜索/读取')
              : settings.error && gate.searchEnabled ? ui('读取共享搜索配置失败')
              : ''

  // Report availability without modifying another conversation's selection.
  if (unavailableContext) return null

  return (
    <div className={`composer-web-tools${gate.reason === 'codex' || gate.reason === 'harness-preset' ? ' composer-web-tools--unavailable' : ''}`}>
      <div className="composer-web-tools__switches" role="group" aria-label={ui("共享搜索/读取")}>
        <button
          className={`composer-web-tools__switch${displayedPolicy.search ? ' composer-web-tools__switch--on' : ''}`}
          type="button"
          role="switch"
          aria-checked={displayedPolicy.search}
          disabled={searchDisabled}
          onClick={() => toggle('search')}
        >
          <span className="composer-web-tools__label">{ui("共享搜索")}</span>
          <span className="composer-web-tools__state" aria-hidden="true" />
        </button>
        <button
          className={`composer-web-tools__switch${displayedPolicy.fetch ? ' composer-web-tools__switch--on' : ''}`}
          type="button"
          role="switch"
          aria-checked={displayedPolicy.fetch}
          disabled={fetchDisabled}
          onClick={() => toggle('fetch')}
        >
          <span className="composer-web-tools__label">{ui("网页读取")}</span>
          <span className="composer-web-tools__state" aria-hidden="true" />
        </button>
      </div>
      {(note || searchUnconfigured || (continuationPending && !unavailableContext)) ? (
        <div className="composer-web-tools__note" role="status">
          {gate.reason === 'capabilities-failed' || (settings.error && gate.searchEnabled) ? (
            <button type="button" className="composer-web-tools__retry" onClick={() => load()}>{ui("重试")}</button>
          ) : null}
          {note && <span>{note}</span>}
          {searchUnconfigured && !note && <span>{ui("共享搜索尚未配置；网页读取不受影响。")}</span>}
          {continuationPending && !unavailableContext && <span>{ui("继续沿用被中断轮策略；插队使用消息自己的策略。")}</span>}
        </div>
      ) : null}
      {acceptedLabel ? (
        <div className="composer-web-tools__accepted" role="status">
          <span className="composer-web-tools__accepted-label">{ui(acceptedWebToolsContext === 'current' ? '当前轮实际策略' : acceptedWebToolsContext === 'interrupted' ? '中断轮实际策略' : '上一轮实际策略')}</span>
          <span className="composer-web-tools__accepted-value">{acceptedLabel}</span>
        </div>
      ) : null}
    </div>
  )
}
