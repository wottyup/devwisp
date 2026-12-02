// Identify generated context from directories, never from a source extension.
const generatedDirectories = new Set([
  'dist', 'node_modules', '.next', '.nuxt', '.output', '.vite', '.turbo',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.gradle', '.kotlin',
])

export function groupFileChanges<T extends { path: string }>(files: readonly T[]) {
  const project: T[] = [], generated: T[] = []
  for (const file of files) {
    const output = file.path.replace(/\\/g, '/').split('/').slice(0, -1).some((part) => generatedDirectories.has(part))
    if (output) generated.push(file)
    else project.push(file)
  }
  return { project, generated }
}
