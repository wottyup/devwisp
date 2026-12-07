import { previewRequestId, type PreviewSession } from './client'

export interface PreviewRect { x: number; y: number; width: number; height: number }
export interface PreviewDocument {
  documentId: string
  url: string
  viewport: { width: number; height: number; scrollX: number; scrollY: number; scale: number }
}
export interface PreviewSelection extends PreviewDocument {
  requestId: string
  kind: 'element' | 'region'
  rect: PreviewRect
  text?: string
  selector?: string
}
export interface FeedbackTarget {
  scope: string
  identity: string
  connectionId: string
  /** Supplied by the host: actual workspace/thread/pane/draft identity, never guessed. */
  context?: Readonly<Record<string, string>>
}
export interface PreviewFeedbackCommand {
  requestId: string
  target: FeedbackTarget
  source: PreviewSelection
  comment: string
  image: File
  capturedAt: number
}
export type FeedbackReceipt = { status: 'accepted' | 'unconfirmed' | 'rejected'; reason?: string }
export interface FeedbackDraftBinding extends FeedbackTarget {
  validate: () => boolean | Promise<boolean>
  /** Atomic image + context append. Stable requestId must deduplicate/check unknown receipts. No send. */
  append: (command: PreviewFeedbackCommand) => Promise<FeedbackReceipt>
}
export interface PreviewFeedbackHost { captureDraft: () => FeedbackDraftBinding }

export class PreviewFeedbackError extends Error {
  constructor(readonly code: string) { super(code) }
}

const finite = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
const text = (value: unknown, limit: number) => typeof value === 'string' && value.length > 0 && value.length <= limit

/** No selectors are evaluated in the parent. All page-provided fields are untrusted text. */
export function readFeedbackMessage(event: MessageEvent, frame: Window | null, session: PreviewSession): {
  type: 'feedback-ready' | 'feedback-selection' | 'feedback-invalidated' | 'feedback-cancelled' | 'feedback-prepared'
  document: PreviewDocument
  selection?: PreviewSelection
  requestId?: string
} | null {
  const value = event.data
  if (!frame || event.source !== frame || event.origin !== 'null' || !value || typeof value !== 'object' || Array.isArray(value)
    || value.channel !== 'devwisp-preview' || value.sessionId !== session.id || value.token !== session.bridgeToken
    || !['feedback-ready', 'feedback-selection', 'feedback-invalidated', 'feedback-cancelled', 'feedback-prepared'].includes(value.type)) return null
  const d = value.document, v = d?.viewport
  if (!d || !text(d.documentId, 128) || !text(d.url, 4096) || !v
    || !finite(v.width, 1, 100000) || !finite(v.height, 1, 100000) || !finite(v.scrollX, -10000000, 10000000)
    || !finite(v.scrollY, -10000000, 10000000) || !finite(v.scale, .1, 20)) return null
  try { if (new URL(d.url).origin !== new URL(session.address).origin) return null } catch { return null }
  const document: PreviewDocument = { documentId: d.documentId, url: d.url, viewport: { width: v.width, height: v.height, scrollX: v.scrollX, scrollY: v.scrollY, scale: v.scale } }
  if (value.type !== 'feedback-selection') {
    if (value.requestId !== undefined && !text(value.requestId, 128)) return null
    return { type: value.type, document, requestId: value.requestId }
  }
  const s = value.selection, r = s?.rect
  if (!s || !text(s.requestId, 128) || !['element', 'region'].includes(s.kind) || !r
    || !finite(r.x, 0, v.width) || !finite(r.y, 0, v.height) || !finite(r.width, 1, v.width) || !finite(r.height, 1, v.height)
    || r.x + r.width > v.width + 1 || r.y + r.height > v.height + 1
    || s.text !== undefined && (typeof s.text !== 'string' || s.text.length > 1500)
    || s.selector !== undefined && !text(s.selector, 512)) return null
  return { type: value.type, document, selection: { ...document, requestId: s.requestId, kind: s.kind,
    rect: { x: r.x, y: r.y, width: r.width, height: r.height }, text: s.text, selector: s.selector } }
}

export function bindFeedbackDraft(binding: FeedbackDraftBinding, connectionId: string): FeedbackDraftBinding {
  if (!binding.scope || !binding.identity || binding.connectionId !== connectionId) throw new PreviewFeedbackError('feedback-target-invalid')
  return Object.freeze({ scope: binding.scope, identity: binding.identity, connectionId: binding.connectionId,
    context: binding.context ? Object.freeze({ ...binding.context }) : undefined, validate: binding.validate, append: binding.append })
}

export function feedbackCommand(binding: FeedbackDraftBinding, selection: PreviewSelection, comment: string, image: File): PreviewFeedbackCommand {
  if (image.type !== 'image/png' || !image.size || image.size > 8 * 1024 * 1024) throw new PreviewFeedbackError('capture-invalid')
  if (comment.length > 3500) throw new PreviewFeedbackError('comment-too-long')
  const { validate: _validate, append: _append, ...target } = binding
  const source = Object.freeze({ ...selection, viewport: Object.freeze({ ...selection.viewport }), rect: Object.freeze({ ...selection.rect }) })
  return Object.freeze({ requestId: previewRequestId(), target: Object.freeze(target), source, comment, image, capturedAt: Date.now() })
}

/** Clip is in top-page viewport CSS pixels, so host bridges can capture actual screen pixels. */
export function feedbackClip(selection: PreviewSelection, frame: HTMLElement): PreviewRect {
  // The page reports its viewport, but that report must never permit capturing
  // neighboring app UI outside the real iframe content box.
  if (Math.abs(selection.viewport.width - frame.clientWidth) > 1 || Math.abs(selection.viewport.height - frame.clientHeight) > 1
    || selection.rect.x < 0 || selection.rect.y < 0 || selection.rect.x + selection.rect.width > frame.clientWidth
    || selection.rect.y + selection.rect.height > frame.clientHeight) throw new PreviewFeedbackError('selection-changed')
  const box = frame.getBoundingClientRect(), sx = box.width / frame.clientWidth, sy = box.height / frame.clientHeight
  const rect = { x: box.x + selection.rect.x * sx, y: box.y + selection.rect.y * sy,
    width: selection.rect.width * sx, height: selection.rect.height * sy }
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.x < 0 || rect.y < 0
    || rect.x + rect.width > innerWidth || rect.y + rect.height > innerHeight) throw new PreviewFeedbackError('selection-not-visible')
  for (let parent = frame.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent), bounds = parent.getBoundingClientRect()
    const sx = bounds.width / parent.offsetWidth, sy = bounds.height / parent.offsetHeight
    const left = bounds.left + parent.clientLeft * sx, top = bounds.top + parent.clientTop * sy
    if (style.overflowX !== 'visible' && (rect.x < left - 1 || rect.x + rect.width > left + parent.clientWidth * sx + 1)
      || style.overflowY !== 'visible' && (rect.y < top - 1 || rect.y + rect.height > top + parent.clientHeight * sy + 1)) throw new PreviewFeedbackError('selection-not-visible')
  }
  return rect
}
