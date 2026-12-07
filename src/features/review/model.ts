import type { ExecutionTarget } from '../execution/types'
import { createId } from '../../lib/createId'
import { sha256 } from './sha256'

export interface ReviewTarget extends ExecutionTarget { draftScopeId: string }
export type DiffSide = 'old' | 'new' | 'file'
export interface ReviewLine { kind: 'context' | 'added' | 'deleted'; text: string; oldLine: number | null; newLine: number | null }
export interface ReviewHunk { id: string; header: string; lines: ReviewLine[] }
export interface ReviewFile {
  id: string
  path: string
  oldPath: string | null
  kind: 'added' | 'modified' | 'deleted' | 'renamed' | 'binary'
  version: string
  availability: 'available' | 'unavailable' | 'binary'
  added: number | null
  deleted: number | null
  hunks: ReviewHunk[]
  patch: string | null
  content: string | null
}
export interface ChangeSnapshot {
  id: string
  target: ReviewTarget
  source: { threadId: string; turnId: string | null; messageId: string | null; sequence?: number | null }
  baseline: { kind: 'recorded-turn' | 'commit' | 'branch' | 'file-selection'; ref: string | null }
  capturedAt: string
  files: ReviewFile[]
}
export interface CaptureFile {
  path: string
  oldPath?: string | null
  kind: ReviewFile['kind']
  patch?: string | null
  content?: string | null
  /** Leave missing counts unknown. Zero is a real recorded count. */
  added?: number | null
  deleted?: number | null
}
export interface ReviewAnchor {
  /** Omitted on existing line comments; file feedback has no invented line range. */
  scope?: 'file'
  snapshotId: string
  fileId: string
  fileVersion: string
  hunkId: string
  side: DiffSide
  startLine: number
  endLine: number
  excerpt: string
}
export interface ReviewComment {
  id: string
  target: ReviewTarget
  anchor: ReviewAnchor
  note: string
  revision: number
  updatedAt: string
}

export function reviewScope(target: ReviewTarget) {
  // Separate workspace identity from the target draft (including new-chat drafts).
  return JSON.stringify([target.connectionId, target.machineId, target.workspaceId, target.cwd, target.threadId, target.windowId, target.draftScopeId])
}

async function digest(value: unknown) {
  return sha256(JSON.stringify(value))
}

/** Strictly parse recorded unified hunks; malformed/partial data stays unavailable. */
export async function parseRecordedPatch(patch: string): Promise<ReviewHunk[] | null> {
  const result: ReviewHunk[] = []
  let current: ReviewHunk | null = null
  let oldLine = 0, newLine = 0, oldRemaining = 0, newRemaining = 0
  const complete = () => !current || (oldRemaining === 0 && newRemaining === 0)
  for (const line of patch.replace(/\r\n/g, '\n').split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*$/.exec(line)
    if (header) {
      if (!complete()) return null
      oldLine = Number(header[1]); newLine = Number(header[3])
      oldRemaining = header[2] === undefined ? 1 : Number(header[2])
      newRemaining = header[4] === undefined ? 1 : Number(header[4])
      current = { id: '', header: line, lines: [] }
      result.push(current)
    } else if (line.startsWith('\\ No newline at end of file')) {
      continue
    } else if (current && !complete()) {
      const kind = line[0] === '+' ? 'added' : line[0] === '-' ? 'deleted' : line[0] === ' ' ? 'context' : null
      if (!kind) return null
      current.lines.push({ kind, text: line.slice(1), oldLine: kind === 'added' ? null : oldLine++, newLine: kind === 'deleted' ? null : newLine++ })
      if (kind !== 'added') oldRemaining--
      if (kind !== 'deleted') newRemaining--
      if (oldRemaining < 0 || newRemaining < 0) return null
    } else if (current && /^[ +\-]/.test(line) && !line.startsWith('--- ') && !line.startsWith('+++ ')) {
      return null
    }
  }
  if (!complete()) return null
  for (let index = 0; index < result.length; index++) result[index].id = await digest([index, result[index].header, result[index].lines])
  return result.length ? result : null
}

/** Capture only caller-provided recorded data. This module never reads current files. */
export async function captureChangeSnapshot(input: {
  target: ReviewTarget; source: ChangeSnapshot['source']; baseline: ChangeSnapshot['baseline']; files: CaptureFile[]
}): Promise<ChangeSnapshot> {
  const frozenInput = structuredClone(input)
  if (JSON.stringify(frozenInput).length > 4 * 1024 * 1024) throw new Error('差异快照超过 4 MiB，请缩小范围；原内容未截断。')
  if (!frozenInput.target.draftScopeId || !frozenInput.target.workspaceId || !frozenInput.source.threadId) throw new Error('缺少批注目标或来源身份。')
  if (frozenInput.source.sequence != null && (!Number.isSafeInteger(frozenInput.source.sequence) || frozenInput.source.sequence < 0)) throw new Error('来源轮次序号无效。')
  const paths = new Set<string>()
  const files: ReviewFile[] = []
  for (const file of frozenInput.files) {
    if (!file.path || paths.has(file.path)) throw new Error('快照文件路径为空或重复。')
    paths.add(file.path)
    let hunks: ReviewHunk[] = []
    let availability: ReviewFile['availability'] = file.kind === 'binary' ? 'binary' : 'unavailable'
    if (file.kind !== 'binary' && file.content != null && frozenInput.baseline.kind === 'file-selection') {
      const text = file.content.replace(/\r\n/g, '\n')
      const lines = text === '' ? [] : text.split('\n')
      if (text.endsWith('\n')) lines.pop()
      hunks = [{ id: await digest(['file', text]), header: file.path, lines: lines.map((line, index) => ({ kind: 'context', text: line, oldLine: index + 1, newLine: index + 1 })) }]
      availability = 'available'
    } else if (file.kind !== 'binary' && file.patch != null) {
      const parsed = await parseRecordedPatch(file.patch)
      if (parsed) { hunks = parsed; availability = 'available' }
    }
    const id = await digest([frozenInput.target.machineId, frozenInput.target.workspaceId, file.oldPath ?? null, file.path])
    const version = await digest([file.kind, file.path, file.oldPath ?? null, file.patch ?? null, file.content ?? null])
    const count = (value: number | null | undefined) => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
    files.push({ id, version, path: file.path, oldPath: file.oldPath ?? null, kind: file.kind, availability,
      hunks, added: count(file.added), deleted: count(file.deleted), patch: file.patch ?? null, content: file.content ?? null })
  }
  const snapshot = { ...frozenInput, files }
  return { ...snapshot, id: await digest(snapshot), capturedAt: new Date().toISOString() }
}

export function anchorForRange(snapshot: ChangeSnapshot, fileId: string, hunkId: string, side: DiffSide, startLine: number, endLine: number): ReviewAnchor {
  const file = snapshot.files.find(item => item.id === fileId)
  const hunk = file?.hunks.find(item => item.id === hunkId)
  if (!file || !hunk || file.availability !== 'available' || !Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine < startLine) throw new Error('选区已失效或行范围无效。')
  if ((side === 'file') !== (snapshot.baseline.kind === 'file-selection')) throw new Error('选区侧与快照类型不一致。')
  const number = (line: ReviewLine) => side === 'old' ? line.oldLine : line.newLine
  const lines = hunk.lines.filter(line => number(line) !== null && number(line)! >= startLine && number(line)! <= endLine)
  if (lines.length !== endLine - startLine + 1 || number(lines[0]) !== startLine || number(lines.at(-1)!) !== endLine) throw new Error('选区跨越未记录的行，请选择同一差异片段。')
  return { snapshotId: snapshot.id, fileId, fileVersion: file.version, hunkId, side, startLine, endLine, excerpt: lines.map(line => line.text).join('\n') }
}

export function anchorNeedsReview(comment: ReviewComment, snapshot: ChangeSnapshot | undefined): boolean {
  const file = snapshot?.files.find(item => item.id === comment.anchor.fileId)
  return !file || file.version !== comment.anchor.fileVersion || (comment.anchor.scope !== 'file' && !file.hunks.some(h => h.id === comment.anchor.hunkId))
}

export function anchorForFile(snapshot: ChangeSnapshot, fileId: string): ReviewAnchor {
  const file = snapshot.files.find(item => item.id === fileId)
  if (!file) throw new Error('原文件记录已不可用，请重新选择。')
  return { scope: 'file', snapshotId: snapshot.id, fileId, fileVersion: file.version, hunkId: '', side: 'file',
    startLine: 0, endLine: 0, excerpt: file.patch ?? file.content ?? '' }
}

export function createReviewComment(snapshot: ChangeSnapshot, anchor: ReviewAnchor, note: string): ReviewComment {
  if (anchor.snapshotId !== snapshot.id || !note.trim()) throw new Error('请填写批注，并核对选区来源。')
  const verified = anchor.scope === 'file' ? anchorForFile(snapshot, anchor.fileId)
    : anchorForRange(snapshot, anchor.fileId, anchor.hunkId, anchor.side, anchor.startLine, anchor.endLine)
  if (JSON.stringify(verified) !== JSON.stringify(anchor)) throw new Error('选区内容或版本已改变。')
  return { id: createId(), target: structuredClone(snapshot.target), anchor: verified, note: note.trim(), revision: 0, updatedAt: new Date().toISOString() }
}

function code(value: string) {
  const size = Math.max(0, ...Array.from(value.matchAll(/`+/g), item => item[0].length)) + 1
  const delimiter = '`'.repeat(size)
  return `${delimiter} ${value} ${delimiter}`
}
function fenced(value: string) {
  const fence = '`'.repeat(Math.max(3, ...Array.from(value.matchAll(/`+/g), item => item[0].length + 1)))
  return `${fence}\n${value}\n${fence}`
}

export interface ReviewDraftCommand {
  requestId: string
  target: ReviewTarget
  documents: { name: string; content: string }[]
  commentIds: string[]
  commentRevisions: Record<string, number>
}
export type ReviewDraftReceipt = { requestId: string; status: 'applied' | 'failed' | 'unknown'; error?: string }

export async function reviewDraftRequestId(comments: ReviewComment[]) {
  return `review-${await digest(comments.map(c => [c.id, c.revision, c.target]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))))}`
}

export function buildReviewDraftCommand(comments: ReviewComment[], snapshots: ChangeSnapshot[], requestId: string, maxCharacters: number): ReviewDraftCommand {
  if (!comments.length || !requestId) throw new Error('没有待添加批注或请求身份。')
  const target = comments[0].target
  const sections = comments.map((comment, index) => {
    if (reviewScope(comment.target) !== reviewScope(target) || comment.target.targetVersion !== target.targetVersion) throw new Error('批注来自不同目标，不能混合添加。')
    const snapshot = snapshots.find(s => s.id === comment.anchor.snapshotId)
    if (!snapshot || anchorNeedsReview(comment, snapshot)) throw new Error('部分批注来源缺失或已失效，请先复核。')
    const file = snapshot.files.find(f => f.id === comment.anchor.fileId)!
    const position = comment.anchor.scope === 'file' ? '整个文件（附本次已记录的改动，不代表完整文件内容）' : `${comment.anchor.side} L${comment.anchor.startLine}–${comment.anchor.endLine}`
    return `## ${index + 1}. ${code(file.path)}\n\n来源会话：${code(snapshot.source.threadId)}\n来源轮次：${code(snapshot.source.turnId ?? '无轮次')}\n快照：${code(snapshot.id)}\n基线：${code(`${snapshot.baseline.kind}:${snapshot.baseline.ref ?? '未记录'}`)}\n位置：${position}\n\n${comment.note}\n\n${fenced(comment.anchor.excerpt)}`
  })
  const content = `# 代码批注\n\n工作区：${code(target.cwd)}\n\n${sections.join('\n\n')}`
  if (!Number.isFinite(maxCharacters) || content.length > maxCharacters) throw new Error('批注文档超过当前附件限制；内容已保留，请减少本次选择。')
  return { requestId, target: structuredClone(target), documents: [{ name: 'code-review-comments.md', content }], commentIds: comments.map(c => c.id), commentRevisions: Object.fromEntries(comments.map(c => [c.id, c.revision])) }
}
