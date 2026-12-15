/* Honda Órdenes — Service Worker
 * - App shell: precached on install (including hashed JS/CSS assets parsed
 *   from the HTML) so the installed PWA launches offline.
 * - PaddleOCR assets (models, ONNX Runtime WASM): cache first (downloaded
 *   once, then offline-ready).
 * - API requests: network only.
 */

const CACHE_VERSION = "honda-ordenes-v11";
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const ASSET_CACHE = `${CACHE_VERSION}-assets`;

const PRECACHE_URLS = [
  "/manifest.webmanifest",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

async function precacheShell() {
  const cache = await caches.open(SHELL_CACHE);
  const response = await fetch("/", { cache: "reload" });
  if (!response.ok) throw new Error("No se pudo obtener la app shell");

  const html = await response.clone().text();
  const assetUrls = new Set();

  const tagRegex = /<(?:script|link)\b[^>]*>/gi;
  let tagMatch;
  while ((tagMatch = tagRegex.exec(html))) {
    const tag = tagMatch[0];
    const attrRegex = /\b(?:src|href)=["']([^"']+)["']/gi;
    let attrMatch;
    while ((attrMatch = attrRegex.exec(tag))) {
      const url = attrMatch[1];
      if (url.startsWith("/") && !url.startsWith("//")) {
        assetUrls.add(url);
      }
    }
  }

  await cache.put("/", response);
  await Promise.all(
    [...PRECACHE_URLS, ...assetUrls].map((url) =>
      cache.add(url).catch((error) => {
        console.warn("[sw] No se pudo precachear", url, error);
      })
    )
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    precacheShell()
      .catch((error) => console.warn("[sw] Precarga parcial:", error))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                (key.startsWith("honda-ordenes-") &&
                  !key.startsWith(CACHE_VERSION)) ||
                key === "honda-vlm-cache"
            )
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // API traffic must always hit the network.
  if (url.pathname.startsWith("/api/")) return;
  if (url.pathname === "/sw.js") return;

  // OCR worker script: network-first (with ETag) so updates land quickly,
  // with cache fallback for offline/PWA use.
  if (url.pathname === "/paddle-worker.js") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response && response.ok) {
            const copy = response.clone();
            const cache = await caches.open(ASSET_CACHE);
            await cache.put(request, copy);
          }
          return response;
        } catch {
          const cached = await caches.match(request);
          return cached || Response.error();
        }
      })()
    );
    return;
  }

  // Navigations: network first, fall back to the cached app shell.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put("/", copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match("/");
          return cached || Response.error();
        })
    );
    return;
  }

  // PaddleOCR assets & icons: cache first, then network (cached for offline use).
  if (
    url.pathname.startsWith("/paddle/models/") ||
    url.pathname.startsWith("/paddle-ort/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
    return;
  }

  // Other same-origin static assets (hashed JS/CSS chunks): cache-first for
  // anything precached, with network refresh fallback when missing.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => Response.error());
    })
  );
});
