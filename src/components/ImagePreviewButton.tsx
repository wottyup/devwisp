import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'

interface PreviewImage {
  src: string
  name: string
}

interface ImagePreviewButtonProps extends PreviewImage {
  className?: string
  gallery?: readonly PreviewImage[]
  imageIndex?: number
}

export function ImagePreviewButton({ src, name, className = '', gallery, imageIndex = 0 }: ImagePreviewButtonProps) {
  useUiLanguage()
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const images = gallery?.length ? gallery : [{ src, name }]
  const currentIndex = Math.max(0, Math.min(selectedIndex ?? imageIndex, images.length - 1))
  const current = images[currentIndex]
  const open = selectedIndex !== null
  const multiple = images.length > 1

  const moveImage = useCallback((direction: number) => {
    setSelectedIndex((previous) => {
      const index = Math.max(0, Math.min(previous ?? imageIndex, images.length - 1))
      return Math.max(0, Math.min(index + direction, images.length - 1))
    })
  }, [imageIndex, images.length])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!open || !dialog) return
    if (!dialog.open) dialog.showModal()
    // A newly disabled navigation button can leave focus on the document body.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!dialog.open || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
      const targetDialog = event.target instanceof Element ? event.target.closest('dialog, [role="dialog"], [role="alertdialog"]') : null
      if (targetDialog && targetDialog !== dialog) return
      event.stopPropagation()
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return
      event.preventDefault()
      moveImage(event.key === 'ArrowLeft' ? -1 : 1)
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [open, moveImage])

  return <>
    <button className={`image-preview-button ${className}`.trim()} type="button" title={uiFormat("查看图片：{0}", name)} aria-label={uiFormat("查看图片：{0}", name)} onClick={() => setSelectedIndex(imageIndex)}>
      <img src={src} alt={name} />
    </button>
    {open ? createPortal(
      <dialog ref={dialogRef} className={`chat-image-dialog${multiple ? ' chat-image-dialog--gallery' : ''}`} aria-label={uiFormat("图片预览：{0}", current.name)} onClose={() => setSelectedIndex(null)} onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close() }}>
        <div className="chat-image-dialog__header">
          <span title={current.name}>{current.name}</span>
          {multiple ? <div className="chat-image-dialog__navigation">
            <button type="button" disabled={currentIndex === 0} aria-label={ui('上一张图片')} title={ui('上一张图片（←）')} aria-keyshortcuts="ArrowLeft" onClick={() => moveImage(-1)}><ChevronLeft size={20} /></button>
            <small role="status" aria-label={uiFormat('第 {0} 张，共 {1} 张图片', currentIndex + 1, images.length)}>{currentIndex + 1} / {images.length}</small>
            <button type="button" disabled={currentIndex === images.length - 1} aria-label={ui('下一张图片')} title={ui('下一张图片（→）')} aria-keyshortcuts="ArrowRight" onClick={() => moveImage(1)}><ChevronRight size={20} /></button>
          </div> : null}
          <button type="button" autoFocus aria-label={ui("关闭图片预览")} onClick={() => dialogRef.current?.close()}><X size={20} /></button>
        </div>
        <div className="chat-image-dialog__body"><img src={current.src} alt={current.name} /></div>
      </dialog>, document.body,
    ) : null}
  </>
}
