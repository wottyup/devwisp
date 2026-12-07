import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/qrPairing.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
const { automaticPairingAddress, pairingAddress, pairingAddressOptions, pairingLink, takePairingLink } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)

test('address suggestions preserve network classification and the actual proxy domain', () => {
  const detected = [{ url: 'http://192.168.15.22:26546/', kind: 'lan' }, { url: 'http://10.126.126.3:26546', kind: 'remote' }]
  assert.deepEqual(pairingAddressOptions(detected, 'https://work.example.com'), [
    { url: 'http://192.168.15.22:26546', kind: 'lan' }, { url: 'http://10.126.126.3:26546', kind: 'remote' },
    { url: 'https://work.example.com', kind: 'remote' },
  ])
  assert.equal(pairingAddressOptions(detected, 'http://192.168.15.22:26546').length, 2)
  assert.deepEqual(pairingAddressOptions([{ url: 'javascript:bad', kind: 'lan' }], 'http://localhost:26546'), [])
})

test('automatic address keeps the current LAN or tunnel origin ahead of stale saved choices', () => {
  const detected = [{ url: 'http://192.168.1.8:26546', kind: 'lan' }, { url: 'http://10.126.126.3:26546', kind: 'remote' }]
  for (const current of ['http://192.168.1.8:26546/', 'http://10.126.126.3:26546', 'https://work.example.com:8443/']) {
    assert.equal(automaticPairingAddress(detected, current, 'https://old.example.com'), new URL(current).origin)
  }
})

test('loopback automatically uses LAN and skips invalid discovery and saved addresses', () => {
  const detected = [{ url: 'http://localhost:26546', kind: 'lan' }, { url: 'http://10.126.126.3:26546', kind: 'remote' }, { url: 'http://192.168.1.8:26546', kind: 'lan' }]
  assert.equal(automaticPairingAddress(detected, 'http://localhost:26546', 'https://old.example.com'), 'http://192.168.1.8:26546')
  assert.equal(automaticPairingAddress(detected.slice(0, 2), 'http://127.0.0.1:26546', 'invalid'), 'http://10.126.126.3:26546')
  assert.equal(automaticPairingAddress([], 'http://localhost:26546', 'https://saved.example.com'), 'https://saved.example.com')
  assert.equal(automaticPairingAddress([], 'http://localhost:26546', 'invalid'), 'http://localhost:26546')
})

test('LAN, IPv6 and tunnel addresses normalize to their origins', () => {
  for (const value of ['http://192.168.1.8:26546', 'https://work.example.com/', 'http://[fd00::1]:26546/']) {
    assert.equal(pairingAddress(' ' + value + ' '), new URL(value).origin)
  }
})

test('rejects loopback, credentials, unsupported schemes and misplaced secrets', () => {
  for (const value of ['http://localhost:26546', 'http://localhost.:26546', 'http://127.1', 'http://127.0.0.2', 'http://[::1]', 'http://0.0.0.0', 'file:///tmp/a', 'javascript:alert(1)',
    'https://user:password@example.com', 'https://example.com?token=secret', 'https://example.com/#secret', 'https://example.com/subpath', 'https://' + ('long-domain.'.repeat(50)) + 'example.com', 'not a URL']) {
    assert.throws(() => pairingAddress(value), undefined, value)
  }
})

test('links carry only the single-use ticket in the fragment', () => {
  const ticket = 'A'.repeat(43)
  const url = new URL(pairingLink('https://work.example.com/', ticket))
  assert.equal(url.hash, '#pair=' + ticket)
  assert.equal(url.search, '')
  assert.throws(() => pairingLink('https://work.example.com', 'invalid'))
})

test('receiving a QR link immediately removes its credential from browser history', () => {
  const ticket = 'B'.repeat(43), writes = []
  globalThis.window = {
    location: { hash: '#pair=' + ticket + '&tab=chat', pathname: '/', search: '' },
    history: { state: null, replaceState: (...args) => writes.push(args) },
  }
  try {
    assert.equal(takePairingLink(), ticket)
    assert.equal(writes[0][2], '/#tab=chat')
    window.location.hash = '#tab=chat'
    assert.equal(takePairingLink(), null)
    assert.equal(writes.length, 1)
  } finally { delete globalThis.window }
})
