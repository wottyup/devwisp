// Budget all retained history data, including diffs and attachments. Counting
// only message bodies lets a short conversation retain arbitrarily large edits.
// Walk values without allocating a second serialized copy of the history.
export function historyMemoryCharacters(value: unknown): number {
  if (typeof value === 'string') return value.length
  if (value === null || value === undefined) return 0
  if (typeof value !== 'object') return 8
  if (Array.isArray(value)) {
    return value.reduce((sum, item) => sum + 8 + historyMemoryCharacters(item), 16)
  }
  let characters = 16
  for (const key of Object.keys(value)) {
    characters += key.length + 8 + historyMemoryCharacters((value as Record<string, unknown>)[key])
  }
  return characters
}
