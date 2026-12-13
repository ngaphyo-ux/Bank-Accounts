const CACHE_NAME = "ledgerly-shell-github-pages-v1";
const BASE_PATH = new URL("./", self.registration.scope).pathname;
const APP_SHELL = [
  BASE_PATH,
  `${BASE_PATH}manifest.webmanifest`,
  `${BASE_PATH}icon-192.png`,
  `${BASE_PATH}icon-512.png`,
  `${BASE_PATH}apple-touch-icon.png`,
  /*__LEDGERLY_PRECACHE_ASSETS__*/
];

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
  if (url.origin !== self.location.origin || url.pathname.startsWith(`${BASE_PATH}api/`)) return;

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
        const appShell = await caches.match(BASE_PATH);
        if (appShell) return appShell;
      }
      return Response.error();
    })
  );
});
