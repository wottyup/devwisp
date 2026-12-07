export interface MessageTextBlock {
  type: 'text' | 'raw'
  value: string
}

export interface MessageCodeBlock {
  type: 'code'
  value: string
  language?: string
}

export type MessageBlock = MessageTextBlock | MessageCodeBlock

/**
 * Split only complete, top-level Markdown fences. An unfinished outer fence
 * remains text, including any shorter fences it contains while streaming.
 */
export function splitMessageFences(text: string): MessageBlock[] {
  const lines = [...text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)]
    .filter(match => match[0].length > 0)
    .map(match => ({
      text: match[0].replace(/[\r\n]+$/, ''),
      from: match.index,
      to: match.index + match[0].length,
    }))
  const blocks: MessageBlock[] = []
  let cursor = 0
  for (let i = 0; i < lines.length; i += 1) {
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i].text)
    if (!open || (open[1][0] === '`' && open[2].includes('`'))) continue
    const close = new RegExp(`^ {0,3}${open[1][0]}{${open[1].length},}[\\t ]*$`)
    let end = i + 1
    while (end < lines.length && !close.test(lines[end].text)) end += 1
    if (end === lines.length) {
      if (lines[i].from > cursor) blocks.push({ type: 'text', value: text.slice(cursor, lines[i].from) })
      blocks.push({ type: 'raw', value: text.slice(lines[i].from) })
      cursor = text.length
      break
    }
    if (lines[i].from > cursor) blocks.push({ type: 'text', value: text.slice(cursor, lines[i].from) })
    blocks.push({
      type: 'code',
      language: open[2].trim() || undefined,
      value: text.slice(lines[i].to, lines[end].from).replace(/(?:\r\n|\r|\n)$/, ''),
    })
    // The newline after a closing fence belongs to the following text block.
    cursor = lines[end].from + lines[end].text.length
    i = end
  }
  if (cursor < text.length) blocks.push({ type: 'text', value: text.slice(cursor) })
  return blocks.length ? blocks : [{ type: 'text', value: text }]
}
