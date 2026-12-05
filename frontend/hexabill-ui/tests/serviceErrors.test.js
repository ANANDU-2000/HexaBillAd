import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyServiceError, idempotencyHeaders, isAutoRetryable, isIdempotentWrite, shouldBlockWhileDisconnected } from '../src/services/serviceErrors.js'

test('only an explicit maintenance body is maintenance (P0-02)', () => {
  assert.equal(classifyServiceError(503, { maintenanceMode: true, message: 'x' }), 'maintenance')
  assert.equal(classifyServiceError(503, { reason: 'MAINTENANCE_ENABLED' }), 'maintenance')
  assert.equal(classifyServiceError(503, { status: 'Unavailable', schema: 'InitializationFailed', reason: 'SERVICE_UNAVAILABLE' }), 'unavailable')
  assert.equal(classifyServiceError(503, { status: 'Unavailable', schema: 'InitializationPending' }), 'unavailable')
  assert.equal(classifyServiceError(503, undefined), 'unavailable')
  assert.equal(classifyServiceError(503, '<html>Service Unavailable</html>'), 'unavailable')
  assert.equal(classifyServiceError(429, {}), 'rateLimited')
  assert.equal(classifyServiceError(504, {}), 'timeout')
  assert.equal(classifyServiceError(500, {}), 'other')
})

test('reads retry on transient failures; auth failures never retry', () => {
  assert.equal(isAutoRetryable({ method: 'get' }, 503), true)
  assert.equal(isAutoRetryable({ method: 'get' }, undefined), true)
  assert.equal(isAutoRetryable({ method: 'get' }, 404), false)
  assert.equal(isAutoRetryable({ method: 'get' }, 401), false)
  assert.equal(isAutoRetryable({ method: 'get', _skipRetry: true }, 503), false)
})

test('unprotected writes are never resent (duplicate expense/purchase risk, P0-07)', () => {
  assert.equal(isAutoRetryable({ method: 'post', url: '/expenses', data: '{"amount":10}' }, 500), false)
  assert.equal(isAutoRetryable({ method: 'post', url: '/purchases', data: { total: 5 } }, undefined), false)
  assert.equal(isAutoRetryable({ method: 'put', url: '/customers/1', data: {} }, 503), false)
  assert.equal(isAutoRetryable({ method: 'delete', url: '/expenses/1' }, 503), false)
})

test('writes the server de-duplicates may be resent', () => {
  const payment = { method: 'post', headers: { 'Idempotency-Key': 'abc' }, data: '{}' }
  assert.equal(isIdempotentWrite(payment), true)
  assert.equal(isAutoRetryable(payment, 502), true)
  const sale = { method: 'post', data: JSON.stringify({ externalReference: 'pos-1', items: [] }) }
  assert.equal(isAutoRetryable(sale, undefined), true)
  assert.equal(isAutoRetryable({ method: 'post', data: { externalReference: '  ' } }, 503), false)
  assert.equal(isAutoRetryable({ method: 'patch', _idempotent: true }, 503), true)
})

test('expense/purchase/return creates carry a fresh key per save, so a lost response is retried safely (P0-07)', () => {
  const a = idempotencyHeaders()
  const b = idempotencyHeaders()
  assert.match(a['Idempotency-Key'], /^[0-9a-f-]{36}$/)
  assert.notEqual(a['Idempotency-Key'], b['Idempotency-Key'])
  assert.equal(idempotencyHeaders('given-key')['Idempotency-Key'], 'given-key')
  assert.equal(isAutoRetryable({ method: 'post', url: '/expenses', headers: idempotencyHeaders(), data: '{}' }, 504), true)
  assert.equal(isAutoRetryable({ method: 'post', url: '/expenses', headers: idempotencyHeaders(), data: '{}' }, 409), false)
})

test('recovery probe backs off to 60s and reads the maintenance-check contract', async () => {
  const { nextProbeDelayMs, interpretProbe } = await import('../src/services/serviceErrors.js')
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(nextProbeDelayMs), [5000, 10000, 20000, 40000, 60000, 60000])
  assert.equal(interpretProbe(200, { maintenanceMode: false }), 'ok')
  assert.equal(interpretProbe(200, { maintenanceMode: true, message: 'x' }), 'maintenance')
  assert.equal(interpretProbe(503, { status: 'Unavailable', schema: 'InitializationFailed' }), 'unavailable')
  assert.equal(interpretProbe(0, undefined), 'unavailable')
})

test('a disconnected client still lets user saves go out; only background reads are held back', () => {
  assert.equal(shouldBlockWhileDisconnected('get'), true)
  assert.equal(shouldBlockWhileDisconnected('HEAD'), true)
  assert.equal(shouldBlockWhileDisconnected(undefined), true)
  for (const method of ['post', 'PUT', 'patch', 'DELETE']) assert.equal(shouldBlockWhileDisconnected(method), false)
})
