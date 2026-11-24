import { useEffect, useState } from 'react'
import { devwispClient, type HarnessSetupStatus } from '../lib/devwispClient'

export function HarnessSetupCard({ token }: { token: string }) {
  const [status, setStatus] = useState<HarnessSetupStatus | null>(null)
  const [path, setPath] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [importing, setImporting] = useState(false)
  const [importNotice, setImportNotice] = useState('')
  useEffect(() => {
    let disposed = false
    let timer: number | undefined
    const refresh = async () => {
      try {
        const value = await devwispClient.deepseekRuntime(token)
        if (disposed) return
        setStatus(value)
        if (value.busy) timer = window.setTimeout(() => void refresh(), 1500)
      } catch (reason) {
        if (!disposed) setError(reason instanceof Error ? reason.message : '无法读取运行组件状态')
      }
    }
    void refresh()
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [token, pending])
  const busy = pending || status?.busy === true
  async function run(operation: 'install' | 'check' | 'save') {
    if (busy) return
    setPending(true); setError('')
    try {
      const value = operation === 'save'
        ? await devwispClient.saveDeepseekRuntime(token, path)
        : await devwispClient.manageDeepseekRuntime(token, operation)
      setStatus(value)
    } catch (reason) { setError(reason instanceof Error ? reason.message : '操作失败，请重试。') }
    finally { setPending(false) }
  }
  return <section className="native-config__group harness-setup" aria-label="Harness 运行组件">
    <h3>运行组件</h3>
    <p role="status">{status?.busy ? '正在安装或检查，请稍候…' : status?.checked ? '运行就绪' : status?.installed ? '已安装，可检查运行状态' : '尚未就绪，请安装运行组件'}</p>
    <small>默认由 DevWisp 管理匹配版本，无需指定安装盘符。API 配置在下方保存。</small>
    <div className="native-config__actions">
      <button type="button" className="theme-notification-toggle" disabled={busy || !status} onClick={() => void run('install')}>{status?.installed ? '修复安装' : '安装运行组件'}</button>
      <button type="button" className="theme-notification-toggle" disabled={busy || !status?.installed} onClick={() => void run('check')}>检查 Harness 启动</button>
    </div>
    {status?.message ? <p role="status">{status.message}</p> : null}
    {error ? <p role="alert" className="native-config__message--error">{error}</p> : null}
    <details><summary>高级：使用外部安装</summary>
      <p>默认使用 SDK 自带组件。仅当你需要外部原生 Harness 时填写绝对路径，保存前会检查兼容性。留空恢复自动管理。</p>
      <label className="native-config__field"><span>外部程序路径</span><input value={path} placeholder={status?.executable || '留空：自动管理'} onChange={(event) => setPath(event.target.value)} disabled={busy} /></label>
      <button type="button" className="theme-notification-toggle" disabled={busy || !status} onClick={() => void run('save')}>验证并保存运行方式</button>
      <p>当前方式：{status?.executable || '自动管理'}</p>
      <p>SDK：{status?.sdkVersion || '未安装'} · 要求版本：{status?.requiredVersion}</p>
      <p className="harness-setup__path">Python：{status?.python}</p>
    </details>
    <details><summary>本机 Harness 会话</summary>
      <p>网页模型不会自动出现在桌面。下面的同步会将当前已应用配置及密钥保存到共享 Harness 配置，保留其他提供商，并备份原文件。只同步当前模型，切换配置后可再次同步。</p>
      <button className="theme-notification-toggle" type="button" disabled={busy || importing} onClick={async () => {
        if (!window.confirm('将当前已应用的模型配置和密钥写入本机 Harness？会保留其他提供商并备份原文件。')) return
        setImporting(true); setImportNotice('')
        try { await devwispClient.publishHarnessProvider(token); setImportNotice('当前模型已同步。请在桌面模型设置刷新，必要时重启 Harness。') }
        catch (reason) { setImportNotice(reason instanceof Error ? reason.message : '同步失败') }
        finally { setImporting(false) }
      }}>同步当前模型到桌面 Harness</button>
      <p>从共享 .dsh 只读发现已结束的原生会话，并刷新已交还会话的历史。保留会话编号，不覆盖网页持有的记录。先在桌面释放会话，再通过网页接管。</p>
      <button className="theme-notification-toggle" type="button" disabled={busy || importing} onClick={async () => {
        setImporting(true); setImportNotice('')
        try { const result = await devwispClient.importHarnessSessions(token); setImportNotice('桌面 → 网页：新增 ' + result.imported + ' 条。此操作不会把网页会话发布到桌面；请在对应对话顶部交还并发布。') }
        catch (reason) { setImportNotice(reason instanceof Error ? reason.message : '发现失败') }
        finally { setImporting(false) }
      }}>{importing ? '发现中…' : '发现本机原生会话'}</button>
      {importNotice ? <p role="status">{importNotice}</p> : null}
    </details>
  </section>
}
