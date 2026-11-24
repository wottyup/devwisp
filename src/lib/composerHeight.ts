export const minComposerHeight = 45
export const maxComposerHeight = 260
export const defaultComposerHeight = 72
export const compactLandscapeComposerHeight = 50

/** One workspace owns the resized height; drafts still belong to each chat. */
export function createComposerHeightStore() {
  let height: number | null = null
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => height,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    resize(value: number) {
      if (!Number.isFinite(value)) return
      const next = Math.min(maxComposerHeight, Math.max(minComposerHeight, value))
      if (next === height) return
      height = next
      for (const listener of listeners) listener()
    },
  }
}

export type ComposerHeightStore = ReturnType<typeof createComposerHeightStore>
