import { parseMarkdownTableBlock, type MarkdownTableBlock } from './markdownTableParser.mjs'

export interface PastedTableCellSpan {
  rowSpan: number
  colSpan: number
}

export interface PastedTableBlock extends MarkdownTableBlock {
  // The first row is the header. Null marks a cell covered by another cell.
  spans?: (PastedTableCellSpan | null)[][]
}

const maxExpandedCells = 250_000

export function pastedTablesFromHtml(html: string): PastedTableBlock[] {
  if (!/<table[\s>]/i.test(html)) return []
  try {
    const document = new DOMParser().parseFromString(html, 'text/html')
    document.querySelectorAll('script, style, template, noscript').forEach((element) => element.remove())
    return Array.from(document.querySelectorAll('table'))
      .filter((table) => !table.parentElement?.closest('table'))
      .flatMap((table): PastedTableBlock[] => {
        const sourceRows = Array.from(table.rows)
        const values: string[][] = sourceRows.map(() => [])
        const spans: (PastedTableCellSpan | null)[][] = sourceRows.map(() => [])
        const groupEnds: number[] = []
        for (let row = sourceRows.length - 1; row >= 0; row -= 1) {
          groupEnds[row] = sourceRows[row].parentElement === sourceRows[row + 1]?.parentElement ? groupEnds[row + 1] : row + 1
        }
        let columnCount = 0
        let hasMergedCells = false
        sourceRows.forEach((row, rowIndex) => {
          let columnIndex = 0
          // rowspan="0" extends to the end of its own row group.
          const groupEnd = groupEnds[rowIndex]
          for (const cell of Array.from(row.cells)) {
            const rowSpan = Math.min(cell.rowSpan || groupEnd - rowIndex, groupEnd - rowIndex)
            const colSpan = cell.colSpan
            const occupied = () => Array.from({ length: colSpan }, (_, offset) => spans[rowIndex][columnIndex + offset])
              .some((span) => span !== undefined)
            while (occupied()) columnIndex += 1
            columnCount = Math.max(columnCount, columnIndex + colSpan)
            if (columnCount * sourceRows.length > maxExpandedCells) throw new RangeError('Pasted table is too large')
            values[rowIndex][columnIndex] = cell.textContent?.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim() ?? ''
            for (let rowOffset = 0; rowOffset < rowSpan; rowOffset += 1) {
              for (let columnOffset = 0; columnOffset < colSpan; columnOffset += 1) {
                spans[rowIndex + rowOffset][columnIndex + columnOffset] = rowOffset === 0 && columnOffset === 0
                  ? { rowSpan, colSpan } : null
              }
            }
            hasMergedCells ||= rowSpan > 1 || colSpan > 1
            columnIndex += colSpan
          }
        })
        if (!columnCount) return []
        const rows = values.map((row) => Array.from({ length: columnCount }, (_, column) => row[column] ?? ''))
        return [{
          headers: rows[0], rows: rows.slice(1),
          alignments: Array.from({ length: columnCount }, () => 'left'),
          nextLine: 0,
          ...(hasMergedCells ? { spans: spans.map((row) => Array.from({ length: columnCount }, (_, column) => row[column] === null ? null : row[column] ?? { rowSpan: 1, colSpan: 1 })) } : {}),
        }]
      })
  } catch {
    return []
  }
}

export function readPastedTables(content: string): PastedTableBlock[] | null {
  const normalized = content.replace(/\r\n?/g, '\n').trim()
  if (normalized.startsWith('<table')) {
    const tables = pastedTablesFromHtml(normalized)
    return tables.length ? tables : null
  }
  const lines = normalized.split('\n')
  const tables: PastedTableBlock[] = []
  let index = 0
  while (index < lines.length) {
    if (!lines[index].trim()) { index += 1; continue }
    const table = parseMarkdownTableBlock(lines, index)
    if (!table) return null
    tables.push(table)
    index = table.nextLine
  }
  return tables.length ? tables : null
}

function escapeMarkdownCell(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[\r\n\t\u00a0]+/g, ' ').trim()
}

function escapeHtmlCell(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export function serializePastedTables(tables: PastedTableBlock[]) {
  // HTML tables are valid Markdown and retain spans in drafts and sent attachments.
  // Only cell text and span attributes are emitted; clipboard markup is never rendered.
  const asHtml = tables.some((table) => table.spans)
  return tables.map((table) => {
    if (asHtml) {
      const rows = [table.headers, ...table.rows].map((row, rowIndex) => {
        const tag = rowIndex === 0 ? 'th' : 'td'
        const cells = row.map((value, columnIndex) => {
          const span = table.spans?.[rowIndex]?.[columnIndex]
          if (span === null) return ''
          const attributes = `${span && span.rowSpan > 1 ? ` rowspan="${span.rowSpan}"` : ''}${span && span.colSpan > 1 ? ` colspan="${span.colSpan}"` : ''}`
          return `    <${tag}${attributes}>${escapeHtmlCell(value)}</${tag}>`
        }).filter(Boolean)
        return ['  <tr>', ...cells, '  </tr>'].join('\n')
      })
      return ['<table>', ...rows, '</table>'].join('\n')
    }
    const header = `| ${table.headers.map(escapeMarkdownCell).join(' | ')} |`
    const separator = `| ${table.alignments.map((alignment) => alignment === 'center' ? ':---:' : alignment === 'right' ? '---:' : '---').join(' | ')} |`
    const rows = table.rows.map((row) => `| ${row.map(escapeMarkdownCell).join(' | ')} |`)
    return [header, separator, ...rows].join('\n')
  }).join('\n\n')
}
