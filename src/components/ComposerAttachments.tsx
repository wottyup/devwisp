import { FileText, LoaderCircle, X } from 'lucide-react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { type CodexDocumentAttachment, type CodexImageAttachment } from '../lib/devwispClient'
import { ui, uiFormat, uiMessage } from '../lib/uiLanguage'
import { ImagePreviewButton } from './ImagePreviewButton'
import { PastedTablePreview } from './PastedTablePreview'

export interface ComposerAttachmentsProps {
  attachedDocuments: CodexDocumentAttachment[]
  attachedDocumentsRef: RefObject<CodexDocumentAttachment[]>
  attachedImages: CodexImageAttachment[]
  attachedImagesRef: RefObject<CodexImageAttachment[]>
  attachmentError: string | null
  editingQueuedMessageId: string | null
  readingDocuments: boolean
  readingImages: boolean
  sending: boolean
  setAttachedDocuments: Dispatch<SetStateAction<CodexDocumentAttachment[]>>
  updateAttachedImages: (next: CodexImageAttachment[], persist?: boolean) => void
}

export function ComposerAttachments({
  attachedDocuments,
  attachedDocumentsRef,
  attachedImages,
  attachedImagesRef,
  attachmentError,
  editingQueuedMessageId,
  readingDocuments,
  readingImages,
  sending,
  setAttachedDocuments,
  updateAttachedImages,
}: ComposerAttachmentsProps) {
  const previewImages = attachedImages.map((image) => ({ src: `data:${image.mediaType};base64,${image.data}`, name: image.name }))
  return (
    <>
      {attachedImages.length > 0 ? (
        <div className="composer-images" aria-label={ui("待发送图片")}>
          {attachedImages.map((image, index) => <span className="composer-image" key={`${image.name}-${index}`}><ImagePreviewButton src={`data:${image.mediaType};base64,${image.data}`} name={image.name} gallery={previewImages} imageIndex={index} /><button className="composer-image__remove" type="button" onClick={() => updateAttachedImages(attachedImagesRef.current.filter((_, currentIndex) => currentIndex !== index))} aria-label={uiFormat("移除图片 {0}", image.name)}><X size={12} /></button></span>)}
        </div>
      ) : null}
      {attachmentError ? <p className="attachment-error" role="alert">{uiMessage(attachmentError)}</p> : null}
      {readingImages ? <p className="attachment-reading" role="status"><LoaderCircle className="spin" size={13} />{ui("正在读取图片…")}</p> : null}
      {readingDocuments ? <p className="attachment-reading" role="status"><LoaderCircle className="spin" size={13} />{ui("正在处理文档附件…")}</p> : null}
      {attachedDocuments.some((document) => document.name !== 'pasted-table.md' || document.sourceFileId) ? (
        <div className="composer-documents" aria-label={ui("待发送文档")}>
          {attachedDocuments.map((document, index) => document.name === 'pasted-table.md' && !document.sourceFileId ? null : (
            <div className="composer-document" key={`${document.name}-${index}`}>
              <FileText size={16} />
              <span><strong>{document.name}</strong><small>{document.sourceFileId ? ui('原始文件 · Codex 将读取原件') : uiFormat("{0} 个字符 · 已提取文字", document.content.length.toLocaleString())}</small></span>
              <button type="button" disabled={readingDocuments} onClick={() => {
                const next = attachedDocumentsRef.current.filter((_, currentIndex) => currentIndex !== index)
                attachedDocumentsRef.current = next
                setAttachedDocuments(next)
              }} aria-label={uiFormat("移除文档 {0}", document.name)}><X size={13} /></button>
            </div>
          ))}
        </div>
      ) : null}
      {attachedDocuments.some((document) => document.name === 'pasted-table.md' && !document.sourceFileId) ? (
        <div className="composer-tables" aria-label={ui("待发送表格")}>
          {attachedDocuments.map((document, index) => document.name === 'pasted-table.md' && !document.sourceFileId
            ? <PastedTablePreview key={`${editingQueuedMessageId ?? 'draft'}-${document.name}-${index}`} content={document.content} disabled={readingDocuments || sending} onChange={(content) => {
              const next = [...attachedDocumentsRef.current]
              if (!next[index]) return
              next[index] = { ...next[index], content }
              attachedDocumentsRef.current = next
              setAttachedDocuments(next)
            }} onRemove={() => {
              const next = attachedDocumentsRef.current.filter((_, currentIndex) => currentIndex !== index)
              attachedDocumentsRef.current = next
              setAttachedDocuments(next)
            }} />
            : null)}
        </div>
      ) : null}

    </>
  )
}
