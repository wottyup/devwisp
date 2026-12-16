import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ChatFileChangeCard, numberDiffLines, summarizeFileChanges } from '../src/components/ChatStatusBar'
import { Drawer } from '../src/components/common/Drawer'

// Each sample includes the whole file, so the preview and diff use the same source.
const summary = summarizeFileChanges([{
  changes: [
    {
      path: 'src/search.ts',
      additions: 3,
      deletions: 1,
      diff: `@@ -1,4 +1,6 @@
 type Search = (query: string) => void
+let timer: number | undefined
 export function onInput(query: string, search: Search) {
-  search(query)
+  clearTimeout(timer)
+  timer = window.setTimeout(search, 300, query)
 }`,
    },
    {
      path: 'tests/search.test.ts',
      additions: 12,
      deletions: 0,
      diff: `@@ -0,0 +1,12 @@
+import { afterEach, expect, it, vi } from 'vitest'
+import { onInput } from '../src/search'
+
+afterEach(() => { vi.useRealTimers() })
+it('waits for a pause', () => {
+  vi.useFakeTimers()
+  const search = vi.fn()
+  onInput('maple', search)
+  expect(search).not.toHaveBeenCalled()
+  vi.advanceTimersByTime(300)
+  expect(search).toHaveBeenCalledWith('maple')
+})`,
    },
  ],
}])

export function ReviewDemo({ theme, onInsertPath }) {
  const [file, setFile] = useState(null)

  return <>
    <ChatFileChangeCard summary={summary} onInsertPath={onInsertPath}
      onOpenFile={(path, diff) => setFile({ path, lines: numberDiffLines(diff).filter(line => line.newLine !== null) })} />
    {createPortal(<div className={'composer-portal-theme remote-shell--theme-' + theme}>
      <Drawer open={Boolean(file)} title={file?.path ?? ''}
        placement="center" className="review-preview" onClose={() => setFile(null)}>
        <pre tabIndex={0}>{file?.lines.map(({ line, newLine }) =>
          <span key={newLine}><span aria-hidden="true">{newLine}</span>{line.slice(1)}</span>)}</pre>
      </Drawer>
    </div>, document.body)}
  </>
}
