/// <reference types="vite/client" />
import rendererUrl from 'mermaid/dist/mermaid.min.js?url'

const maxSourceLength = 12_000
const maxSourceLines = 180
const maxSvgLength = 1_500_000
const supportedDiagram = /^(?:(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)\b|sequenceDiagram\b|classDiagram\b|stateDiagram(?:-v2)?\b|erDiagram\b|pie\b)/i

/** Reject configuration, active links, and custom CSS before handing source to Mermaid. */
export function acceptsDiagramSource(source: string): boolean {
  if (!source.trim() || source.length > maxSourceLength || source.split(/\r\n?|\n/).length > maxSourceLines) return false
  if (/%%\s*\{|^\s*---\s*$|^\s*(?:click|style|classDef|linkStyle)\b|(?:https?:|data:|javascript:|file:)|@import|url\s*\(/im.test(source)) return false
  const firstLine = source.split(/\r\n?|\n/).map(line => line.trim()).find(line => line && !line.startsWith('%%'))
  return Boolean(firstLine && supportedDiagram.test(firstLine))
}

type DiagramColors = { background: string; foreground: string }
export type DiagramResult = { svg: string; width: number; height: number }

const runnerCode = `
window.addEventListener('message', async function (event) {
  if (event.source !== parent || event.data?.kind !== 'devwisp-diagram-render') return;
  const { id, source, colors } = event.data;
  try {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      maxTextSize: 12000,
      maxEdges: 150,
      htmlLabels: false,
      theme: 'base',
      themeVariables: {
        background: colors.background,
        primaryColor: colors.background,
        primaryTextColor: colors.foreground,
        primaryBorderColor: colors.foreground,
        lineColor: colors.foreground,
        textColor: colors.foreground,
        fontFamily: 'system-ui, sans-serif'
      },
      flowchart: { htmlLabels: false, useMaxWidth: false },
      sequence: { useMaxWidth: false }
    });
    const mount = document.getElementById('mount');
    mount.replaceChildren();
    const result = await mermaid.render('devwisp-diagram-' + id, source, mount);
    mount.replaceChildren();
    parent.postMessage({ kind: 'devwisp-diagram-result', id, svg: result.svg }, '*');
  } catch (_) {
    document.getElementById('mount').replaceChildren();
    parent.postMessage({ kind: 'devwisp-diagram-result', id, error: true }, '*');
  }
});
parent.postMessage({ kind: 'devwisp-diagram-ready' }, '*');
`

let frame: HTMLIFrameElement | null = null
let ready: Promise<HTMLIFrameElement> | null = null
let idleTimer: ReturnType<typeof setTimeout> | undefined
let nextId = 0
let pending = 0
let queue: Promise<unknown> = Promise.resolve()

function destroyFrame() {
  frame?.remove()
  frame = null
  ready = null
}

function ensureFrame(): Promise<HTMLIFrameElement> {
  if (ready) return ready
  const current = document.createElement('iframe')
  current.sandbox.add('allow-scripts')
  current.title = 'Diagram renderer'
  current.tabIndex = -1
  current.setAttribute('aria-hidden', 'true')
  Object.assign(current.style, {
    position: 'fixed', left: '-10000px', top: '0', width: '1200px', height: '900px',
    visibility: 'hidden', pointerEvents: 'none', border: '0',
  })
  const scriptUrl = new URL(rendererUrl, window.location.href).href.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  current.srcdoc = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-devwisp-diagram'; style-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; font-src 'none'; media-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'">
</head><body><div id="mount"></div><script nonce="devwisp-diagram" src="${scriptUrl}"></script><script nonce="devwisp-diagram">${runnerCode}</script></body></html>`
  frame = current
  ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', onMessage)
      if (frame === current) destroyFrame()
      reject(new Error('Diagram renderer did not load'))
    }, 20_000)
    function onMessage(event: MessageEvent) {
      if (event.source !== current.contentWindow || event.data?.kind !== 'devwisp-diagram-ready') return
      clearTimeout(timeout)
      window.removeEventListener('message', onMessage)
      resolve(current)
    }
    window.addEventListener('message', onMessage)
    document.body.appendChild(current)
  })
  return ready
}

const safeElements = new Set([
  'svg', 'g', 'path', 'rect', 'polygon', 'polyline', 'circle', 'ellipse', 'line',
  'text', 'tspan', 'defs', 'clippath', 'marker', 'symbol', 'use', 'title', 'desc', 'style',
])
function safeCss(value: string): boolean {
  if (/@import|@font-face|expression\s*\(|(?:https?:|data:|javascript:|file:)|\\/i.test(value)) return false
  return [...value.matchAll(/url\s*\(([^)]*)\)/gi)].every(match => /^['"]?#[\w:.-]+['"]?$/.test(match[1].trim()))
}

/** Keep SVG inert even if a renderer or diagram produces unsafe markup. */
export function sanitizeDiagramSvg(svg: string): DiagramResult {
  if (svg.length > maxSvgLength) throw new Error('Diagram is too large')
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = parsed.documentElement
  if (root.localName !== 'svg' || parsed.querySelector('parsererror')) throw new Error('Invalid diagram')
  for (const element of [...root.querySelectorAll('*')]) {
    if (!safeElements.has(element.localName.toLowerCase())) {
      element.remove()
      continue
    }
    if (element.localName.toLowerCase() === 'style' && !safeCss(element.textContent ?? '')) {
      throw new Error('Unsafe diagram styles')
    }
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase()
      const value = attribute.value.trim()
      if (name.startsWith('on') || name === 'src' || name === 'srcset'
        || ((name === 'href' || name.endsWith(':href')) && !/^#[\w:.-]+$/.test(value))
        || ((name === 'style' || /url\s*\(/i.test(value)) && !safeCss(value))) {
        element.removeAttribute(attribute.name)
      }
    }
  }
  const viewBox = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  if (viewBox.length !== 4 || !viewBox.every(Number.isFinite) || viewBox[2] <= 0 || viewBox[3] <= 0 || viewBox[2] > 5000 || viewBox[3] > 5000) {
    throw new Error('Invalid diagram size')
  }
  // Mermaid's generated stylesheet is scoped to this root ID.
  for (const attribute of [...root.attributes]) {
    if (!['viewBox', 'xmlns', 'id'].includes(attribute.name)
      || (attribute.name === 'id' && !/^[\w:.-]+$/.test(attribute.value))) root.removeAttribute(attribute.name)
  }
  root.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  const width = Math.max(260, Math.ceil(viewBox[2]))
  const height = Math.max(100, Math.ceil(viewBox[3]))
  return { svg: new XMLSerializer().serializeToString(root), width, height }
}

async function renderOnce(source: string, colors: DiagramColors, signal: AbortSignal): Promise<DiagramResult> {
  if (signal.aborted) throw new Error('Cancelled')
  const current = await ensureFrame()
  if (signal.aborted) throw new Error('Cancelled')
  const id = ++nextId
  const svg = await new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener('message', onMessage)
      if (frame === current) destroyFrame()
      reject(new Error('Diagram render timed out'))
    }, 20_000)
    function onMessage(event: MessageEvent) {
      if (event.source !== current.contentWindow || event.data?.kind !== 'devwisp-diagram-result' || event.data.id !== id) return
      clearTimeout(timeout)
      window.removeEventListener('message', onMessage)
      if (event.data.error || typeof event.data.svg !== 'string') reject(new Error('Invalid diagram'))
      else resolve(event.data.svg)
    }
    window.addEventListener('message', onMessage)
    current.contentWindow?.postMessage({ kind: 'devwisp-diagram-render', id, source, colors }, '*')
  })
  if (signal.aborted) throw new Error('Cancelled')
  return sanitizeDiagramSvg(svg)
}

export function renderDiagram(source: string, colors: DiagramColors, signal: AbortSignal): Promise<DiagramResult> {
  if (!acceptsDiagramSource(source)) return Promise.reject(new Error('Unsupported diagram'))
  if (idleTimer) clearTimeout(idleTimer)
  pending += 1
  const request = queue.then(() => renderOnce(source, colors, signal))
  queue = request.then(() => undefined, () => undefined)
  return request.finally(() => {
    pending -= 1
    if (pending === 0) idleTimer = setTimeout(destroyFrame, 30_000)
  })
}

export function diagramDocument(svg: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; base-uri 'none'; form-action 'none'"><style>html,body{margin:0;background:transparent}svg{display:block;width:100%;height:100%}</style></head><body>${svg}</body></html>`
}
