import test from 'node:test'
import assert from 'node:assert/strict'
import axios from 'axios'
import { readFileSync } from 'node:fs'
import { isCancelledRequest } from '../src/services/cancelledRequest.js'

// UX-02: an aborted request (page left, filter changed, newer request won) showed "An error occurred" on every page load.
test('UX-02: cancelled requests are recognised', () => {
  assert.equal(isCancelledRequest(new axios.CanceledError('canceled')), true)
  assert.equal(isCancelledRequest({ code: 'ERR_CANCELED', message: 'canceled' }), true)
  assert.equal(isCancelledRequest({ name: 'AbortError' }), true)
})

test('UX-02: real failures are never treated as cancelled', () => {
  assert.equal(isCancelledRequest(null), false)
  assert.equal(isCancelledRequest({ code: 'ERR_NETWORK', message: 'Network Error' }), false)
  assert.equal(isCancelledRequest({ code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' }), false)
  assert.equal(isCancelledRequest({ name: 'CanceledError', response: { status: 500 } }), false)
})

test('UX-02: the API error handler returns early for cancelled requests, before any toast branch', () => {
  const src = readFileSync(new URL('../src/services/api.js', import.meta.url), 'utf8')
  const handler = src.indexOf('async (error) => {')
  const guard = src.indexOf('if (isCancelledRequest(error))', handler)
  const firstToast = src.indexOf('reportError(', guard > 0 ? handler : 0)
  assert.ok(handler > 0 && guard > handler, 'cancel guard inside the response error handler')
  assert.ok(guard < src.indexOf('const isNetworkError', handler), 'guard runs before network/retry handling')
  assert.ok(guard < src.indexOf("reportError(extracted || 'An error occurred. Please try again.')", handler))
  assert.ok(firstToast > guard)
})
