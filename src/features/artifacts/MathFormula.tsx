import { Check, Copy } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { copyTextToClipboard } from '../../lib/clipboard'
import { ui, useUiLanguage } from '../../lib/uiLanguage'
import 'katex/dist/katex.min.css'
import './MathFormula.css'

type FormulaState = { source: string; display: boolean; html?: string }
let katexModule: Promise<typeof import('katex')> | undefined

export const MathFormula = memo(function MathFormula({ source, display = false }: { source: string; display?: boolean }) {
  useUiLanguage()
  const [state, setState] = useState<FormulaState | null>(null)
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    if (source.length > 4_000) {
      setState({ source, display })
      return
    }
    katexModule ??= import('katex')
    void katexModule.then(katex => katex.default.renderToString(source, {
      displayMode: display, throwOnError: true, trust: false, strict: 'error',
      maxExpand: 100, maxSize: 20, output: 'htmlAndMathml',
    })).then(html => {
      if (!cancelled) setState({ source, display, html })
    }).catch(() => {
      if (!cancelled) setState({ source, display })
    })
    return () => { cancelled = true }
  }, [source, display])

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  async function copyFormula() {
    if (!await copyTextToClipboard(source)) return
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1600)
  }

  const html = state?.source === source && state.display === display ? state.html : undefined
  if (!display) return html
    ? <span className="math-inline" data-math-source={source} dangerouslySetInnerHTML={{ __html: html }} />
    : <span className="math-inline--source">{'$' + source + '$'}</span>

  return (
    <div className="math-block">
      <div className="math-block__content" role="region" aria-label={ui('数学公式，可滚动查看')} tabIndex={0}>
        {html
          ? <div data-math-source={source} dangerouslySetInnerHTML={{ __html: html }} />
          : <pre className="math-block__source">{'$$\n' + source + '\n$$'}</pre>}
      </div>
      <button type="button" className="math-block__copy" onClick={() => void copyFormula()} aria-label={copied ? ui('公式已复制') : ui('复制公式')}>
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {copied ? ui('已复制') : ui('复制')}
      </button>
    </div>
  )
})
