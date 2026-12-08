const CACHE_IMAGENES = 'limza-imagenes-v1';
const MAX_CACHE_IMAGENES = 450;

async function limitarCacheImagenes(cache) {
  const keys = await cache.keys();
  const excedentes = keys.slice(0, Math.max(0, keys.length - MAX_CACHE_IMAGENES));
  await Promise.all(excedentes.map(key => cache.delete(key)));
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('limza-imagenes-') && key !== CACHE_IMAGENES)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const esImagenCatalogo =
    url.origin === self.location.origin &&
    /\/img\/[^/]+\.(webp|png|jpe?g)$/i.test(url.pathname);

  if (!esImagenCatalogo) return;

  const cachePromise = caches.open(CACHE_IMAGENES);
  const networkPromise = cachePromise.then(async cache => {
    const respuesta = await fetch(event.request);
    if (respuesta.ok) {
      await cache.put(event.request, respuesta.clone());
      await limitarCacheImagenes(cache);
    }
    return respuesta;
  });

  event.waitUntil(networkPromise.then(() => undefined, () => undefined));
  event.respondWith(
    cachePromise.then(async (cache) => {
      const enCache = await cache.match(event.request);
      if (enCache) return enCache;
      return networkPromise;
    })
  );
});
