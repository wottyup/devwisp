import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { localEngineOrigin, localTlsCertDirectory, readLocalEndpoint } from '../scripts/local-endpoints.mjs'

const directory = await mkdtemp(join(tmpdir(), 'devwisp-local-tls-'))
const original = { tls: process.env.DEVWISP_TLS, cert: process.env.DEVWISP_CERT_DIR }
after(async () => {
  for (const [key, value] of [['DEVWISP_TLS', original.tls], ['DEVWISP_CERT_DIR', original.cert]]) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await rm(directory, { recursive: true, force: true })
})
const openssl = (...args) => execFileSync('openssl', args, { cwd: directory, stdio: 'ignore' })
openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.crt', '-days', '1', '-subj', '/CN=DevWisp Test CA')
openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=DevWisp Test')
await writeFile(join(directory, 'san.ext'), 'subjectAltName=IP:127.0.0.1\n')
openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'server.crt', '-days', '1', '-extfile', 'san.ext')
const credentials = { key: await readFile(join(directory, 'server.key')), cert: await readFile(join(directory, 'server.crt')) }

async function listen(t, server, scheme) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  return `${scheme}://127.0.0.1:${server.address().port}`
}

test('TLS setting selects the matching backend protocol and certificate override', () => {
  process.env.DEVWISP_TLS = '0'
  assert.equal(localEngineOrigin(), 'http://127.0.0.1:18766')
  process.env.DEVWISP_TLS = '1'
  assert.equal(localEngineOrigin(), 'https://127.0.0.1:18766')
  process.env.DEVWISP_CERT_DIR = directory
  assert.equal(localTlsCertDirectory(), directory)
})

test('HTTP readiness works without a certificate and preserves error status', async (t) => {
  process.env.DEVWISP_TLS = '0'
  process.env.DEVWISP_CERT_DIR = join(directory, 'absent')
  const origin = await listen(t, createHttpServer((request, response) => {
    response.writeHead(request.url === '/health' ? 200 : 503)
    response.end(request.url === '/health' ? '{"status":"ready"}' : 'not ready')
  }), 'http')
  assert.deepEqual(await readLocalEndpoint(origin + '/health'), { ok: true, text: '{"status":"ready"}' })
  assert.equal((await readLocalEndpoint(origin + '/failed')).ok, false)
})

test('HTTPS readiness trusts the project CA and preserves response text', async (t) => {
  process.env.DEVWISP_TLS = '1'
  process.env.DEVWISP_CERT_DIR = directory
  const origin = await listen(t, createHttpsServer(credentials, (_request, response) => response.end('<title>Dev Wisp</title>')), 'https')
  assert.deepEqual(await readLocalEndpoint(origin), { ok: true, text: '<title>Dev Wisp</title>' })
})

test('self-signed certificates remain untrusted when local TLS is not enabled', async (t) => {
  process.env.DEVWISP_TLS = '0'
  const origin = await listen(t, createHttpsServer(credentials, (_request, response) => response.end('untrusted')), 'https')
  await assert.rejects(readLocalEndpoint(origin), /certificate|issuer/i)
})

test('missing project CA fails instead of disabling verification', async (t) => {
  process.env.DEVWISP_TLS = '1'
  process.env.DEVWISP_CERT_DIR = join(directory, 'absent')
  const origin = await listen(t, createHttpsServer(credentials, (_request, response) => response.end('untrusted')), 'https')
  await assert.rejects(readLocalEndpoint(origin), { code: 'ENOENT' })
})

test('readiness has a total deadline even when a server keeps streaming', async (t) => {
  process.env.DEVWISP_TLS = '0'
  const origin = await listen(t, createHttpServer((_request, response) => {
    const interval = setInterval(() => response.write('still waiting'), 10)
    response.once('close', () => clearInterval(interval))
  }), 'http')
  await assert.rejects(readLocalEndpoint(origin, 80), /timed out/)
})
