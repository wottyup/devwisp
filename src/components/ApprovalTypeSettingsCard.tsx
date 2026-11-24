import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { useApprovalTypeGrants } from '../hooks/useApprovalTypeGrants'
import { revokeApprovalType } from '../lib/approvalTypeMemory'
import { ui, useUiLanguage } from '../lib/uiLanguage'

export function ApprovalTypeSettingsCard() {
  useUiLanguage()
  const grants = useApprovalTypeGrants()
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  return <section className="theme-settings-card theme-settings-card--page mcp-approvals-card" aria-label={ui('按类型自动批准')}>
    <div className="theme-settings-card__heading"><div><h2><ShieldCheck size={17} />{ui('按类型自动批准')}</h2>
      <p>{ui('在本浏览器所有群聊和单聊中生效，刷新后仍保留。')}</p></div></div>
    <div className="mcp-approvals-body">
      {!grants.length ? <p className="mcp-approvals-empty">{ui('还没有「该类型总是允许」的规则。')}</p> : null}
      {grants.map((grant) => <div className="mcp-approvals-grant" key={grant.id}>
        <div className="mcp-approvals-grant__info"><strong>{ui(grant.label)}</strong><small>{ui('所有聊天通用')}</small></div>
        <div className="mcp-approvals-actions"><button type="button" onClick={() => {
          setMessage(''); setError('')
          try { revokeApprovalType(grant.id); setMessage(ui('已撤销；下一次匹配的调用会重新询问。')) }
          catch { setError(ui('无法保存自动批准规则；请检查浏览器存储后重试。')) }
        }}>{ui('撤销授权')}</button></div>
      </div>)}
      {message ? <p className="mcp-approvals-feedback" role="status">{message}</p> : null}
      {error ? <p className="mcp-approvals-feedback mcp-approvals-feedback--error" role="alert">{error}</p> : null}
      <p className="mcp-approvals-note">{ui('网页保持打开并连接时自动响应；提问和计划审核仍需你处理。')}</p>
    </div>
  </section>
}
