// Zero-precache Service Worker for Eloquent Edith.
// On initial page load this caches 0 bytes so website speed is unaffected.
// App-shell assets are cached ONLY after the user explicitly clicks and confirms
// "Install app" (via postMessage({ type: "CACHE_APP_SHELL" })).
// API requests (/api/* and /health) and user drafts are NEVER cached.

const CACHE_NAME = "eloquent-edith-shell-v1";
const SHELL_URLS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

self.addEventListener("install", () => {
  // Intentionally cache 0 bytes during initial install so first load stays instant.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "CACHE_APP_SHELL") return;
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        SHELL_URLS.map((url) => cache.add(new Request(url, { cache: "reload" }))),
      );
      if (event.source && typeof event.source.postMessage === "function") {
        event.source.postMessage({ type: "SHELL_CACHED" });
      }
    }),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Never intercept or cache API calls, health pings, or cross-origin requests.
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname === "/health"
  ) {
    return;
  }

  // Only serve from cache if the user previously opted in via CACHE_APP_SHELL.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        // Revalidate silently only when online and already opted in.
        fetch(request)
          .then((res) => {
            if (res && res.ok) {
              caches.open(CACHE_NAME).then((cache) => cache.put(request, res.clone())).catch(() => {});
            }
          })
          .catch(() => {});
        return cached;
      }
      return fetch(request);
    }),
  );
});
