import type { CodexDocumentAttachment } from './devwispClient'

export const maxMessageQuoteCharacters = 5_000

export interface MessageQuote {
  author: string
  role: 'user' | 'assistant'
  text: string
}

const marker = '<!-- devwisp-message-quote:v1 '
const heading = '\n# Message quote\n\n'

export function messageQuoteCharacterCount(text: string) {
  return Array.from(text.replace(/\r\n?/g, '\n')).length
}

export function createMessageQuoteDocument(quote: MessageQuote, name?: string): CodexDocumentAttachment {
  const metadata = JSON.stringify({ role: quote.role, author: quote.author.replace(/[\r\n]/g, ' ').slice(0, 200) }).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
  return {
    name: name ?? `message-quote-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.md`,
    content: `${marker}${metadata} -->${heading}${quote.text.replace(/\r\n?/g, '\n')}`,
  }
}

export function readMessageQuote(document: Pick<CodexDocumentAttachment, 'name' | 'content' | 'sourceFileId'>): MessageQuote | null {
  if (document.sourceFileId || !/^message-quote-[a-z0-9-]+\.md$/.test(document.name) || !document.content.startsWith(marker)) return null
  const end = document.content.indexOf(' -->' + heading, marker.length)
  if (end < 0) return null
  try {
    const metadata = JSON.parse(document.content.slice(marker.length, end))
    if (!metadata || (metadata.role !== 'user' && metadata.role !== 'assistant') || typeof metadata.author !== 'string' || !metadata.author.trim() || metadata.author.length > 200) return null
    return { role: metadata.role, author: metadata.author, text: document.content.slice(end + 4 + heading.length) }
  } catch {
    return null
  }
}

export function invalidMessageQuote(document: CodexDocumentAttachment) {
  const quote = readMessageQuote(document)
  return Boolean(quote && (!quote.text.trim() || messageQuoteCharacterCount(quote.text) > maxMessageQuoteCharacters))
}
