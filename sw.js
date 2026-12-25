// Newest from the network; the last copy when that fails or takes too long.
const CACHE = "baantje-1";
const SHELL = ["./", "app.js", "style.css", "manifest.webmanifest", "icon-180.png", "icon-192.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.endsWith("/times.json")) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(e.request, {ignoreSearch: true});
    const fresh = fetch(e.request, {cache: "no-cache"}).then(r => {
      if (r.ok) cache.put(e.request, r.clone());
      return r;
    });
    if (!kept) return fresh;
    fresh.catch(() => {});
    const late = new Promise(done => setTimeout(done, 2500, kept));
    return Promise.race([fresh.then(r => r.ok ? r : kept), late]).catch(() => kept);
  })());
});
