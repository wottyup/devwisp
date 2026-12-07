import { useEffect, useRef, useState } from 'react'
import { ChevronRight, FileText, MessageSquarePlus } from '../../components/common/Icons'
import { useUiLanguage } from '../../lib/uiLanguage'
import { groupFileChanges } from '../../lib/fileChangeGroups'
import { presentReviewFiles, reviewFilePath } from './presentation'
import { anchorForFile, anchorForRange, anchorNeedsReview, buildReviewDraftCommand, createReviewComment, reviewDraftRequestId, reviewScope,
  type ChangeSnapshot, type DiffSide, type ReviewAnchor, type ReviewComment, type ReviewDraftCommand, type ReviewDraftReceipt, type ReviewTarget } from './model'
import { ReviewStore } from './store'
import './review.css'

interface Props {
  target: ReviewTarget
  snapshots: ChangeSnapshot[]
  store: ReviewStore
  maxDocumentCharacters: number
  /** S1/S0 adapter: append once by requestId to original draft; never send. */
  onAppendDocuments?: (command: ReviewDraftCommand) => Promise<ReviewDraftReceipt>
  onOpenCurrentFile?: (target: ReviewTarget, path: string) => void
  onAddedToComposer?: () => void
}
type Loaded = Awaited<ReturnType<ReviewStore['load']>>
// Unsaved notes follow their original target when the host switches conversations.
// Saved comments live in IndexedDB; these edit buffers live only in this tab.
const editBuffers = new Map<string, { selection: ReviewAnchor | null; note: string; editing: ReviewComment | null; composing: boolean }>()

export function ReviewPanel(props: Props) {
  return <ReviewScope key={JSON.stringify(props.target)} {...props} />
}

function ReviewScope({ target, snapshots: incoming, store, maxDocumentCharacters, onAppendDocuments, onOpenCurrentFile, onAddedToComposer }: Props) {
  const language = useUiLanguage()
  const t = (zh: string, en: string) => language === 'en' ? en : zh
  const bufferKey = JSON.stringify(target)
  const buffer = useRef(editBuffers.get(bufferKey))
  const [data, setData] = useState<Loaded>({ snapshots: [], comments: [], read: new Set(), deliveries: [], applied: new Map() })
  const [snapshotId, setSnapshotId] = useState(buffer.current?.selection?.snapshotId ?? '')
  const [fileId, setFileId] = useState(buffer.current?.selection?.fileId ?? '')
  const [filter, setFilter] = useState('')
  const [selection, setSelection] = useState<ReviewAnchor | null>(buffer.current?.selection ?? null)
  const [note, setNote] = useState(buffer.current?.note ?? '')
  const [editing, setEditing] = useState<ReviewComment | null>(buffer.current?.editing ?? null)
  const [composing, setComposing] = useState(buffer.current?.composing ?? false)
  const [groupBy, setGroupBy] = useState<'file' | 'turn'>('file')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [codeOpen, setCodeOpen] = useState(false)
  const noteInput = useRef<HTMLTextAreaElement>(null)
  const mounted = useRef(true)
  const writing = useRef(false)
  const commentList = useRef<HTMLElement>(null)
  const snapshot = data.snapshots.find(s => s.id === snapshotId) ?? data.snapshots.at(-1)
  const pathOf = (path: string) => reviewFilePath(path, target.cwd)
  const displayFiles = presentReviewFiles(snapshot?.files ?? [], target.cwd)
  const files = displayFiles.filter(f => !filter || pathOf(f.path).toLocaleLowerCase().includes(filter.toLocaleLowerCase()))
  const { project, generated } = groupFileChanges(files)
  const requestedFile = snapshot?.files.find(f => f.id === fileId)
  const file = requestedFile && files.some(f => pathOf(f.path) === pathOf(requestedFile.path)) ? requestedFile : project[0] ?? generated[0]
  const pending = data.comments.filter(c => data.applied.get(c.id) !== c.revision)
  const orderedTurns = data.snapshots.every(s => s.source.sequence != null)
  const snapshotLabel = (item: ChangeSnapshot) => item.id === data.snapshots.at(-1)?.id
    ? t(orderedTurns ? '最近一次改动' : '最新记录', orderedTurns ? 'Latest changes' : 'Latest record')
    : t(`第 ${data.snapshots.indexOf(item) + 1} ${orderedTurns ? '次改动' : '份记录'}`, `${orderedTurns ? 'Changes' : 'Record'} ${data.snapshots.indexOf(item) + 1}`)
  const locationLabel = (anchor: ReviewAnchor) => anchor.scope === 'file' ? t('整个文件', 'Entire file')
    : `${anchor.side === 'old' ? t('修改前', 'Before') : anchor.side === 'new' ? t('修改后', 'After') : t('文件', 'File')} · ${t(`第 ${anchor.startLine}${anchor.endLine === anchor.startLine ? '' : `–${anchor.endLine}`} 行`, `Line ${anchor.startLine}${anchor.endLine === anchor.startLine ? '' : `–${anchor.endLine}`}`)}`
  const commentGroups = new Map<string, ReviewComment[]>()
  for (const comment of data.comments) {
    const original = data.snapshots.find(s => s.id === comment.anchor.snapshotId)
    const group = (groupBy === 'turn' ? original?.source.turnId : original?.files.find(f => f.id === comment.anchor.fileId)?.path) ?? t('来源缺失', 'Source missing')
    commentGroups.set(group, [...(commentGroups.get(group) ?? []), comment])
  }
  useEffect(() => {
    if (note || editing) editBuffers.set(bufferKey, { selection, note, editing, composing })
    else editBuffers.delete(bufferKey)
  }, [bufferKey, selection, note, editing, composing])
  useEffect(() => { if (composing) noteInput.current?.focus() }, [composing])

  async function reload() {
    const next = await store.load(target)
    if (mounted.current) { setData(next); setReady(true) }
    return next
  }
  useEffect(() => {
    mounted.current = true
    let cancelled = false
    async function load() {
      try {
        for (const snapshot of incoming) {
          if (reviewScope(snapshot.target) !== reviewScope(target)) throw new Error(t('快照目标与当前草稿不一致。', 'Snapshot belongs to another draft.'))
          await store.capture(snapshot)
        }
        const next = await store.load(target)
        if (!cancelled) { setData(next); setReady(true) }
      } catch (e) { if (!cancelled) setError(String(e)) }
    }
    void load()
    const focus = () => { void reload().catch(e => { if (!cancelled) setError(String(e)) }) }
    window.addEventListener('focus', focus)
    return () => { cancelled = true; mounted.current = false; window.removeEventListener('focus', focus) }
  }, [store, target, incoming])

  async function mutate(operation: () => Promise<void>) {
    if (writing.current) return
    writing.current = true; setBusy(true); setError(''); setNotice('')
    try { await operation() } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { writing.current = false; if (mounted.current) setBusy(false) }
  }
  function chooseSnapshot(id: string) {
    if (note || editing) { setError(t('先保存或取消正在填写的意见，再查看其他改动。', 'Save or cancel your opinion before viewing other changes.')); return }
    setSnapshotId(id); setFileId('')
    // Leave an unsaved note and its original selection together until saved/cancelled.
    if (!note && !editing) setSelection(null)
  }
  function chooseFileComment() {
    if (!snapshot || !file || editing) return
    if (note && (selection?.snapshotId !== snapshot.id || selection.fileId !== file.id || selection.scope !== 'file')) {
      setError(t('先保存或取消正在填写的意见。', 'Save or cancel your current opinion first.')); return
    }
    setSnapshotId(snapshot.id); setFileId(file.id)
    setSelection(anchorForFile(snapshot, file.id)); setComposing(true); setError('')
  }
  function chooseLine(hunkId: string, side: DiffSide, line: number, extend: boolean) {
    if (!snapshot || !file || editing) return
    if (note && (selection?.snapshotId !== snapshot.id || selection?.fileId !== file.id || selection?.hunkId !== hunkId || selection?.side !== side)) {
      setError(t('先保存或取消当前批注，再选择另一处。', 'Save or cancel the current comment before changing its source.')); return
    }
    const start = extend && selection?.snapshotId === snapshot.id && selection.fileId === file.id && selection.hunkId === hunkId && selection.side === side ? Math.min(selection.startLine, line) : line
    const end = extend && selection?.snapshotId === snapshot.id && selection.fileId === file.id && selection.hunkId === hunkId && selection.side === side ? Math.max(selection.endLine, line) : line
    try {
      const anchor = anchorForRange(snapshot, file.id, hunkId, side, start, end)
      setSnapshotId(snapshot.id); setFileId(file.id)
      setSelection(anchor); setComposing(true); setError('')
    } catch (e) { setError(String(e)) }
  }
  function changeRange(start: number, end: number) {
    const original = data.snapshots.find(s => s.id === selection?.snapshotId)
    if (!selection || !original) return
    try { setSelection(anchorForRange(original, selection.fileId, selection.hunkId, selection.side, start, end)); setError('') } catch (e) { setError(String(e)) }
  }
  function saveComment(addToComposer = false) {
    void mutate(async () => {
      if (!selection) return
      const original = data.snapshots.find(s => s.id === selection.snapshotId)
      if (!original) throw new Error(t('原快照不可用。', 'Original snapshot is unavailable.'))
      if (!note.trim()) throw new Error(t('请填写批注。', 'Enter a comment.'))
      const comment = editing ? { ...editing, note: note.trim() } : createReviewComment(original, selection, note)
      await store.saveComment(comment)
      if (mounted.current) {
        setNote(''); setEditing(null); setSelection(null); setComposing(false)
        const saved = await reload()
        if (addToComposer && mounted.current) await append(saved)
      }
    })
  }
  function navigate(comment: ReviewComment, edit = false) {
    if (note && editing?.id !== comment.id) { setError(t('先保存或取消当前批注。', 'Save or cancel the current comment first.')); return }
    setSnapshotId(comment.anchor.snapshotId); setFileId(comment.anchor.fileId)
    setSelection(comment.anchor)
    setComposing(edit)
    setCodeOpen(comment.anchor.scope !== 'file')
    if (edit) { setEditing(comment); setNote(comment.note) }
    requestAnimationFrame(() => document.getElementById(`review-${comment.anchor.snapshotId}-${comment.anchor.hunkId}-${comment.anchor.side}-${comment.anchor.startLine}`)?.scrollIntoView({ block: 'nearest' }))
  }
  async function append(source = data) {
    if (!onAppendDocuments) return
    let command = source.deliveries[0]
    if (!command) {
      const pending = source.comments.filter(c => source.applied.get(c.id) !== c.revision)
      command = buildReviewDraftCommand(pending, source.snapshots, await reviewDraftRequestId(pending), maxDocumentCharacters)
      await store.saveDelivery(command)
      await reload()
    }
    const receipt = await onAppendDocuments(command)
    if (receipt.requestId !== command.requestId || receipt.status !== 'applied') throw new Error(receipt.error ?? t('添加结果待确认；重试使用原请求，批注已保留。', 'Attachment is unconfirmed. Comments and the original request are retained.'))
    await store.acknowledgeDelivery(command)
    const updated = await reload()
    if (mounted.current) {
      setNotice(t('已放入聊天输入框，确认后即可发送。', 'Added to your chat draft. Review it before sending.'))
      if (!updated.comments.some(c => updated.applied.get(c.id) !== c.revision)) onAddedToComposer?.()
    }
  }
  const selectionSnapshot = data.snapshots.find(s => s.id === selection?.snapshotId)
  const selectionFile = selectionSnapshot?.files.find(f => f.id === selection?.fileId)
  const fileButton = (item: ChangeSnapshot['files'][number]) => {
    const path = pathOf(item.path), parts = path.split('/'), name = parts.pop() || path
    const selected = file?.id === item.id || file && !files.some(f => f.id === file.id) && pathOf(file.path) === path
    const kind = { added: t('新增', 'Added'), modified: t('修改', 'Modified'), deleted: t('删除', 'Deleted'), renamed: t('重命名', 'Renamed'), binary: t('二进制文件', 'Binary') }[item.kind]
    return <button type="button" key={item.id} aria-pressed={Boolean(selected)} title={item.path} disabled={busy} onClick={() => {
      if (note || editing) { setError(t('先保存或取消正在填写的意见，再切换文件。', 'Save or cancel your opinion before switching files.')); return }
      setFileId(item.id); setSelection(null); setComposing(false)
    }}>
      <FileText size={16} aria-hidden="true" /><span><strong>{name}</strong>
        {parts.length > 0 && <span className="review-panel__directory">{parts.join('/')}</span>}
        <small>{kind}{item.added !== null ? ` · +${item.added}` : ''}{item.deleted !== null ? ` −${item.deleted}` : ''}
          {data.read.has(`${snapshot!.id}:${item.id}`) ? ` · ${t('已读', 'Read')}` : ''}</small>
      </span><ChevronRight size={14} aria-hidden="true" />
    </button>
  }
  const editor = selection && composing && <form className="review-panel__editor" onSubmit={e => { e.preventDefault(); saveComment() }}>
    <div><strong>{editing ? t('编辑修改意见', 'Edit your opinion') : t('你希望怎么改？', 'What would you like to change?')}</strong>
      <p className="review-panel__source">{selectionFile ? pathOf(selectionFile.path) : t('原文件', 'Original file')} · {locationLabel(selection)}</p></div>
    <label>{t('修改意见', 'Your opinion')}<textarea ref={noteInput} aria-label={t('修改意见', 'Your opinion')} required
      placeholder={t('例如：这里的文字太小，请和聊天页面保持一致。', 'For example: make this text match the size used in chat.')}
      value={note} onChange={e => setNote(e.target.value)} /></label>
    <div className="review-panel__controls">
      {onAppendDocuments && <button className="review-panel__primary" type="button" disabled={busy || !ready || !note.trim() || data.deliveries.length > 0} onClick={() => saveComment(true)}>{busy ? t('正在添加…', 'Adding…') : t('保存并添加到聊天', 'Save and add to chat')}</button>}
      <button type="submit" disabled={busy || !ready || !note.trim()}>{t('保存意见', 'Save opinion')}</button>
      <button type="button" disabled={busy} onClick={() => { setSelection(null); setEditing(null); setNote(''); setComposing(false) }}>{t('取消', 'Cancel')}</button>
    </div>
    <small>{t('添加后会保留原草稿，由你确认发送。也可以先保存，多提几处意见再一起添加。', 'Your existing draft is preserved. You choose when to send. Save first to collect more opinions.')}</small>
    <small>{t('刷新页面前，请先保存正在填写的意见。', 'Save your feedback before refreshing the page.')}</small>
    {data.deliveries.length > 0 && <p role="status">{t('上次添加的结果待确认，请先重试下方的添加操作。', 'The previous addition is unconfirmed. Retry it below first.')}</p>}
    {selection.scope !== 'file' && <details><summary>{t('调整行范围', 'Adjust line range')}</summary><div className="review-panel__controls">
      <label>{t('起始行', 'Start line')}<input disabled={!!editing} type="number" min={1} value={selection.startLine} onChange={e => changeRange(Number(e.target.value), selection.endLine)} /></label>
      <label>{t('结束行', 'End line')}<input disabled={!!editing} type="number" min={selection.startLine} value={selection.endLine} onChange={e => changeRange(selection.startLine, Number(e.target.value))} /></label>
    </div></details>}
  </form>
  return <section className="review-panel" aria-label={t('代码审阅', 'Code review')}>
    <header className="review-panel__heading"><div><h2>{t('查看改动，提出修改意见', 'Review changes and leave feedback')}</h2>
      <p>{t('选一个文件，写下你希望怎么改。', 'Choose a file and describe what you want changed.')}</p></div>
      {(data.comments.length > 0 || data.deliveries.length > 0) && <button type="button" onClick={() => commentList.current?.scrollIntoView({ block: 'start' })}>{pending.length > 0
        ? t(`待添加意见（${pending.length}）`, `Pending opinions (${pending.length})`)
        : t(`意见记录（${data.comments.length}）`, `Saved opinions (${data.comments.length})`)}</button>}</header>
    {error && <p className="review-panel__error" role="alert">{error}</p>}{notice && <p className="review-panel__notice" role="status">{notice}</p>}
    {!ready ? <p role="status">{t('正在读取改动…', 'Loading changes…')}</p> : !snapshot ? <div className="review-panel__empty"><strong>{t('还没有可查看的改动', 'No changes to review yet')}</strong>
      <p>{t('让 AI 修改文件后，再来这里查看并提出意见。', 'After the AI changes files, return here to review them and leave feedback.')}</p></div> : <>
      <div className="review-panel__history"><span>{snapshotLabel(snapshot)} · {t(`${displayFiles.length} 个文件`, `${displayFiles.length} files`)}</span>
        {data.snapshots.length > 1 && <details><summary>{t('查看其他改动', 'Other changes')}</summary>
          <nav className="review-panel__controls" aria-label={t('按轮导航', 'Change history')}>
            <button type="button" disabled={busy || data.snapshots.indexOf(snapshot) < 1} onClick={() => chooseSnapshot(data.snapshots[data.snapshots.indexOf(snapshot) - 1].id)}>{t('上一轮', 'Previous changes')}</button>
            <label>{t('选择改动', 'Choose changes')}<select value={snapshot.id} onChange={e => chooseSnapshot(e.target.value)}>{data.snapshots.map(s => <option key={s.id} value={s.id}>{snapshotLabel(s)}</option>)}</select></label>
            <button type="button" disabled={busy || data.snapshots.indexOf(snapshot) >= data.snapshots.length - 1} onClick={() => chooseSnapshot(data.snapshots[data.snapshots.indexOf(snapshot) + 1].id)}>{t('下一轮', 'Next changes')}</button>
          </nav>
        </details>}
      </div>
      <div className="review-panel__layout"><nav aria-label={t('改动文件', 'Changed files')} className="review-panel__files">
        {displayFiles.length > 5 && <input className="review-panel__filter" type="search" aria-label={t('筛选文件', 'Filter files')} placeholder={t('搜索文件…', 'Find a file…')} value={filter} onChange={e => setFilter(e.target.value)} />}
        {project.map(fileButton)}
        {generated.length > 0 && <details className="review-panel__generated"><summary>{t(`构建和缓存文件（${generated.length}）`, `Build and cache files (${generated.length})`)}</summary>{generated.map(fileButton)}</details>}
        {!files.length && <p>{t('没有找到这个文件，试试其他名称。', 'No matching files. Try another name.')}</p>}
      </nav>
      <div className="review-panel__diff">{file && <>
        <div className="review-panel__file-heading"><div><h3 title={file.path}>{pathOf(file.path).split('/').at(-1)}</h3><p className="review-panel__source">{file.oldPath ? `${pathOf(file.oldPath)} → ` : ''}{pathOf(file.path)}</p></div>
          <details className="review-panel__file-options"><summary>{t('更多', 'More')}</summary><div className="review-panel__controls">
            <label><input type="checkbox" checked={data.read.has(`${snapshot.id}:${file.id}`)} onChange={e => void mutate(async () => { await store.setRead(snapshot, file.id, e.target.checked); await reload() })} />{t('已读', 'Read')}</label>
            {onOpenCurrentFile && <button type="button" onClick={() => onOpenCurrentFile(snapshot.target, file.path)}>{t('打开当前文件', 'Open current file')}</button>}
          </div></details>
        </div>
        <div className="review-panel__feedback"><p>{t('发现不满意的地方？直接告诉 AI 怎么改。', 'Want something changed? Describe it for the AI.')}</p>
          <button className="review-panel__primary" type="button" disabled={busy || Boolean(editing)} onClick={chooseFileComment}><MessageSquarePlus size={17} aria-hidden="true" />{t('提修改意见', 'Leave feedback')}</button></div>
        {editor}
        <details className="review-panel__diff-details" open={codeOpen} onToggle={e => setCodeOpen(e.currentTarget.open)}><summary>{t('查看代码改动', 'View code changes')}
          {file.added !== null || file.deleted !== null ? <small> {file.added !== null ? `+${file.added}` : ''} {file.deleted !== null ? `−${file.deleted}` : ''}</small> : null}</summary>
          {file.availability !== 'available' ? <p role="status">{file.availability === 'binary' ? t('这是图片等二进制文件，可以直接提出文件修改意见。', 'This is a binary file, such as an image. You can still leave feedback.') : t('这次只记录了文件信息，没有可展开的代码。你仍然可以提出修改意见。', 'Only file information was recorded. You can still leave feedback.')}</p> : file.hunks.map((hunk, hunkIndex) => <details open key={hunk.id} className="review-panel__hunk"><summary title={hunk.header}>{t(`改动片段 ${hunkIndex + 1}`, `Change ${hunkIndex + 1}`)}</summary>
            <p className="review-panel__source">{t('点行号可针对某一行提意见；按住 Shift 可选择多行。', 'Select a line number to comment on it. Hold Shift to select multiple lines.')}</p>
            <div className="review-panel__code" role="group" aria-label={hunk.header}>{hunk.lines.map((line, index) => {
              const sides: DiffSide[] = snapshot.baseline.kind === 'file-selection' ? ['file'] : ['old', 'new']
              return <div className={`review-panel__line review-panel__line--${line.kind}`} key={index}>{sides.map(side => {
                const n = side === 'old' ? line.oldLine : line.newLine
                const anchor = selection?.snapshotId === snapshot.id && selection.fileId === file.id && selection.hunkId === hunk.id && selection.side === side && n !== null && n >= selection.startLine && n <= selection.endLine
                const count = data.comments.filter(c => c.anchor.snapshotId === snapshot.id && c.anchor.fileId === file.id && c.anchor.hunkId === hunk.id && c.anchor.side === side && c.anchor.startLine === n).length
                const label = side === 'old' ? t(`修改前第 ${n} 行`, `Before line ${n}`) : side === 'new' ? t(`修改后第 ${n} 行`, `After line ${n}`) : t(`文件第 ${n} 行`, `File line ${n}`)
                return n === null ? <span className="review-panel__number" key={side} /> : <button type="button" key={side} id={`review-${snapshot.id}-${hunk.id}-${side}-${n}`} className="review-panel__number" aria-pressed={!!anchor} aria-label={`${label}${count ? ` · ${count} ${t('条意见', 'opinions')}` : ''}`} onClick={e => chooseLine(hunk.id, side, n, e.shiftKey)}>{n}{count ? ` ·${count}` : ''}</button>
              })}<span className="review-panel__line-text">{line.kind === 'added' ? '+' : line.kind === 'deleted' ? '−' : ' '}{line.text}</span></div>
            })}</div>
          </details>)}
        </details>
      </>}</div></div>
      <details className="review-panel__metadata"><summary>{t('来源详情', 'Source details')}</summary><p className="review-panel__source">{target.cwd} · {snapshot.source.turnId ?? t('文件记录', 'File record')} · {snapshot.baseline.kind}: {snapshot.baseline.ref ?? t('未记录基线', 'No recorded baseline')}</p></details>
    </>}
    {data.comments.length > 0 || data.deliveries.length > 0 ? <section ref={commentList} className="review-panel__comments" aria-label={t('批注列表', 'Comments')}>
      <h3>{t('已保存的修改意见', 'Saved feedback')}</h3>
      {Array.from(commentGroups, ([group, comments]) => {
        const originalGroup = groupBy === 'turn' ? data.snapshots.find(s => s.source.turnId === group) : undefined
        const label = originalGroup ? snapshotLabel(originalGroup) : pathOf(group)
        return <section key={group} aria-label={label}><h4>{label}</h4>{comments.map(comment => {
          const original = data.snapshots.find(s => s.id === comment.anchor.snapshotId)
          const originalFile = original?.files.find(f => f.id === comment.anchor.fileId)
          const latest = [...data.snapshots].reverse().find(s => s.files.some(f => f.id === comment.anchor.fileId))
          const stale = anchorNeedsReview(comment, latest)
          return <article key={comment.id}><header><button type="button" onClick={() => navigate(comment)}>{originalFile ? pathOf(originalFile.path) : t('来源缺失', 'Source missing')} · {locationLabel(comment.anchor)}</button>
            {data.applied.get(comment.id) === comment.revision && <small>{t('已添加到聊天', 'Added to chat')}</small>}</header>
            {stale && <p role="status">{t('文件后来有了新改动，这条意见仍对应之前的版本。', 'This file changed later. This opinion still refers to the earlier version.')}</p>}
            <p>{comment.note}</p><details><summary>{t('查看对应代码', 'View referenced code')}</summary><pre>{comment.anchor.excerpt || t('这次没有记录代码内容。', 'No code content was recorded.')}</pre></details>
            <div className="review-panel__controls"><button type="button" disabled={busy} onClick={() => navigate(comment, true)}>{t('编辑', 'Edit')}</button><button type="button" disabled={busy} onClick={() => void mutate(async () => { await store.deleteComment(comment); await reload() })}>{t('删除', 'Delete')}</button></div></article>
        })}</section>
      })}
      {(pending.length > 0 || data.deliveries.length > 0) && <button className="review-panel__primary" type="button" disabled={busy || !ready || !onAppendDocuments || composing} onClick={() => void mutate(() => append())}>{data.deliveries.length ? t('重试添加到聊天', 'Retry adding to chat') : t('添加到聊天输入框', 'Add to chat draft')}</button>}
      <details className="review-panel__metadata"><summary>{t('整理意见', 'Organize feedback')}</summary><label className="review-panel__group">{t('分组', 'Group by')}<select aria-label={t('分组', 'Group by')} value={groupBy} onChange={e => setGroupBy(e.target.value as 'file' | 'turn')}><option value="file">{t('文件', 'File')}</option><option value="turn">{t('改动轮次', 'Changes')}</option></select></label><p className="review-panel__source">{t('保存在当前浏览器，添加到聊天后仍可回看。', 'Saved in this browser, including after adding to chat.')}</p></details>
      {!onAppendDocuments && <p>{t('聊天输入框暂不可用，你的意见可以先保存。', 'The chat draft is unavailable. You can save your feedback first.')}</p>}
    </section> : null}
  </section>
}
