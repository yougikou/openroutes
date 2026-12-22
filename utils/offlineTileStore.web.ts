import type { FeatureCollection } from 'geojson';
import { isTileCacheStale, tileCacheKey } from './offlineTileCoverage';
import type { OfflineTile } from './offlineTileCoverage';
import type { InspectCachedTilesOptions, OfflineTileInspectResult } from './offlineTileStore';

const CACHE_NAME = 'osm-tiles';
const ROUTE_DATA_CACHE_NAME = 'offline-route-data';

const routeDataCacheRequest = (routeNumber: number): Request => {
  const url = new URL(`/__openroutes/offline-route-data/${routeNumber}.json`, window.location.origin);
  return new Request(url.toString());
};

const isFeatureCollection = (value: unknown): value is FeatureCollection => {
  return typeof value === 'object' && value !== null &&
    (value as { type?: unknown }).type === 'FeatureCollection' &&
    Array.isArray((value as { features?: unknown }).features);
};

/** Persist route geometry separately so saved maps still show the track offline. */
export const saveOfflineRouteGeoJson = async (routeNumber: number, data: FeatureCollection): Promise<void> => {
  if (!Number.isSafeInteger(routeNumber) || routeNumber < 1) {
    throw new Error('A valid route number is required to save offline route data.');
  }
  if (typeof caches === 'undefined' || typeof window === 'undefined') {
    throw new Error('Offline route data is only supported in a web browser.');
  }
  const cache = await caches.open(ROUTE_DATA_CACHE_NAME);
  await cache.put(
    routeDataCacheRequest(routeNumber),
    new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/geo+json' } }),
  );
};

/** Read previously saved route geometry without contacting the network. */
export const getOfflineRouteGeoJson = async (routeNumber: number): Promise<FeatureCollection | null> => {
  if (typeof caches === 'undefined' || typeof window === 'undefined' ||
      !Number.isSafeInteger(routeNumber) || routeNumber < 1) return null;
  try {
    const cache = await caches.open(ROUTE_DATA_CACHE_NAME);
    const response = await cache.match(routeDataCacheRequest(routeNumber));
    if (!response) return null;
    const data: unknown = await response.json();
    return isFeatureCollection(data) ? data : null;
  } catch (error) {
    console.warn('Could not read saved offline route data:', error);
    return null;
  }
};

export const deleteOfflineRouteGeoJson = async (routeNumber: number): Promise<void> => {
  if (typeof caches === 'undefined' || typeof window === 'undefined') return;
  const cache = await caches.open(ROUTE_DATA_CACHE_NAME);
  await cache.delete(routeDataCacheRequest(routeNumber));
};

const isValidTileResponse = (response: Response): boolean => {
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  return response.ok && !!contentType && contentType.startsWith('image/') && contentType !== 'image/svg+xml';
};

const hasNoStoreDirective = (response: Response): boolean => {
  return /\bno-store\b/i.test(response.headers.get('cache-control') || '');
};

const findCachedTile = async (
  cache: Cache,
  url: string,
): Promise<{ response: Response; url: string; isStale: boolean } | null> => {
  const canonical = new URL(url);
  const hosts = [
    'tile.openstreetmap.org',
    'a.tile.openstreetmap.org',
    'b.tile.openstreetmap.org',
    'c.tile.openstreetmap.org',
  ];
  for (const hostname of hosts) {
    const candidate = new URL(canonical);
    candidate.hostname = hostname;
    const response = await cache.match(candidate.toString(), { ignoreSearch: true });
    if (response && isValidTileResponse(response) && !hasNoStoreDirective(response)) {
      return {
        response,
        url: candidate.toString(),
        isStale: isTileCacheStale({
          cacheControl: response.headers.get('cache-control'),
          cachedAt: response.headers.get('x-openroutes-cached-at'),
        }),
      };
    }
  }
  return null;
};

/** Inspect only Cache Storage; this function never requests tiles from the network. */
export const inspectCachedTiles = async (
  tiles: OfflineTile[],
  options: InspectCachedTilesOptions = {},
): Promise<OfflineTileInspectResult> => {
  if (typeof caches === 'undefined') {
    return { cachedKeys: new Set(), cachedUrls: [], totalSize: 0, staleTileCount: 0 };
  }
  const cache = await caches.open(CACHE_NAME);
  const cachedKeys = new Set<string>();
  const cachedUrls: string[] = [];
  let totalSize = 0;
  let staleTileCount = 0;
  const batchSize = 32;
  const batchCount = Math.ceil(tiles.length / batchSize);
  let nextBatch = 0;
  let inspectedCount = 0;
  const inspectWorker = async () => {
    while (nextBatch < batchCount) {
      const offset = nextBatch * batchSize;
      nextBatch += 1;
      const batch = tiles.slice(offset, offset + batchSize);
      const results = await Promise.all(batch.map(async tile => {
        const cached = await findCachedTile(cache, tile.url);
        if (!cached) return null;
        const size = options.includeSize === false ? 0 : (await cached.response.blob()).size;
        return { tile, url: cached.url, size, isStale: cached.isStale };
      }));
      for (const result of results) {
        if (!result) continue;
        cachedKeys.add(tileCacheKey(result.tile.z, result.tile.x, result.tile.y));
        cachedUrls.push(result.url);
        totalSize += result.size;
        if (result.isStale) staleTileCount += 1;
      }
      inspectedCount += batch.length;
      options.onProgress?.(inspectedCount, tiles.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, batchCount) }, () => inspectWorker()));
  return { cachedKeys, cachedUrls, totalSize, staleTileCount };
};

const cacheIdentity = (value: string): string | null => {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' ||
        (url.hostname !== 'tile.openstreetmap.org' && !/^[abc]\.tile\.openstreetmap\.org$/.test(url.hostname))) {
      return null;
    }
    url.hostname = 'tile.openstreetmap.org';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
};

/** Delete only cache entries whose canonical identities are explicitly supplied. */
export const deleteCachedTilesByUrls = async (deletableIdentities: ReadonlySet<string>): Promise<number> => {
  if (deletableIdentities.size === 0 || typeof caches === 'undefined') return 0;
  try {
    const cache = await caches.open(CACHE_NAME);
    let deleted = 0;
    for (const request of await cache.keys()) {
      const identity = cacheIdentity(request.url);
      if (identity && deletableIdentities.has(identity) && await cache.delete(request)) deleted += 1;
    }
    return deleted;
  } catch (error) {
    console.warn('Could not remove unused offline map tiles:', error);
    return 0;
  }
};

export const getOfflineTileFileUri = (_z: number, _x: number, _y: number): string | null => null;
