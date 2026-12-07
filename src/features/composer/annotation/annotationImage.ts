// Canvas compositing adapted from T3 Code (MIT), commit
// 8f69a9a46d06a240c69e2e404ba86a043ef2e0d4, ImageAnnotationOverlay.tsx.
// Copyright (c) 2026 T3 Tools Inc. See LICENSE.t3.
// DevWisp: full-resolution PNG export, explicit failures and attachment limits.
import type { AnnotationMark, AnnotationPoint, AnnotationSize } from './annotationGeometry'

export function loadAnnotationImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => image.naturalWidth && image.naturalHeight
      ? resolve(image) : reject(new Error('图片尺寸无效，无法标注。'))
    image.onerror = () => reject(new Error('无法读取图片。远程图片可能已失效，或未允许跨域读取。'))
    image.src = src
  })
}

function drawingSurface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前设备无法创建图片画布。')
  return { canvas, context }
}

export function textAnnotation(text: string, anchor: AnnotationPoint, size: number, color: string, image: AnnotationSize): AnnotationMark | null {
  if (!text.trim()) return null
  const { context } = drawingSurface(1, 1)
  context.font = `600 ${size}px system-ui, sans-serif`
  const width = context.measureText(text).width
  const fitted = size * Math.min(1, Math.max(1, image.width - 4) / Math.max(1, width), Math.max(1, image.height - 4) / size)
  context.font = `600 ${fitted}px system-ui, sans-serif`
  return { kind: 'text', text, color, size: fitted,
    x: Math.max(2, Math.min(anchor.x, image.width - context.measureText(text).width - 2)),
    y: Math.max(2, Math.min(anchor.y, image.height - fitted * 1.2 - 2)) }
}

export async function exportAnnotatedImage(image: HTMLImageElement, name: string, marks: readonly AnnotationMark[]): Promise<File> {
  if (image.naturalWidth * image.naturalHeight > 64_000_000) throw new Error('图片像素过多，当前设备无法安全导出。请使用较小图片。')
  const { canvas, context } = drawingSurface(image.naturalWidth, image.naturalHeight)
  try {
    context.drawImage(image, 0, 0)
    context.lineCap = 'round'
    context.lineJoin = 'round'
    for (const mark of marks) {
      if (mark.kind === 'path') {
        context.strokeStyle = mark.color
        context.lineWidth = mark.width
        for (const path of [...(mark.segments ?? []), mark.path]) context.stroke(new Path2D(path))
      } else {
        context.font = `600 ${mark.size}px system-ui, sans-serif`
        context.textBaseline = 'top'
        context.textAlign = 'left'
        context.direction = 'ltr'
        context.lineWidth = mark.size / 7
        context.strokeStyle = '#191b20'
        context.strokeText(mark.text, mark.x, mark.y)
        context.fillStyle = mark.color
        context.fillText(mark.text, mark.x, mark.y)
      }
    }
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => value ? resolve(value) : reject(new Error('图片编码失败，标注仍保留，可重试。')), 'image/png')
    })
    if (blob.size > 8 * 1024 * 1024) throw new Error('标注后的图片超过 8 MB。请减少图片尺寸后重试。')
    const stem = name.replace(/\.[^.]+$/, '').replace(/-annotated$/, '') || 'image'
    return new File([blob], `${stem.slice(0, 460)}-annotated.png`, { type: 'image/png', lastModified: Date.now() })
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === 'SecurityError') throw new Error('图片未允许跨域导出。请下载原图后重新添加。')
    throw reason
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
