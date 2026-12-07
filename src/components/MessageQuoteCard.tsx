import { ChevronDown, Quote, X } from './common/Icons'
import { useId, useState } from 'react'
import type { CodexDocumentAttachment } from '../lib/devwispClient'
import { createMessageQuoteDocument, maxMessageQuoteCharacters, messageQuoteCharacterCount, readMessageQuote } from '../lib/messageQuote'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { MessageContent } from './MessageContent'
import { AssistantFormattingContext } from './MessageFormattingContext'
import './MessageQuoteCard.css'

export function MessageQuoteCard({ document, disabled, onChange, onRemove, onToggle }: {
  document: CodexDocumentAttachment
  disabled?: boolean
  onChange?: (document: CodexDocumentAttachment) => void
  onRemove?: () => void
  onToggle?: () => void
}) {
  useUiLanguage()
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const quote = readMessageQuote(document)
  if (!quote) return null
  const count = messageQuoteCharacterCount(quote.text)
  const invalid = !quote.text.trim() || count > maxMessageQuoteCharacters
  const author = quote.role === 'user' ? ui('你') : quote.author
  return <div className={`message-quote-card${onChange ? ' message-quote-card--editable' : ''}${onRemove ? ' message-quote-card--removable' : ''}`}>
    <details onToggle={(event) => { setExpanded(event.currentTarget.open); onToggle?.() }}>
      <summary>
        <Quote size={17} aria-hidden="true" />
        <span className="message-quote-card__label"><strong>{ui('引用的消息')} · {author}</strong><small>{quote.text.replace(/\s+/g, ' ').slice(0, 100) || ui('引用内容为空')}</small></span>
        <span className="message-quote-card__count">{onChange ? `${count.toLocaleString()} / ${maxMessageQuoteCharacters.toLocaleString()}` : uiFormat('{0} 个字符', count.toLocaleString())}<small>Markdown</small></span>
        <ChevronDown className="message-quote-card__chevron" size={14} aria-hidden="true" />
      </summary>
      {expanded ? onChange ? <div className="message-quote-card__editor">
        <label htmlFor={id}>{ui('编辑引用内容')}</label>
        <textarea id={id} value={quote.text} disabled={disabled} aria-invalid={invalid} aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(event) => onChange(createMessageQuoteDocument({ ...quote, text: event.target.value }, document.name))} />
      </div> : <div className="message-quote-card__content"><AssistantFormattingContext.Provider value={quote.role === 'assistant'}><MessageContent text={quote.text} hideStandaloneSeparators={false} preferWebUrlLabel={false} /></AssistantFormattingContext.Provider></div> : null}
    </details>
    {onChange && invalid ? <p className="message-quote-card__error" id={`${id}-error`} role="status">{uiFormat('每条引用需包含 1–{0} 个字符，请调整后再发送。', maxMessageQuoteCharacters.toLocaleString())}</p> : null}
    {onRemove ? <button className="message-quote-card__remove" type="button" disabled={disabled} onClick={onRemove} aria-label={uiFormat('移除引用 {0}', author)}><X size={14} aria-hidden="true" /></button> : null}
  </div>
}
