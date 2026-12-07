import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, FileText, X } from './common/Icons'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { type CodexDocumentAttachment, type CodexImageAttachment } from '../lib/devwispClient'
import { readMessageQuote } from '../lib/messageQuote'
import { ui, uiFormat, uiMessage } from '../lib/uiLanguage'
import { AttachmentPreview } from '../features/composer/attachments/AttachmentPreview'
import { PendingImageJobs, type AttachmentJobControls } from '../features/composer/attachments/AttachmentJobList'
import { ImagePreviewButton, type PreviewImage } from './ImagePreviewButton'
import { PastedTablePreview } from './PastedTablePreview'
import { MessageQuoteCard } from './MessageQuoteCard'

export interface ComposerAttachmentsProps {
  attachedDocuments: CodexDocumentAttachment[]
  attachedDocumentsRef: RefObject<CodexDocumentAttachment[]>
  attachedImages: CodexImageAttachment[]
  attachedImagesRef: RefObject<CodexImageAttachment[]>
  pendingImages?: AttachmentJobControls
  attachmentError: string | null
  editingQueuedMessageId: string | null
  readingDocuments: boolean
  readingImages: boolean
  sending: boolean
  setAttachedDocuments: Dispatch<SetStateAction<CodexDocumentAttachment[]>>
  updateAttachedImages: (next: CodexImageAttachment[], persist?: boolean) => void
  onAnnotateImage?: (image: PreviewImage, index: number, trigger: HTMLButtonElement | null) => void
  originalFiles: Map<string, File>
  onForgetOriginal: (id: string) => void
  onForgetImage: (image: CodexImageAttachment) => void
  token: string
}

export function ComposerAttachments({
  attachedDocuments, attachedDocumentsRef, attachedImages, attachedImagesRef, attachmentError,
  editingQueuedMessageId, readingDocuments, readingImages, sending, setAttachedDocuments,
  updateAttachedImages, onAnnotateImage, originalFiles, onForgetOriginal, onForgetImage, token, pendingImages,
}: ComposerAttachmentsProps) {
  const previewImages = attachedImages.map(image => ({ src: 'data:' + image.mediaType + ';base64,' + image.data, name: image.name }))
  // Applying a durable draft and deleting its recovery job finish separately.
  // Keep one thumbnail slot per image throughout that handoff.
  const pendingJobs = pendingImages?.jobs.filter(job => job.kind === 'image' && job.phase !== 'applied'
    && !(job.phase === 'ready' && job.image && attachedImages.some(image => image.name === job.image!.name
      && image.mediaType === job.image!.mediaType && image.data === job.image!.data))) ?? []
  function moveImage(from: number, to: number) {
    const images = [...attachedImagesRef.current]
    if (from < 0 || to < 0 || from >= images.length || to >= images.length || from === to || sending) return
    const [image] = images.splice(from, 1); images.splice(to, 0, image)
    updateAttachedImages(images)
  }
  function moveDocument(from: number, to: number) {
    const documents = [...attachedDocumentsRef.current]
    if (from < 0 || to < 0 || from >= documents.length || to >= documents.length || from === to || sending) return
    const [document] = documents.splice(from, 1); documents.splice(to, 0, document)
    attachedDocumentsRef.current = documents
    setAttachedDocuments(documents)
  }
  function removeDocument(index: number) {
    const document = attachedDocumentsRef.current[index]
    if (document?.localId) onForgetOriginal(document.localId)
    const next = attachedDocumentsRef.current.filter((_, currentIndex) => currentIndex !== index)
    attachedDocumentsRef.current = next
    setAttachedDocuments(next)
  }
  return <>
    {attachedImages.length > 0 || pendingJobs.length > 0 ? <div className="composer-images" aria-label={ui('待发送图片')}>
      {attachedImages.map((image, index) => <span className="composer-image" key={image.name + '-' + index}
        draggable={!sending && attachedImages.length > 1}
        onDragStart={event => event.dataTransfer.setData('application/x-devwisp-image-index', String(index))}
        onDragOver={event => { if (event.dataTransfer.types.includes('application/x-devwisp-image-index')) event.preventDefault() }}
        onDrop={event => { const from = event.dataTransfer.getData('application/x-devwisp-image-index'); if (from) { event.preventDefault(); event.stopPropagation(); moveImage(Number(from), index) } }}>
        <ImagePreviewButton src={'data:' + image.mediaType + ';base64,' + image.data} name={image.name} gallery={previewImages} imageIndex={index} onAnnotate={sending || readingImages ? undefined : onAnnotateImage} />
        <button className="composer-image__remove" type="button" disabled={sending} onClick={() => {
          const current = attachedImagesRef.current[index]
          if (current) onForgetImage(current)
          updateAttachedImages(attachedImagesRef.current.filter((_, currentIndex) => currentIndex !== index))
        }} aria-label={uiFormat('移除图片 {0}', image.name)}><X size={12} /></button>
        {attachedImages.length > 1 ? <span className="composer-image__order">
          <button type="button" disabled={sending || index === 0} onClick={() => moveImage(index, index - 1)} aria-label={uiFormat('向前移动图片 {0}', image.name)}><ArrowLeft size={12} /></button>
          <button type="button" disabled={sending || index === attachedImages.length - 1} onClick={() => moveImage(index, index + 1)} aria-label={uiFormat('向后移动图片 {0}', image.name)}><ArrowRight size={12} /></button>
        </span> : null}
      </span>)}
      {pendingImages ? <PendingImageJobs {...pendingImages} jobs={pendingJobs} /> : null}
    </div> : null}
    {attachmentError ? <p className="attachment-error" role="alert">{uiMessage(attachmentError)}</p> : null}
    {attachedDocuments.length > 0 ? <div className="composer-attachment-list" aria-label={ui('待发送文档')}>
      {attachedDocuments.map((document, index) => {
        const quote = readMessageQuote(document)
        const table = !quote && document.name === 'pasted-table.md' && !document.sourceFileId
        return <div className="composer-attachment-entry" key={document.localId ?? document.name + '-' + index}
          draggable={!sending && attachedDocuments.length > 1}
          onDragStart={event => event.dataTransfer.setData('application/x-devwisp-document-index', String(index))}
          onDragOver={event => { if (event.dataTransfer.types.includes('application/x-devwisp-document-index')) event.preventDefault() }}
          onDrop={event => { const from = event.dataTransfer.getData('application/x-devwisp-document-index'); if (from) { event.preventDefault(); event.stopPropagation(); moveDocument(Number(from), index) } }}>
          {quote ? <div className="composer-quotes" aria-label={ui('待发送引用')}>
            <MessageQuoteCard document={document} disabled={readingDocuments || sending}
              onChange={updated => {
                const next = [...attachedDocumentsRef.current]
                if (!next[index]) return
                next[index] = { ...updated, ...(document.localId ? { localId: document.localId } : {}) }
                attachedDocumentsRef.current = next; setAttachedDocuments(next)
              }} onRemove={() => removeDocument(index)} />
          </div> : table ? <div className="composer-tables" aria-label={ui('待发送表格')}>
            <PastedTablePreview key={(editingQueuedMessageId ?? 'draft') + '-' + document.name + '-' + index} content={document.content} collapsible disabled={readingDocuments || sending}
              onChange={content => {
                const next = [...attachedDocumentsRef.current]
                if (!next[index]) return
                next[index] = { ...next[index], content }
                attachedDocumentsRef.current = next; setAttachedDocuments(next)
              }} onRemove={() => removeDocument(index)} />
          </div> : <div className="composer-documents">
            <div className="composer-document">
              <FileText size={16} />
              <span><strong>{document.name}</strong><small>{document.sourceFileId ? ui('原始文件 · Codex 将读取原件') : uiFormat('{0} 个字符 · 已提取文字', document.content.length.toLocaleString())}</small></span>
              <AttachmentPreview attachment={document} original={document.localId ? originalFiles.get(document.localId) : undefined} token={token} />
              <button type="button" disabled={sending} onClick={() => removeDocument(index)} aria-label={uiFormat('移除文档 {0}', document.name)}><X size={13} /></button>
            </div>
          </div>}
          {attachedDocuments.length > 1 ? <div className="composer-attachment-entry__order">
            <button type="button" disabled={sending || index === 0} onClick={() => moveDocument(index, index - 1)} aria-label={uiFormat('向上移动附件 {0}', document.name)}><ArrowUp size={13} /></button>
            <button type="button" disabled={sending || index === attachedDocuments.length - 1} onClick={() => moveDocument(index, index + 1)} aria-label={uiFormat('向下移动附件 {0}', document.name)}><ArrowDown size={13} /></button>
          </div> : null}
        </div>
      })}
    </div> : null}
  </>
}
