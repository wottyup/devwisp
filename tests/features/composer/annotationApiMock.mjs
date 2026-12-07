import { createServer } from 'node:http'
import { deflateSync } from 'node:zlib'

// A real PNG makes the HTTP request's edited pixels independently inspectable.
function png(width, height) {
  const crc = (data) => { let value = -1; for (const byte of data) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = value >>> 1 ^ ((value & 1) ? 0xedb88320 : 0) } return (value ^ -1) >>> 0 }
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4); size.writeUInt32BE(data.length); sum.writeUInt32BE(crc(body)); return Buffer.concat([size, body, sum]) }
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6
  const pixels = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const offset = y * (width * 4 + 1) + x * 4 + 1; pixels.set([243, 240, 232, 255], offset) }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]).toString('base64')
}
export const originalImage = { name: 'history.png', mediaType: 'image/png', data: png(800, 600) }
export function historyThread(label) {
  return { id: `annotation-${label}`, engine: 'codex', name: `${label === 'alpha' ? 'Alpha' : 'Beta'} history`, cwd: '/qa', status: { type: 'idle' }, turns: [
    { id: `${label}-source-turn`, status: 'completed', startedAt: '2026-12-04T00:00:00Z', completedAt: '2026-12-04T00:01:00Z', items: [
      { id: `${label}-original`, type: 'userMessage', content: [{ type: 'text', text: `${label} source` }, { type: 'localImage', ...originalImage }] },
      { id: `${label}-reply`, type: 'agentMessage', text: `${label} original reply` },
    ] },
  ] }
}

export async function startAnnotationApiMock(options = {}) {
  const state = { threads: [], writes: [], reads: [], emit: () => {}, serial: 0, unknownWrites: [] }
  const reset = () => { state.threads = [historyThread('alpha'), historyThread('beta')]; state.writes = []; state.reads = []; state.serial = 0; state.unknownWrites = [] }
  reset()
  const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
    let input = ''; for await (const chunk of request) input += chunk
    const body = input ? JSON.parse(input) : {}
    const send = (json, status = 200) => { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(json)) }
    if (path === '/api/v1/workbench/context') return send({ detail: 'Legacy fixture backend' }, 404)
    if (request.method === 'GET') state.reads.push(path)
    else state.writes.push({ path, body })
    if (request.method === 'POST' && (/\/queue\/[^/]+\/submit$/.test(path) || /\/threads\/[^/]+\/turns$/.test(path))) {
      const id = path.match(/\/(?:queue|threads)\/([^/]+)/)[1], thread = state.threads.find((entry) => entry.id === id)
      if (!thread) return send({ detail: 'Unknown thread' }, 404)
      const turnId = `saved-${++state.serial}`
      const item = { id: `${id}-${body.id || body.request_id || turnId}`, type: 'userMessage', content: [
        { type: 'text', text: body.requestText || (body.text || body.prompt || '') + (body.documents || []).filter((doc) => !doc.sourceFileId).map((doc) => '\n\n[附件文档：' + doc.name + ']\n' + doc.content + '\n[/附件文档]').join('') }, ...(body.images || []).map((image) => ({ type: 'localImage', ...image })),
      ] }
      thread.turns.push({ id: turnId, status: 'completed', items: [item, { id: `reply-${turnId}`, type: 'agentMessage', text: 'Local API mock reply' }] })
      send(path.endsWith('/turns') ? { turn_id: turnId } : { queue: [], sent: true })
      setTimeout(() => {
        state.emit({ type: 'turn.delivery', request_id: body.id || body.request_id, params: { threadId: id, turnId } })
        state.emit({ type: 'notification', method: 'turn/started', params: { threadId: id, turn: { id: turnId, status: 'inProgress' } } })
        state.emit({ type: 'notification', method: 'item/completed', params: { threadId: id, turnId, item } })
        state.emit({ type: 'notification', method: 'turn/completed', params: { threadId: id, turn: { id: turnId, status: 'completed' } } })
      }, 20)
      return
    }
    if (request.method === 'POST' && options.translation && path.endsWith('/translation')) return send({ text: 'Translated: ' + body.text })
    if (request.method === 'POST' && options.queue && path.endsWith('/edit/update')) {
      const index = options.queue.findIndex((entry) => entry.id === body.id)
      if (index < 0) return send({ detail: 'Unknown queued message' }, 404)
      options.queue[index] = { ...body }
      return send({ queue: options.queue })
    }
    if (request.method === 'POST' && options.queue && /\/edit\/(begin|end|renew)$/.test(path)) return send({ queue: options.queue, renewed: true })
    if (request.method !== 'GET') {
      if (path.endsWith('/resume')) return send({ id: path.split('/threads/')[1]?.split('/')[0], engine: 'codex', status: { type: 'idle' } })
      state.unknownWrites.push({ path, body })
      return send({ detail: 'Unexpected mock write' }, 405)
    }
    if (path.endsWith('/threads')) return send(state.threads)
    if (/\/threads\/[^/]+$/.test(path)) return send(state.threads.find((entry) => path.endsWith(`/${entry.id}`)) || {})
    if (path.endsWith('/codex/status')) return send({ available: true, connected: true, ready: true, workspace: '/qa' })
    if (path.endsWith('/claude/status')) return send({ available: true })
    if (path.endsWith('/deepseek/status')) return send({ available: false, hasApiKey: false, models: [] })
    if (path.endsWith('/antigravity/status')) return send({ installed: false, available: false, models: [] })
    if (path.endsWith('/claude/models') || path.endsWith('/models')) return send([])
    if (path.endsWith('/collaboration/tasks')) return send({ tasks: [] })
    if (path.endsWith('/translated-inputs')) return send({ messages: [] })
    if (path.endsWith('/pins') || path.endsWith('/queue/scheduled-thread-ids')) return send({ thread_ids: [] })
    if (path.includes('/queue/')) return send({ queue: options.queue && path.includes('annotation-alpha') ? options.queue : [] })
    if (path.endsWith('/permissions') || path.endsWith('/questions')) return send({ requests: [] })
    if (path.endsWith('/mcp/approvals')) return send({ approvals: [] })
    if (path.endsWith('/workspace/tree')) return send({ cwd: '/qa', path: '', entries: [], total: 0, hasMore: false })
    if (path.endsWith('/usage/local')) return send({ totals: { totalTokens: 0 }, turns: [], engines: [], models: [], daily: [], modelOptions: [] })
    if (path.endsWith('/web-tools/capabilities')) return send({ engines: { codex: { search: false, fetch: false } }, group: { search: false, fetch: false } })
    if (path.endsWith('/web-tools/settings')) return send({ provider: 'none', configured: false, hasApiKey: false })
    return send({})
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { state, reset, origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }) }
}
