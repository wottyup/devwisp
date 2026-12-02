export interface ProjectAddressColumn { id: string; name: string }
export interface ProjectAddressRow { id: string; cells: Record<string, string> }
export interface ProjectAddressBook {
  revision: number
  updatedAt: string | null
  columns: ProjectAddressColumn[]
  rows: ProjectAddressRow[]
}

export type ProjectAddressChange =
  | { type: 'cell.update'; rowId: string; columnId: string; value: string; expectedValue: string }
  | { type: 'column.rename'; columnId: string; name: string; expectedName: string }
  | { type: 'row.add'; id: string }
  | { type: 'column.add'; id: string; name: string }
  | { type: 'row.remove'; rowId: string; expectedCells: Record<string, string> }
  | { type: 'column.remove'; columnId: string; expectedName: string; expectedValues: Record<string, string> }

/** Apply pending changes for immediate display; the server checks original values. */
export function applyAddressChange(book: ProjectAddressBook, change: ProjectAddressChange): ProjectAddressBook {
  switch (change.type) {
    case 'row.add': return book.rows.some(row => row.id === change.id) ? book
      : { ...book, rows: [...book.rows, { id: change.id, cells: {} }] }
    case 'column.add': return book.columns.some(column => column.id === change.id) ? book
      : { ...book, columns: [...book.columns, { id: change.id, name: change.name }] }
    case 'row.remove': return { ...book, rows: book.rows.filter(row => row.id !== change.rowId) }
    case 'column.remove': return {
      ...book, columns: book.columns.filter(column => column.id !== change.columnId),
      rows: book.rows.map(row => {
        const cells = { ...row.cells }; delete cells[change.columnId]
        return { ...row, cells }
      }),
    }
    case 'column.rename': return { ...book, columns: book.columns.map(column => column.id === change.columnId ? { ...column, name: change.name } : column) }
    case 'cell.update': return { ...book, rows: book.rows.map(row => row.id !== change.rowId ? row
      : { ...row, cells: { ...row.cells, [change.columnId]: change.value } }) }
  }
}

export function applyAddressChanges(book: ProjectAddressBook, changes: readonly ProjectAddressChange[]) {
  return changes.reduce(applyAddressChange, book)
}

/** Only rebase after the user explicitly chooses to keep this page's edits. */
export function rebaseAddressChanges(server: ProjectAddressBook, changes: readonly ProjectAddressChange[], local: ProjectAddressBook) {
  let current = server
  const rebased: ProjectAddressChange[] = []
  const add = (change: ProjectAddressChange) => { rebased.push(change); current = applyAddressChange(current, change) }
  const restoreColumn = (id: string) => {
    if (!current.columns.some(column => column.id === id)) add({ type: 'column.add', id, name: local.columns.find(column => column.id === id)?.name ?? '' })
  }
  for (const change of changes) {
    if (change.type === 'cell.update') {
      restoreColumn(change.columnId)
      if (!current.rows.some(row => row.id === change.rowId)) {
        add({ type: 'row.add', id: change.rowId })
        for (const [columnId, value] of Object.entries(local.rows.find(row => row.id === change.rowId)?.cells ?? {})) {
          if (!value) continue
          restoreColumn(columnId)
          add({ type: 'cell.update', rowId: change.rowId, columnId, value, expectedValue: '' })
        }
      }
      const expectedValue = current.rows.find(row => row.id === change.rowId)?.cells[change.columnId] ?? ''
      if (expectedValue !== change.value) add({ ...change, expectedValue })
    } else if (change.type === 'column.rename') {
      restoreColumn(change.columnId)
      const expectedName = current.columns.find(column => column.id === change.columnId)?.name ?? ''
      if (expectedName !== change.name) add({ ...change, expectedName })
    } else if (change.type === 'row.remove') {
      const row = current.rows.find(row => row.id === change.rowId)
      if (row) add({ ...change, expectedCells: row.cells })
    } else if (change.type === 'column.remove') {
      const column = current.columns.find(column => column.id === change.columnId)
      if (column) add({ ...change, expectedName: column.name, expectedValues: Object.fromEntries(current.rows.map(row => [row.id, row.cells[column.id] ?? ''])) })
    } else add(change)
  }
  return rebased
}

export function projectAddressTextParts(text: string): Array<{ text: string; href?: string }> {
  const parts: Array<{ text: string; href?: string }> = []
  let cursor = 0
  for (const match of text.matchAll(/https?:\/\/[^\s<>"、，；]+/giu)) {
    const address = match[0].replace(/[.,;!、，。；！？）】]+$/u, '').replace(/\)+$/, ending => {
      const opens = (match[0].match(/\(/g) ?? []).length
      const closes = (match[0].match(/\)/g) ?? []).length
      return ending.slice(0, Math.max(0, ending.length - (closes - opens)))
    })
    if (!address) continue
    try {
      const url = new URL(address)
      if (!url.hostname || !['http:', 'https:'].includes(url.protocol)) continue
      if (match.index > cursor) parts.push({ text: text.slice(cursor, match.index) })
      parts.push({ text: address, href: url.href })
      cursor = match.index + address.length
    } catch { /* Incomplete addresses stay editable plain text. */ }
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) })
  return parts
}
