import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { localEngineOrigin, readLocalEndpoint } from './local-endpoints.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Existing installed services invoke this file without flags. Keep their
// next restart on the compact build too; hot reload is explicitly opt-in.
const production = !process.argv.includes('--development')
const serverRoot = join(projectRoot, 'server')
const localViteEntrypoint = join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js')
const workspaceViteEntrypoint = join(projectRoot, '..', 'node_modules', 'vite', 'bin', 'vite.js')
const viteEntrypoint = existsSync(localViteEntrypoint) ? localViteEntrypoint : workspaceViteEntrypoint
const webOrigin = process.env.DEVWISP_WEB_ORIGIN || process.env.CODEX_REMOTE_WEB_ORIGIN || `${process.env.DEVWISP_TLS === '1' ? 'https' : 'http'}://127.0.0.1:26546`
const isWindows = process.platform === 'win32'
const configuredPython = process.env.DEVWISP_PYTHON
const configuredCodex = process.env.DEVWISP_COMMAND
const managedDaemonCodex = isWindows
  ? join(process.env.USERPROFILE || '', '.codex', 'packages', 'app-server-daemon', 'current', 'bin', 'codex.exe')
  : ''
const pathDirectories = (process.env.PATH || '').split(isWindows ? ';' : ':').filter(Boolean)
const pathCodexCandidates = pathDirectories.flatMap((directory) =>
  isWindows
    ? [join(directory, 'codex.cmd'), join(directory, 'codex.exe')]
    : [join(directory, 'codex')],
)
const vscodeExtensionRoot = isWindows ? join(process.env.USERPROFILE || '', '.vscode', 'extensions') : ''
const vscodeCodexCandidates = isWindows && existsSync(vscodeExtensionRoot)
  ? readdirSync(vscodeExtensionRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('openai.chatgpt-'))
      .sort((left, right) => right.name.localeCompare(left.name))
      .map((entry) => join(vscodeExtensionRoot, entry.name, 'bin', 'windows-x86_64', 'codex.exe'))
  : []
const windowsCodexCandidates = isWindows
  ? [
      ...pathCodexCandidates,
      managedDaemonCodex,
      join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'codex.exe'),
      join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
      ...vscodeCodexCandidates,
      join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin', '8aaf1547b825b104', 'codex.exe'),
    ]
  : []
const virtualEnvironmentPython = isWindows
  ? join(projectRoot, '.venv', 'Scripts', 'python.exe')
  : join(projectRoot, '.venv', 'bin', 'python')
const python = configuredPython
  || (existsSync(virtualEnvironmentPython) ? virtualEnvironmentPython : null)
  || (isWindows ? 'python' : null)

// Keep in sync with the Vite build stamp. The paths and contents determine
// which source tree a production index was built from.
function sourceDigest() {
  const hash = createHash('sha256')
  function visit(relative) {
    const path = join(projectRoot, relative)
    if (!existsSync(path)) return
    const entries = readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))
    for (const entry of entries) {
      if (entry.isDirectory() && /^(?:\.controls-fixture-|devwisp-workgroup-|playwright-artifacts-|playwright_chromiumdev_profile-)/.test(entry.name)) continue
      const child = `${relative}/${entry.name}`
      if (entry.isDirectory()) visit(child)
      else if (entry.isFile()) add(child)
    }
  }
  function add(relative) {
    const content = readFileSync(join(projectRoot, relative))
    hash.update(`${relative}\0${content.length}\0`)
    hash.update(content)
  }
  for (const file of ['index.html', 'package.json', 'vite.config.ts']) add(file)
  for (const directory of ['src', 'public']) visit(directory)
  return hash.digest('hex')
}

function validateBuild() {
  const indexPath = join(projectRoot, 'dist', 'index.html')
  if (!existsSync(indexPath)) throw new Error('没有找到网页构建产物，请先执行 pnpm build，或使用 pnpm start 自动构建后启动。')
  const html = readFileSync(indexPath, 'utf8')
  const stamp = /<meta name="devwisp-source-digest" content="([a-f0-9]{64})"\s*\/>/.exec(html)?.[1]
  if (!stamp || stamp !== sourceDigest()) throw new Error('网页构建产物与当前源码不一致，请重新构建后启动。')
  const resources = [...html.matchAll(/(?:src|href)="\/(assets\/[^"?#]+)"/g)].map(match => match[1])
  if (!resources.length || resources.some(path => !existsSync(join(projectRoot, 'dist', path)))) {
    throw new Error('网页构建产物不完整，请重新构建后启动。')
  }
  return html
}

let engine = null
let vite = null
let ownsEngine = false
let shuttingDown = false
let viteRestartTimer = null
let viteStableTimer = null
let viteRestartAttempts = 0
let engineRestartTimer = null
let engineStableTimer = null
let engineRestartAttempts = 0
let existingEngineTimer = null

function sleep(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds))
}

function cleanCodexEnvironment() {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('CODEX_') && !['CODEX_HOME', 'DEVWISP_APP_SERVER_HOME', 'DEVWISP_COMMAND', 'DEVWISP_PYTHON', 'DEVWISP_WEB_ORIGIN', 'DEVWISP_WORKSPACE', 'DEVWISP_AUTH_FILE', 'DEVWISP_STATE_FILE'].includes(key)) {
      delete process.env[key]
    }
  }
}

async function engineReady() {
  try {
    const response = await readLocalEndpoint(`${localEngineOrigin()}/health`)
    return response.ok
  } catch {
    return false
  }
}

async function webReady() {
  try {
    const response = await readLocalEndpoint(webOrigin)
    if (!response.ok) return false
    const html = response.text
    return ['Dev Wisp', 'DevWisp', 'Code Remote'].some((title) => html.includes(`<title>${title}</title>`))
  } catch {
    return false
  }
}

async function ensureCurrentWeb(expectedHtml) {
  if (!await webReady()) return false
  const response = await readLocalEndpoint(webOrigin)
  if (!production || response.text !== expectedHtml) {
    throw new Error('已运行的网页服务与本次启动的源码或构建产物不一致；请检查服务目录并在适当时重启网页服务。')
  }
  return true
}

function stopProcess(child) {
  if (!child || child.exitCode !== null) return Promise.resolve()
  return new Promise((resolvePromise) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      resolvePromise()
    }
    child.once('exit', finish)
    child.kill('SIGTERM')
    setTimeout(() => {
      if (settled) return
      if (isWindows && child.pid) {
        const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
        killer.once('exit', finish)
        killer.once('error', finish)
      } else {
        child.kill('SIGKILL')
        finish()
      }
    }, 3_000).unref()
  })
}

async function waitForEngine() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await engineReady()) return
    if (engine && engine.exitCode !== null) {
      throw new Error('DevWisp 后端启动失败，请检查上面的 Python/Codex 错误。')
    }
    await sleep(100)
  }
  throw new Error('本机 Codex 引擎未能在 10 秒内就绪。')
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) return
  shuttingDown = true
  if (viteRestartTimer) clearTimeout(viteRestartTimer)
  if (viteStableTimer) clearTimeout(viteStableTimer)
  viteRestartTimer = null
  viteStableTimer = null
  if (engineRestartTimer) clearTimeout(engineRestartTimer)
  if (engineStableTimer) clearTimeout(engineStableTimer)
  engineRestartTimer = null
  engineStableTimer = null
  if (existingEngineTimer) clearTimeout(existingEngineTimer)
  existingEngineTimer = null
  await stopProcess(vite)
  if (ownsEngine) await stopProcess(engine)
  process.exitCode = exitCode
}

function scheduleViteRestart(reason) {
  if (shuttingDown || viteRestartTimer) return
  const delay = Math.min(10_000, 1_000 * (2 ** Math.min(viteRestartAttempts, 4)))
  viteRestartAttempts += 1
  console.error(`${reason} 将在 ${Math.ceil(delay / 1000)} 秒后重启；Codex 后端继续运行。`)
  viteRestartTimer = setTimeout(() => {
    viteRestartTimer = null
    startVite()
  }, delay)
}

function startVite() {
  if (shuttingDown) return

  const child = spawn(process.execPath, [viteEntrypoint, ...(production ? ['preview'] : [])], {
    cwd: projectRoot,
    env: process.env,
    stdio: 'inherit',
    windowsHide: false,
  })
  vite = child

  child.once('spawn', () => {
    if (shuttingDown || vite !== child) return
    if (viteStableTimer) clearTimeout(viteStableTimer)
    viteStableTimer = setTimeout(() => {
      if (vite === child) viteRestartAttempts = 0
      viteStableTimer = null
    }, 30_000)
  })
  child.once('error', (error) => {
    if (vite === child) vite = null
    scheduleViteRestart(`无法启动 Vite：${error.message}`)
  })
  child.once('exit', (code, signal) => {
    if (vite === child) vite = null
    if (viteStableTimer) clearTimeout(viteStableTimer)
    viteStableTimer = null
    if (!shuttingDown) {
      scheduleViteRestart(`Vite 网页服务已退出（${signal ?? code ?? '未知原因'}）`)
    }
  })
}

function scheduleEngineRestart(reason) {
  if (shuttingDown || engineRestartTimer) return
  const delay = Math.min(10_000, 1_000 * (2 ** Math.min(engineRestartAttempts, 4)))
  engineRestartAttempts += 1
  console.error(`${reason} 将在 ${Math.ceil(delay / 1000)} 秒后重启；网页服务继续运行。`)
  engineRestartTimer = setTimeout(() => {
    engineRestartTimer = null
    void startEngine()
  }, delay)
}

function watchExistingEngine() {
  if (shuttingDown || existingEngineTimer) return
  existingEngineTimer = setTimeout(async () => {
    existingEngineTimer = null
    if (shuttingDown) return
    if (await engineReady()) {
      watchExistingEngine()
    } else {
      scheduleEngineRestart('已复用的 Python 后端暂不可用。')
    }
  }, 5_000)
}

async function startEngine() {
  if (shuttingDown) return
  // Another launcher may have recovered the backend while we were backing off.
  if (await engineReady()) {
    if (shuttingDown) return
    ownsEngine = false
    console.log('复用已运行的本机 Codex 引擎。')
    watchExistingEngine()
    return
  }
  if (shuttingDown) return
  ownsEngine = true
  const child = spawn(python, ['-m', 'devwisp.main'], {
    cwd: serverRoot,
    env: process.env,
    stdio: 'inherit',
    windowsHide: false,
  })
  engine = child

  child.once('spawn', () => {
    if (shuttingDown || engine !== child) return
    if (engineStableTimer) clearTimeout(engineStableTimer)
    engineStableTimer = setTimeout(() => {
      if (engine === child) engineRestartAttempts = 0
      engineStableTimer = null
    }, 30_000)
  })
  child.once('error', (error) => {
    if (engine === child) engine = null
    console.error(`无法启动 Python 后端：${error.message}`)
    void shutdown(1)
  })
  child.once('exit', (code, signal) => {
    if (engine === child) engine = null
    if (engineStableTimer) clearTimeout(engineStableTimer)
    engineStableTimer = null
    if (!shuttingDown) {
      scheduleEngineRestart(`Python 后端已退出（${signal ?? code ?? '未知原因'}）`)
    }
  })
}

async function main() {
  if (!python) {
    throw new Error(`找不到 Python，请先创建 ${isWindows ? '.venv\\Scripts\\python.exe 或将 python.exe 加入 PATH' : '.venv/bin/python'}。也可以设置 DEVWISP_PYTHON 指向 Python。`)
  }
  if (!existsSync(viteEntrypoint)) {
    throw new Error(`找不到 Vite 启动文件：${viteEntrypoint}。请先在 workspace 根目录完成依赖安装。`)
  }
  const expectedHtml = production ? validateBuild() : undefined

  if (!configuredCodex && windowsCodexCandidates.some((candidate) => existsSync(candidate))) {
    process.env.DEVWISP_COMMAND = windowsCodexCandidates.find((candidate) => existsSync(candidate))
  }
  cleanCodexEnvironment()

  const existingEngineReady = await engineReady()
  if (existingEngineReady && await ensureCurrentWeb(expectedHtml)) {
    console.log('DevWisp 网页和后端已在运行，跳过重复启动。')
    // Keep installed Restart=always services alive without a restart loop.
    watchExistingEngine()
    return
  }

  if (existingEngineReady) {
    console.log('复用已运行的本机 Codex 引擎。')
    watchExistingEngine()
  } else {
    if (isWindows) {
      // Optional feature setup cannot stop the main web application starting.
      // The settings page offers retry/repair if the network is unavailable.
      await new Promise((resolveSetup) => {
        const setup = spawn(python, ['-m', 'devwisp.harness_setup'], {
          cwd: serverRoot, env: process.env, stdio: 'inherit', windowsHide: true,
        })
        setup.once('error', resolveSetup)
        setup.once('exit', resolveSetup)
      })
    }
    await startEngine()
    await waitForEngine()
  }

  if (await ensureCurrentWeb(expectedHtml)) {
    console.log('DevWisp 网页已在运行，复用现有网页服务。')
    return
  }

  startVite()
}

process.on('SIGINT', () => void shutdown(130))
process.on('SIGTERM', () => void shutdown(143))
if (isWindows) process.on('SIGBREAK', () => void shutdown(130))

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error)
  await shutdown(1)
})
