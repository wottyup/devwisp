/** Isolated module fixture; not an application entry or real engine acceptance. */
import { createRoot } from 'react-dom/client'
import { useMemo, useState, type CSSProperties } from 'react'
import { ProjectActionsPanel } from '../execution/ProjectActionsPanel'
import type { ActionCollection, ExecutionClient, ExecutionTarget, RunSnapshot } from '../execution/types'
import { ReviewPanel } from './ReviewPanel'
import { anchorForRange, captureChangeSnapshot, createReviewComment, type ReviewTarget } from './model'
import { ReviewStore } from './store'

const target: ReviewTarget = { connectionId: 'local', machineId: 'machine', workspaceId: 'ws', cwd: '/qa/project', targetVersion: '1', threadId: 'thread', windowId: 'window', draftScopeId: 'draft' }
const snapshots = await Promise.all(['turn-1', 'turn-2'].map((turnId, index) => captureChangeSnapshot({ target, source: { threadId: 'thread', turnId, messageId: null, sequence: index }, baseline: { kind: 'recorded-turn', ref: null }, files: [
  { path: 'a/main.ts', kind: 'modified', patch: `@@ -1,2 +1,2 @@\n-old value\n+${index ? 'latest' : 'new'} value\n context\n` },
  { path: 'b/main.ts', kind: 'added', patch: '@@ -0,0 +1 @@\n+second file\n' },
  { path: 'image.png', kind: 'binary' },
  { path: 'missing.ts', kind: 'modified' },
  { path: '/qa/project/a/main.ts', kind: 'modified' },
  { path: 'dist/assets/app.js', kind: 'modified', patch: '@@ -1 +1 @@\n-old build\n+new build\n' },
] })))
const store = new ReviewStore('devwisp.review.qa')
const qa = { appends: [] as unknown[], attempts: [] as string[], failAppend: false, executions: [] as string[], stopped: 0, target, snapshots, store }
Object.assign(window, { qa })

const mockRuns: RunSnapshot[] = []
let collection: ActionCollection = { revision: 1, actions: [{ id: 'test', name: 'Test project', command: 'printf module-fixture', cwd: '.', platform: 'any' as const, environmentRef: null }] }
const client: ExecutionClient = {
  actions: async () => structuredClone(collection),
  saveActions: async (_, value) => { collection = { ...value, revision: value.revision + 1 }; return structuredClone(collection) },
  runs: async () => structuredClone(mockRuns),
  run: async (boundTarget: ExecutionTarget, actionId, requestId) => {
    qa.executions.push(requestId)
    await new Promise(resolve => setTimeout(resolve, 150))
    const run: RunSnapshot = { runId: requestId, requestId, target: boundTarget, action: collection.actions.find(a => a.id === actionId)!, cwd: boundTarget.cwd, state: 'running', exitCode: null, logCursor: 20, createdAt: 1, startedAt: 1, finishedAt: null, error: null }
    mockRuns.unshift(run)
    return structuredClone(run)
  },
  stop: async (_, runId) => { qa.stopped++; const run = mockRuns.find(r => r.runId === runId)!; run.state = 'stopped'; run.exitCode = -15; return structuredClone(run) },
  logs: async (_, runId, cursor = 0) => ({ runId, cursor, nextCursor: 20, text: cursor === 0 ? 'module-fixture log\n' : '', hasMore: false, state: mockRuns.find(r => r.runId === runId)?.state ?? 'running' }),
}

Object.assign(window, { qaStoreConflict: async () => {
  const snapshot = snapshots[0], file = snapshot.files[0]
  const comment = createReviewComment(snapshot, anchorForRange(snapshot, file.id, file.hunks[0].id, 'old', 1, 1), 'original')
  const a = new ReviewStore('devwisp.review.conflict.qa'), b = new ReviewStore('devwisp.review.conflict.qa')
  try {
    await a.capture(snapshot)
    const saved = await a.saveComment(comment)
    const results = await Promise.allSettled([a.saveComment({ ...saved, note: 'A' }), b.saveComment({ ...saved, note: 'B' })])
    if (results.filter(r => r.status === 'fulfilled').length !== 1) throw new Error('concurrent edits were not serialized')
    const forged = structuredClone(snapshot); forged.files[0].hunks[0].lines[0].text = 'overwrite history'
    let rejected = false
    try { await b.capture(forged) } catch { rejected = true }
    if (!rejected) throw new Error('immutable snapshot was overwritten')
    const loaded = await a.load(target)
    if (loaded.snapshots[0].files[0].hunks[0].lines[0].text !== 'old value') throw new Error('history changed')
    const ordering = new ReviewStore('devwisp.review.order.qa')
    try {
      await ordering.capture({ ...snapshots[1], capturedAt: '2026-12-04T00:00:00.000Z' })
      await ordering.capture({ ...snapshots[0], capturedAt: '2026-12-04T00:00:00.000Z' })
      const ordered = await ordering.load(target)
      if (ordered.snapshots.map(s => s.source.turnId).join(',') !== 'turn-1,turn-2') throw new Error('turn order changed at equal capture timestamps')
    } finally { await ordering.close() }
    return true
  } finally { await a.close(); await b.close() }
} })

function App() {
  const [other, setOther] = useState(false)
  const [dark, setDark] = useState(false)
  const boundTarget = useMemo(() => other ? { ...target, threadId: 'other', draftScopeId: 'other' } : target, [other])
  const boundSnapshots = useMemo(() => other ? [] : snapshots, [other])
  return <main style={{ '--panel': dark ? '#202124' : '#f6f6f5', '--panel-raised': dark ? '#2c2d31' : '#eaeae8', '--line': dark ? '#5b5d64' : '#b9bcb7', '--muted': dark ? '#bec2ca' : '#575b56', '--accent': dark ? '#b4c8ee' : '#35577e', color: dark ? '#eeeef0' : '#212321', background: 'var(--panel)', maxWidth: 1050, margin: 'auto', fontFamily: 'sans-serif' } as CSSProperties}>
    <nav><button onClick={() => setOther(value => !value)}>Switch target</button><button onClick={() => setDark(value => !value)}>Switch theme</button></nav>
    <ReviewPanel target={boundTarget} snapshots={boundSnapshots} store={store} maxDocumentCharacters={50000} onAppendDocuments={async command => {
      qa.attempts.push(command.requestId)
      if (qa.failAppend) return { requestId: command.requestId, status: 'unknown' }
      if (!qa.appends.some((v: any) => v.requestId === command.requestId)) qa.appends.push(command)
      return { requestId: command.requestId, status: 'applied' }
    }} />
    <ProjectActionsPanel client={client} target={boundTarget} onAppendLog={async (originalTarget, text) => { qa.appends.push({ target: originalTarget, text }) }} />
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
