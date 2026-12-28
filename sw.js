// sw.js — Forzar actualización inmediata y evitar caché obsoleta en código
const SW_VERSION = "pelican-horarios-2026-12-28-live";
const STATIC_CACHE = `static-${SW_VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
      await self.clients.claim();
      const clients = await self.clients.matchAll({ type: "window" });
      for (const client of clients) {
        client.postMessage({ type: "SW_UPDATED", version: SW_VERSION });
      }
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  // Nunca servir desde caché HTML, JS, CSS ni manifest
  const isAppAsset =
    sameOrigin &&
    (req.mode === "navigate" ||
      url.pathname.endsWith(".html") ||
      url.pathname.endsWith(".js") ||
      url.pathname.endsWith(".css") ||
      url.pathname.endsWith(".webmanifest"));

  if (isAppAsset) {
    event.respondWith(
      fetch(new Request(req, { cache: "no-store" })).catch(() => caches.match(req))
    );
    return;
  }

  // Para imágenes/íconos: red primero, respaldo en caché solo si falla la red
  event.respondWith(
    (async () => {
      try {
        const fresh = await fetch(req);
        if (sameOrigin && fresh.ok) {
          const cache = await caches.open(STATIC_CACHE);
          cache.put(req, fresh.clone());
        }
        return fresh;
      } catch {
        const cached = await caches.match(req);
        if (cached) return cached;
        throw new Error("Sin conexión y sin recurso en caché.");
      }
    })()
  );
});
