const CACHE_NAME = 'osm-tiles';
const DEFAULT_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const OSM_TILE_HOSTS = [
  'tile.openstreetmap.org',
  'a.tile.openstreetmap.org',
  'b.tile.openstreetmap.org',
  'c.tile.openstreetmap.org',
];

const isTileHost = hostname => OSM_TILE_HOSTS.includes(hostname);

const hasImageResponse = response => {
  if (!response || response.status !== 200 || !['cors', 'basic', 'default'].includes(response.type)) {
    return false;
  }
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  return !!contentType && contentType.startsWith('image/') && contentType !== 'image/svg+xml';
};

const getCacheExpiry = response => {
  const cacheControl = response.headers.get('cache-control') || '';
  if (/\bno-store\b/i.test(cacheControl)) return 0;
  if (/\bno-cache\b/i.test(cacheControl)) return 0;

  const maxAge = cacheControl.match(/(?:^|,)\s*(?:s-maxage|max-age)=(\d+)/i);
  const responseDate = Date.parse(response.headers.get('date') || '');
  const cacheBase = Number.isFinite(responseDate) ? responseDate : Date.now();
  const age = Number(response.headers.get('age'));
  const ageSeconds = Number.isFinite(age) && age >= 0 ? age : 0;
  if (maxAge) {
    return cacheBase + Math.max(0, Number(maxAge[1]) - ageSeconds) * 1000;
  }

  const expires = Date.parse(response.headers.get('expires') || '');
  if (Number.isFinite(expires)) return expires;
  return cacheBase + Math.max(0, DEFAULT_CACHE_AGE_MS - ageSeconds * 1000);
};

const cachedTile = async (cache, canonicalUrl) => {
  const canonical = new URL(canonicalUrl);
  for (const hostname of OSM_TILE_HOSTS) {
    const candidate = new URL(canonical);
    candidate.hostname = hostname;
    const key = candidate.toString();
    const response = await cache.match(key, { ignoreSearch: true });
    if (!response) continue;
    if (hasImageResponse(response) && getCacheExpiry(response) > Date.now()) return response;
    await cache.delete(key, { ignoreSearch: true });
  }
  return null;
};

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;

  const requestedUrl = new URL(event.request.url);
  if (!isTileHost(requestedUrl.hostname)) return;

  // The standard OSM tile endpoint is the supported hostname. Rewrite old app
  // bundles that still ask for a/b/c subdomains and reuse their existing cache.
  const canonicalUrl = new URL(requestedUrl);
  canonicalUrl.hostname = 'tile.openstreetmap.org';
  const canonicalRequest = new Request(canonicalUrl.toString(), event.request);

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const existing = await cachedTile(cache, canonicalUrl.toString());
    if (existing) return existing;

    try {
      const networkResponse = await fetch(canonicalRequest);
      if (!hasImageResponse(networkResponse)) return networkResponse;

      const expiresAt = getCacheExpiry(networkResponse);
      if (expiresAt > Date.now()) {
        const cacheUpdate = cache.put(canonicalRequest, networkResponse.clone())
          .then(() => self.clients.matchAll({ type: 'window' }).then(clients => {
            for (const client of clients) {
              client.postMessage({ type: 'OPENROUTES_TILE_CACHED', url: canonicalUrl.toString() });
            }
          }).catch(() => {}))
          .catch(error => console.warn('Failed to cache OSM tile:', error));
        event.waitUntil(cacheUpdate);
      }
      return networkResponse;
    } catch {
      // A transparent placeholder keeps Leaflet's tile error UI quiet. It is
      // deliberately not written to Cache Storage or counted as a saved tile.
      return new Response(
        '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"></svg>',
        { headers: { 'Content-Type': 'image/svg+xml' } },
      );
    }
  })());
});
