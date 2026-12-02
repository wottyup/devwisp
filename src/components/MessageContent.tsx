import { Fragment, memo, useContext, type ReactNode } from 'react'
import { parseMarkdownTableBlock } from '../lib/markdownTableParser.mjs'
import { splitMessageInlineLinks } from '../lib/messageInlineLinks'
import { AssistantReplyText } from './AssistantReplyText'
import { CodeBlock } from './CodeBlock'
import { MessageFileReferences } from './MessageFileLink'
import { AssistantFormattingContext, AssistantMessageContext } from './MessageFormattingContext'
import { MessageTable } from './MessageTable'

function stripStandaloneSeparators(text: string) {
  // Codex sometimes emits terminal-style divider rows outside code blocks. They
  // are not message content, and render as a full-width line on narrow screens.
  return text.replace(/^[\t ]*(?:[-_\u2500\u2501\u2550\u2014][\t ]*){3,}(?:\r?\n|$)/gm, '')
}

export function renderMessageInlineLinks(value: string, keyPrefix: string, preferWebUrlLabel: boolean): ReactNode {
  return splitMessageInlineLinks(value, preferWebUrlLabel).map((part, index) => part.type === 'link'
    ? <a key={`${keyPrefix}-link-${index}`} href={part.href} target="_blank" rel="noopener noreferrer">{part.value}</a>
    : <MessageFileReferences key={`${keyPrefix}-file-${index}`} value={part.value} />)
}

export function renderMessageInlineMarkdown(value: string, keyPrefix: string, preferWebUrlLabel: boolean, depth = 0): ReactNode {
  if (depth >= 8) return renderMessageInlineLinks(value, keyPrefix, preferWebUrlLabel)

  const inlinePattern = /(`+)([^`\n]+?)\1|\*\*([^\n]+?)\*\*|__([^\n]+?)__/g
  const parts: ReactNode[] = []
  let cursor = 0
  let index = 0
  for (const match of value.matchAll(inlinePattern)) {
    const matchIndex = match.index ?? cursor
    if (matchIndex > cursor) {
      parts.push(<Fragment key={`${keyPrefix}-plain-${index++}`}>{renderMessageInlineLinks(value.slice(cursor, matchIndex), `${keyPrefix}-links-${index}`, preferWebUrlLabel)}</Fragment>)
    }

    if (match[1]) {
      parts.push(<code key={`${keyPrefix}-code-${index++}`}>{splitMessageInlineLinks(match[2], preferWebUrlLabel).map((part, linkIndex) => part.type === 'link'
        ? <a key={linkIndex} href={part.href} target="_blank" rel="noopener noreferrer">{part.value}</a>
        : <MessageFileReferences key={linkIndex} value={part.value} literal />)}</code>)
    } else {
      const strongText = match[3] ?? match[4]
      parts.push(<strong key={`${keyPrefix}-strong-${index++}`}>{renderMessageInlineMarkdown(strongText, `${keyPrefix}-strong-inner-${index}`, preferWebUrlLabel, depth + 1)}</strong>)
    }
    cursor = matchIndex + match[0].length
  }

  if (cursor < value.length) {
    parts.push(<Fragment key={`${keyPrefix}-plain-${index}`}>{renderMessageInlineLinks(value.slice(cursor), `${keyPrefix}-links-${index}`, preferWebUrlLabel)}</Fragment>)
  }
  return parts.length > 0 ? parts : renderMessageInlineLinks(value, keyPrefix, preferWebUrlLabel)
}

export function renderMessageText(value: string, keyPrefix: string, preferWebUrlLabel: boolean, assistantFormatting = false, tableCopyEnabled = false): ReactNode[] {
  const lines = value.replace(/\r\n?/g, '\n').split('\n')
  const elements: ReactNode[] = []
  let plainLines: string[] = []
  let plainIndex = 0
  let tableIndex = 0
  let lineIndex = 0

  const flushPlainText = () => {
    if (plainLines.length === 0) return
    const textKey = `${keyPrefix}-text-${plainIndex++}`
    elements.push(assistantFormatting
      ? <AssistantReplyText key={textKey} text={plainLines.join('\n')} renderInline={(text, key) => renderMessageInlineMarkdown(text, `${textKey}-${key}`, preferWebUrlLabel)} />
      : <div className="chat-message__text" key={textKey}>{renderMessageInlineMarkdown(plainLines.join('\n'), textKey, preferWebUrlLabel)}</div>)
    plainLines = []
  }

  while (lineIndex < lines.length) {
    const table = parseMarkdownTableBlock(lines, lineIndex)
    if (!table) {
      plainLines.push(lines[lineIndex])
      lineIndex += 1
      continue
    }

    flushPlainText()
    elements.push(
      <MessageTable copyEnabled={tableCopyEnabled} source={lines.slice(lineIndex, table.nextLine).join('\n')} key={`${keyPrefix}-table-${tableIndex++}`}>
        <table className="chat-message__table">
          <thead>
            <tr>{table.headers.map((cell, index) => <th key={index} scope="col" style={{ textAlign: table.alignments[index] }}>{renderMessageInlineMarkdown(cell, `${keyPrefix}-table-${tableIndex}-header-${index}`, preferWebUrlLabel)}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, index) => <td key={index} style={{ textAlign: table.alignments[index] }}>{renderMessageInlineMarkdown(cell, `${keyPrefix}-table-${tableIndex}-row-${rowIndex}-cell-${index}`, preferWebUrlLabel)}</td>)}</tr>)}
          </tbody>
        </table>
      </MessageTable>,
    )
    lineIndex = table.nextLine
  }

  flushPlainText()
  return elements
}

export const MessageContent = memo(function MessageContent({ text, hideStandaloneSeparators = false, preferWebUrlLabel = false }: { text: string; hideStandaloneSeparators?: boolean; preferWebUrlLabel?: boolean }) {
  const assistantFormatting = useContext(AssistantFormattingContext)
  const tableCopyEnabled = useContext(AssistantMessageContext)
  const codePattern = /```([^\n]*)\n([\s\S]*?)```/g
  const blocks: Array<{ type: 'text' | 'code'; value: string; language?: string }> = []
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = codePattern.exec(text)) !== null) {
    if (match.index > cursor) blocks.push({ type: 'text', value: text.slice(cursor, match.index) })
    blocks.push({ type: 'code', value: match[2].replace(/\n$/, ''), language: match[1].trim() || undefined })
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) blocks.push({ type: 'text', value: text.slice(cursor) })
  if (blocks.length === 0) blocks.push({ type: 'text', value: text })

  return (
    <div className="chat-message__content">
      {blocks.map((block, index) => {
        if (block.type === 'code') return <CodeBlock key={`code-${index}`} value={block.value} language={block.language} />
        // Claude can leave whitespace-only text around tool calls. Display the
        // same paragraph spacing during streaming and after history refresh;
        // code blocks and user-authored whitespace remain untouched.
        const value = hideStandaloneSeparators
          ? stripStandaloneSeparators(block.value).replace(/\r\n?/g, '\n').replace(/\n(?:[\t ]*\n){2,}/g, '\n\n').trim()
          : block.value
        return value ? renderMessageText(value, `text-${index}`, preferWebUrlLabel, assistantFormatting, tableCopyEnabled) : null
      })}
    </div>
  )
})
