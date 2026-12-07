import { Quote } from './common/Icons'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { CodexImageAttachment } from '../lib/devwispClient'
import { maxMessageQuoteCharacters, messageQuoteCharacterCount, type MessageQuote } from '../lib/messageQuote'
import { readThemePreferences, themeRootStyle } from '../lib/themePreferences'
import { ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import { useComposerFloatingPosition } from './ComposerMenu'
import './MessageQuoteMenu.css'

export function MessageQuoteMenu({ quote, images = [], onQuote }: {
  quote: MessageQuote
  images?: CodexImageAttachment[] | null
  onQuote: (quote: MessageQuote, images: CodexImageAttachment[]) => boolean
}) {
  useUiLanguage()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const snapshot = useRef({ quote, images })
  const focusOnOpen = useRef(false)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(quote.text)
  const [theme, setTheme] = useState(readThemePreferences)
  const position = useComposerFloatingPosition(open, trigger, menu)

  useLayoutEffect(() => {
    if (!open || !position || !focusOnOpen.current || !editing) return
    focusOnOpen.current = false
    editor.current?.focus({ preventScroll: true })
  }, [open, position, editing])

  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !menu.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])

  const quoteMessage = () => {
    setFailed(false)
    snapshot.current = { quote, images }
    setText(quote.text)
    setTheme(readThemePreferences())
    if (messageQuoteCharacterCount(quote.text) > maxMessageQuoteCharacters) {
      focusOnOpen.current = true
      setEditing(true)
      setOpen(true)
    } else {
      setEditing(false)
      add(quote.text)
    }
  }
  const add = (value: string) => {
    const added = snapshot.current.images !== null
      && onQuote({ ...snapshot.current.quote, text: value }, snapshot.current.images)
    setFailed(!added)
    setOpen(!added)
  }
  const count = messageQuoteCharacterCount(text)
  const overLimit = count > maxMessageQuoteCharacters
  const opensEditor = messageQuoteCharacterCount(quote.text) > maxMessageQuoteCharacters

  return <span className={`message-quote-menu${open ? ' message-quote-menu--open' : ''}`}>
    <button ref={trigger} className="message-quote-menu__trigger" type="button"
      aria-label={ui('引用到输入框')} data-tooltip={ui('引用到输入框')} aria-haspopup={opensEditor ? 'dialog' : undefined} aria-expanded={opensEditor ? open : undefined} aria-controls={open ? id : undefined}
      onClick={quoteMessage}><Quote size={16} aria-hidden="true" /></button>
    {open ? createPortal(<div ref={menu} id={id} role={editing ? 'dialog' : undefined} aria-label={editing ? ui('编辑引用内容') : undefined}
      className={`message-quote-menu__popover${editing ? ' message-quote-menu__popover--editor' : ''}`} data-theme={theme.theme}
      style={{ ...themeRootStyle(theme), ...position, visibility: position ? 'visible' : 'hidden' }}>
      {editing ? <div className="message-quote-menu__editor">
        <label htmlFor={`${id}-text`}>{ui('编辑引用内容')}</label>
        <textarea ref={editor} id={`${id}-text`} value={text} aria-invalid={overLimit || !text.trim()} aria-describedby={`${id}-limit`} onChange={(event) => setText(event.target.value)} />
        <p id={`${id}-limit`} role="status">{uiFormat('每条引用最多 {0} 个字符，当前 {1} 个。', maxMessageQuoteCharacters.toLocaleString(), count.toLocaleString())}</p>
        <button className="message-quote-menu__action" type="button" disabled={overLimit || !text.trim()} onClick={() => add(text)}><Quote size={16} aria-hidden="true" />{ui('添加引用')}</button>
      </div> : null}
      {failed ? <p className="message-quote-menu__error" role="status">{ui(snapshot.current.images === null
        ? '原图无法读取，引用未添加。请重新附加图片后重试。'
        : '暂时无法添加引用，请检查附件数量，并结束发送或排队消息编辑后重试。')}</p> : null}
    </div>, document.body) : null}
  </span>
}
