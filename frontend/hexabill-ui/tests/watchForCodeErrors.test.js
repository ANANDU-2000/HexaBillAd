import test from 'node:test'
import assert from 'node:assert/strict'
import { watchForCodeErrors } from '../src/pwa/watchForCodeErrors.js'
import { setErrorSink, claimScreenCrash } from '../src/utils/errorReportBus.js'

test('uncaught errors are filed once; failed requests and claimed screen crashes are not', () => {
  const filed = []
  const handlers = {}
  const waiting = []
  setErrorSink((d) => filed.push(d))
  watchForCodeErrors({ addEventListener: (name, fn) => { handlers[name] = fn } }, (fn) => waiting.push(fn))
  const crash = new Error('screen broke')
  handlers.error({ error: crash })
  claimScreenCrash('screen broke') // what the crash screen does before the wait is over
  handlers.error({ error: new Error('screen broke') }) // React throws a fresh copy when it retries the screen
  handlers.error({ error: new TypeError('x is not a function') })
  handlers.unhandledrejection({ reason: { isAxiosError: true, message: 'request failed' } })
  handlers.unhandledrejection({ reason: undefined })
  waiting.forEach((fn) => fn())
  assert.deepEqual(filed.map((f) => f.message), ['TypeError: x is not a function'])
  assert.equal(filed[0].kind, 'code')
  setErrorSink(null)
})
