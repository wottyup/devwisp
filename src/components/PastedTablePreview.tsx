import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { memo, useId, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Pencil, Table2, X } from './common/Icons'
import { readPastedTables, serializePastedTables, type PastedTableBlock } from '../lib/pastedTable'

const maxPreviewRows = 200
const maxPreviewCells = 2_000

interface PastedTablePreviewProps {
  content: string
  onChange?: (content: string) => void
  onRemove?: () => void
  disabled?: boolean
  maxRows?: number
  collapsible?: boolean
}

export const PastedTablePreview = memo(function PastedTablePreview({ content, onChange, onRemove, disabled = false, maxRows = maxPreviewRows, collapsible = false }: PastedTablePreviewProps) {
  useUiLanguage()
  const previewId = useId()
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const visible = !collapsible || expanded
  const tables = useMemo(() => readPastedTables(content), [content])
  const rowCount = tables?.reduce((total, table) => total + table.rows.length, 0) ?? 0
  const columnCount = tables?.reduce((maximum, table) => Math.max(maximum, table.headers.length), 0) ?? 0
  const previewRowLimit = Math.min(maxRows, Math.max(1, Math.floor(maxPreviewCells / Math.max(1, columnCount))))
  let visibleRows = 0

  const updateCell = (tableIndex: number, rowIndex: number, columnIndex: number, value: string) => {
    if (!tables || !onChange) return
    const nextTables = tables.map((table, currentTableIndex) => {
      if (currentTableIndex !== tableIndex) return table
      if (rowIndex < 0) {
        return { ...table, headers: table.headers.map((cell, currentColumnIndex) => currentColumnIndex === columnIndex ? value : cell) }
      }
      return {
        ...table,
        rows: table.rows.map((row, currentRowIndex) => currentRowIndex === rowIndex
          ? row.map((cell, currentColumnIndex) => currentColumnIndex === columnIndex ? value : cell)
          : row),
      }
    })
    onChange(serializePastedTables(nextTables))
  }

  const renderTable = (table: PastedTableBlock, tableIndex: number, rows: string[][], editable = false) => {
    // A rowspan cannot cross a thead/tbody boundary. Keep such headers in the
    // same row group as the cells beneath them, and don't make them sticky.
    const spansHeader = table.spans?.[0]?.some((span) => span && span.rowSpan > 1)
    const renderRow = (row: string[], rowIndex: number) => <tr key={rowIndex} style={table.spans ? { height: 'calc(1.5em + 15px)' } : undefined}>{row.map((cell, columnIndex) => {
      const span = table.spans?.[rowIndex]?.[columnIndex]
      if (span === null) return null
      const Cell = rowIndex === 0 ? 'th' : 'td'
      return <Cell key={columnIndex} scope={rowIndex === 0 ? (span && span.colSpan > 1 ? 'colgroup' : 'col') : undefined}
        rowSpan={span ? Math.min(span.rowSpan, rows.length + 1 - rowIndex) : undefined} colSpan={span?.colSpan}
        className={editable ? 'pasted-table-preview__edit-cell' : undefined}
        style={{ textAlign: table.alignments[columnIndex],
          borderRight: columnIndex + (span?.colSpan ?? 1) < table.headers.length ? '1px solid var(--pasted-table-border)' : 0,
          ...(rowIndex === 0 && spansHeader ? { position: 'static' } : {}) }}>
        {editable ? <input className={`pasted-table-preview__cell-input${rowIndex === 0 ? ' pasted-table-preview__cell-input--header' : ''}`} type="text" value={cell}
          onChange={(event) => updateCell(tableIndex, rowIndex - 1, columnIndex, event.currentTarget.value)}
          aria-label={rowIndex === 0 ? uiFormat('第 {0} 张表第 {1} 列标题', tableIndex + 1, columnIndex + 1) : uiFormat('第 {0} 张表第 {1} 行第 {2} 列', tableIndex + 1, rowIndex, columnIndex + 1)} spellCheck={false} /> : cell}
      </Cell>
    })}</tr>
    return <table className="pasted-table-preview__table" key={tableIndex} style={{ width: `max(100%, ${table.headers.length * 210}px)` }}>
      <colgroup>{table.headers.map((_, column) => <col key={column} style={{ width: `${100 / table.headers.length}%` }} />)}</colgroup>
      {spansHeader ? <tbody>{renderRow(table.headers, 0)}{rows.map((row, index) => renderRow(row, index + 1))}</tbody> : <>
        <thead>{renderRow(table.headers, 0)}</thead>
        <tbody>{rows.map((row, index) => renderRow(row, index + 1))}</tbody>
      </>}
    </table>
  }

  return <section className="pasted-table-preview" aria-label={ui("粘贴表格")}>
    <div className="pasted-table-preview__heading">
      <Table2 size={16} aria-hidden="true" />
      <span className="pasted-table-preview__title">
        <strong>{ui("粘贴表格")}</strong>
        <small>{tables ? uiFormat(visible ? "{0} 行 · {1} 列{2} · 左右滑动查看" : "{0} 行 · {1} 列{2}", rowCount.toLocaleString(), columnCount, tables.length > 1 ? uiFormat(' · {0} 张表', tables.length) : '') : ui('Markdown 原文')}</small>
      </span>
      {collapsible ? <button className="pasted-table-preview__action" type="button" aria-expanded={visible} aria-controls={previewId} aria-label={visible ? ui('收起表格') : ui('展开表格')} onClick={() => {
        setExpanded((current) => !current)
        setEditing(false)
      }}>{visible ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}{visible ? ui('收起') : ui('展开')}</button> : null}
      {onChange ? <button className="pasted-table-preview__action" type="button" disabled={disabled} onClick={() => {
        setExpanded(true)
        setEditing((current) => !current)
      }} aria-label={editing ? ui('完成表格编辑') : tables ? ui('编辑表格') : ui('编辑表格原文')}>{editing ? ui('完成') : <><Pencil size={13} aria-hidden="true" />{tables ? ui('编辑表格') : ui('编辑原文')}</>}</button> : null}
      {onRemove ? <button className="pasted-table-preview__remove" type="button" disabled={disabled} onClick={onRemove} aria-label={ui("移除粘贴表格")} data-tooltip={ui("移除粘贴表格")}><X size={15} /></button> : null}
    </div>
    <div id={previewId} hidden={!visible}>
      {visible && (editing && onChange
        ? tables
          ? <div className="pasted-table-preview__scroll" role="region" aria-label={ui("编辑粘贴表格")} tabIndex={0} onKeyDownCapture={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setEditing(false)
            }
          }}>
            {tables.map((table, tableIndex) => renderTable(table, tableIndex, table.rows, true))}
          </div>
          : <textarea className="pasted-table-preview__source" autoFocus value={content} onChange={(event) => onChange(event.currentTarget.value)} onKeyDownCapture={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setEditing(false)
            }
          }} aria-label={ui("编辑表格 Markdown 原文")} spellCheck={false} />
        : tables
          ? <div className="pasted-table-preview__scroll" role="region" aria-label={ui("可左右滑动的粘贴表格")} tabIndex={0}>
            {tables.map((table, tableIndex) => {
              const remaining = Math.max(0, previewRowLimit - visibleRows)
              const rows = table.rows.slice(0, remaining)
              visibleRows += rows.length
              if (tableIndex > 0 && remaining === 0) return null
              return renderTable(table, tableIndex, rows)
            })}
          </div>
          : <pre className="pasted-table-preview__fallback">{content}</pre>)}
      {visible && !editing && rowCount > previewRowLimit ? <p className="pasted-table-preview__note">{ui("仅预览前")} {previewRowLimit} {ui("行，发送时包含全部内容。")}</p> : null}
    </div>
  </section>
}, (previous, next) => previous.content === next.content
  && previous.disabled === next.disabled
  && previous.maxRows === next.maxRows
  && previous.collapsible === next.collapsible
  && Boolean(previous.onChange) === Boolean(next.onChange)
  && Boolean(previous.onRemove) === Boolean(next.onRemove))
