import { Eye } from '../../../components/common/Icons'
import { Drawer } from '../../../components/common/Drawer'
import { useEffect, useRef, useState } from 'react'
import { devwispClient, type CodexDocumentAttachment } from '../../../lib/devwispClient'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../../../lib/uiLanguage'
import { PdfAttachmentPreview } from './PdfAttachmentPreview'

export function AttachmentPreview({ attachment, original, token }: {
  attachment: CodexDocumentAttachment
  original?: File
  token: string
}) {
  useUiLanguage()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'text' | 'original'>(attachment.content ? 'text' : 'original')
  const [resource, setResource] = useState<{ url?: string; text?: string; pdf?: Blob; error?: string }>({})

  useEffect(() => {
    if (!open || view !== 'original') return
    let active = true
    let url: string | undefined
    setResource({})
    void (async () => {
      try {
        const blob = original ?? (attachment.sourceFileId ? await devwispClient.readPdfAttachment(token, attachment.sourceFileId) : null)
        if (!blob) throw new Error('原件不可用，已提取的文字仍可查看。')
        const pdf = /\.pdf$/i.test(attachment.name) || blob.type === 'application/pdf'
        const plain = !pdf && (blob.type.startsWith('text/') || /\.(?:txt|md|json|csv|tsv|yaml|yml|xml|html?|log|py|js|ts|tsx|css)$/i.test(attachment.name))
        const text = plain ? await blob.text() : undefined
        if (!active) return
        url = URL.createObjectURL(pdf ? new Blob([blob], { type: 'application/pdf' }) : blob)
        setResource({ url, text, ...(pdf ? { pdf: blob } : {}) })
      } catch (reason) {
        if (active) setResource({ error: reason instanceof Error ? reason.message : '原件读取失败。' })
      }
    })()
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [open, view, original, attachment.name, attachment.sourceFileId, token])

  return <>
    <button ref={trigger} type="button" onClick={() => { setView(attachment.content ? 'text' : 'original'); setOpen(true) }} aria-label={uiFormat('查看附件 {0}', attachment.name)}>
      <Eye size={14} aria-hidden="true" />
    </button>
    {open ? <Drawer open placement="center" title={uiFormat('查看附件 {0}', attachment.name)} header={attachment.name} closeLabel={ui('关闭')}
      className="app-drawer--panel attachment-preview-drawer" defaultWidth={760} widthStorageKey="devwisp.drawer-width.attachment.v1" maximizable
      returnFocusRef={trigger} onClose={() => setOpen(false)}>
      <div className="attachment-preview">
      <nav aria-label={ui('附件内容')}>
        {attachment.content ? <button type="button" aria-pressed={view === 'text'} onClick={() => setView('text')}>{ui('提取内容')}</button> : null}
        <button type="button" aria-pressed={view === 'original'} onClick={() => setView('original')}>{ui('原件')}</button>
        {view === 'original' && resource.url ? <a href={resource.url} download={attachment.name}>{ui('下载原件')}</a> : null}
      </nav>
      <div className="attachment-preview__body">
        {view === 'text' ? <pre>{attachment.content}</pre>
          : resource.error ? <p role="status">{uiMessage(resource.error)}</p>
          : resource.text !== undefined ? <pre>{resource.text}</pre>
          : resource.pdf ? <PdfAttachmentPreview blob={resource.pdf} />
          : resource.url ? <p>{ui('此格式可下载原件后查看。')}</p>
          : <p role="status">{ui('正在读取原件…')}</p>}
      </div>
      </div>
    </Drawer> : null}
  </>
}
