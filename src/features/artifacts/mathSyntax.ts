export type InlineMathPart = { type: 'text' | 'math'; value: string }

function escaped(text: string, index: number): boolean {
  let slashes = 0
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) slashes += 1
  return slashes % 2 === 1
}

/** Currency, escaped dollars and incomplete delimiters stay ordinary text. */
export function splitInlineMath(text: string): InlineMathPart[] {
  const parts: InlineMathPart[] = []
  let cursor = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== '$' || escaped(text, i) || text[i - 1] === '$' || text[i + 1] === '$' || !text[i + 1] || /\s/.test(text[i + 1])) continue
    let end = i + 1
    while (end < text.length && text[end] !== '\n' && (text[end] !== '$' || escaped(text, end))) end += 1
    if (end >= text.length || text[end] !== '$') continue
    if (text[end - 1] === '$' || text[end + 1] === '$' || /\s/.test(text[end - 1]) || /\d/.test(text[end + 1] ?? '')) continue
    if (i > cursor) parts.push({ type: 'text', value: text.slice(cursor, i) })
    parts.push({ type: 'math', value: text.slice(i + 1, end) })
    cursor = end + 1
    i = end
  }
  if (cursor < text.length) parts.push({ type: 'text', value: text.slice(cursor) })
  return parts.length ? parts : [{ type: 'text', value: text }]
}

export interface MathBlock {
  type: 'complete' | 'unfinished'
  value: string
  nextLine: number
}

/** Recognize display math only when its delimiters occupy standalone lines. */
export function readMathBlock(lines: string[], start: number): MathBlock | null {
  const line = lines[start] ?? ''
  const single = /^ {0,3}\$\$(.+?)\$\$[ \t]*$/.exec(line)
  if (single && single[1].trim()) return { type: 'complete', value: single[1], nextLine: start + 1 }
  if (!/^ {0,3}\$\$[ \t]*$/.test(line)) return null
  let end = start + 1
  while (end < lines.length && !/^ {0,3}\$\$[ \t]*$/.test(lines[end])) end += 1
  if (end === lines.length) return { type: 'unfinished', value: lines.slice(start).join('\n'), nextLine: lines.length }
  const value = lines.slice(start + 1, end).join('\n')
  return value.trim()
    ? { type: 'complete', value, nextLine: end + 1 }
    : { type: 'unfinished', value: lines.slice(start, end + 1).join('\n'), nextLine: end + 1 }
}
