import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { ui, uiFormat, useUiLanguage } from '../../../lib/uiLanguage'

export function PdfAttachmentPreview({ blob }: { blob: Blob }) {
  useUiLanguage()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [document, setDocument] = useState<PDFDocumentProxy>()
  const [pageNumber, setPageNumber] = useState(1)
  const [loading, setLoading] = useState(true)
  const [rendering, setRendering] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let task: ReturnType<typeof import('pdfjs-dist').getDocument> | undefined
    setDocument(undefined); setPageNumber(1); setLoading(true); setError('')
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist')
        const data = new Uint8Array(await blob.arrayBuffer())
        if (!active) return
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
        task = pdfjs.getDocument({ data })
        const result = await task.promise
        if (active) setDocument(result)
      } catch {
        if (active) setError('无法预览 PDF，可下载原件。')
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => { active = false; void task?.destroy().catch(() => undefined) }
  }, [blob])

  useEffect(() => {
    if (!document || !canvas.current) return
    let active = true
    let task: RenderTask | undefined
    const element = canvas.current
    setRendering(true); setError('')
    void (async () => {
      try {
        const page = await document.getPage(pageNumber)
        if (!active) return
        const original = page.getViewport({ scale: 1 })
        const scale = Math.min(2, 1200 / original.width, 1800 / original.height)
        const viewport = page.getViewport({ scale })
        const context = element.getContext('2d')
        if (!context || !Number.isFinite(scale) || scale <= 0) throw new Error('Invalid PDF page')
        element.width = Math.ceil(viewport.width); element.height = Math.ceil(viewport.height)
        task = page.render({ canvas: element, canvasContext: context, viewport })
        await task.promise
        if (active) element.dataset.rendered = 'true'
      } catch {
        if (active) setError('无法预览 PDF，可下载原件。')
      } finally {
        if (active) setRendering(false)
      }
    })()
    return () => { active = false; delete element.dataset.rendered; task?.cancel() }
  }, [document, pageNumber])

  if (!document) return <p role="status">{ui(loading ? '正在读取 PDF…' : error || '无法预览 PDF，可下载原件。')}</p>
  return <div className="attachment-pdf">
    <div className="attachment-pdf__controls">
      <button type="button" disabled={pageNumber <= 1 || rendering} onClick={() => setPageNumber(pageNumber - 1)}>{ui('上一页')}</button>
      <span>{uiFormat('第 {0} / {1} 页', pageNumber, document.numPages)}</span>
      <button type="button" disabled={pageNumber >= document.numPages || rendering} onClick={() => setPageNumber(pageNumber + 1)}>{ui('下一页')}</button>
    </div>
    {error ? <p role="status">{ui(error)}</p> : null}
    {rendering ? <p role="status">{ui('正在显示 PDF…')}</p> : null}
    <canvas ref={canvas} aria-label={uiFormat('PDF 第 {0} 页', pageNumber)} />
  </div>
}
