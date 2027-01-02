import test from 'node:test'
import assert from 'node:assert/strict'
import { buildServiceWorker } from '../pwa/swPlugin.js'

const files = [
  { name: 'index.html', source: '<html>' },
  { name: 'assets/app-1.js', source: 'a' },
  { name: 'video/intro.mp4', source: 'v' },
  { name: 'branding/README.md', source: 'r' },
]
const listOf = (sw) => JSON.parse(sw.match(/const FILES = (\[.*\])/)[1])

test('stores the app files and leaves out video and notes', () => {
  assert.deepEqual(listOf(buildServiceWorker(files)), ['/assets/app-1.js', '/index.html'])
})

test('a changed file gives a new worker, so installed copies update', () => {
  const next = [...files.slice(1), { name: 'index.html', source: '<html new>' }]
  assert.notEqual(buildServiceWorker(files), buildServiceWorker(next))
})

test('never answers /api from storage and only updates when asked', () => {
  const sw = buildServiceWorker(files)
  assert.match(sw, /url\.pathname\.startsWith\('\/api'\)/)
  assert.equal(sw.match(/skipWaiting\(\)/g).length, 1)
  assert.match(sw, /event\.data === 'SKIP_WAITING'\) self\.skipWaiting\(\)/)
})
