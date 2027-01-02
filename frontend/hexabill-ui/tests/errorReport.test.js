import test from 'node:test'
import assert from 'node:assert/strict'
import { createErrorReporter, describeRequestFailure, normalisePath, REPORT_LIMIT, REPORT_WINDOW_MS } from '../src/utils/errorReport.js'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('page addresses lose record numbers and search words', () => {
  assert.equal(normalisePath('https://x.test/customers/226/ledger?search=al+noor#top'), '/customers/:id/ledger')
  assert.equal(normalisePath('/sales/9f1c2d3e-1111-2222-3333-444455556666'), '/sales/:id')
})

test('the same problem is sent once per window, and there is a ceiling', async () => {
  const sent = []
  let time = 0
  const reporter = createErrorReporter({ send: async (p) => { sent.push(p) }, now: () => time })
  assert.equal(reporter.report({ kind: 'code', message: 'boom', page: '/pos' }), true)
  assert.equal(reporter.report({ kind: 'code', message: 'boom', page: '/pos' }), false)
  for (let i = 0; i < 40; i++) reporter.report({ kind: 'code', message: `other ${i}`, page: '/pos' })
  await tick()
  assert.equal(sent.length, REPORT_LIMIT)
  time = REPORT_WINDOW_MS + 1
  assert.equal(reporter.report({ kind: 'code', message: 'boom', page: '/pos' }), true)
})

test('reports wait while the server cannot be reached, then go out', async () => {
  let up = false
  const sent = []
  const reporter = createErrorReporter({ send: async (p) => { if (!up) throw new Error('down'); sent.push(p) } })
  reporter.report({ message: 'offline problem', page: '/pos' })
  await tick()
  assert.equal(reporter.pending(), 1)
  up = true
  await reporter.flush()
  assert.equal(sent.length, 1)
  assert.equal(reporter.pending(), 0)
})

test('a queued report is dropped when another account signs in', async () => {
  let who = 'a'
  let up = false
  const sent = []
  const reporter = createErrorReporter({ scope: () => who, send: async (p) => { if (!up) return false; sent.push(p) } })
  reporter.report({ message: 'x', page: '/pos' })
  await tick()
  who = 'b'
  up = true
  await reporter.flush()
  assert.equal(sent.length, 0)
  assert.equal(reporter.pending(), 0)
})

test('browser noise is ignored and nothing throws without a message', () => {
  const reporter = createErrorReporter({ send: async () => {} })
  assert.equal(reporter.report({ message: 'ResizeObserver loop limit exceeded' }), false)
  assert.equal(reporter.report({}), false)
})

test('a failed save is filed with the message the person saw; expected answers are not', () => {
  const failed = (extra, response) => ({ config: { url: '/sales', method: 'post', ...extra }, response })
  assert.deepEqual(describeRequestFailure(failed({}, { status: 400, data: { message: 'Stock is not enough' } }), '/pos'),
    { kind: 'save', message: 'Stock is not enough', page: '/pos', method: 'POST', request: '/sales', status: 400 })
  assert.equal(describeRequestFailure(failed({ method: 'get' }, { status: 500 }), '/pos').kind, 'load')
  assert.equal(describeRequestFailure(failed({}, { status: 401 }), '/pos'), null)
  assert.equal(describeRequestFailure(failed({ silent: true }, { status: 500 }), '/pos'), null)
  assert.equal(describeRequestFailure(failed({ url: '/error-logs/client' }, { status: 500 }), '/pos'), null)
  assert.equal(describeRequestFailure({ ...failed({}), notSent: true }, '/pos'), null)
  assert.equal(describeRequestFailure({ ...failed({}), code: 'ERR_CANCELED' }, '/pos'), null)
})

test('a refused form is filed with the words the person was shown, not just the status', () => {
  const failure = describeRequestFailure({
    config: { url: '/customers', method: 'post' },
    response: { status: 400, data: { title: 'One or more validation errors occurred.', errors: { Name: ['The Name field is required.'] } } }
  }, '/customers')
  assert.equal(failure.message, 'The Name field is required.')
  assert.equal(failure.kind, 'save')
})
