import { readdir, readFile, readlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export function previewBrowserLaunch(environment = process.env) {
  const flavor = environment.DEVWISP_PREVIEW_BROWSER || 'chromium'
  if (!['chromium', 'headless-shell'].includes(flavor)) throw Error('DEVWISP_PREVIEW_BROWSER must be chromium or headless-shell')
  const proxyEnvironment = environment.DEVWISP_BROWSER_PROXY_ENV || 'isolated'
  if (!['isolated', 'inherit'].includes(proxyEnvironment)) throw Error('DEVWISP_BROWSER_PROXY_ENV must be isolated or inherit')
  // Only the fixture browser is isolated. Do not mutate the caller's proxy settings.
  const env = Object.fromEntries(Object.entries(environment).filter(([key]) => proxyEnvironment === 'inherit' || !/^(https?|all|no)_proxy$/i.test(key)))
  return { headless: true,
    ...(environment.DEVWISP_CHROMIUM ? { executablePath: environment.DEVWISP_CHROMIUM } : flavor === 'chromium' ? { channel: 'chromium' } : {}),
    env,
    args: ['--no-sandbox', '--host-resolver-rules=MAP remote-preview.test 127.0.0.1', '--no-proxy-server',
      ...(environment.DEVWISP_PREVIEW_NATIVE_CAPTURE === '1' ? ['--enable-usermedia-screen-capturing', '--auto-select-tab-capture-source-by-title=S4 preview fixture'] : []),
      ...(environment.DEVWISP_BROWSER_NETLOG ? ['--log-net-log=' + environment.DEVWISP_BROWSER_NETLOG] : [])] }
}

export async function browserEnvironment(browser, moduleReference, launch) {
  const cdp = await browser.newBrowserCDPSession()
  const version = await cdp.send('Browser.getVersion')
  const commandLine = await cdp.send('Browser.getBrowserCommandLine').catch(error => ({ unavailable: error.message }))
  let playwrightVersion = 'unknown', processes = []
  try {
    const entry = fileURLToPath(import.meta.resolve(moduleReference))
    playwrightVersion = JSON.parse(await readFile(join(dirname(entry), 'package.json'), 'utf8')).version
  } catch { /* Resolution failure is reported as unknown, never a guessed version. */ }
  if (process.platform === 'linux') for (const pid of await readdir('/proc')) {
    if (!/^\d+$/.test(pid)) continue
    try {
      const args = (await readFile('/proc/' + pid + '/cmdline')).toString().split('\0').filter(Boolean)
      const stat = await readFile('/proc/' + pid + '/stat', 'utf8')
      if (Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) !== process.pid || !args.includes('--remote-debugging-pipe')) continue
      processes.push({ executable: await readlink('/proc/' + pid + '/exe'), args })
    } catch { /* A process may exit while /proc is inspected. */ }
  }
  await cdp.detach()
  const { env, ...options } = launch
  const proxyKeys = environment => Object.keys(environment).filter(key => /^(https?|all|no)_proxy$/i.test(key)).sort()
  return { playwrightVersion, nodeVersion: process.version, platform: process.platform, launch: options, version, commandLine, processes,
    proxyEnvironment: { policy: process.env.DEVWISP_BROWSER_PROXY_ENV || 'isolated', parentKeys: proxyKeys(process.env), browserKeys: proxyKeys(env) } }
}

function handshakeHeaders(headers = {}) {
  const permitted = new Set(['origin', 'host', 'upgrade', 'connection', 'sec-websocket-protocol', 'sec-websocket-version'])
  return Object.fromEntries(Object.entries(headers).filter(([key]) => permitted.has(key.toLowerCase())))
}

function frameSummary(payload) {
  try {
    const data = JSON.parse(payload)
    return { type: data.type, updates: data.updates?.map(item => ({ type: item.type, path: item.path })) }
  } catch { return { length: String(payload).length } }
}

export async function observeBrowserNetwork(page, events) {
  const record = (kind, detail) => events.push({ at: Date.now(), kind, ...detail })
  page.on('websocket', socket => {
    record('playwright-created', { url: socket.url() })
    socket.on('socketerror', error => record('playwright-error', { url: socket.url(), error }))
    socket.on('close', () => record('playwright-closed', { url: socket.url() }))
    socket.on('framereceived', ({ payload }) => record('playwright-frame', { url: socket.url(), ...frameSummary(payload) }))
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  for (const [name, kind, detail] of [
    ['webSocketCreated', 'cdp-created', value => ({ url: value.url })],
    ['webSocketWillSendHandshakeRequest', 'cdp-request', value => ({ headers: handshakeHeaders(value.request.headers) })],
    ['webSocketHandshakeResponseReceived', 'cdp-response', value => ({ status: value.response.status, headers: handshakeHeaders(value.response.headers) })],
    ['webSocketFrameError', 'cdp-error', value => ({ error: value.errorMessage })],
    ['webSocketClosed', 'cdp-closed', () => ({})],
  ]) cdp.on('Network.' + name, value => record(kind, { requestId: value.requestId, ...detail(value) }))
}

// Optional, real-network probes distinguish hostname routing from opaque-origin behavior.
// They never replace the proxied Vite HMR assertion in browser.mjs.
export async function probeBrowserWebSockets(page, bases) {
  return page.evaluate(async bases => {
    async function probe(base, sandboxed) {
      const url = base.replace(/^http/, 'ws') + '/__s4_diagnostics__/echo'
      if (sandboxed) return new Promise(resolve => {
        const frame = document.createElement('iframe')
        const finish = result => { clearTimeout(timer); window.removeEventListener('message', receive); frame.remove(); resolve({ url, sandboxed, result }) }
        const receive = event => { if (event.source === frame.contentWindow && event.data?.s4Probe) finish(event.data.result) }
        const timer = setTimeout(() => finish('timeout'), 4000)
        window.addEventListener('message', receive)
        frame.sandbox = 'allow-scripts allow-forms'
        frame.srcdoc = '<script>' + `const socket=new WebSocket(${JSON.stringify(url)},'vite-hmr'); socket.onopen=()=>socket.send('probe'); socket.onmessage=()=>{socket.close(); parent.postMessage({s4Probe:true,result:'echo'},'*')}; socket.onerror=()=>parent.postMessage({s4Probe:true,result:'error'},'*');` + '<' + '/script>'
        document.body.append(frame)
      })
      return new Promise(resolve => {
        const socket = new WebSocket(url, 'vite-hmr')
        const finish = result => { clearTimeout(timer); socket.close(); resolve({ url, sandboxed, result }) }
        const timer = setTimeout(() => finish('timeout'), 4000)
        socket.onopen = () => socket.send('probe')
        socket.onmessage = () => finish('echo')
        socket.onerror = () => finish('error')
      })
    }
    const results = []
    for (const base of bases) for (const sandboxed of [false, true]) results.push(await probe(base, sandboxed))
    return results
  }, bases)
}

// CDP on the top-page target can miss out-of-process frame handshakes. Native
// net-log supplies the browser's proxy choice, TCP peer and HTTP status instead.
export async function browserNetlogSummary(filename) {
  const { constants, events } = JSON.parse(await readFile(filename, 'utf8'))
  const names = new Map(Object.entries(constants.logEventTypes).map(([name, id]) => [id, name]))
  const bySource = new Map()
  for (const event of events) {
    if (!bySource.has(event.source.id)) bySource.set(event.source.id, [])
    bySource.get(event.source.id).push(event)
  }
  return events.filter(event => names.get(event.type) === 'REQUEST_ALIVE' && /^wss?:/.test(event.params?.url || '')).map(root => {
    const result = { sourceId: root.source.id, url: root.params.url, headers: {}, proxy: [], peers: [], responses: [], errors: [] }
    const pending = [root.source.id], seen = new Set()
    while (pending.length) {
      const id = pending.shift()
      if (seen.has(id)) continue
      seen.add(id)
      for (const event of bySource.get(id) || []) {
        const name = names.get(event.type), params = event.params || {}
        if (name === 'PROXY_RESOLUTION_SERVICE_RESOLVED_PROXY_LIST') result.proxy.push(params.proxy_info)
        if (name === 'TCP_CONNECT' && params.remote_address) result.peers.push(params.remote_address)
        if (id === root.source.id && name === 'HTTP_TRANSACTION_SEND_REQUEST_HEADERS') {
          result.headers = handshakeHeaders(Object.fromEntries((params.headers || []).map(line => {
            const separator = line.indexOf(':')
            return [line.slice(0, separator), line.slice(separator + 1).trim()]
          })))
        }
        if (id === root.source.id && name === 'HTTP_TRANSACTION_READ_RESPONSE_HEADERS') result.responses.push(params.headers[0])
        if (name === 'WEBSOCKET_UPGRADE_FAILURE') result.errors.push(params)
        if (params.source_dependency) pending.push(params.source_dependency.id)
      }
    }
    return result
  })
}
