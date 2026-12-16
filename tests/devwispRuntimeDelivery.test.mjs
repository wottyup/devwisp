import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, writeFile, copyFile, symlink, unlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('production startup checks built source and existing web without disturbing it', { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'devwisp-runtime-delivery-'))
  const script = join(root, 'scripts', 'dev.mjs')
  let child
  try {
    await mkdir(join(root, 'scripts'), { recursive: true })
    await mkdir(join(root, 'src'))
    await mkdir(join(root, 'public'))
    await mkdir(join(root, 'server'))
    await mkdir(join(root, 'node_modules'))
    for (const name of ['vite', '@vitejs', '@tailwindcss']) await symlink(join(repo, 'node_modules', name), join(root, 'node_modules', name), 'dir')
    await copyFile(join(repo, 'vite.config.ts'), join(root, 'vite.config.ts'))
    await copyFile(join(repo, 'scripts/dev.mjs'), script)
    await writeFile(join(root, 'package.json'), '{"name":"runtime-fixture","type":"module","version":"1.0.0"}')
    await writeFile(join(root, 'index.html'), '<!doctype html><html><head><title>Dev Wisp</title></head><body><div id="root"></div><script type="module" src="/src/main.js"></script></body></html>')
    await writeFile(join(root, 'src/main.js'), 'document.getElementById("root").textContent="fixture"')
    await writeFile(join(root, 'scripts/local-endpoints.mjs'), `import { readFileSync } from 'node:fs'; import { join } from 'node:path';
      export const localEngineOrigin = () => 'http://fixture-engine';
      export const localTlsCertDirectory = () => '/unused';
      export async function readLocalEndpoint(url) {
        if (url.includes('fixture-engine')) return { ok: true, text: '{}' };
        if (process.env.QA_WEB === 'absent') return { ok: false, text: '' };
        const html = readFileSync(join(process.cwd(), 'dist/index.html'), 'utf8');
        return { ok: true, text: process.env.QA_WEB === 'stale' ? html.replace('</body>', '<!-- old --></body>') : html };
      }`)
    await build({ root, configFile: join(root, 'vite.config.ts'), logLevel: 'silent' })
    const html = await readFile(join(root, 'dist/index.html'), 'utf8')
    assert.match(html, /<meta name="devwisp-source-digest" content="[a-f0-9]{64}"\s*\/>/)
    const asset = html.match(/src="\/(assets\/[^"?#]+)"/)[1]
    await unlink(join(root, 'node_modules/vite'))
    await mkdir(join(root, 'node_modules/vite/bin'), { recursive: true })
    await writeFile(join(root, 'node_modules/vite/bin/vite.js'), 'console.log("QA_PREVIEW_STARTED"); setInterval(() => {}, 1000)')
    for (const name of ['.controls-fixture-qa', 'devwisp-workgroup-progress-qa', 'playwright-artifacts-qa', 'playwright_chromiumdev_profile-qa']) {
      await mkdir(join(root, 'src', name))
      await writeFile(join(root, 'src', name, 'temporary-data'), 'browser fixture')
    }

    async function launch(web, expected, stop = false) {
      const result = await new Promise((resolveResult, reject) => {
        let output = ''
        child = spawn(process.execPath, [script, '--production'], { cwd: root,
          env: { ...process.env, DEVWISP_PYTHON: process.execPath, DEVWISP_TLS: '0', QA_WEB: web }, stdio: ['ignore', 'pipe', 'pipe'] })
        const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`startup timeout: ${output}`)) }, 6000)
        let stopping = false
        const append = data => { output += data.toString(); if (stop && !stopping && output.includes(expected)) { stopping = true; setTimeout(() => child.kill('SIGTERM'), 100) } }
        child.stdout.on('data', append)
        child.stderr.on('data', append)
        child.on('error', reject)
        child.on('exit', code => { clearTimeout(timer); resolveResult({ code, output }) })
      })
      assert(result.output.includes(expected), result.output)
      return result
    }
    assert.equal((await launch('absent', 'QA_PREVIEW_STARTED', true)).code, 143)
    assert.equal((await launch('current', '跳过重复启动', true)).code, 143)
    assert.equal((await launch('stale', '已运行的网页服务与本次启动', false)).code, 1)
    const originalAsset = await readFile(join(root, 'dist', asset))
    await unlink(join(root, 'dist', asset))
    assert.equal((await launch('absent', '网页构建产物不完整', false)).code, 1)
    await writeFile(join(root, 'dist', asset), originalAsset)
    await writeFile(join(root, 'src/main.js'), 'document.getElementById("root").textContent="new source"')
    assert.equal((await launch('absent', '网页构建产物与当前源码不一致', false)).code, 1)
    await writeFile(join(root, 'dist/index.html'), html.replace(/\s*<meta name="devwisp-source-digest"[^>]+>/, ''))
    assert.equal((await launch('absent', '网页构建产物与当前源码不一致', false)).code, 1)
  } finally {
    child?.kill('SIGTERM')
    await rm(root, { recursive: true, force: true })
  }
})
