import { Check, Copy } from './common/Icons'
import { Fragment, memo, useEffect, useRef, useState } from 'react'
import { copyTextToClipboard } from '../lib/clipboard'
import { ui, useUiLanguage } from '../lib/uiLanguage'
import './CodeBlock.css'

export const CodeBlock = memo(function CodeBlock({ value, language }: { value: string; language?: string }) {
  useUiLanguage()
  const container = useRef<HTMLDivElement>(null)
  const [highlightRequested, setHighlightRequested] = useState(false)
  const [copied, setCopied] = useState(false)
  const [highlighted, setHighlighted] = useState<{
    value: string
    language?: string
    lines: Array<Array<{ text: string; className: string }>>
  } | null>(null)
  const resetTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    const element = container.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setHighlightRequested(true)
      return
    }
    // Keep offscreen history as plain code, rather than thousands of token
    // spans. Preload nearby blocks and retain highlighting once viewed.
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      setHighlightRequested(true)
      observer.disconnect()
    }, { root: element.closest('.message-stream'), rootMargin: '600px 0px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    setHighlighted(null)
    if (!highlightRequested) return
    void import('../lib/codeHighlight').then(({ highlightCodeLines }) => highlightCodeLines('', value, language, false)).then((lines) => {
      if (!cancelled) setHighlighted({ value, language, lines })
    }).catch(() => {
      if (!cancelled) setHighlighted(null)
    })
    return () => {
      cancelled = true
    }
  }, [value, language, highlightRequested])

  useEffect(() => () => {
    if (resetTimer.current !== undefined) window.clearTimeout(resetTimer.current)
  }, [])

  async function copyCode() {
    if (!(await copyTextToClipboard(value))) return
    setCopied(true)
    if (resetTimer.current !== undefined) window.clearTimeout(resetTimer.current)
    resetTimer.current = window.setTimeout(() => setCopied(false), 1600)
  }

  const highlightedLines = highlighted?.value === value && highlighted.language === language ? highlighted.lines : null

  return (
    <div className="chat-message__code-wrap" ref={container}>
      <pre className="chat-message__code">
        <code className="syntax-highlighted" data-language={language}>{highlightedLines
          ? highlightedLines.map((line, lineIndex) => (
            <Fragment key={lineIndex}>
              {line.length > 0
                ? line.map((segment, segmentIndex) => <span className={segment.className || undefined} key={segmentIndex}>{segment.text}</span>)
                : ' '}
              {lineIndex < highlightedLines.length - 1 ? '\n' : null}
            </Fragment>
          ))
          : value}</code>
      </pre>
      <button className="chat-message__code-copy" type="button" onClick={() => void copyCode()} aria-label={copied ? ui('代码已复制') : ui('复制代码')}>
        {copied ? <Check size={13} /> : <Copy size={13} />}
        {copied ? ui('已复制') : ui('复制')}
      </button>
    </div>
  )
})
