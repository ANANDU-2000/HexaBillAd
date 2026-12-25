import test from 'node:test'
import assert from 'node:assert/strict'
import { generateUUID } from '../src/utils/uuid.js'

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function withCrypto (value, fn) {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  Object.defineProperty(globalThis, 'crypto', { value, configurable: true, writable: true })
  try { return fn() } finally { Object.defineProperty(globalThis, 'crypto', desc) }
}

test('uses crypto.randomUUID when the browser has it', () => {
  assert.match(generateUUID(), V4)
})

test('works on older browsers without crypto.randomUUID', () => {
  const real = globalThis.crypto
  withCrypto({ getRandomValues: (a) => real.getRandomValues(a) }, () => {
    const ids = new Set(Array.from({ length: 200 }, () => generateUUID()))
    assert.equal(ids.size, 200)
    for (const id of ids) assert.match(id, V4)
  })
})

test('works with no crypto object at all', () => {
  withCrypto(undefined, () => assert.match(generateUUID(), V4))
})

test('falls back when randomUUID throws (non-secure page)', () => {
  const real = globalThis.crypto
  withCrypto({ randomUUID: () => { throw new TypeError('not allowed') }, getRandomValues: (a) => real.getRandomValues(a) }, () => {
    assert.match(generateUUID(), V4)
  })
})
