// Only defer presentation work. Incoming messages, tools and connections keep
// running while a desktop window owns a pointer gesture.
const activeGestures = new Set<symbol>()
const listeners = new Set<() => void>()

export function isOverlayInteracting() {
  return activeGestures.size > 0
}

export function subscribeToOverlayInteraction(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function beginOverlayInteraction() {
  const gesture = Symbol()
  const wasActive = isOverlayInteracting()
  activeGestures.add(gesture)
  if (!wasActive) for (const listener of listeners) listener()
  return () => {
    if (!activeGestures.delete(gesture) || isOverlayInteracting()) return
    for (const listener of listeners) listener()
  }
}
