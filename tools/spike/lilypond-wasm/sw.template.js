// Cache-first service worker for the spike. __BUILD__ is stamped by build-site.mjs, so a new
// build is a new file, a new install and a new cache; old caches are deleted on activate.
const BUILD = '__BUILD__'
const CACHE = `lilypond-spike-${BUILD}`

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const response = await fetch('precache.json', { cache: 'no-store' })
    const { files } = await response.json()
    const cache = await caches.open(CACHE)
    await cache.addAll(files.map((name) => new Request(name, { cache: 'reload' })))
    await cache.add(new Request('./', { cache: 'reload' }))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name)
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return
  event.respondWith((async () => {
    const cache = await caches.open(CACHE)
    if (request.mode === 'navigate') {
      // The page itself is network-first so a redeploy is picked up while online.
      try {
        const fresh = await fetch(request)
        if (fresh.ok && !fresh.redirected) event.waitUntil(cache.put('./', fresh.clone()))
        return fresh
      } catch {
        return (await cache.match('./')) ?? Response.error()
      }
    }
    return (await cache.match(request, { ignoreSearch: true })) ?? fetch(request)
  })())
})
