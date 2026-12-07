/** Refresh a read-only resource without overlapping requests or polling hidden pages. */
export function watchRemoteRead<T>(load: () => Promise<T>, options: {
  onValue: (value: T) => void
  onError?: (reason: unknown) => void
  events?: string[]
  isPaused?: () => boolean
}) {
  let stopped = false
  let inFlight = false
  let refreshQueued = false
  let retryDelay = 1_000
  let timer: number | undefined
  const paused = () => document.visibilityState === 'hidden' || options.isPaused?.()
  const clearTimer = () => { window.clearTimeout(timer); timer = undefined }
  const schedule = (delay: number) => {
    clearTimer()
    if (!stopped && !paused()) timer = window.setTimeout(() => { void refresh() }, delay)
  }
  async function refresh(invalidate = false) {
    if (stopped) return
    if (paused()) { clearTimer(); return }
    if (inFlight) { refreshQueued ||= invalidate; return }
    clearTimer()
    inFlight = true
    try {
      const value = await load()
      if (stopped || refreshQueued) return
      options.onValue(value)
      retryDelay = 1_000
      schedule(30_000)
    } catch (reason) {
      if (stopped || refreshQueued) return
      options.onError?.(reason)
      schedule(retryDelay)
      retryDelay = Math.min(30_000, retryDelay * 2)
    } finally {
      inFlight = false
      if (!stopped && refreshQueued) { refreshQueued = false; void refresh() }
    }
  }
  const events = ['focus', 'online', 'devwisp:resume', ...(options.events ?? [])]
  const onRefresh = (event: Event) => { void refresh(options.events?.includes(event.type)) }
  events.forEach(event => window.addEventListener(event, onRefresh))
  document.addEventListener('visibilitychange', onRefresh)
  void refresh()
  return () => {
    stopped = true
    clearTimer()
    events.forEach(event => window.removeEventListener(event, onRefresh))
    document.removeEventListener('visibilitychange', onRefresh)
  }
}
