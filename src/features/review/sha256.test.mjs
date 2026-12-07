import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import ts from 'typescript'

const { outputText } = ts.transpileModule(await readFile(new URL('./sha256.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } })
const { sha256 } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
const vectors = [
  ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
  ['a'.repeat(1000000), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'],
]

test('native SHA-256 matches published vectors', async () => {
  for (const [input, expected] of vectors) assert.equal(await sha256(input), expected)
})

test('portable SHA-256 matches published vectors and an independent oracle at UTF-8 and padding boundaries', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  try {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {} })
    for (const [input, expected] of vectors) assert.equal(await sha256(input), expected)
    const samples = [
      ...Array.from({ length: 130 }, (_, length) => 'x'.repeat(length)),
      '中文🙂\r\n\u0000\ud800',
      '目录/旧.ts → 目录/新.ts\n'.repeat(4096),
      'x'.repeat(4 * 1024 * 1024),
    ]
    for (const input of samples) assert.equal(await sha256(input), createHash('sha256').update(input, 'utf8').digest('hex'), `UTF-8 bytes: ${Buffer.byteLength(input)}`)
  } finally { Object.defineProperty(globalThis, 'crypto', descriptor) }
})
