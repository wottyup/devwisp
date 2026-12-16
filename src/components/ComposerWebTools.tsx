import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { devwispClient, webToolsSettingsChanged, type WebToolsCapabilities, type WebToolsSettings } from '../lib/devwispClient'
import { gateWebTools, type WebToolsGate, type WebToolsPolicy } from '../lib/webToolsPolicy'
import { ui } from '../lib/uiLanguage'
import { ComposerWebToolsSwitches } from './ComposerWebToolsSwitches'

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
    window.addEventListener(webToolsSettingsChanged, load)
    return () => {
      requestGeneration.current += 1
      window.removeEventListener(webToolsSettingsChanged, load)
    }
  }, [load])

  const gate: WebToolsGate = gateWebTools({
    engine,
    harnessPreset,
    capabilities: capabilities.value,
    capabilitiesError: capabilities.error,
  })
  const searchReady = gate.searchEnabled && settings.value?.configured === true
  useLayoutEffect(() => {
    onAvailabilityChange?.({ engine, token, search: searchReady, fetch: gate.fetchEnabled })
  }, [engine, token, searchReady, gate.fetchEnabled, onAvailabilityChange])

  const searchDisabled = disabled || (!searchReady && !policy.search)
  const fetchDisabled = disabled || (!gate.fetchEnabled && !policy.fetch)

  const searchUnconfigured = gate.searchEnabled && settings.value && !settings.value.configured
  const acceptedLabel = acceptedWebTools === 'unknown' ? ui('策略未知，无法确认')
    : typeof acceptedWebTools?.search === 'boolean' && typeof acceptedWebTools?.fetch === 'boolean'
      ? (acceptedWebTools.search && acceptedWebTools.fetch ? ui('共享搜索+读取')
        : acceptedWebTools.search ? ui('共享搜索') : acceptedWebTools.fetch ? ui('网页读取') : ui('全关'))
      : ''
  const note = gate.reason === 'harness-preset' ? ui('当前 Harness 预设不支持共享搜索/读取')
    : gate.reason === 'capabilities-failed' ? ui('读取共享工具能力失败')
    : gate.reason === 'no-capabilities' ? ui('正在读取共享工具能力…')
    : gate.reason === 'engine-unsupported' ? ui('当前引擎不支持共享搜索/读取')
    : settings.error && gate.searchEnabled ? ui('读取共享搜索配置失败')
    : ''

  return (
    <div className={`composer-web-tools${gate.reason === 'harness-preset' ? ' composer-web-tools--unavailable' : ''}`}>
      <ComposerWebToolsSwitches policy={policy} onChange={onChange}
        searchDisabled={searchDisabled} fetchDisabled={fetchDisabled} />
      {(note || searchUnconfigured || continuationPending) ? (
        <div className="composer-web-tools__note" role="status">
          {gate.reason === 'capabilities-failed' || (settings.error && gate.searchEnabled) ? (
            <button type="button" className="composer-web-tools__retry" onClick={() => load()}>{ui("重试")}</button>
          ) : null}
          {note && <span>{note}</span>}
          {searchUnconfigured && !note && <span>{ui("共享搜索尚未配置；网页读取不受影响。")}</span>}
          {continuationPending && <span>{ui("继续沿用被中断轮策略；插队使用消息自己的策略。")}</span>}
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
