import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/messageQuote.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { createMessageQuoteDocument, readMessageQuote, invalidMessageQuote, messageQuoteCharacterCount, maxMessageQuoteCharacters } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)

test('a quote is a standalone Markdown document with persistent author and role', () => {
  const quote = { author: 'Claude Code', role: 'assistant', text: '    const ready = true\n\n> A nested quote\n' }
  const document = createMessageQuoteDocument(quote)
  assert.match(document.name, /^message-quote-[a-z0-9-]+\.md$/)
  assert(document.content.includes('# Message quote\n\n' + quote.text))
  assert.deepEqual(readMessageQuote(document), quote)
})

test('normalizes line endings without removing code indentation or newlines', () => {
  const document = createMessageQuoteDocument({ author: '你', role: 'user', text: '    one\r\n    two\r\n' })
  assert.equal(readMessageQuote(document).text, '    one\n    two\n')
  assert.equal(messageQuoteCharacterCount('中😀\r\nA'), 4)
})

test('permits exactly 5000 characters and blocks empty or longer quotes', () => {
  assert.equal(maxMessageQuoteCharacters, 5000)
  for (const text of ['中'.repeat(5000), '😀'.repeat(5000)]) {
    assert.equal(invalidMessageQuote(createMessageQuoteDocument({ author: 'Codex', role: 'assistant', text })), false)
  }
  for (const text of ['', ' \n\t', '中'.repeat(5001), '😀'.repeat(5001)]) {
    assert.equal(invalidMessageQuote(createMessageQuoteDocument({ author: 'Codex', role: 'assistant', text })), true)
  }
})

test('keeps the attachment identity when editing and preserves an oversized draft for correction', () => {
  const document = createMessageQuoteDocument({ author: 'Codex', role: 'assistant', text: 'Initial' })
  const edited = createMessageQuoteDocument({ ...readMessageQuote(document), text: 'x'.repeat(5001) }, document.name)
  assert.equal(edited.name, document.name)
  assert.equal(readMessageQuote(edited).text.length, 5001)
  assert.equal(invalidMessageQuote(edited), true)
})

test('ordinary Markdown and malformed quote markers retain ordinary attachment behavior', () => {
  const document = createMessageQuoteDocument({ author: 'Codex', role: 'assistant', text: 'A valid quote' })
  for (const invalid of [
    { ...document, name: 'README.md' },
    { ...document, content: 'Not a quote' },
    { ...document, sourceFileId: 'a'.repeat(32) },
    { ...document, content: document.content.replace('"assistant"', '"system"') },
    { ...document, content: document.content.replace('"Codex"', 'null') },
  ]) assert.equal(readMessageQuote(invalid), null)
  assert.equal(invalidMessageQuote({ name: 'README.md', content: '' }), false)
})

test('metadata cannot break the Markdown comment or introduce heading lines', () => {
  const document = createMessageQuoteDocument({ author: 'AI -->\n# injected', role: 'assistant', text: 'Actual content' })
  assert(!document.content.includes('AI -->'))
  assert.equal(readMessageQuote(document).author, 'AI --> # injected')
  assert.equal(readMessageQuote(document).text, 'Actual content')
})
