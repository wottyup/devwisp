// Arrow geometry adapted from T3 Code (MIT), commit
// 8f69a9a46d06a240c69e2e404ba86a043ef2e0d4, ImageAnnotationOverlay.tsx.
// Copyright (c) 2026 T3 Tools Inc. See LICENSE.t3.
// DevWisp: natural-image coordinates, rectangles and reversible history.
export interface AnnotationPoint { x: number; y: number }
export interface AnnotationSize { width: number; height: number }
export interface AnnotationRect extends AnnotationPoint, AnnotationSize {}
export type AnnotationTool = 'rectangle' | 'arrow' | 'brush' | 'text' | 'pan'
export type AnnotationMark =
  | { kind: 'path'; path: string; segments?: readonly string[]; color: string; width: number }
  | { kind: 'text'; x: number; y: number; text: string; color: string; size: number }

export function imagePoint(client: AnnotationPoint, bounds: AnnotationRect, image: AnnotationSize): AnnotationPoint {
  return {
    x: Math.max(0, Math.min(image.width, (client.x - bounds.x) * image.width / bounds.width)),
    y: Math.max(0, Math.min(image.height, (client.y - bounds.y) * image.height / bounds.height)),
  }
}

export function rectanglePath(from: AnnotationPoint, to: AnnotationPoint) {
  return `M ${from.x} ${from.y} L ${to.x} ${from.y} L ${to.x} ${to.y} L ${from.x} ${to.y} Z`
}

export function arrowPath(from: AnnotationPoint, to: AnnotationPoint, width: number) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length < width) return ''
  const angle = Math.atan2(dy, dx)
  const head = Math.min(width * 4.5, length * 0.65)
  const headPoint = (a: number) => ({ x: to.x - head * Math.cos(a), y: to.y - head * Math.sin(a) })
  const left = headPoint(angle - Math.PI / 7)
  const right = headPoint(angle + Math.PI / 7)
  return `M ${from.x} ${from.y} L ${to.x} ${to.y} M ${left.x} ${left.y} L ${to.x} ${to.y} L ${right.x} ${right.y}`
}

export interface AnnotationHistory {
  past: readonly (readonly AnnotationMark[])[]
  present: readonly AnnotationMark[]
  future: readonly (readonly AnnotationMark[])[]
}
export const emptyAnnotationHistory: AnnotationHistory = { past: [], present: [], future: [] }
export function changeAnnotations(history: AnnotationHistory, marks: readonly AnnotationMark[]): AnnotationHistory {
  return { past: [...history.past, history.present], present: marks, future: [] }
}
export function undoAnnotation(history: AnnotationHistory): AnnotationHistory {
  if (!history.past.length) return history
  return { past: history.past.slice(0, -1), present: history.past.at(-1)!, future: [history.present, ...history.future] }
}
export function redoAnnotation(history: AnnotationHistory): AnnotationHistory {
  if (!history.future.length) return history
  return { past: [...history.past, history.present], present: history.future[0], future: history.future.slice(1) }
}
