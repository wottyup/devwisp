// Read-only native session discovery. Never open a writer or request a model.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const root = path.join(process.argv[2], 'sessions');
const output = [];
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
      for (let i = 0; i < positions.length; i++) {
        const text = zlib.zstdDecompressSync(buffer.subarray(positions[i], positions[i + 1] ?? buffer.length), { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8');
        for (const line of text.split(String.fromCharCode(10))) {
          if (!line.trim()) continue;
          const row = JSON.parse(line);
          if (row.type === 'session') header = row;
          if (row.type === 'turn/start') turn = 'native-' + row.data.turn;
          if (row.type === 'agent-preset/selected') preset = row.data.agentPreset;
          if (row.type === 'turn/end') endings.set('native-' + row.data.turn, row.data.reason?.kind);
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
