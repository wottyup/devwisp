/* Local Mermaid renderer. Source and generated markup are both treated as untrusted. */
(() => {
  'use strict'
  const supported = /^(?:(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)\b|sequenceDiagram\b|classDiagram\b|stateDiagram(?:-v2)?\b|erDiagram\b|pie\b)/i
  const forbidden = /%%\s*\{|^\s*---\s*$|^\s*(?:click|style|classDef|linkStyle)\b|(?:https?:|data:|javascript:|file:)|@import|url\s*\(/im
  const allowedElements = new Set(['svg', 'g', 'path', 'rect', 'polygon', 'polyline', 'circle', 'ellipse', 'line', 'text', 'tspan', 'defs', 'clippath', 'marker', 'symbol', 'use', 'title', 'desc', 'style'])
  const safeCss = value => !/@import|@font-face|expression\s*\(|(?:https?:|data:|javascript:|file:)|\\/i.test(value)
    && [...value.matchAll(/url\s*\(([^)]*)\)/gi)].every(match => /^['"]?#[\w:.-]+['"]?$/.test(match[1].trim()))
  const validSource = source => {
    if (typeof source !== 'string' || !source.trim() || source.length > 12000 || source.split(/\r\n?|\n/).length > 180 || forbidden.test(source)) return false
    const firstLine = source.split(/\r\n?|\n/).map(line => line.trim()).find(line => line && !line.startsWith('%%'))
    return !!firstLine && supported.test(firstLine)
  }
  function cleanSvg(raw) {
    if (raw.length > 1500000) throw new Error('size')
    const parsed = new DOMParser().parseFromString(raw, 'image/svg+xml')
    const root = parsed.documentElement
    if (root.localName !== 'svg' || parsed.querySelector('parsererror')) throw new Error('invalid')
    for (const element of [...root.querySelectorAll('*')]) {
      if (!allowedElements.has(element.localName.toLowerCase())) { element.remove(); continue }
      if (element.localName.toLowerCase() === 'style' && !safeCss(element.textContent || '')) throw new Error('unsafe style')
      for (const attribute of [...element.attributes]) {
        const name = attribute.name.toLowerCase(), value = attribute.value.trim()
        if (name.startsWith('on') || name === 'src' || name === 'srcset'
          || ((name === 'href' || name.endsWith(':href')) && !/^#[\w:.-]+$/.test(value))
          || ((name === 'style' || /url\s*\(/i.test(value)) && !safeCss(value))) element.removeAttribute(attribute.name)
      }
    }
    const viewBox = (root.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number)
    if (viewBox.length !== 4 || !viewBox.every(Number.isFinite) || viewBox[2] <= 0 || viewBox[3] <= 0 || viewBox[2] > 5000 || viewBox[3] > 5000) throw new Error('dimensions')
    for (const attribute of [...root.attributes]) {
      if (!['viewBox', 'xmlns', 'id'].includes(attribute.name) || (attribute.name === 'id' && !/^[\w:.-]+$/.test(attribute.value))) root.removeAttribute(attribute.name)
    }
    const width = Math.max(260, Math.ceil(viewBox[2])), height = Math.max(100, Math.ceil(viewBox[3]))
    root.setAttribute('width', String(width)); root.setAttribute('height', String(height))
    return { root, width, height }
  }
  window.devwispMermaidResult = { status: 'ready' }
  window.devwispRenderMermaid = async ({ source, background, foreground }) => {
    window.devwispMermaidResult = { status: 'rendering' }
    const mount = document.getElementById('mount')
    try {
      if (!validSource(source) || !/^#[0-9a-f]{6}$/i.test(background) || !/^#[0-9a-f]{6}$/i.test(foreground)) throw new Error('unsupported')
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, maxTextSize: 12000, maxEdges: 150,
        htmlLabels: false, theme: 'base', themeVariables: { background, primaryColor: background, primaryTextColor: foreground,
          primaryBorderColor: foreground, lineColor: foreground, textColor: foreground, fontFamily: 'sans-serif' },
        flowchart: { htmlLabels: false, useMaxWidth: false }, sequence: { useMaxWidth: false } })
      mount.replaceChildren()
      const result = await mermaid.render('devwisp-diagram', source, mount)
      const diagram = cleanSvg(result.svg)
      mount.replaceChildren(document.importNode(diagram.root, true))
      window.devwispMermaidResult = { status: 'success', width: diagram.width, height: diagram.height }
    } catch (_) {
      mount.replaceChildren()
      window.devwispMermaidResult = { status: 'error' }
    }
  }
})()
