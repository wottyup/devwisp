/** Bounded streaming BPE context; the estimate is never used for billing. */
export class StreamTokenCounter {
  private tail = ''
  private committed = 0
  constructor(private count: (text: string) => number) {}

  append(delta: string) {
    this.tail += delta
    if (this.tail.length > 8192) {
      let cut = this.tail.length - 4096
      const boundary = this.tail.lastIndexOf(' ', cut)
      if (boundary >= cut - 1024) cut = boundary
      if (/[\uD800-\uDBFF]/u.test(this.tail[cut - 1] ?? '')) cut -= 1
      this.committed += this.count(this.tail.slice(0, cut))
      this.tail = this.tail.slice(cut)
    }
    return this.committed + this.count(this.tail)
  }
}
