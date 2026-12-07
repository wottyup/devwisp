/** A static, opaque document: no scripts, navigation, forms, host access or network resources. */
export function staticPlanHtml(content: string) {
  const parsed = new DOMParser().parseFromString(content, 'text/html')
  const blocked = 'script,iframe,frame,frameset,object,embed,applet,base,link,meta,template,noscript,foreignObject,animate,animateMotion,animateTransform,set,use,image,audio,video,source,track'
  parsed.querySelectorAll(blocked).forEach(node => node.remove())
  const allowed = new Set('html head body title style div span p h1 h2 h3 h4 h5 h6 header footer main section article aside nav ul ol li dl dt dd table thead tbody tfoot tr th td caption colgroup col blockquote pre code strong em b i u s small sup sub mark br hr figure figcaption img details summary button input select option textarea label fieldset legend svg g path rect circle ellipse line polyline polygon text tspan defs lineargradient radialgradient stop clippath mask pattern'.split(' '))
  const attrs = new Set('id class style title lang dir role width height alt colspan rowspan scope open disabled checked selected placeholder type value viewbox d x y x1 x2 y1 y2 cx cy r rx ry points fill stroke stroke-width stroke-linecap stroke-linejoin opacity transform preserveaspectratio offset stop-color stop-opacity xmlns'.split(' '))
  for (const element of [...parsed.querySelectorAll('*')]) {
    if (!allowed.has(element.localName.toLowerCase())) { element.replaceWith(...element.childNodes); continue }
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase()
      if (name === 'src' && element.localName === 'img' && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/]+={0,2}$/.test(attribute.value) && attribute.value.length <= 1_000_000) continue
      if (!attrs.has(name) && !name.startsWith('aria-')) element.removeAttribute(attribute.name)
    }
  }
  parsed.querySelectorAll('button,input,select,textarea').forEach(element => element.setAttribute('disabled', ''))
  // This policy is supplied before all model-authored markup and cannot be removed by it.
  return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; connect-src \'none\'; frame-src \'none\'; object-src \'none\'; form-action \'none\'; base-uri \'none\'"><meta name="referrer" content="no-referrer"><style>html{color-scheme:light}body{margin:0;overflow-wrap:anywhere}img{max-width:100%;height:auto}*{box-sizing:border-box}</style>'
    + parsed.head.innerHTML + '</head><body>' + parsed.body.innerHTML + '</body></html>'
}
