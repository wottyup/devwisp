(() => {
  'use strict'
  const config = __DEVWISP_PREVIEW_CONFIG__
  const remoteOrigin = location.origin
  const rewrite = raw => {
    if (typeof raw !== 'string' || raw.startsWith(config.basePath + '/')) return raw
    try {
      const url = new URL(raw, config.current)
      const httpOrigin = url.origin.replace(/^ws/, 'http')
      if (![remoteOrigin, config.upstream, config.pinned].includes(httpOrigin)) return raw
      if (url.pathname.startsWith(config.basePath + '/')) return url.href
      url.protocol = location.protocol === 'https:' ? (url.protocol.startsWith('ws') ? 'wss:' : 'https:') : (url.protocol.startsWith('ws') ? 'ws:' : 'http:')
      url.host = location.host
      url.port = location.port
      url.pathname = config.basePath + url.pathname
      return url.href
    } catch { return raw }
  }
  const fetch = window.fetch
  window.fetch = function (input, init) {
    if (typeof input === 'string' || input instanceof URL) return fetch.call(this, rewrite(String(input)), { ...init, credentials: 'omit' })
    // Preserve Request bodies/methods while keeping main-application cookies out.
    return fetch.call(this, new Request(rewrite(input.url), input), { ...init, credentials: 'omit' })
  }
  const open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, url, ...rest) { return open.call(this, method, rewrite(String(url)), ...rest) }
  const Socket = window.WebSocket
  window.WebSocket = class extends Socket {
    constructor(url, protocols) { super(rewrite(String(url)), protocols) }
  }
  const attribute = Element.prototype.setAttribute
  const names = new Set(['src', 'href', 'action', 'poster', 'data'])
  const css = value => String(value).replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/g, (_, quote, url) => `url(${quote}${rewrite(url)}${quote})`)
  Element.prototype.setAttribute = function (name, value) { return attribute.call(this, name, names.has(name.toLowerCase()) ? rewrite(String(value)) : name.toLowerCase() === 'style' ? css(value) : value) }
  const text = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')
  if (text?.set) Object.defineProperty(Node.prototype, 'textContent', { ...text, set(value) { text.set.call(this, this instanceof HTMLStyleElement ? css(value) : value) } })
  for (const method of ['replace', 'replaceSync', 'insertRule']) {
    const original = CSSStyleSheet.prototype[method]
    if (original) CSSStyleSheet.prototype[method] = function (value, ...args) { return original.call(this, css(value), ...args) }
  }
  for (const [type, property] of [[HTMLImageElement, 'src'], [HTMLScriptElement, 'src'], [HTMLLinkElement, 'href'], [HTMLAnchorElement, 'href'], [HTMLFormElement, 'action'], [HTMLIFrameElement, 'src'], [HTMLVideoElement, 'poster']]) {
    const descriptor = Object.getOwnPropertyDescriptor(type.prototype, property)
    if (descriptor?.set) Object.defineProperty(type.prototype, property, { ...descriptor, set(value) { descriptor.set.call(this, rewrite(String(value))) } })
  }
  const announce = (type, detail = {}) => parent.postMessage({ channel: 'devwisp-preview', sessionId: config.sessionId, token: config.token, type, ...detail }, '*')
  let documentId = [...crypto.getRandomValues(new Uint8Array(16))].join('-')
  let choosing = null, overlay, ring, start, oldTouchAction
  const context = () => ({ documentId, url: config.upstream + location.pathname.slice(config.basePath.length) + location.search + location.hash,
    viewport: { width: innerWidth, height: innerHeight, scrollX, scrollY, scale: visualViewport?.scale || 1 } })
  const feedback = (type, detail = {}) => announce(type, { document: context(), ...detail })
  const stopChoosing = () => {
    choosing = null; start = null; overlay?.remove(); overlay = ring = null
    if (oldTouchAction !== undefined) { document.documentElement.style.touchAction = oldTouchAction; oldTouchAction = undefined }
  }
  const invalidate = () => { const requestId = choosing?.requestId; stopChoosing(); feedback('feedback-invalidated', { requestId }) }
  const show = rect => {
    if (!overlay) {
      overlay = document.createElement('div')
      overlay.setAttribute('data-devwisp-selection', '')
      overlay.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;'
      const shadow = overlay.attachShadow({ mode: 'closed' })
      ring = document.createElement('div')
      ring.style.cssText = 'position:absolute;box-sizing:border-box;border:2px solid #2684ff;outline:1px solid white;pointer-events:none;'
      shadow.append(ring); document.documentElement.append(overlay)
    }
    overlay.style.visibility = 'visible'
    Object.assign(ring.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px' })
  }
  const selector = element => {
    if (element.id) return '#' + CSS.escape(element.id).slice(0, 480)
    const parts = []
    for (let node = element; node && node !== document.documentElement && parts.join(' > ').length < 400; node = node.parentElement) {
      const siblings = node.parentElement ? [...node.parentElement.children].filter(value => value.tagName === node.tagName) : []
      parts.unshift(node.localName + (siblings.length > 1 ? ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')' : ''))
      if (parts.length === 6) break
    }
    return parts.join(' > ').slice(0, 512)
  }
  const select = (rect, element) => {
    const x = Math.max(0, rect.x), y = Math.max(0, rect.y)
    const visible = { x, y, width: Math.min(innerWidth, rect.x + rect.width) - x, height: Math.min(innerHeight, rect.y + rect.height) - y }
    if (visible.width < 1 || visible.height < 1 || !choosing) return
    choosing.selected = visible; choosing.element = element; choosing.text = element ? (element.innerText || element.textContent || '').slice(0, 1500) : undefined; show(visible)
    feedback('feedback-selection', { selection: { requestId: choosing.requestId, kind: choosing.mode, rect: visible,
      ...(element ? { text: (element.innerText || element.textContent || '').slice(0, 1500), selector: selector(element) } : {}) } })
  }
  const block = event => { event.preventDefault(); event.stopImmediatePropagation() }
  const selectionCurrent = () => {
    if (!choosing?.element) return true
    const element = choosing.element, rect = element.getBoundingClientRect(), selected = choosing.selected
    const x = Math.max(0, rect.x), y = Math.max(0, rect.y)
    return element.isConnected && Math.abs(x - selected.x) < .5 && Math.abs(y - selected.y) < .5
      && Math.abs(Math.min(innerWidth, rect.right) - x - selected.width) < .5 && Math.abs(Math.min(innerHeight, rect.bottom) - y - selected.height) < .5
      && (element.innerText || element.textContent || '').slice(0, 1500) === choosing.text
  }
  new MutationObserver(records => {
    if (choosing?.selected && records.some(record => record.target !== overlay && !overlay?.contains(record.target)) && !selectionCurrent()) invalidate()
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true })
  window.addEventListener('pointerdown', event => {
    if (!choosing) return
    block(event)
    if (choosing.mode === 'region') {
      start = { x: event.clientX, y: event.clientY }
      document.documentElement.setPointerCapture(event.pointerId)
    }
  }, { capture: true, passive: false })
  window.addEventListener('pointermove', event => {
    if (!choosing) return
    if (choosing.mode === 'region' && start) {
      block(event); show({ x: Math.min(start.x, event.clientX), y: Math.min(start.y, event.clientY), width: Math.abs(start.x - event.clientX), height: Math.abs(start.y - event.clientY) })
    }
  }, { capture: true, passive: false })
  window.addEventListener('pointerup', event => {
    if (!choosing) return
    block(event)
    if (choosing.mode === 'region' && start) {
      select({ x: Math.min(start.x, event.clientX), y: Math.min(start.y, event.clientY), width: Math.abs(start.x - event.clientX), height: Math.abs(start.y - event.clientY) })
      start = null
    } else if (choosing.mode === 'element' && event.pointerType !== 'mouse' && event.target instanceof Element) select(event.target.getBoundingClientRect(), event.target)
  }, true)
  window.addEventListener('click', event => {
    if (!choosing) return
    block(event)
    if (choosing.mode === 'element' && event.target instanceof Element) select(event.target.getBoundingClientRect(), event.target)
  }, true)
  for (const name of ['mousedown', 'mouseup', 'dblclick', 'contextmenu', 'touchstart']) window.addEventListener(name, event => { if (choosing) block(event) }, { capture: true, passive: false })
  window.addEventListener('keydown', event => {
    if (!choosing) return
    if (event.key === 'Escape') { block(event); const requestId = choosing.requestId; stopChoosing(); feedback('feedback-cancelled', { requestId }) }
    else if (['Enter', ' '].includes(event.key)) {
      block(event)
      if (choosing.mode === 'element' && document.activeElement instanceof Element) select(document.activeElement.getBoundingClientRect(), document.activeElement)
    }
  }, true)
  window.addEventListener('scroll', () => { if (choosing?.selected || start) invalidate() }, true)
  window.addEventListener('resize', invalidate)
  window.visualViewport?.addEventListener('resize', invalidate)
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name]
    history[name] = function (...args) { const result = original.apply(this, args); documentId = [...crypto.getRandomValues(new Uint8Array(16))].join('-'); invalidate(); feedback('feedback-ready'); return result }
  }
  for (const name of ['popstate', 'hashchange']) window.addEventListener(name, () => { documentId = [...crypto.getRandomValues(new Uint8Array(16))].join('-'); invalidate(); feedback('feedback-ready') })
  const ready = () => { announce('document-ready'); feedback('feedback-ready') }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true })
  else ready()
  window.addEventListener('message', event => {
    const data = event.data
    if (event.source !== parent || !data || data.channel !== 'devwisp-preview-control' || data.sessionId !== config.sessionId || data.token !== config.token) return
    if (data.action === 'back') history.back()
    else if (data.action === 'forward') history.forward()
    else if (data.action === 'reload') location.reload()
    else if (event.origin === remoteOrigin && data.action === 'stop-feedback') stopChoosing()
    else if (event.origin === remoteOrigin && data.documentId === documentId && data.action === 'choose-feedback'
      && ['element', 'region'].includes(data.mode) && typeof data.requestId === 'string' && data.requestId.length <= 128) {
      stopChoosing(); choosing = { requestId: data.requestId, mode: data.mode }
      oldTouchAction = document.documentElement.style.touchAction; document.documentElement.style.touchAction = 'none'
    } else if (event.origin === remoteOrigin && data.documentId === documentId && data.action === 'prepare-feedback'
      && choosing?.requestId === data.requestId && choosing.selected) {
      overlay.style.visibility = 'hidden'
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (choosing?.requestId === data.requestId) {
          if (!selectionCurrent()) invalidate()
          else feedback('feedback-prepared', { requestId: data.requestId })
        }
      }))
    }
  })
  window.addEventListener('pagehide', () => { invalidate(); announce('navigating') })
})()
