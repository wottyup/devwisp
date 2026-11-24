import { ui, useUiLanguage } from '../lib/uiLanguage'
import { permissionApprovalType } from '../lib/approvalTypeMemory'
import { useState } from 'react'
import { AlertTriangle, Check, X } from 'lucide-react'

interface ClaudePermissionRequest {
  threadId?: string
  permissionId: string
  toolName: string
  command: string
  filePath: string
  cwd: string
  reason: string
}

interface Props {
  request: ClaudePermissionRequest
  onRespond: (allow: boolean, rememberType?: boolean) => Promise<boolean>
}

export function ClaudePermissionCard({ request, onRespond }: Props) {
  useUiLanguage()
  const [submitting, setSubmitting] = useState(false)
  const type = request.threadId ? permissionApprovalType({ ...request, threadId: request.threadId }) : null
  const respond = async (allow: boolean, rememberType = false) => {
    if (submitting) return
    setSubmitting(true)
    try {
      await onRespond(allow, rememberType)
    } finally {
      setSubmitting(false)
    }
  }
  return <div className="approval-card" role="alert">
    <div className="approval-card__heading"><AlertTriangle size={17} /><strong>{request.threadId?.startsWith('deepseek:') ? ui('DeepSeek 需要你的批准') : ui('Claude 需要你的批准')}</strong></div>
    <p>{request.reason || ui('Claude Code 请求执行一项需要批准的操作。')}</p>
    {request.toolName ? <small>{ui('工具：')}{request.toolName}</small> : null}
    {request.command ? <code>{request.command}</code> : null}
    {!request.command && request.filePath ? <code>{request.filePath}</code> : null}
    {request.cwd ? <small>{ui("目录：")}{request.cwd}</small> : null}
    <div className="approval-card__actions">
      <button type="button" disabled={submitting} onClick={() => respond(false)}><X size={14} />{ui("拒绝")}</button>
      <button className="approval-card__accept" type="button" disabled={submitting} onClick={() => respond(true)}><Check size={14} />{ui("允许")}</button>
      {type ? <button className="approval-card__accept" type="button" disabled={submitting} onClick={() => respond(true, true)} title={ui(type.label)}><Check size={14} />{ui('该类型总是允许')}</button> : null}
    </div>
    {type ? <small>{ui(type.label)} · {ui('在本浏览器所有聊天中生效，可在设置 → 自动批准中撤销。')}</small> : null}
  </div>
}
