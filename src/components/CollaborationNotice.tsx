import { useState } from 'react'
import { X } from 'lucide-react'
import { isAmbiguousNetworkFailure } from '../lib/devwispClient'
import { ui, uiMessage } from '../lib/uiLanguage'

export function CollaborationNotice({ title, message, onRetry, dismissible = false }: {
  title: string; message: string; onRetry?: () => void; dismissible?: boolean
}) {
  const [dismissed, setDismissed] = useState<string | null>(null)
  const network = isAmbiguousNetworkFailure(new Error(message))
  const restarted = message === '服务已停止。下次打开后请检查成员记录再继续。'
    || message === '服务已重启。请检查成员记录后继续当前阶段。'
  if (dismissible && dismissed === message) return null
  const fullText = network ? ui('网络连接暂时中断，正在重试。草稿和排队消息已保留。')
    : restarted ? ui('该群任务因服务重启而暂停，检查成员记录后可继续。') : uiMessage(message)
  let summary = fullText
  if (!network && !restarted) {
    if (message.startsWith('成员修改超出分工范围，')) summary = ui('成员修改超出了分工范围，成果已保留。')
    else if (message.startsWith('源文件在') && message.includes('已变化')) summary = ui('源码已变化，成员成果已保留；继续任务时会重新检查合入。')
    else if (fullText.length > 180 || fullText.split('\n').length > 3) {
      const firstLine = fullText.split('\n').find((line) => line.trim())?.trim() || fullText
      const characters = Array.from(firstLine)
      summary = characters.slice(0, 120).join('') + (characters.length > 120 ? '…' : '')
    }
  }
  return <div className="collaboration-notice" aria-label={title} role={onRetry && !network ? 'alert' : 'status'}>
    <div className="collaboration-notice__content">
      <span>{summary}</span>
      {summary !== fullText && <details className="collaboration-notice__details" key={message}>
        <summary>{ui('查看详情')}</summary>
        <div className="collaboration-notice__detail-text" tabIndex={0}>{fullText}</div>
      </details>}
    </div>
    {onRetry && <button className="collaboration-text-button" type="button" onClick={onRetry}>{ui('重试')}</button>}
    {dismissible && <button className="collaboration-text-button" type="button" aria-label={ui('关闭提示')} title={ui('关闭提示')} onClick={() => setDismissed(message)}><X size={14} aria-hidden="true" /></button>}
  </div>
}
