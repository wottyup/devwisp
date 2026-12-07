import { sha256 } from '../review/sha256'
import type { CodexDocumentAttachment, CodexImageAttachment } from '../../lib/devwispClient'

export const planFence = 'devwisp-plans'
export const maxPlanCharacters = 250_000
export const maxPlanCommentCharacters = 5_000
export interface Plan {
  id: string
  title: string
  description: string
  preview: { kind: 'html'; content: string } | { kind: 'image'; path: string } | { kind: 'none'; reason: string }
}
export interface PlanSet { schema: 1; id: string; version: string; title: string; plans: Plan[] }
export interface PlanSource { threadId: string; messageId: string; turnId?: string }
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number): v is string => typeof v === 'string' && Boolean(v.trim()) && v.length <= max
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(v)
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(key => allowed.includes(key))

/** Invalid or future schemas stay visible as ordinary source, without partial guesses. */
export function readPlanSet(raw: string): PlanSet | null {
  if (raw.length > maxPlanCharacters) return null
  try {
    const v: unknown = JSON.parse(raw)
    if (!object(v) || !keys(v, ['schema', 'id', 'version', 'title', 'plans']) || v.schema !== 1 || !id(v.id) || !id(v.version)
      || !text(v.title, 160) || !Array.isArray(v.plans) || !v.plans.length || v.plans.length > 4) return null
    const plans: Plan[] = []
    for (const p of v.plans) {
      if (!object(p) || !keys(p, ['id', 'title', 'description', 'preview']) || !id(p.id) || !text(p.title, 120)
        || typeof p.description !== 'string' || p.description.length > 2_000 || !object(p.preview)) return null
      const r = p.preview
      let preview: Plan['preview']
      if (r.kind === 'html' && keys(r, ['kind', 'content']) && text(r.content, 100_000)) preview = { kind: 'html', content: r.content }
      else if (r.kind === 'image' && keys(r, ['kind', 'path']) && text(r.path, 4_096)
        && !/[\x00-\x1f]/.test(r.path) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(r.path) && !/^(?:data|javascript|blob):/i.test(r.path)) preview = { kind: 'image', path: r.path }
      else if (r.kind === 'none' && keys(r, ['kind', 'reason']) && text(r.reason, 500)) preview = { kind: 'none', reason: r.reason }
      else return null
      if (plans.some(plan => plan.id === p.id)) return null
      plans.push({ id: p.id, title: p.title, description: p.description, preview })
    }
    return { schema: 1, id: v.id, version: v.version, title: v.title, plans }
  } catch { return null }
}

/** Scan only closed top-level fences; retain original offsets and line endings. */
function planFences(text: string): Array<{ raw: string; from: number; to: number }> {
  if (!text.includes(planFence)) return []
  const lines = [...text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)].filter(match => match[0].length)
    .map(match => ({ text: match[0].replace(/[\r\n]+$/, ''), from: match.index, to: match.index + match[0].length }))
  const result: Array<{ raw: string; from: number; to: number }> = []
  for (let i = 0; i < lines.length; i++) {
    const start = /^ {0,3}(`{3,}|~{3,})([^`~]*)$/.exec(lines[i].text)
    if (!start) continue
    const end = new RegExp(`^ {0,3}${start[1][0]}{${start[1].length},}\\s*$`)
    const opener = i, from = ++i
    while (i < lines.length && !end.test(lines[i].text)) i++
    if (i === lines.length || start[2].trim() !== planFence) continue
    result.push({ raw: lines.slice(from, i).map(line => line.text).join('\n'), from: lines[opener].from, to: lines[i].to })
  }
  return result
}

/** Recognize only valid proposals; conflicting same-version blocks stay source. */
export function planSetsFromText(text: string): PlanSet[] {
  const candidates = planFences(text).map(block => readPlanSet(block.raw)).filter((value): value is PlanSet => value !== null)
  const result: PlanSet[] = []
  for (const value of candidates) {
    const same = candidates.filter(other => other.id === value.id && other.version === value.version)
    if (same.some(other => JSON.stringify(other) !== JSON.stringify(value))) continue
    if (!result.some(other => other.id === value.id && other.version === value.version)) result.push(value)
  }
  return result.slice(0, 3)
}

export function planBlockHandled(raw: string, sets: PlanSet[]) {
  const parsed = readPlanSet(raw)
  return parsed !== null && sets.some(set => JSON.stringify(set) === JSON.stringify(parsed))
}
export function withoutHandledPlanBlocks(text: string, sets: PlanSet[]) {
  if (!sets.length) return text
  let result = '', cursor = 0
  for (const block of planFences(text)) {
    if (!planBlockHandled(block.raw, sets)) continue
    result += text.slice(cursor, block.from); cursor = block.to
  }
  return result + text.slice(cursor)
}
export const planRevision = (set: PlanSet) => sha256(JSON.stringify(set))

export interface PlanSelectionMetadata extends PlanSource {
  setId: string; version: string; revision: string; planId: string; title: string; comment: string
  previewRevision?: string
}
export const planImageRevision = (image: CodexImageAttachment) => sha256(`${image.mediaType}:${image.data}`)
export function planSelectionDocument(set: PlanSet, plan: Plan, source: PlanSource, revision: string, comment: string, requestId: string, previewRevision?: string): CodexDocumentAttachment {
  if (Array.from(comment).length > maxPlanCommentCharacters) throw new Error('方案意见不能超过 5,000 个字符。')
  const metadata: PlanSelectionMetadata = { ...source, setId: set.id, version: set.version, revision, planId: plan.id, title: plan.title, comment, ...(previewRevision ? { previewRevision } : {}) }
  const header = JSON.stringify(metadata).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
  const preview = plan.preview.kind === 'html' ? `\n\n## Selected static HTML\n\n${plan.preview.content}`
    : plan.preview.kind === 'image' ? `\n\nPreview source: ${plan.preview.path}\nThe displayed image snapshot is attached separately.` : `\n\nPreview unavailable: ${plan.preview.reason}`
  return { name: `plan-selection-${requestId}.md`, content: `<!-- devwisp-plan-selection:v1 ${header} -->\n# Selected plan: ${plan.title}\n\nPlan set: ${set.id}\nVersion: ${set.version}\nPlan: ${plan.id}\nRevision: ${revision}\n\n${plan.description}\n\n## Feedback\n\n${comment || 'Continue with this plan.'}${preview}` }
}
export function readPlanSelection(document: Pick<CodexDocumentAttachment, 'name' | 'content' | 'sourceFileId'>): PlanSelectionMetadata | null {
  if (document.sourceFileId || !/^plan-selection-[a-zA-Z0-9-]+\.md$/.test(document.name)) return null
  const match = /^<!-- devwisp-plan-selection:v1 ([^\n]+) -->\n# Selected plan: /.exec(document.content)
  // Angle brackets expand to six characters inside the JSON comment envelope.
  // Keep all valid 5,000-character feedback readable after sending and refresh.
  if (!match || match[1].length > 60_000) return null
  try {
    const v = JSON.parse(match[1])
    return object(v) && id(v.setId) && id(v.version) && id(v.planId) && text(v.title, 120)
      && text(v.threadId, 512) && text(v.messageId, 512) && /^[a-f0-9]{64}$/.test(String(v.revision))
      && (v.previewRevision === undefined || /^[a-f0-9]{64}$/.test(String(v.previewRevision)))
      && typeof v.comment === 'string' && Array.from(v.comment).length <= maxPlanCommentCharacters
      ? v as unknown as PlanSelectionMetadata : null
  } catch { return null }
}

export function checkedPlanImage(value: { mediaType: string; data: string }, name: string): CodexImageAttachment {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(value.mediaType)
    || !value.data || value.data.length > 11_184_812 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(value.data)) throw new Error('预览图片不可用，请使用 8 MB 以内的 PNG、JPEG、WebP 或 GIF。')
  return { name, mediaType: value.mediaType as CodexImageAttachment['mediaType'], data: value.data }
}

export const planRequestDocument: CodexDocumentAttachment = {
  name: 'plan-preview-guide.md',
  content: `# DevWisp static plan previews (v1)\n\nProvide 2–3 distinct visual proposals for the user's current task. Do not implement the selected design yet. Return a CLOSED fenced code block with the language devwisp-plans and strictly valid JSON in this format:\n\n${JSON.stringify({ schema: 1, id: 'page-design', version: '1', title: 'Page design proposals', plans: [{ id: 'focused', title: 'Focused workspace', description: 'Explain the visual approach and tradeoffs.', preview: { kind: 'html', content: '<style>body{background:#f7f4ed;color:#253229;padding:24px}</style><h1>Example page</h1><p>Replace this sample with a complete proposal.</p>' } }] }, null, 2)}\n\nUse a unique stable set id and plan id, and increment version when revising. Each set has 1–4 plans. title, description and preview text should use the user's language. HTML previews must be self-contained static HTML/CSS, no scripts, forms, network dependencies, fonts or remote images. Inline raster data images are allowed. A local generated screenshot may instead use preview:{"kind":"image","path":"/absolute/path/to/existing.png"}. Do not invent file paths or screenshot results. If you cannot provide a preview, use {"kind":"none","reason":"Explain what is missing"}. Max 100,000 characters per HTML, 250,000 per JSON block. Never include authentication tokens. User selections arrive as a plan-selection-*.md attachment containing exact set, plan, version, revision, original source and feedback; image selections include the displayed image snapshot. Continue the selected version using that source, and keep the other proposals available.`,
}
