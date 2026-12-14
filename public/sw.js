// Service worker: makes the app installable and shows an offline page when the network is down.
// Pages, data AND the app's own code are fetched from the network whenever it is reachable
// (attendance must be live); caches are only a fallback when offline.
//
// v2: code chunks (/_next/static/) used to be served cache-first. A development build reuses the same
// chunk names on every rebuild, so a browser that once had this worker (from `npm run prod` on the
// dev port) kept getting old code — the "module factory is not available" error. Network-first fixes
// that everywhere, and the new cache name makes the browser drop the old v1 cache on activation.
const CACHE = "attendance-v2";
const OFFLINE_URL = "/offline";
const PRECACHE = [OFFLINE_URL, "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
    return;
  }

  // Code and icons: always the network's copy when online (the browser's own HTTP cache still makes
  // this cheap in production, where chunks are immutable); the stored copy only when offline.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => caches.match(request).then((hit) => hit || Response.error())),
    );
  }
});
