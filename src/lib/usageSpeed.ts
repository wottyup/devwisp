export const OUTPUT_SPEED_WINDOW_MS = 3000
export const OUTPUT_SPEED_WARMUP_MS = 500

/** Arrival throughput of newly streamed tokens, never a whole-turn average. */
export class RollingOutputSpeed {
  private startedAt: number | null = null
  private points: Array<{ at: number; tokens: number }> = []
  private counts = new Map<string, number>()

  begin(at: number) {
    if (Number.isFinite(at) && this.startedAt === null) this.startedAt = at
  }

  observe(itemId: string, count: number, at: number) {
    if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(at)) return
    this.begin(at)
    const previous = this.counts.get(itemId) ?? 0
    this.counts.set(itemId, count)
    // Re-tokenizing a word's suffix can merge tokens. Estimating each delta
    // independently would overcount fragmented words.
    this.points.push({ at, tokens: count - previous })
    this.prune(at)
  }

  private prune(now: number) {
    this.points = this.points.filter((point) => point.at > now - OUTPUT_SPEED_WINDOW_MS)
  }

  rate(now: number): number | null {
    if (this.startedAt === null || !Number.isFinite(now) || now - this.startedAt < OUTPUT_SPEED_WARMUP_MS) return null
    this.prune(now)
    const tokens = this.points.reduce((sum, point) => point.at <= now ? sum + point.tokens : sum, 0)
    return Math.max(0, tokens) * 1000 / Math.min(OUTPUT_SPEED_WINDOW_MS, now - this.startedAt)
  }
}
