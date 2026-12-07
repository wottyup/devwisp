import { Check, Copy, GitBranch } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { copyTextToClipboard } from '../../lib/clipboard'
import { ui, useUiLanguage } from '../../lib/uiLanguage'
import { diagramDocument, renderDiagram, type DiagramResult } from './diagramRenderer'
import './MermaidDiagram.css'

type RenderState = { source: string; colorKey: string; result?: DiagramResult; failed?: boolean }

export const MermaidDiagram = memo(function MermaidDiagram({ source }: { source: string }) {
  useUiLanguage()
  const container = useRef<HTMLElement>(null)
  const [requested, setRequested] = useState(false)
  const [colors, setColors] = useState({ background: '', foreground: '' })
  const [state, setState] = useState<RenderState | null>(null)
  const [showSource, setShowSource] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const colorKey = colors.background + '|' + colors.foreground

  useEffect(() => {
    const node = container.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setRequested(true)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setRequested(true)
        observer.disconnect()
      }
    }, { root: node.closest('.message-stream'), rootMargin: '500px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const node = container.current
    if (!node) return
    function updateColors() {
      if (!node) return
      const style = getComputedStyle(node)
      const next = { background: style.backgroundColor, foreground: style.color }
      setColors(previous => previous.background === next.background && previous.foreground === next.foreground ? previous : next)
    }
    updateColors()
    const shell = node.closest('.remote-shell')
    if (!shell || typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(updateColors)
    observer.observe(shell, { attributes: true, attributeFilter: ['class', 'style'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!requested || !colors.background || !colors.foreground) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void renderDiagram(source, colors, controller.signal).then(result => {
        if (!controller.signal.aborted) setState({ source, colorKey, result })
      }).catch(() => {
        if (!controller.signal.aborted) setState({ source, colorKey, failed: true })
      })
    }, 150)
    return () => { clearTimeout(timer); controller.abort() }
  }, [source, colorKey, requested, colors])

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current)
  }, [])

  async function copySource() {
    if (!await copyTextToClipboard(source)) return
    setCopied(true)
    if (copyTimer.current) clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => setCopied(false), 1600)
  }

  const current = state?.source === source && state.colorKey === colorKey ? state : null
  const displaySource = showSource || Boolean(current?.failed)
  return (
    <section className="mermaid-diagram" ref={container} aria-label={ui('Mermaid 图表')}>
      <header className="mermaid-diagram__header">
        <span><GitBranch size={15} aria-hidden="true" /> Mermaid</span>
        <div className="mermaid-diagram__actions">
          <button type="button" onClick={() => setShowSource(value => !value)} aria-pressed={displaySource} disabled={Boolean(current?.failed)}>
            {displaySource ? ui('查看图表') : ui('查看源码')}
          </button>
          <button type="button" onClick={() => void copySource()} aria-label={copied ? ui('源码已复制') : ui('复制源码')}>
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copied ? ui('已复制') : ui('复制')}
          </button>
        </div>
      </header>
      {current?.failed ? <p className="mermaid-diagram__notice" role="status">{ui('图表暂时无法显示，已保留源码。')}</p> : null}
      {displaySource
        ? <pre className="mermaid-diagram__source"><code>{source}</code></pre>
        : current?.result
          ? <div className="mermaid-diagram__viewport" role="region" aria-label={ui('图表，可滚动查看')} tabIndex={0}>
              <iframe title={ui('Mermaid 图表')} sandbox="" tabIndex={-1} srcDoc={diagramDocument(current.result.svg)} style={{ width: current.result.width, height: current.result.height }} />
            </div>
          : <p className="mermaid-diagram__notice" role="status">{ui('正在生成图表…')}</p>}
    </section>
  )
})
