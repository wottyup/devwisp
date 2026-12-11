import { Check, Columns3, LoaderCircle, Pencil, Plus, RefreshCw, Trash2 } from './common/Icons'
import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useProjectAddresses } from '../hooks/useProjectAddresses'
import { createId } from '../lib/createId'
import { projectAddressTextParts } from '../lib/projectAddresses'
import { ui, uiFormat, uiMessage, useUiLanguage } from '../lib/uiLanguage'
import { ChatOverlayPanel } from './ChatOverlayPanel'
import './ProjectAddressesPanel.css'

type Editing = { kind: 'cell'; rowId: string; columnId: string; initial: string }
  | { kind: 'column'; columnId: string; initial: string }

export const ProjectAddressesPanel = memo(function ProjectAddressesPanel({ token, visible, onClose }: { token: string; visible: boolean; onClose: () => void }) {
  useUiLanguage()
  const [composing, setComposing] = useState(false)
  const address = useProjectAddresses(token, visible, composing)
  const { book, change } = address
  const [editing, setEditing] = useState<Editing | null>(null)
  const editor = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const skipEditorBlur = useRef(false)
  const closeButton = useRef<HTMLButtonElement>(null)
  const gridScroll = useRef<HTMLDivElement>(null)
  const hasBook = Boolean(book)

  useEffect(() => {
    const grid = gridScroll.current
    if (!visible || !grid) return
    const scrollHorizontally = (event: WheelEvent) => {
      if (!event.shiftKey || event.ctrlKey || event.metaKey || event.defaultPrevented || !event.cancelable) return
      if (grid.scrollWidth <= grid.clientWidth) return
      const delta = event.deltaX || event.deltaY
      if (!delta) return
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? parseFloat(getComputedStyle(grid).lineHeight) || 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? grid.clientWidth : 1
      // Handle Shift+wheel immediately instead of the browser's delayed wheel scroll.
      // React delegates wheel events passively, so cancellation requires a native listener.
      event.preventDefault()
      grid.scrollBy({ left: delta * unit, behavior: 'instant' })
    }
    grid.addEventListener('wheel', scrollHorizontally, { passive: false })
    return () => grid.removeEventListener('wheel', scrollHorizontally)
  }, [visible, hasBook])

  useLayoutEffect(() => {
    if (!visible) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButton.current?.focus({ preventScroll: true })
    return () => {
      const active = document.activeElement
      if (previous?.isConnected && previous.checkVisibility()
        && (active === document.body || active instanceof Element && active.closest('.project-addresses-panel'))) previous.focus({ preventScroll: true })
    }
  }, [visible])

  useLayoutEffect(() => {
    if (!editing || !visible) return
    const input = editor.current
    input?.focus({ preventScroll: true })
    input?.setSelectionRange(editing.kind === 'column' ? 0 : input.value.length, input.value.length)
    input?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [editing, visible])

  const cellValue = (rowId: string, columnId: string) => book?.rows.find(row => row.id === rowId)?.cells[columnId] ?? ''
  function editCell(rowId: string, columnId: string) {
    if (address.ready) setEditing({ kind: 'cell', rowId, columnId, initial: cellValue(rowId, columnId) })
  }
  function updateCell(rowId: string, columnId: string, value: string) {
    const expectedValue = cellValue(rowId, columnId)
    if (value !== expectedValue) change({ type: 'cell.update', rowId, columnId, value, expectedValue })
  }
  function renameColumn(columnId: string, name: string) {
    const expectedName = book?.columns.find(column => column.id === columnId)?.name ?? ''
    if (name !== expectedName) change({ type: 'column.rename', columnId, name, expectedName })
  }
  function closeEditor(element: HTMLElement | null, commit: boolean, value = '') {
    if (commit && editing?.kind === 'cell') updateCell(editing.rowId, editing.columnId, value)
    else if (commit && editing?.kind === 'column') renameColumn(editing.columnId, value)
    const cell = element?.closest<HTMLElement>('td, th')
    skipEditorBlur.current = true
    setEditing(null)
    setComposing(false)
    cell?.focus({ preventScroll: true })
    window.setTimeout(() => { skipEditorBlur.current = false }, 0)
  }
  function cancelEdit() {
    if (editing) closeEditor(editor.current, false)
  }
  function finishEdit(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || composing || event.keyCode === 229) return
    if (event.key !== 'Escape' && !(event.key === 'Enter' && !event.shiftKey)) return
    event.preventDefault(); event.stopPropagation()
    closeEditor(event.currentTarget, event.key !== 'Escape', event.currentTarget.value)
  }
  function addRow() {
    if (!book) return
    const id = createId()
    change({ type: 'row.add', id })
    setEditing({ kind: 'cell', rowId: id, columnId: book.columns[0].id, initial: '' })
  }
  function addColumn() {
    const id = createId(), name = ui('新列')
    change({ type: 'column.add', id, name })
    setEditing({ kind: 'column', columnId: id, initial: name })
  }

  return <ChatOverlayPanel layoutKey="project-addresses" initialPlacement="right" hidden={!visible}
    ariaLabel={ui('项目地址')} backdropLabel={uiFormat('关闭{0}', ui('项目地址'))} ariaModal
    className="project-addresses-panel" closeButtonRef={closeButton} onClose={onClose}
    onEscape={() => { if (composing) return; if (editing) cancelEdit(); else onClose() }}
    header={<div className="project-addresses-panel__heading">
      <div className="project-addresses-panel__title"><h2>{ui('项目地址')}</h2><p>{ui('点击单元格编辑，链接可直接打开。')}</p></div>
      <span className="project-addresses-panel__save-state" role="status" aria-live="polite">
        {address.error ? ui('尚未保存') : address.loading ? <><LoaderCircle size={13} className="spin" />{ui('读取中')}</>
          : address.saving ? <><LoaderCircle size={13} className="spin" />{ui('保存中…')}</>
            : address.ready ? <><Check size={13} />{ui('已保存')}</> : null}
      </span>
    </div>}
    footer={<p className="project-addresses-panel__hint">{ui('自动保存 · Enter 完成编辑 · Shift+Enter 换行 · Esc 取消修改')}</p>}>
    <div className="project-addresses-panel__body">
      {address.error && <div className="project-addresses-panel__notice" role="alert">
        <span>{uiMessage(address.error.message)} {address.error.kind !== 'load' ? ui('未保存的修改已保留。') : ''}</span>
        <div>{address.error.kind === 'conflict' ? <>
          <button type="button" onClick={address.keepChanges}>{ui('保留本页修改')}</button>
          <button type="button" onClick={() => { setEditing(null); void address.useSaved() }}>{ui('使用已保存内容')}</button>
        </> : <button type="button" onClick={address.retry}>{ui('重试')}</button>}</div>
      </div>}
      {address.cacheError && address.saving && <p className="project-addresses-panel__hint" role="alert">{ui('浏览器无法暂存修改，请保持页面打开直到保存完成。')}</p>}
      <div className="project-addresses-panel__toolbar">
        <span>{book ? uiFormat('{0} 行 · {1} 列', book.rows.length, book.columns.length) : ui('项目地址簿')}</span>
        <div><button type="button" onClick={addRow} disabled={!address.ready}><Plus size={15} />{ui('新增行')}</button>
          <button type="button" onClick={addColumn} disabled={!address.ready}><Columns3 size={15} />{ui('新增列')}</button>
          <button className="project-addresses-panel__refresh" type="button" data-tooltip={ui('刷新项目地址')} aria-label={ui('刷新项目地址')}
            disabled={address.loading || address.saving} onClick={address.retry}><RefreshCw size={15} /></button></div>
      </div>
      {book ? <div ref={gridScroll} className="project-addresses-grid-scroll" tabIndex={0} role="region" aria-label={ui('项目地址表格')}>
        <table className="project-addresses-grid" style={{ minWidth: 78 + 220 * book.columns.length }}>
          <colgroup><col className="project-addresses-grid__index-column" />{book.columns.map((column, index) => <col key={column.id} className={index === 0 ? 'project-addresses-grid__name-column' : undefined} />)}<col className="project-addresses-grid__action-column" /></colgroup>
          <thead><tr><th scope="col" className="project-addresses-grid__index"><span aria-hidden="true">#</span><span className="sr-only">{ui('行号')}</span></th>
            {book.columns.map(column => <th key={column.id} scope="col" tabIndex={-1} data-column-id={column.id}>
              <div className="project-addresses-grid__column-heading">
                {editing?.kind === 'column' && editing.columnId === column.id ? <input
                  ref={node => { editor.current = node }} data-project-address-editor defaultValue={column.name} maxLength={512}
                  aria-label={ui('编辑列名')}
                  onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
                  onKeyDown={finishEdit} onBlur={event => {
                    if (skipEditorBlur.current) return
                    renameColumn(column.id, event.currentTarget.value)
                    setEditing(null); setComposing(false)
                  }} />
                  : <button className="project-addresses-grid__column-name" type="button" data-tooltip={ui('修改列名')} disabled={!address.ready}
                    onClick={() => setEditing({ kind: 'column', columnId: column.id, initial: column.name })}>
                    <span>{column.name || ui('未命名列')}</span><Pencil size={12} aria-hidden="true" />
                  </button>}
                <button className="project-addresses-grid__remove" type="button" data-tooltip={ui('删除列')} aria-label={uiFormat('删除列 {0}', column.name || ui('未命名列'))}
                  disabled={!address.ready || book.columns.length <= 1} onClick={() => {
                    if (!window.confirm(uiFormat('删除“{0}”列及其内容？', column.name || ui('未命名列')))) return
                    setEditing(null)
                    change({ type: 'column.remove', columnId: column.id, expectedName: column.name,
                      expectedValues: Object.fromEntries(book.rows.map(row => [row.id, row.cells[column.id] ?? ''])) })
                  }}><Trash2 size={13} /></button>
              </div>
            </th>)}<th scope="col"><span className="sr-only">{ui('行操作')}</span></th>
          </tr></thead>
          <tbody>{book.rows.length === 0 ? <tr><td className="project-addresses-grid__empty" colSpan={book.columns.length + 2}>{ui('点击“新增行”，记录第一个项目地址。')}</td></tr>
            : book.rows.map((row, index) => <tr key={row.id} data-row-id={row.id}>
              <th scope="row" className="project-addresses-grid__index">{index + 1}</th>
              {book.columns.map(column => {
                const value = row.cells[column.id] ?? ''
                const active = editing?.kind === 'cell' && editing.rowId === row.id && editing.columnId === column.id
                return <td key={column.id} tabIndex={0} data-column-id={column.id}
                  aria-label={uiFormat('第 {0} 行，{1}', index + 1, column.name || ui('未命名列'))}
                  className={active ? 'project-addresses-grid__cell project-addresses-grid__cell--editing' : 'project-addresses-grid__cell'}
                  onClick={event => { if (!(event.target as Element).closest('a, button, textarea')) editCell(row.id, column.id) }}
                  onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === 'F2')) { event.preventDefault(); editCell(row.id, column.id) } }}>
                  {active ? <textarea ref={node => { editor.current = node }} data-project-address-editor defaultValue={value}
                    rows={Math.max(1, value.split('\n').length)} maxLength={100_000}
                    aria-label={uiFormat('编辑第 {0} 行，{1}', index + 1, column.name || ui('未命名列'))}
                    onInput={event => {
                      const rows = Math.max(1, event.currentTarget.value.split('\n').length)
                      if (event.currentTarget.rows !== rows) event.currentTarget.rows = rows
                    }}
                    onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
                    onKeyDown={finishEdit} onBlur={event => {
                      if (skipEditorBlur.current) return
                      updateCell(row.id, column.id, event.currentTarget.value)
                      setEditing(null); setComposing(false)
                    }} />
                    : <div className="project-addresses-grid__cell-content">{projectAddressTextParts(value).map((part, partIndex) => part.href
                      ? <a key={partIndex} href={part.href} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>{part.text}</a>
                      : <span key={partIndex}>{part.text}</span>)}{!value && <span className="project-addresses-grid__placeholder">{ui('点击填写')}</span>}</div>}
                </td>
              })}
              <td className="project-addresses-grid__row-actions"><button className="project-addresses-grid__remove" type="button" aria-label={uiFormat('删除第 {0} 行', index + 1)} data-tooltip={ui('删除行')}
                disabled={!address.ready} onClick={() => {
                  if (!window.confirm(ui('删除这一行及其内容？'))) return
                  setEditing(null); change({ type: 'row.remove', rowId: row.id, expectedCells: row.cells })
                }}><Trash2 size={14} /></button></td>
            </tr>)}</tbody>
        </table>
      </div> : <div className="project-addresses-panel__loading">{address.loading ? <><LoaderCircle size={18} className="spin" />{ui('读取项目地址…')}</> : ui('项目地址暂时无法读取。')}</div>}
    </div>
  </ChatOverlayPanel>
})
