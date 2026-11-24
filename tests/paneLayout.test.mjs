import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/paneLayout.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { readPersistedPaneLayout, restoreWorkspacePanes, savePersistedPaneLayout } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const legacy = { openPaneIndexes: [0, 2], selectedPaneIndex: 2, threadIdsByPane: { 0: 'single-a', 2: 'single-b' }, enginesByPane: { 2: 'claude-code' } }

function stores(value) {
  const memory = () => {
    const values = new Map(value ? [['devwisp.pane-layout', JSON.stringify(value)]] : [])
    return { getItem: (key) => values.get(key) ?? null, setItem: (key, next) => values.set(key, next) }
  }
  globalThis.window = { sessionStorage: memory(), localStorage: memory() }
}

test('existing single-chat layouts reopen without requiring group fields', () => {
  stores(legacy)
  const restored = readPersistedPaneLayout()
  for (const key of Object.keys(legacy)) assert.deepEqual(restored[key], legacy[key])
  assert.deepEqual(restored.collaborationIds, [])
})

test('group panes and their selected group survive saving alongside single-chat panes', () => {
  stores()
  savePersistedPaneLayout({ ...legacy, collaborationIds: ['group-a', 'group-b'], selectedCollaborationId: 'group-b' })
  assert.deepEqual(readPersistedPaneLayout(), { ...legacy, collaborationIds: ['group-a', 'group-b'], selectedCollaborationId: 'group-b' })
  window.sessionStorage.getItem = () => null
  assert.equal(readPersistedPaneLayout().selectedCollaborationId, 'group-b')
})

test('invalid or duplicate group slots cannot break the old layout or select an absent group', () => {
  stores({ ...legacy, collaborationIds: [null, '', ' group-a ', 'group-a', 42, 'x'.repeat(513), 'b', 'c', 'd', 'e', 'f'], selectedCollaborationId: 'missing' })
  const restored = readPersistedPaneLayout()
  assert.deepEqual(restored.collaborationIds, ['group-a', 'b', 'c', 'd', 'e'])
  assert.equal(restored.selectedCollaborationId, undefined)
  assert.deepEqual(restored.threadIdsByPane, legacy.threadIdsByPane)
})

test('mixed window order and focused window survive a reload', () => {
  const panes = [{ kind: 'collaboration', id: 'group-a' }, { kind: 'chat', index: 2 }, { kind: 'chat', index: 0 }]
  stores()
  savePersistedPaneLayout({ ...legacy, collaborationIds: ['group-a'], panes, selectedWorkspacePane: 'group:group-a' })
  const restored = readPersistedPaneLayout()
  assert.deepEqual(restoreWorkspacePanes(restored), panes)
  assert.equal(restored.selectedWorkspacePane, 'group:group-a')
})

test('closing the last single-chat window still permits restoring group windows', () => {
  const panes = [{ kind: 'collaboration', id: 'group-a' }, { kind: 'collaboration', id: null }]
  stores({ openPaneIndexes: [], selectedPaneIndex: 0, collaborationIds: ['group-a'], panes, selectedWorkspacePane: 'group:' })
  const restored = readPersistedPaneLayout()
  assert.deepEqual(restoreWorkspacePanes(restored), panes)
  assert.equal(restored.selectedWorkspacePane, 'group:')
})

test('mixed layouts reject unknown slots, duplicates, and invalid focus', () => {
  stores({ ...legacy, collaborationIds: ['group-a'], panes: [null, {}, { kind: 'chat', index: 4 },
    { kind: 'collaboration', id: 'missing' }, { kind: 'chat', index: 2 }, { kind: 'chat', index: 2 },
    { kind: 'collaboration', id: 'group-a' }], selectedWorkspacePane: 'chat:4' })
  const restored = readPersistedPaneLayout()
  assert.deepEqual(restoreWorkspacePanes(restored), [{ kind: 'chat', index: 2 }, { kind: 'collaboration', id: 'group-a' }])
  assert.equal(restored.selectedWorkspacePane, 'chat:2')
})

test('old single and separate group workspaces migrate without opening extra windows', () => {
  stores(legacy)
  assert.deepEqual(restoreWorkspacePanes(readPersistedPaneLayout()), [{ kind: 'chat', index: 0 }, { kind: 'chat', index: 2 }])
  stores({ ...legacy, collaborationIds: ['group-a', 'group-b'], selectedCollaborationId: 'group-b' })
  assert.deepEqual(restoreWorkspacePanes(readPersistedPaneLayout()), [{ kind: 'collaboration', id: 'group-a' }, { kind: 'collaboration', id: 'group-b' }])
})

test('Antigravity pane engine survives reload', () => {
  stores({ ...legacy, enginesByPane: { 2: 'antigravity' }, threadIdsByPane: { 2: 'antigravity:session' } })
  assert.equal(readPersistedPaneLayout().enginesByPane[2], 'antigravity')
})
