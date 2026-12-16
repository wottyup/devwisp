import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, LoaderCircle, Save, Search, X } from './common/Icons'
import { devwispClient, webToolsSettingsChanged, type WebToolsCapabilities, type WebToolsProvider, type WebToolsSettings, type WebToolsSettingsUpdate } from '../lib/devwispClient'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { TranslationSelect } from './TranslationSelect'
import './WebToolsSettingsCard.css'

const providerOptions: Array<{ value: WebToolsProvider; label: string }> = [
  { value: 'none', label: '不启用搜索' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'searxng', label: 'SearXNG' },
  { value: 'tavily', label: 'Tavily' },
]

const engineNames: Record<string, string> = {
  codex: 'Codex',
  'claude-code': 'Claude Code',
  'deepseek-harness': 'DeepSeek Harness',
  antigravity: 'Antigravity',
}

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : '读取共享网页工具配置失败。'
}

export function WebToolsSettingsCard({ token }: { token: string }) {
  useUiLanguage()
  const [settings, setSettings] = useState<WebToolsSettings | null>(null)
  const [caps, setCaps] = useState<WebToolsCapabilities | null>(null)
  const [loading, setLoading] = useState(true)
  const [provider, setProvider] = useState<WebToolsProvider>('none')
  const [endpoint, setEndpoint] = useState('')
  const [allowPrivateNetwork, setAllowPrivateNetwork] = useState(false)
  const [keyInput, setKeyInput] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [capsError, setCapsError] = useState(false)
  // Generation counter isolates stale responses across token changes or remounts:
  // every effect run bumps it, and each async path only commits when its captured
  // generation is still the current one (so an old save/test/capability retry can
  // never write into the new-token view).
  const genRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    const gen = ++genRef.current
    // A token change starts a fresh instance view: reset any in-flight save/test
    // and draft key state so a stale finally (skipped by the generation guard)
    // never leaves the save button disabled or an old key in the input. Old
    // settings/capabilities are also isolated: until the new token's config and
    // capabilities load successfully, the previous token's data must not be
    // shown as the current result (or be savable/testable).
    setSaving(false)
    setTesting(false)
    setKeyInput('')
    setClearKey(false)
    setSettings(null)
    setCaps(null)
    const load = async () => {
      setLoading(true)
      setMessage(null)
      setCapsError(false)
      try {
        const settingsResult = await devwispClient.webToolsSettings(token)
        if (gen !== genRef.current || !mountedRef.current) return
        setSettings(settingsResult)
        setProvider(settingsResult.provider)
        setEndpoint(settingsResult.endpoint)
        setAllowPrivateNetwork(settingsResult.allowPrivateNetwork)
      } catch (reason) {
        if (gen === genRef.current && mountedRef.current) setMessage({ text: errorMessage(reason), error: true })
      }
      try {
        const capsResult = await devwispClient.webToolsCapabilities(token)
        if (gen !== genRef.current || !mountedRef.current) return
        setCaps(capsResult)
        setCapsError(false)
      } catch {
        if (gen === genRef.current && mountedRef.current) setCapsError(true)
      } finally {
        if (gen === genRef.current && mountedRef.current) setLoading(false)
      }
    }
    void load()
    return () => { mountedRef.current = false }
  }, [token])

  const reloadConfig = async () => {
    const gen = genRef.current
    setMessage(null)
    try {
      const settingsResult = await devwispClient.webToolsSettings(token)
      if (gen !== genRef.current || !mountedRef.current) return
      setSettings(settingsResult)
      setProvider(settingsResult.provider)
      setEndpoint(settingsResult.endpoint)
      setAllowPrivateNetwork(settingsResult.allowPrivateNetwork)
    } catch (reason) {
      if (gen === genRef.current && mountedRef.current) setMessage({ text: errorMessage(reason), error: true })
    }
  }

  const reloadCapabilities = async () => {
    const gen = genRef.current
    setCapsError(false)
    try {
      const next = await devwispClient.webToolsCapabilities(token)
      if (gen !== genRef.current || !mountedRef.current) return
      setCaps(next)
      setCapsError(false)
    } catch {
      if (gen === genRef.current && mountedRef.current) setCapsError(true)
    }
  }

  const dirty = !settings || loading
    || provider !== settings.provider
    || endpoint.trim() !== settings.endpoint
    || allowPrivateNetwork !== settings.allowPrivateNetwork
    || keyInput !== ''
    || clearKey

  const destinationChanged = Boolean(settings && (provider !== settings.provider || endpoint.trim() !== settings.endpoint))
  const keyWillClear = Boolean(settings?.hasApiKey && !keyInput && !clearKey && destinationChanged)

  const disabled = loading || saving || testing
  const requiresKey = provider === 'deepseek' || provider === 'tavily'
  const retainingKey = settings?.hasApiKey && !destinationChanged && !clearKey

  function changeProvider(next: string) {
    if (next === provider) return
    setProvider(next as WebToolsProvider)
    setEndpoint(next === 'deepseek' ? 'https://api.deepseek.com/v1/tools/search'
      : next === settings?.provider ? settings.endpoint : '')
    setKeyInput('')
    setClearKey(false)
    setMessage(null)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    const gen = genRef.current
    setSaving(true)
    setMessage(null)
    try {
      const body: WebToolsSettingsUpdate = { provider, endpoint: endpoint.trim(), allowPrivateNetwork }
      if (keyInput) body.apiKey = keyInput
      else if (clearKey) body.apiKey = null
      const result = await devwispClient.saveWebToolsSettings(token, body)
      window.dispatchEvent(new Event(webToolsSettingsChanged))
      if (gen !== genRef.current || !mountedRef.current) return
      setSettings(result)
      setProvider(result.provider)
      setEndpoint(result.endpoint)
      setAllowPrivateNetwork(result.allowPrivateNetwork)
      setKeyInput('')
      setClearKey(false)
      setMessage({ text: '共享网页工具配置已保存。', error: false })
    } catch (reason) {
      if (gen === genRef.current && mountedRef.current) setMessage({ text: errorMessage(reason), error: true })
    } finally {
      if (gen === genRef.current && mountedRef.current) setSaving(false)
    }
  }

  async function test() {
    if (disabled || dirty) return
    const gen = genRef.current
    setTesting(true)
    setMessage(null)
    try {
      const result = await devwispClient.testWebTools(token)
      if (gen !== genRef.current || !mountedRef.current) return
      setMessage(result.ok
        ? { text: uiFormat('测试通过：获取 {0} 条来源。', result.sourceCount), error: false }
        : { text: ui('测试失败，请检查配置。'), error: true })
    } catch (reason) {
      if (gen === genRef.current && mountedRef.current) setMessage({ text: errorMessage(reason), error: true })
    } finally {
      if (gen === genRef.current && mountedRef.current) setTesting(false)
    }
  }

  const engineRows = caps ? Object.entries(caps.engines) : []
  const capabilityRow = (name: string, capability: { search: boolean; fetch: boolean }) => (
    <div className="web-tools-capability" key={name}>
      <strong>{engineNames[name] ?? name}</strong>
      <span className={capability.search ? 'web-tools-capability__on' : ''}>
        {capability.search ? <Check size={13} /> : <X size={13} />}{ui(capability.search ? '搜索支持' : '搜索不支持')}
      </span>
      <span className={capability.fetch ? 'web-tools-capability__on' : ''}>
        {capability.fetch ? <Check size={13} /> : <X size={13} />}{ui(capability.fetch ? '网页读取支持' : '网页读取不支持')}
      </span>
    </div>
  )

  return <section className="theme-settings-card theme-settings-card--page web-tools-card" aria-label={ui('共享网页工具')}>
    <div className="theme-settings-card__heading">
      <div>
        <h2><Search size={17} />{ui('共享网页工具')}</h2>
        <p>{ui('为支持的模式提供统一的网页搜索与读取。此处只配置工具本身，不等于给任何轮次授权，也不控制引擎原生联网。')}</p>
      </div>
      <span className="theme-settings-card__badge">{ui('DevWisp 共享工具')}</span>
    </div>
    <div className="web-tools-body">
      {loading ? <p className="native-config__message" role="status">{ui('正在读取共享网页工具配置…')}</p> : null}
      {/* Config load failure is shown outside the form, with its own retry. */}
      {!loading && !settings && message ? (
        <div className="web-tools-load-error" role="alert">
          <p className="native-config__message native-config__message--error">{uiMessage(message.text)}</p>
          <div className="native-config__actions">
            <button type="button" className="theme-notification-toggle" disabled={disabled} onClick={() => { void reloadConfig() }}>{ui('重试读取配置')}</button>
          </div>
        </div>
      ) : null}
      {!loading && settings ? (
        <form className="web-tools-form" onSubmit={(event) => { void save(event) }}>
          <div className="native-config__columns web-tools-fields">
            <div className="native-config__field">
              <TranslationSelect label={ui('搜索服务')} value={provider} options={providerOptions} disabled={disabled}
                onChange={changeProvider} />
              <small>{ui('DeepSeek 和 Tavily 需要 API 密钥，SearXNG 使用自托管地址。')}</small>
            </div>
            <label className="native-config__field">
              <span>{ui('服务地址')}</span>
              <input value={endpoint} onChange={(event) => { setEndpoint(event.target.value); setClearKey(false) }}
                placeholder="https://" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                disabled={disabled || provider === 'none' || provider === 'deepseek'} />
              <small>{provider === 'deepseek' ? ui('使用 DeepSeek 官方搜索接口，测试配置会发起一次搜索。')
                : ui('地址不能包含凭据、查询参数或片段。')}</small>
            </label>
            <div className="native-config__field">
              <span className="web-tools-row-label">{ui('允许私网地址')}</span>
              <button type="button" className={`theme-notification-toggle theme-notification-toggle--switch${allowPrivateNetwork ? ' theme-notification-toggle--enabled' : ''}`}
                aria-pressed={allowPrivateNetwork} disabled={disabled}
                onClick={() => setAllowPrivateNetwork(!allowPrivateNetwork)}>
                <span>{allowPrivateNetwork ? ui('已开启') : ui('默认关闭')}</span>
                <span className="theme-switch-track" aria-hidden="true"><span className="theme-switch-thumb" /></span>
              </button>
              <small>{ui('开启后允许搜索与读取访问局域网和本机地址。')}</small>
            </div>
            <label className="native-config__field">
              <span>{ui('API 密钥')}</span>
              <input type="password" autoComplete="new-password" maxLength={4096}
                value={keyInput} disabled={disabled}
                placeholder={retainingKey ? ui('已保存，留空保持不变') : requiresKey ? ui('输入搜索服务的 API 密钥') : ui('输入所属服务的 API 密钥（可选）')}
                onChange={(event) => { setKeyInput(event.target.value); setClearKey(false) }} />
              <small>{settings.hasApiKey ? ui('密钥只保存在运行 Dev Wisp 的设备上，不会显示在浏览器或日志中。') : ui('输入后仅在保存时提交，不会保存在浏览器。')}</small>
            </label>
          </div>
          {settings.hasApiKey && !destinationChanged && keyInput === '' ? (
            <div className="web-tools-key-actions">
              <button type="button" className="theme-notification-toggle" disabled={disabled || clearKey}
                onClick={() => setClearKey(true)}>{ui('清除密钥')}</button>
              {clearKey ? <span className="web-tools-key-hint">{ui('保存时将清除已保存的密钥。')}</span> : null}
            </div>
          ) : null}
          {keyWillClear ? <p className="web-tools-key-hint web-tools-key-hint--warn" role="status">
            {ui('更改供应商或服务地址会清除已保存的密钥。')}
          </p> : null}
          <div className="native-config__actions web-tools-actions">
            <button type="button" className="theme-notification-toggle" disabled={disabled || dirty || !settings?.configured}
              onClick={() => { void test() }}>
              {testing ? <LoaderCircle size={15} className="ssh-mcp-spin" /> : null}{testing ? ui('测试中…') : ui('测试配置')}
            </button>
            <button type="submit" className={`theme-notification-toggle${dirty ? ' theme-notification-toggle--enabled' : ''}`} disabled={disabled}>
              {saving ? <LoaderCircle size={15} className="ssh-mcp-spin" /> : <Save size={15} />}{saving ? ui('保存中…') : ui('保存配置')}
            </button>
          </div>
          {dirty && !loading && <p className="web-tools-dirty-hint">{ui('有未保存修改，测试只会使用已保存的配置。')}</p>}
          {message ? <p className={message.error ? 'native-config__message native-config__message--error' : 'native-config__message'} role={message.error ? 'alert' : 'status'}>{uiMessage(message.text)}</p> : null}
        </form>
      ) : null}
      {!loading && caps ? (
        <section className="web-tools-capabilities" aria-label={ui('支持的引擎')}>
          <h3>{ui('支持的引擎')}</h3>
          {engineRows.map(([name, capability]) => capabilityRow(name, capability))}
          <p className="web-tools-caps-note">{ui('能力来自服务端；DeepSeek Harness 的 PTC / Legacy 预设不支持共享工具，其他预设可用。')}</p>
        </section>
      ) : null}
      {!loading && !caps && capsError ? (
        <div className="native-config__actions">
          <button type="button" className="theme-notification-toggle" onClick={() => { void reloadCapabilities() }}>{ui('重试读取能力')}</button>
        </div>
      ) : null}
      <div className="web-tools-notes">
        <p className="native-config__hint">{ui('该配置仅作用于 Dev Wisp 的共享网页工具。网页读取不依赖搜索供应商；不同的引擎是否公开这些工具由各自支持状态决定。')}</p>
        <p className="native-config__hint">{ui('配置保存在运行 Dev Wisp 的设备上。密钥不会写入浏览器持久存储、日志或提示。')}</p>
      </div>
    </div>
  </section>
}
