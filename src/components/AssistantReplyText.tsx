import { Fragment, type ReactNode } from 'react'
import { splitMessageInlineLinks } from '../lib/messageInlineLinks'
import { MessageFileReferences } from './MessageFileLink'

function inline(text: string, depth = 0): ReactNode {
  if (depth > 8) return text
  const pattern = /(`+)([^`\n]+?)\1|\*\*([^\n]+?)\*\*|__([^\n]+?)__/g
  const parts: ReactNode[] = []
  const plain = (value: string) => splitMessageInlineLinks(value).map((part, i) => part.type === 'link'
    ? <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">{part.value}</a> : <MessageFileReferences key={i} value={part.value} />)
  let cursor = 0
  for (const match of text.matchAll(pattern)) {
    parts.push(<Fragment key={`p${cursor}`}>{plain(text.slice(cursor, match.index))}</Fragment>)
    parts.push(match[1]
      ? <code key={`m${match.index}`}><MessageFileReferences value={match[2]} literal /></code>
      : <strong key={`m${match.index}`}>{inline(match[3] ?? match[4], depth + 1)}</strong>)
    cursor = match.index! + match[0].length
  }
  parts.push(<Fragment key={`p${cursor}`}>{plain(text.slice(cursor))}</Fragment>)
  return parts
}

const indentWidth = (value: string) => value.replace(/\t/g, '    ').length
const indentation = (line: string) => indentWidth(/^[\t ]*/.exec(line)![0])
function listItem(line: string) {
  const match = /^([\t ]*)(?:([-+*])|([0-9]{1,9})[.)])([\t ]+)(.*)$/.exec(line)
  return match ? { indent: indentWidth(match[1]), ordered: Boolean(match[3]), start: Number(match[3] || 1),
    contentIndent: indentWidth(line.slice(0, line.length - match[5].length)), text: match[5] } : null
}
const heading = (line: string) => /^ {0,3}(#{1,6})[\t ]+(.+)$/.exec(line)
const quote = (line: string) => /^ {0,3}>[\t ]?(.*)$/.exec(line)
function unindent(line: string, width: number) {
  let index = 0, removed = 0
  while (index < line.length && /[\t ]/.test(line[index]) && removed < width) {
    removed += line[index++] === '\t' ? 4 : 1
  }
  return line.slice(index)
}

type InlineRenderer = (text: string, key: string) => ReactNode

/** Shared block structure for live/history/translated replies from every engine. */
export function AssistantReplyText({ text, renderInline = (value) => inline(value) }: { text: string; renderInline?: InlineRenderer }) {
  function blocks(lines: string[], prefix: string, depth = 0): ReactNode[] {
    // Bound work for malformed or excessively nested model output.
    if (depth >= 32) return [<p key={prefix}>{renderInline(lines.join('\n'), prefix)}</p>]
    const result: ReactNode[] = []
    let index = 0
    while (index < lines.length) {
      const start = index, key = `${prefix}-${start}`
      if (!lines[index].trim()) { index++; continue }
      const item = listItem(lines[index])
      if (item) {
        const entries: ReactNode[] = []
        while (index < lines.length) {
          const next = listItem(lines[index])
          if (!next || next.indent !== item.indent || next.ordered !== item.ordered) break
          const itemKey = `${key}-${index}`, content = [next.text]
          index++
          while (index < lines.length) {
            if (!lines[index].trim()) { content.push(''); index++; continue }
            if (indentation(lines[index]) <= item.indent) break
            content.push(unindent(lines[index++], next.contentIndent))
          }
          entries.push(<li key={itemKey}>{blocks(content, itemKey, depth + 1)}</li>)
        }
        result.push(item.ordered ? <ol key={key} start={item.start}>{entries}</ol> : <ul key={key}>{entries}</ul>)
        continue
      }
      const title = heading(lines[index])
      if (title) {
        result.push(<div key={key} className="assistant-reply__heading" role="heading" aria-level={title[1].length}>
          {renderInline(title[2].replace(/[\t ]+#+[\t ]*$/, ''), key)}
        </div>)
        index++; continue
      }
      if (quote(lines[index])) {
        const content: string[] = []
        while (index < lines.length) {
          const next = quote(lines[index])
          if (!next) break
          content.push(next[1]); index++
        }
        result.push(<blockquote key={key}>{blocks(content, key, depth + 1)}</blockquote>)
        continue
      }
      const paragraph = [lines[index++]]
      while (index < lines.length && lines[index].trim() && !listItem(lines[index]) && !heading(lines[index]) && !quote(lines[index])) {
        paragraph.push(lines[index++])
      }
      result.push(<p key={key}>{renderInline(paragraph.join('\n'), key)}</p>)
    }
    return result
  }
  return <div className="assistant-reply">{blocks(text.replace(/\r\n?/g, '\n').split('\n'), 'reply')}</div>
}
