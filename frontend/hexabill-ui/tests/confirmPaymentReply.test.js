import test from 'node:test'
import assert from 'node:assert/strict'
import { confirmPaymentReply } from '../src/utils/confirmPaymentReply.js'

const saved = { payment: { id: 7 } }

test('a readable reply is used as it is, with no extra request', async () => {
  const reply = { success: false, message: 'refused' }
  assert.equal(await confirmPaymentReply(reply, () => assert.fail('no lookup')), reply)
})

test('an empty reply is confirmed from what the server saved', async () => {
  for (const empty of ['', undefined, null, '<!doctype html>']) {
    assert.deepEqual(await confirmPaymentReply(empty, async () => ({ success: true, data: saved })), { success: true, data: saved })
  }
})

test('when the server has nothing, or cannot be asked, the reply stays unknown', async () => {
  assert.equal(await confirmPaymentReply('', async () => ({ success: true, data: null })), '')
  assert.equal(await confirmPaymentReply('', async () => { throw new Error('offline') }), '')
})
