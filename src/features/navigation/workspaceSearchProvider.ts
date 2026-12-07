import type { WorkspaceSearchResult } from '../../lib/devwispClient'
import type { NavigationItem, NavigationProvider } from './navigation'

/** S3 supplies its existing read-only search and S0 supplies a revision-aware file opener. */
export function workspaceSearchProvider(search: (cwd: string, query: string, signal: AbortSignal) => Promise<WorkspaceSearchResult>): NavigationProvider {
  return {
    id: 'workspace',
    categories: ['file'],
    async search(query, context, signal) {
      if (!context.cwd) return { items: [], incomplete: true }
      const page = await search(context.cwd, query, signal)
      if (page.cwd !== context.cwd) return { items: [], incomplete: true }
      const items: NavigationItem[] = []
      for (const file of page.files) for (const match of file.matches) {
        if (items.length >= 100) break
        if (!file.revision || match.line < 1 || match.column < 1) continue
        items.push({
          id: JSON.stringify([file.path, match.line, match.column, file.revision]), category: 'file', label: file.path,
          description: `${match.line}:${match.column} · ${match.before}${match.text}${match.after}`,
          target: { kind: 'file', connectionId: context.connectionId, cwd: context.cwd, path: file.path, line: match.line, column: match.column, revision: file.revision },
        })
      }
      return { items, incomplete: page.truncated || page.displayTruncated || page.skippedFiles > 0 || items.length >= 100 || page.files.some((file) => !file.complete) }
    },
  }
}
