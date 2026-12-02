// Read-only native session discovery. Never open a writer or request a model.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const root = path.join(process.argv[2], 'sessions');
const output = [];

// JS counts UTF-16 code units while Python bounds Unicode code points.
function limitText(value, limit) {
  const prefix = value.slice(0, limit * 2 + 2), characters = Array.from(prefix);
  return { text: characters.slice(0, limit).join(''), cut: prefix.length < value.length || characters.length > limit };
}

// Only forward bounded fields from the two native web tools. Python performs
// the same URL validation and source projection used for live SDK events.
function webArguments(value, kind) {
  let cut = false;
  if (typeof value === 'string') {
    if (limitText(value, 20000).cut) return { args: {}, cut: true };
    try { value = JSON.parse(value); } catch { value = {}; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { args: {}, cut };
  const args = {};
  if (kind === 'web_search') {
    const queries = Array.isArray(value.queries) ? value.queries : [value.query];
    cut ||= queries.length > 16;
    args.queries = queries.slice(0, 16).filter(query => typeof query === 'string').map(query => {
      const bounded = limitText(query, 1201);
      cut ||= bounded.cut;
      return bounded.text;
    });
  } else if (typeof value.url === 'string') {
    if (!limitText(value.url, 2048).cut) args.url = value.url;
    else cut = true;
  }
  return { args, cut };
}

function webResult(data, call) {
  const native = data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta) ? data.meta : {};
  const meta = {};
  let cut = call.cut;
  if (call.name === 'web_search' && Array.isArray(native.sources)) {
    cut ||= native.sources.length > 128;
    meta.sources = native.sources.slice(0, 128).flatMap(source => {
      if (!source || typeof source !== 'object' || typeof source.url !== 'string') return [];
      if (limitText(source.url, 2048).cut) { cut = true; return []; }
      const result = { url: source.url };
      for (const [field, limit] of [['title', 961], ['siteName', 641], ['snippet', 3201], ['publishedAt', 321]]) {
        if (typeof source[field] !== 'string') continue;
        const bounded = limitText(source[field], limit);
        cut ||= bounded.cut;
        result[field] = bounded.text;
      }
      return [result];
    });
  } else if (call.name === 'web_fetch') {
    if (typeof native.url === 'string' && !limitText(native.url, 2048).cut) meta.url = native.url;
    else if (typeof native.url === 'string') cut = true;
    if (Number.isInteger(native.statusCode)) meta.statusCode = native.statusCode;
  }
  if (cut || native.truncated === true) meta.truncated = true;
  else if (native.truncated === false) meta.truncated = false;
  const message = data.message && typeof data.message === 'object' ? data.message : {};
  const result = { meta, message: { isError: message.isError === true } };
  if (result.message.isError) {
    const entry = Array.isArray(message.content)
      ? message.content.slice(0, 16).find(part => part && part.type === 'text' && typeof part.text === 'string')
      : null;
    const text = entry?.text ?? (typeof message.content === 'string' ? message.content : null);
    if (text !== null) result.message.content = [{ type: 'text', text: limitText(text, 2001).text }];
  }
  if (data.error && typeof data.error.code === 'string') {
    const bounded = limitText(data.error.code, 2001);
    result.error = { code: bounded.text };
    if (bounded.cut) meta.truncated = true;
  }
  return result;
}

// Shared MCP results contain page text for the model. Parse only the exact
// known tools and forward a bounded activity projection, never that text.
function sharedWebResult(data, call) {
  const message = data.message && typeof data.message === 'object' ? data.message : {};
  const content = message.content;
  const text = Array.isArray(content) && content.length === 1 && content[0]?.type === 'text'
    ? content[0].text : typeof content === 'string' ? content : null;
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 1000000) return null;
  let result;
  // Harness prefixes MCP isError payloads with this fixed label in its log.
  const json = message.isError === true && text.startsWith('Error: ') ? text.slice(7) : text;
  try { result = JSON.parse(json); } catch { return null; }
  if (!result || typeof result !== 'object' || !/^[0-9a-f]{32}$/.test(result.callId)) return null;
  const kind = call.name === 'mcp__devwisp_web__web_search' ? 'search' : 'fetch';
  const source = result.webActivity;
  if (!source || typeof source !== 'object' || source.kind !== kind) return null;
  const activity = { kind, sources: [] };
  let cut = source.truncated === true;
  if (kind === 'search' && Array.isArray(source.queries)) {
    cut ||= source.queries.length > 8;
    activity.queries = source.queries.slice(0, 8).filter(query => typeof query === 'string').map(query => {
      const bounded = limitText(query, 300); cut ||= bounded.cut; return bounded.text;
    });
  }
  if (kind === 'fetch' && typeof source.requestedUrl === 'string') {
    if (!limitText(source.requestedUrl, 2048).cut) activity.requestedUrl = source.requestedUrl;
    else cut = true;
  }
  if (typeof source.error === 'string') {
    const bounded = limitText(source.error, 500); activity.error = bounded.text; cut ||= bounded.cut;
  }
  if (Array.isArray(source.sources)) {
    cut ||= source.sources.length > 16;
    for (const entry of source.sources.slice(0, 16)) {
      if (!entry || typeof entry !== 'object' || typeof entry.url !== 'string') continue;
      if (limitText(entry.url, 2048).cut) { cut = true; continue; }
      const item = { url: entry.url };
      for (const [field, limit] of [['title', 240], ['siteName', 160], ['snippet', 800], ['publishedAt', 80]]) {
        if (typeof entry[field] !== 'string') continue;
        const bounded = limitText(entry[field], limit); item[field] = bounded.text; cut ||= bounded.cut;
      }
      if (kind === 'fetch') {
        if (typeof entry.fetchedUrl === 'string' && !limitText(entry.fetchedUrl, 2048).cut) item.fetchedUrl = entry.fetchedUrl;
        else if (typeof entry.fetchedUrl === 'string') cut = true;
        if (Number.isInteger(entry.fetchStatus)) item.fetchStatus = entry.fetchStatus;
        if (typeof entry.truncated === 'boolean') item.truncated = entry.truncated;
      }
      activity.sources.push(item);
    }
  }
  if (cut || source.truncated === false) activity.truncated = cut;
  return { id: 'web-' + result.callId, activity, failed: message.isError === true };
}

if (fs.existsSync(root)) for (const project of fs.readdirSync(root, { withFileTypes: true })) {
  if (!project.isDirectory() || project.isSymbolicLink()) continue;
  for (const entry of fs.readdirSync(path.join(root, project.name), { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const file = path.join(root, project.name, entry.name, 'session.v4.jsonl.zstd');
    if (!fs.existsSync(file) || fs.statSync(file).size > 64 * 1024 * 1024) continue;
    try {
      const buffer = fs.readFileSync(file), magic = Buffer.from([40,181,47,253]);
      const positions = []; let offset = 0;
      while ((offset = buffer.indexOf(magic, offset)) >= 0) { positions.push(offset); offset += 4; }
      let header; const messages = []; let turn = 'imported'; let preset = null; const endings = new Map();
      const webCalls = new Map();
      for (let i = 0; i < positions.length; i++) {
        const text = zlib.zstdDecompressSync(buffer.subarray(positions[i], positions[i + 1] ?? buffer.length), { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8');
        for (const line of text.split(String.fromCharCode(10))) {
          if (!line.trim()) continue;
          const row = JSON.parse(line);
          if (row.type === 'session') header = row;
          if (row.type === 'turn/start') turn = 'native-' + row.data.turn;
          if (row.type === 'agent-preset/selected') preset = row.data.agentPreset;
          if (row.type === 'turn/end') endings.set('native-' + row.data.turn, row.data.reason?.kind);
          if (row.type === 'tool/call' && row.data && ['web_search', 'web_fetch',
              'mcp__devwisp_web__web_search', 'mcp__devwisp_web__web_fetch'].includes(row.data.name)
              && typeof row.data.callId === 'string') {
            const shared = row.data.name.startsWith('mcp__devwisp_web__');
            const { args, cut } = shared ? { args: {}, cut: false } : webArguments(row.data.arguments ?? row.data.input, row.data.name);
            webCalls.set(`${row.data.turn}:${row.data.callId}`, {
              id: 'native-tool-' + row.seq,
              turnId: ['string', 'number'].includes(typeof row.data.turn) ? 'native-' + row.data.turn : turn,
              name: row.data.name, arguments: args, cut, shared,
            });
          }
          if (row.type === 'tool/result' && row.data && row.data.message && typeof row.data.message.toolCallId === 'string') {
            const key = `${row.data.turn}:${row.data.message.toolCallId}`, call = webCalls.get(key);
            if (call) {
              webCalls.delete(key);
              if (call.shared) {
                const result = sharedWebResult(row.data, call);
                if (result) messages.push({ id: result.id, role: 'tool', turnId: call.turnId,
                  createdAt: new Date(row.time).toISOString(), item: { id: result.id, type: 'dynamicToolCall',
                    server: 'devwisp_web', tool: call.name.endsWith('web_search') ? 'web_search' : 'web_fetch',
                    status: result.failed ? 'failed' : 'completed', webActivity: result.activity } });
                continue;
              }
              messages.push({ id: call.id, role: 'tool', turnId: call.turnId, createdAt: new Date(row.time).toISOString(),
                item: { id: call.id, type: 'dynamicToolCall', server: 'DeepSeek Harness', tool: call.name,
                  arguments: call.arguments, status: row.data.message.isError === true ? 'failed' : 'completed' },
                webResult: webResult(row.data, call) });
            }
          }
          if (row.type !== 'user/message' && row.type !== 'assistant/message') continue;
          const data = row.data.message || row.data;
          const content = data.content || [];
          const body = content.filter(x => x.type === 'text').map(x => x.text || '').join(String.fromCharCode(10));
          if (body) messages.push({ id: 'native-' + row.seq, role: row.type === 'user/message' ? 'user' : 'assistant', text: body,
            turnId: turn, createdAt: new Date(row.time).toISOString(), status: 'completed' });
        }
      }
      // Import only settled roots with a supported native composition.
      if (!endings.has(turn) || !['standard', 'ptc', 'minimal', 'cordis'].includes(preset)) continue;
      for (const message of messages) if (message.role === 'assistant') {
        const reason = endings.get(message.turnId);
        message.status = reason === 'completed' ? 'completed' : reason === 'aborted' || reason === 'interrupted' ? 'stopped' : 'failed';
      }
      if (header?.version === 4 && header.cwd && !header.parentSession && messages.length)
        output.push({ id: header.id, cwd: header.cwd, createdAt: new Date(header.createdAt).toISOString(),
          updatedAt: fs.statSync(file).mtime.toISOString(), messages, preset });
    } catch { /* Incompatible, busy/incomplete or corrupt logs are not imported. */ }
  }
}
process.stdout.write(JSON.stringify(output));
