import type { ReviewFile } from './model'

export function reviewFilePath(path: string, cwd: string) {
  const normalized = path.replace(/\\/g, '/').replace(/^\.\//, '')
  const root = cwd.replace(/\\/g, '/').replace(/\/+$/, '')
  const insensitive = /^[a-z]:\//i.test(root)
  return (insensitive ? normalized.toLowerCase().startsWith(root.toLowerCase() + '/') : normalized.startsWith(root + '/'))
    ? normalized.slice(root.length + 1) : normalized
}

/** Hide redundant path aliases without changing recorded identities or patches. */
export function presentReviewFiles(files: ReviewFile[], cwd: string) {
  const result: ReviewFile[] = []
  for (const file of files) {
    const index = result.findIndex(other => reviewFilePath(other.path, cwd) === reviewFilePath(file.path, cwd)
      && other.kind === file.kind && reviewFilePath(other.oldPath ?? '', cwd) === reviewFilePath(file.oldPath ?? '', cwd)
      && (other.availability !== 'available' || file.availability !== 'available'
        || other.patch === file.patch && other.content === file.content))
    if (index < 0) result.push(file)
    else if (file.availability === 'available' && result[index].availability !== 'available') result[index] = file
  }
  return result
}
