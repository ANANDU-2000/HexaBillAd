// Bugs found in the local page sweep of 2026-12-24.
import test, { before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { brandingLoadDecision } from '../src/tenant/brandingLoadGate.js'

const src = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
let api, storage

// The real API wrapper with an in-memory adapter; only the toast and connection state are replaced.
before(async () => {
  const require = createRequire(import.meta.url)
  const stubs = {
    react: 'export default { createElement() {} }',
    'react-hot-toast': 'const e = (m) => { globalThis.__toasts.push(m) }; export default { error: e, success() {}, dismiss() {} }',
    './connectionManager': 'export const connectionManager = { shouldAllowRequest: () => true, markConnected() {}, markDisconnected() {}, isConnected: () => true }',
    '../components/MaintenanceOverlay': 'export function showMaintenanceOverlay() {}',
    '../components/SubscriptionGraceBanner': 'export function setSubscriptionGraceFromResponse() {}',
    './apiConfig': 'export const getApiBaseUrl = () => "https://fixture-api.example/api"',
  }
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../src/services/api.js', import.meta.url))],
    bundle: true, write: false, format: 'esm', platform: 'node',
    plugins: [{ name: 'test-boundaries', setup (builder) {
      builder.onResolve({ filter: /.*/ }, (args) => {
        if (args.path === 'axios') return { path: pathToFileURL(require.resolve('axios')).href, external: true }
        if (Object.hasOwn(stubs, args.path)) return { path: args.path, namespace: 'fixture' }
      })
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({ contents: stubs[args.path], loader: 'js' }))
    } }],
  })
  globalThis.window = { location: { hostname: 'fixture.hexabill.company', pathname: '/customers' } }
  api = (await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)).default
})
beforeEach(() => {
  globalThis.__toasts = []
  storage = new Map([['token', 'owner-token']])
  globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) }
})

test('a request the page cancels is not reported as an error and is not retried', async () => {
  const { default: axios } = await import('axios')
  const controller = new AbortController()
  let calls = 0
  const adapter = (config) => new Promise((resolve, reject) => {
    calls += 1
    config.signal.addEventListener('abort', () => reject(new axios.CanceledError(undefined, config)))
    setTimeout(() => controller.abort(), 5)
  })
  await assert.rejects(api.request({ method: 'GET', url: '/customers', signal: controller.signal, adapter }), (error) => {
    assert.equal(error.code, 'ERR_CANCELED')
    assert.equal(error._handledByInterceptor, true, 'pages must not raise their own toast either')
    return true
  })
  assert.equal(calls, 1)
  assert.deepEqual(globalThis.__toasts, [])
})

test('a real failure is still reported', async () => {
  const adapter = async (config) => {
    throw Object.assign(new Error('bad'), { config, response: { status: 400, data: { message: 'Name is required' }, headers: {}, config } })
  }
  await assert.rejects(api.request({ method: 'POST', url: '/customers', data: {}, adapter }))
  assert.deepEqual(globalThis.__toasts, ['Name is required'])
})

test('the archive page names no particular company', () => {
  assert.doesNotMatch(src('features/legacy/LegacyInvoicesPage.jsx'), /starplus|frozenhub|100366253100003|5,109/i)
})

test('collections asks for every debtor on every page, and a failure is not "settled"', () => {
  const page = src('features/reports/ReportsPage.jsx')
  const start = page.indexOf("activeTab === 'collections') {")
  const block = page.slice(start, page.indexOf("activeTab === 'staff'", start))
  assert.match(block, /loadAllCustomerPages\(/)
  assert.match(block, /extraParams: \{ days: 0 \}/)
  assert.match(block, /collectionsList: null/)
  assert.match(page, /collectionsList === null \? \([\s\S]{0,300}Collections could not be loaded/)
})

test('a platform admin who has not entered a company requests no company branding on any host', () => {
  for (const hostMode of ['unknown', 'marketing', 'tenant']) {
    assert.deepEqual(brandingLoadDecision({ hostMode, platformAdmin: true, impersonatedTenantId: null, force: true }), { load: false, reason: 'platform-admin' })
    assert.equal(brandingLoadDecision({ hostMode, platformAdmin: true, impersonatedTenantId: 7, force: true }).load, true)
    assert.equal(brandingLoadDecision({ hostMode, platformAdmin: false, force: true }).load, true)
  }
})

test('an unknown address is a 404, not a server error', () => {
  assert.match(src('app/App.jsx'), /path="\*" element=\{<ErrorPage status=\{404\} \/>\}/)
  assert.match(src('pages/ErrorPage.jsx'), /location\.state\?\.status \|\| status \|\| 404/)
})
