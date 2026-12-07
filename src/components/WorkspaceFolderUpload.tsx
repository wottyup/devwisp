import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { FileText, Folder, Plus, Upload, X } from './common/Icons'
import { ui, uiFormat, uiMessage } from '../lib/uiLanguage'
import './WorkspaceFolderUpload.css'

export interface WorkspaceUploadTarget { root: string; path: string; scopeKey: string }
export interface WorkspaceFolderUploadHandle {
  choose: (target: WorkspaceUploadTarget) => void
  drop: (event: DragEvent<HTMLElement>, target: WorkspaceUploadTarget) => void
}
interface Group { name: string; files: File[]; directory: boolean }
interface Selection { target: WorkspaceUploadTarget; groups: Group[] }

async function readEntry(entry: FileSystemEntry, path: string, current: () => boolean): Promise<File[]> {
  if (!current()) throw new DOMException('Selection canceled', 'AbortError')
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
    const copy = new File([file], file.name, { type: file.type, lastModified: file.lastModified })
    Object.defineProperty(copy, 'webkitRelativePath', { value: path })
    return [copy]
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  const files: File[] = []
  // Chromium returns directory entries in pages, usually 100 at a time.
  for (;;) {
    const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (!entries.length) return files
    for (const child of entries) for (const file of await readEntry(child, `${path}/${child.name}`, current)) files.push(file)
  }
}

export const WorkspaceFolderUpload = forwardRef<WorkspaceFolderUploadHandle, {
  scopeKey: string; disabled: boolean; onUpload: (files: File[], target: WorkspaceUploadTarget) => void
}>(function WorkspaceFolderUpload({ scopeKey, disabled, onUpload }, ref) {
  const input = useRef<HTMLInputElement>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const selected = useRef<Selection | null>(null)
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const generation = useRef(0)
  const readingRef = useRef(false)
  const currentScope = useRef(scopeKey); currentScope.current = scopeKey
  function update(next: Selection | null) { selected.current = next; setSelection(next) }
  function reset() { generation.current++; readingRef.current = false; setReading(false); update(null); setError('') }
  useEffect(() => { reset(); return () => { generation.current++; selected.current = null } }, [scopeKey])

  function begin(target: WorkspaceUploadTarget) {
    if (disabled || readingRef.current || target.scopeKey !== currentScope.current) return false
    const previous = selected.current
    if (previous && (previous.target.root !== target.root || previous.target.path !== target.path)) {
      setError('请先上传或取消当前选择，再添加到其他目录。')
      return false
    }
    if (!previous) update({ target, groups: [] })
    setError('')
    return true
  }
  function choose(target: WorkspaceUploadTarget) {
    if (!begin(target)) return
    if (!input.current || !('webkitdirectory' in input.current)) {
      setError('当前浏览器不支持选择文件夹，请使用支持文件夹选择的浏览器。')
      return
    }
    input.current.click()
  }
  function append(groups: Group[]) {
    const current = selected.current
    if (!current || current.target.scopeKey !== currentScope.current) return
    const next = [...current.groups]
    const skipped: string[] = []
    for (const group of groups) {
      if (!group.files.length) continue
      if (next.some(item => item.name === group.name)) { skipped.push(group.name); continue }
      next.push(group)
    }
    update({ ...current, groups: next })
    setError(skipped.length ? uiFormat('已添加同名项目：{0}。请先移除原选择再添加。', skipped.join('、'))
      : !groups.some(group => group.files.length) ? ui('没有可上传的文件；空文件夹暂不上传。') : '')
  }
  function change(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    const groups = new Map<string, File[]>()
    for (const file of files) {
      const name = file.webkitRelativePath.split('/')[0] || file.name
      const group = groups.get(name)
      if (group) group.push(file)
      else groups.set(name, [file])
    }
    if (files.length) append([...groups].map(([name, files]) => ({ name, files, directory: true })))
  }
  async function drop(event: DragEvent<HTMLElement>, target: WorkspaceUploadTarget) {
    event.preventDefault(); event.stopPropagation()
    if (!begin(target)) return
    // Capture entries while the drop event still grants access to its data.
    const entries = [...event.dataTransfer.items].filter(item => item.kind === 'file').map(item => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile() }))
    const captured = generation.current
    readingRef.current = true; setReading(true)
    try {
      const groups: Group[] = []
      for (const { entry, file } of entries) {
        if (entry) groups.push({ name: entry.name, directory: entry.isDirectory, files: await readEntry(entry, entry.name, () => captured === generation.current) })
        else if (file) groups.push({ name: file.name, directory: false, files: [file] })
      }
      if (captured === generation.current) append(groups)
    } catch (reason) {
      if (captured === generation.current) setError(reason instanceof Error ? reason.message : '读取拖入的文件夹失败，请重试。')
    } finally {
      if (captured === generation.current) { readingRef.current = false; setReading(false) }
    }
  }
  useImperativeHandle(ref, () => ({ choose, drop }))
  const count = selection?.groups.reduce((sum, group) => sum + group.files.length, 0) ?? 0
  function start() {
    const captured = selected.current
    if (!captured || disabled || readingRef.current || !count || captured.target.scopeKey !== currentScope.current) return
    reset()
    onUpload(captured.groups.flatMap(group => group.files), captured.target)
  }
  return <>
    <input ref={input} className="workspace-explorer__upload-input" type="file" {...{ webkitdirectory: '' }} multiple onChange={change} aria-label={ui('选择要上传到工作区的本机文件夹')} />
    {selection ? <section className="workspace-folder-upload" aria-label={ui('待上传内容')}>
      <header><strong>{ui('待上传内容')}</strong><button type="button" onClick={reset} aria-label={ui('取消上传选择')}><X size={14} /></button></header>
      <p className="workspace-folder-upload__target" title={selection.target.root + '/' + selection.target.path}>{uiFormat('上传到 {0}', selection.target.path ? selection.target.root.replace(/[\\/]+$/, '') + '/' + selection.target.path : selection.target.root)}</p>
      <ul aria-label={ui('已选上传项目')}>{selection.groups.map(group => <li key={group.name}>
        {group.directory ? <Folder size={14} /> : <FileText size={14} />}
        <span title={group.name}>{group.name}<small>{uiFormat('{0} 个文件', group.files.length)}</small></span>
        <button type="button" disabled={reading} onClick={() => { const current = selected.current; if (current) update({ ...current, groups: current.groups.filter(item => item.name !== group.name) }); setError('') }} aria-label={uiFormat('移除 {0}', group.name)}><X size={13} /></button>
      </li>)}</ul>
      <p role="status">{reading ? ui('正在读取拖入的文件夹…') : uiFormat('已选 {0} 项，共 {1} 个文件', selection.groups.length, count)}</p>
      <p>{ui('可继续添加文件夹，也可一次拖入多个文件夹。')}</p>
      {error ? <p className="workspace-folder-upload__error" role="alert">{uiMessage(error)}</p> : null}
      <div className="workspace-folder-upload__actions">
        <button type="button" disabled={disabled || reading} onClick={() => choose(selection.target)}><Plus size={14} />{ui('继续添加文件夹')}</button>
        <button className="workspace-folder-upload__start" type="button" disabled={disabled || reading || !count} onClick={start}><Upload size={14} />{ui('开始上传')}</button>
      </div>
    </section> : null}
  </>
})
