const CACHE_NAME = "ledgerly-shell-v10";
// Relative URLs resolve against this worker's own location, so the app works at the site root
// and also under a project path such as /Bank-Accounts/ on GitHub Pages.
const APP_SHELL = Array.from(new Set(["./", "manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png", /*__LEDGERLY_PRECACHE_ASSETS__*/]));
const API_PREFIX = new URL("api/", self.registration.scope).pathname;

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith("ledgerly-shell-") && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith(API_PREFIX)) return;

  event.respondWith(
    fetch(event.request).then(response => {
      if (!response.ok || response.type === "opaque") return response;
      return caches.open(CACHE_NAME)
        .then(cache => cache.put(event.request, response.clone()).catch(() => undefined))
        .then(() => response);
    }).catch(async () => {
      const cached = await caches.match(event.request);
      if (cached) return cached;
      if (event.request.mode === "navigate") {
        const appShell = await caches.match("./");
        if (appShell) return appShell;
      }
      return Response.error();
    })
  );
});
