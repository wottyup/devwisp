import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/paneLayout.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { maxConcurrentPaneCount, moveWorkspacePane, readPersistedPaneLayout, resolveDisplayedWorkspacePanes, restoreWorkspacePanes, savePersistedPaneLayout } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
const legacy = { openPaneIndexes: [0, 2], selectedPaneIndex: 2, threadIdsByPane: { 0: 'single-a', 2: 'single-b' }, enginesByPane: { 2: 'claude-code' } }
function stores(value) {
  const memory = () => { const values = new Map(value ? [['devwisp.pane-layout', JSON.stringify(value)]] : []); return { getItem: key => values.get(key) ?? null, setItem: (key, next) => values.set(key, next) } }
  globalThis.window = { sessionStorage: memory(), localStorage: memory() }
}
test('native chat slots, thread IDs and engines survive migration', () => {
  stores(legacy)
  const restored = readPersistedPaneLayout()
  for (const key of Object.keys(legacy)) assert.deepEqual(restored[key], legacy[key])
  assert.deepEqual(restoreWorkspacePanes(restored), [{ kind: 'chat', index: 0 }, { kind: 'chat', index: 2 }])
})
test('mixed legacy workspaces discard group panes and retain ordered native sessions', () => {
  stores({ ...legacy, collaborationIds: ['group-a'], selectedCollaborationId: 'group-a',
    panes: [{ kind: 'collaboration', id: 'group-a' }, { kind: 'chat', index: 2 }, { kind: 'chat', index: 0 }], selectedWorkspacePane: 'group:group-a' })
  const restored = readPersistedPaneLayout()
  assert.deepEqual(restoreWorkspacePanes(restored), [{ kind: 'chat', index: 2 }, { kind: 'chat', index: 0 }])
  assert.equal(restored.selectedWorkspacePane, 'chat:2')
  assert.equal(restored.collaborationIds, undefined)
  assert.deepEqual(restored.threadIdsByPane, legacy.threadIdsByPane)
})
test('group-only workspace falls back to a usable native chat and never revives a group queue ID', () => {
  stores({ openPaneIndexes: [], selectedPaneIndex: 0, threadIdsByPane: { 0: 'collaboration:old' }, collaborationIds: ['old'], panes: [{ kind: 'collaboration', id: 'old' }], selectedWorkspacePane: 'group:old' })
  const restored = readPersistedPaneLayout()
  assert.deepEqual(restoreWorkspacePanes(restored), [{ kind: 'chat', index: 0 }])
  assert.deepEqual(restored.threadIdsByPane, {})
  assert.equal(restored.selectedWorkspacePane, 'chat:0')
})
test('saving a migrated layout writes chat-only records to both storage scopes', () => {
  stores({ ...legacy, collaborationIds: ['old'], selectedCollaborationId: 'old' })
  savePersistedPaneLayout(readPersistedPaneLayout())
  const session = window.sessionStorage.getItem('devwisp.pane-layout')
  assert.equal(session, window.localStorage.getItem('devwisp.pane-layout'))
  assert(!session.includes('collaboration'))
  window.sessionStorage.getItem = () => null
  assert.deepEqual(readPersistedPaneLayout().threadIdsByPane, legacy.threadIdsByPane)
})
test('duplicate, invalid and overflow panes cannot select a missing native slot', () => {
  stores({ ...legacy, panes: [null, {}, { kind: 'chat', index: -1 }, { kind: 'chat', index: 10 }, { kind: 'chat', index: 2 }, { kind: 'chat', index: 2 }], selectedWorkspacePane: 'chat:10' })
  const restored = readPersistedPaneLayout()
  assert.deepEqual(restored.openPaneIndexes, [0, 2])
  assert.deepEqual(restored.panes.map(pane => pane.index), [2, 0])
  assert.equal(restored.selectedWorkspacePane, 'chat:2')
})
test('Antigravity native session and all ten concurrent slots survive reload', () => {
  const indexes = Array.from({ length: maxConcurrentPaneCount }, (_, index) => index)
  stores({ openPaneIndexes: [...indexes, 10], selectedPaneIndex: 9, threadIdsByPane: { 9: 'antigravity:session' }, enginesByPane: { 9: 'antigravity' } })
  const restored = readPersistedPaneLayout()
  assert.equal(restored.panes.length, 10)
  assert.equal(restored.enginesByPane[9], 'antigravity')
  assert.equal(restored.threadIdsByPane[9], 'antigravity:session')
})
test('single-pane view preserves the complete desktop layout', () => {
  const panes = [{ kind: 'chat', index: 0 }, { kind: 'chat', index: 2 }]
  assert.deepEqual(resolveDisplayedWorkspacePanes(panes, panes[1], true), [panes[1]])
  assert.deepEqual(resolveDisplayedWorkspacePanes(panes, panes[1], false), panes)
})
test('a broken session record still falls back to the shared saved layout', () => {
  stores(legacy); window.sessionStorage.getItem = () => 'broken'
  assert.deepEqual(readPersistedPaneLayout().threadIdsByPane, legacy.threadIdsByPane)
})

test('moving sparse slots preserves identities, active session and persisted order', () => {
  const panes = [0, 5, 9].map(index => Object.freeze({ kind: 'chat', index }))
  const reordered = moveWorkspacePane(panes, 9, 0, 'before')
  assert.deepEqual(reordered.map(pane => pane.index), [9, 0, 5])
  assert.equal(reordered[0], panes[2])
  assert.deepEqual(panes.map(pane => pane.index), [0, 5, 9])
  assert.deepEqual(moveWorkspacePane(reordered, 9, 5, 'after').map(pane => pane.index), [0, 5, 9])
  const threadIdsByPane = { 0: 'alpha', 5: 'beta', 9: 'gamma' }
  stores()
  savePersistedPaneLayout({ panes: reordered, openPaneIndexes: [9, 0, 5], selectedPaneIndex: 5,
    selectedWorkspacePane: 'chat:5', threadIdsByPane, enginesByPane: { 5: 'claude-code' } })
  window.sessionStorage.getItem = () => null
  const restored = readPersistedPaneLayout()
  assert.deepEqual(restoreWorkspacePanes(restored), reordered)
  assert.equal(restored.selectedPaneIndex, 5)
  assert.equal(restored.selectedWorkspacePane, 'chat:5')
  assert.deepEqual(restored.threadIdsByPane, threadIdsByPane)
  assert.equal(restored.enginesByPane[5], 'claude-code')
})

test('a no-op or a disappeared drag target leaves the live layout untouched', () => {
  const panes = [0, 5, 9].map(index => ({ kind: 'chat', index }))
  assert.equal(moveWorkspacePane(panes, 5, 9, 'before'), panes)
  assert.equal(moveWorkspacePane(panes, 5, 0, 'after'), panes)
  assert.equal(moveWorkspacePane(panes, 5, 5, 'after'), panes)
  assert.equal(moveWorkspacePane(panes, 7, 9, 'before'), panes)
  assert.equal(moveWorkspacePane(panes, 5, 7, 'after'), panes)
})
