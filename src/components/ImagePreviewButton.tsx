import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Pencil } from './common/Icons'
import { annotationUi } from '../features/composer/annotation/annotationCopy'
import { Drawer } from './common/Drawer'
import './ImagePreviewButton.css'

export interface PreviewImage {
  src: string
  name: string
}

interface ImagePreviewButtonProps extends PreviewImage {
  className?: string
  gallery?: readonly PreviewImage[]
  imageIndex?: number
  onAnnotate?: (image: PreviewImage, imageIndex: number, trigger: HTMLButtonElement | null) => void
}

export function ImagePreviewButton({ src, name, className = '', gallery, imageIndex = 0, onAnnotate }: ImagePreviewButtonProps) {
  useUiLanguage()
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  const pendingAnnotation = useRef<(() => void) | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const images = gallery?.length ? gallery : [{ src, name }]
  const currentIndex = Math.max(0, Math.min(selectedIndex ?? imageIndex, images.length - 1))
  const current = images[currentIndex]
  const multiple = images.length > 1

  const moveImage = useCallback((direction: number) => {
    setSelectedIndex((previous) => {
      const index = Math.max(0, Math.min(previous ?? imageIndex, images.length - 1))
      return Math.max(0, Math.min(index + direction, images.length - 1))
    })
  }, [imageIndex, images.length])

  useEffect(() => {
    if (!open) return
    // A newly disabled navigation button can leave focus on the document body.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const targetDialog = event.target instanceof Element ? event.target.closest('dialog, [role="dialog"], [role="alertdialog"]') : null
      if (targetDialog && targetDialog !== contentRef.current?.closest('[role="dialog"]')) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], [role="separator"]')) return
      event.stopPropagation()
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return
      event.preventDefault()
      moveImage(event.key === 'ArrowLeft' ? -1 : 1)
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [open, moveImage])

  return <>
    <button ref={triggerRef} className={`image-preview-button ${className}`.trim()} type="button" data-tooltip={uiFormat("查看图片：{0}", name)} aria-label={uiFormat("查看图片：{0}", name)} onClick={() => { setSelectedIndex(imageIndex); setOpen(true) }}>
      <img src={src} alt={name} />
    </button>
    {selectedIndex !== null ? <Drawer open={open} placement="center" title={uiFormat('图片预览：{0}', current.name)} closeLabel={ui('关闭图片预览')}
      className="app-drawer--panel image-preview-drawer" defaultWidth={1000} widthStorageKey="devwisp.drawer-width.image-preview.v1" maximizable
      returnFocusRef={triggerRef} onClose={() => setOpen(false)} onCloseComplete={() => {
        setSelectedIndex(null)
        const annotate = pendingAnnotation.current
        pendingAnnotation.current = null
        if (annotate) annotate()
        else triggerRef.current?.focus({ preventScroll: true })
      }} header={<div className="image-preview-drawer__heading">
        <span data-tooltip={current.name}>{current.name}</span>
        <div className="image-preview-drawer__actions">
          {onAnnotate ? <button type="button" className="image-annotation-trigger" onClick={() => {
            const selected = current, index = currentIndex
            pendingAnnotation.current = () => onAnnotate(selected, index, triggerRef.current)
            setOpen(false)
          }}><Pencil size={16} />{annotationUi('标注')}</button> : null}
          {multiple ? <div className="image-preview-drawer__navigation">
            <button type="button" disabled={currentIndex === 0} aria-label={ui('上一张图片')} data-tooltip={ui('上一张图片（←）')} aria-keyshortcuts="ArrowLeft" onClick={() => moveImage(-1)}><ChevronLeft size={20} /></button>
            <small role="status" aria-label={uiFormat('第 {0} 张，共 {1} 张图片', currentIndex + 1, images.length)}>{currentIndex + 1} / {images.length}</small>
            <button type="button" disabled={currentIndex === images.length - 1} aria-label={ui('下一张图片')} data-tooltip={ui('下一张图片（→）')} aria-keyshortcuts="ArrowRight" onClick={() => moveImage(1)}><ChevronRight size={20} /></button>
          </div> : null}
        </div>
      </div>}>
      <div ref={contentRef} className="image-preview-drawer__body"><img src={current.src} alt={current.name} /></div>
    </Drawer> : null}
  </>
}
