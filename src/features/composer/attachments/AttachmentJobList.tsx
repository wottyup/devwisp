import { FileText, LoaderCircle, RefreshCw, X } from '../../../components/common/Icons'
import { useEffect, useState } from 'react'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../../../lib/uiLanguage'
import type { AttachmentJob } from './attachmentJobs'
import './AttachmentJobs.css'

function PendingImagePreview({ file }: { file: File }) {
  const [source, setSource] = useState('')
  useEffect(() => {
    const url = URL.createObjectURL(file)
    setSource(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return source ? <img className="attachment-job__thumbnail" src={source} alt="" onError={() => setSource('')} /> : <FileText size={15} aria-hidden="true" />
}

export interface AttachmentJobControls {
  jobs: AttachmentJob[]
  applyingId: string | null
  onRetry: (job: AttachmentJob) => void
  onRemove: (id: string) => void
}

function attachmentJobLabel(job: AttachmentJob) {
  if (job.phase === 'reading') return ui('读取中')
  if (job.phase === 'parsing') return ui('解析中')
  if (job.phase === 'uploading') return ui('上传中')
  if (job.phase === 'ready') return ui('正在保存')
  if (job.phase === 'failed') return ui('处理失败')
  return ui('等待处理')
}

export function PendingImageJobs({ jobs, applyingId, onRetry, onRemove }: AttachmentJobControls) {
  useUiLanguage()
  return jobs.map(job => <span className="attachment-job attachment-job--image" key={job.id}
    data-attachment-job-id={job.id} data-phase={job.phase}
    title={job.file.name + ' · ' + attachmentJobLabel(job) + (job.error ? ' · ' + uiMessage(job.error) : '')}>
    <PendingImagePreview file={job.file} />
    <span className="attachment-job__body"><strong>{job.file.name}</strong><small role={job.phase === 'failed' ? 'alert' : undefined}>
      {attachmentJobLabel(job)}{job.error ? ' · ' + uiMessage(job.error) : ''}
    </small></span>
    {job.phase === 'failed' || job.phase === 'paused'
      ? <button className="attachment-job__retry" type="button" onClick={() => onRetry(job)} aria-label={uiFormat('重试附件 {0}', job.file.name)}><RefreshCw size={15} aria-hidden="true" /></button>
      : null}
    <button className="attachment-job__remove" type="button" disabled={applyingId === job.id} onClick={() => onRemove(job.id)} aria-label={uiFormat('移除附件 {0}', job.file.name)}><X size={12} aria-hidden="true" /></button>
  </span>)
}

export function AttachmentJobList({ jobs, applyingId, onRetry, onRemove }: AttachmentJobControls) {
  useUiLanguage()
  const pending = jobs.filter(job => job.phase !== 'applied')
  if (!pending.length) return null
  return <div className="attachment-jobs" role="list" aria-label={ui('待处理附件')}>
    {pending.map(job => <div className="attachment-job" role="listitem" key={job.id} data-attachment-job-id={job.id} data-phase={job.phase}>
      {job.kind === 'image' ? <PendingImagePreview file={job.file} />
        : ['reading', 'parsing', 'uploading'].includes(job.phase) ? <LoaderCircle className="spin" size={15} aria-hidden="true" /> : <FileText size={15} aria-hidden="true" />}
      <span className="attachment-job__body"><strong>{job.file.name}</strong><small role={job.phase === 'failed' ? 'alert' : undefined}>{attachmentJobLabel(job)}{job.error ? ' · ' + uiMessage(job.error) : ''}</small></span>
      {job.phase === 'failed' || job.phase === 'paused'
        ? <button type="button" onClick={() => onRetry(job)} aria-label={uiFormat('重试附件 {0}', job.file.name)}><RefreshCw size={14} aria-hidden="true" />{ui('重试')}</button>
        : null}
      <button type="button" disabled={applyingId === job.id} onClick={() => onRemove(job.id)} aria-label={uiFormat('移除附件 {0}', job.file.name)}><X size={15} aria-hidden="true" /></button>
    </div>)}
  </div>
}
