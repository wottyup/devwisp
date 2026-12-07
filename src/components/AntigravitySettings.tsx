import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { ChartNoAxesCombined, Copy, LoaderCircle, RefreshCw, Terminal } from './common/Icons'
import { AntigravityQuotaPanel } from './AntigravityQuotaPanel'
import { devwispClient, type AntigravityStatus } from '../lib/devwispClient'
import { copyTextToClipboard } from '../lib/clipboard'
import { ui, uiMessage, useUiLanguage } from '../lib/uiLanguage'

const TerminalDialog = lazy(() => import('./TerminalDialog').then((module) => ({ default: module.TerminalDialog })))
const loginCommand = 'agy acp --login'

export function AntigravitySettings({ token }: { token: string }) {
  useUiLanguage()
  const [status, setStatus] = useState<AntigravityStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [terminalMounted, setTerminalMounted] = useState(false)
  const [terminalVisible, setTerminalVisible] = useState(false)
  const [command, setCommand] = useState<{ id: number; command: string } | null>(null)
  const [quotaVisible, setQuotaVisible] = useState(false)
  useEffect(() => {
    let current = true
    void devwispClient.antigravityStatus(token).then((value) => { if (current) setStatus(value) })
      .catch((cause: unknown) => { if (current) setError(cause instanceof Error ? cause.message : ui('读取状态失败')) })
    return () => { current = false }
  }, [token])
  const consumed = useCallback((id: number) => setCommand((current) => current?.id === id ? null : current), [])
  async function check() {
    setBusy(true); setError('')
    try {
      const value = await devwispClient.antigravityStatus(token, true)
      setStatus(value)
      window.dispatchEvent(new CustomEvent('devwisp:antigravity-status', { detail: value }))
    } catch (cause) { setError(cause instanceof Error ? cause.message : ui('读取状态失败')) }
    finally { setBusy(false) }
  }
  function login() {
    if (!terminalMounted) setCommand({ id: Date.now(), command: loginCommand })
    setTerminalMounted(true)
    setTerminalVisible(true)
  }
  return <section className="theme-settings-card theme-settings-card--page native-config" aria-label="Antigravity">
    <div className="theme-settings-card__heading"><div>
      <h2><span className="engine-brand-icon engine-brand-icon--antigravity" aria-hidden="true" />Antigravity</h2>
      <p>{ui('使用本机官方 Antigravity CLI，通过 Google 账户登录。')}</p>
    </div></div>
    <div className="native-config__body">
      <p className="native-config__current">{ui('运行状态：')}<strong>{!status ? ui('正在检查') : !status.installed ? ui('未安装') : !status.available ? ui('无法启动') : status.authenticated ? ui('已登录') : status.authenticated === false ? ui('尚未登录') : ui('待检查登录状态')}</strong>{status?.version && <span>CLI {status.version}</span>}</p>
      {(error || status?.error) && <p className="native-config__message native-config__message--error" role="alert">{uiMessage(error || status!.error!)}</p>}
      <p className="native-config__hint">{ui('点击“打开登录终端”，在浏览器中完成 Google 授权，再将验证码粘贴回终端。登录完成后点击“检查连接”；凭据由官方 CLI 保存在本机。')}</p>
      <div className="native-config__profile-actions">
        <button type="button" className="theme-notification-toggle" onClick={login} disabled={!status?.available}><Terminal size={16} />{ui(terminalMounted ? '显示登录终端' : '打开登录终端')}</button>
        <button type="button" className="theme-notification-toggle" onClick={() => { void check() }} disabled={busy}>{busy ? <LoaderCircle className="spin" size={16} /> : <RefreshCw size={16} />}{ui('检查连接')}</button>
        <button type="button" className="theme-notification-toggle" onClick={() => setQuotaVisible((value) => !value)} disabled={!status?.installed} aria-expanded={quotaVisible} aria-controls="antigravity-account-quota"><ChartNoAxesCombined size={16} />{ui(quotaVisible ? '收起额度' : '查看额度')}</button>
        <button type="button" className="theme-notification-toggle" onClick={() => { void copyTextToClipboard(loginCommand).then((ok) => { setCopied(ok); if (!ok) setError(ui('复制失败')) }).catch(() => setError(ui('复制失败'))) }}><Copy size={16} />{ui(copied ? '已复制' : '复制登录命令')}</button>
      </div>
      <code>{loginCommand}</code>
      <p className="native-config__hint">{ui('可用模型与思考等级由当前账户返回。初版支持单聊和并发窗口，工具审批通过聊天卡片处理。')}</p>
      {status?.authenticated && <p>{ui('可用模型：')}{status.models.map((model) => model.displayName ?? model.model).join('、') || ui('使用 CLI 默认模型')}</p>}
      {quotaVisible && <AntigravityQuotaPanel token={token} />}
      <a href="https://antigravity.google/docs/cli/acp/" target="_blank" rel="noreferrer">{ui('官方安装与登录说明')}</a>
    </div>
    {terminalMounted && <Suspense fallback={<p>{ui('正在打开终端…')}</p>}>
      <TerminalDialog token={token} engine="antigravity" visible={terminalVisible} showCloseButton
        directoryRequest={null} onDirectoryRequestConsumed={() => {}} runRequest={null} onRunRequestConsumed={() => {}}
        commandRequest={command} onCommandRequestConsumed={consumed}
        onClose={() => setTerminalVisible(false)} onInsertText={() => {}} />
    </Suspense>}
  </section>
}
