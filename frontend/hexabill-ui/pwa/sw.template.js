// Offline copy of the app screens, built into /sw.js by pwa/swPlugin.js.
// It never stores /api answers: bills, balances and stock always come from the server.
// To switch it off everywhere, ship a sw.js whose activate step calls self.registration.unregister().
/* global __FILES__ -- filled in at build time */
const CACHE = 'hb-shell-v1'
const VERSION = '__VERSION__'
const FILES = __FILES__

async function store (cache, path) {
  const res = await fetch(path, { cache: 'no-cache' })
  // A host that answers a missing file with the app page must not be stored as that file.
  const isPage = (res.headers.get('content-type') || '').includes('text/html')
  if (!res.ok || (isPage && path !== '/index.html')) throw new Error(`${VERSION}: could not store ${path}`)
  await cache.put(path, res)
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    const have = new Set((await cache.keys()).map((r) => new URL(r.url).pathname))
    // Hashed files never change, so the ones already stored are kept.
    const need = FILES.filter((p) => p !== '/index.html' && !(p.startsWith('/assets/') && have.has(p)))
    await Promise.all(need.map((p) => store(cache, p)))
    await store(cache, '/index.html') // last, so the stored page never points at files we do not have
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    const keep = new Set(FILES)
    const old = (await cache.keys()).filter((r) => !keep.has(new URL(r.url).pathname))
    await Promise.all(old.map((r) => cache.delete(r)))
    await self.clients.claim()
  })())
})

// The page asks for the new version when the person presses Update: never in the middle of a bill on its own.
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})

async function openPage (request) {
  const saved = await (await caches.open(CACHE)).match('/index.html')
  if (!saved) return fetch(request)
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 5000)
  try {
    const res = await fetch(request, { signal: abort.signal })
    return res.status >= 500 ? saved : res
  } catch {
    return saved
  } finally {
    clearTimeout(timer)
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api') || url.pathname.startsWith('/uploads')) return
  if (request.mode === 'navigate') {
    event.respondWith(openPage(request))
    return
  }
  if (FILES.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(url.pathname)) || fetch(request)))
  }
})
