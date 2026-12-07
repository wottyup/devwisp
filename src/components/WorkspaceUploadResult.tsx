import { AlertTriangle, X } from './common/Icons'
import { ui, uiFormat, uiMessage } from '../lib/uiLanguage'
import './WorkspaceUploadResult.css'

export interface WorkspaceUploadFailure { path: string; reason: string }

export function WorkspaceUploadResult({ failures, onClose }: { failures: WorkspaceUploadFailure[]; onClose: () => void }) {
  return <section className="workspace-upload-result" role="alert" aria-label={ui('上传失败详情')}>
    <header><AlertTriangle size={14} aria-hidden="true" /><strong>{uiFormat('{0} 个文件上传失败', failures.length)}</strong><button type="button" onClick={onClose} aria-label={ui('收起失败详情')}><X size={14} /></button></header>
    <ul>{failures.map((failure, index) => <li key={index}>
      <p className="workspace-upload-result__reason">{uiMessage(failure.reason)}</p>
      <p className="workspace-upload-result__path">{failure.path}</p>
    </li>)}</ul>
  </section>
}
