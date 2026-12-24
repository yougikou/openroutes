import type { FeatureCollection } from 'geojson';
import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import { parseOsmTileCoords, tileCacheKey } from './offlineTileCoverage';
import type { OfflineTile } from './offlineTileCoverage';
import type { InspectCachedTilesOptions, OfflineTileInspectResult } from './offlineTileStore';

const ROUTE_DATA_DIRECTORY = 'offline-route-data';
const TILE_DIRECTORY = 'osm-tiles';
const STALE_TILE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const isValidRouteNumber = (routeNumber: number): boolean => Number.isSafeInteger(routeNumber) && routeNumber >= 1;

const routeDataDirectory = (): Directory => new Directory(Paths.document, ROUTE_DATA_DIRECTORY);

const routeDataFile = (routeNumber: number): File =>
  new File(Paths.document, ROUTE_DATA_DIRECTORY, `${routeNumber}.json`);

const tileFile = (z: number, x: number, y: number): File =>
  new File(Paths.document, TILE_DIRECTORY, String(z), String(x), `${y}.png`);

/** Download one explicitly requested OSM tile into the permanent native tile cache. */
export const cacheOfflineTileFromUrl = async (tile: OfflineTile, signal?: AbortSignal): Promise<string> => {
  if (!isValidTileCoordinates(tile.z, tile.x, tile.y)) {
    throw new Error('Invalid OpenStreetMap tile coordinates.');
  }
  const url = `https://tile.openstreetmap.org/${tile.z}/${tile.x}/${tile.y}.png`;
  const file = tileFile(tile.z, tile.x, tile.y);
  if (file.exists) return url;

  const response = await fetch(url, {
    headers: {
      'User-Agent': `OpenRoutes/${Constants.expoConfig?.version ?? '0.0.0'}`,
      Accept: 'image/png,image/*;q=0.8',
    },
    signal,
  });
  if (!response.ok) throw new Error(`Tile request failed with status ${response.status}.`);
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (contentType && (!contentType.startsWith('image/') || contentType.includes('svg'))) {
    throw new Error('The tile server returned an invalid image response.');
  }

  const directory = new Directory(Paths.document, TILE_DIRECTORY, String(tile.z), String(tile.x));
  directory.create({ intermediates: true, idempotent: true });
  file.create({ intermediates: true, overwrite: true });
  file.write(new Uint8Array(await response.arrayBuffer()));
  return url;
};

const isFeatureCollection = (value: unknown): value is FeatureCollection => {
  return typeof value === 'object' && value !== null &&
    (value as { type?: unknown }).type === 'FeatureCollection' &&
    Array.isArray((value as { features?: unknown }).features);
};

/** Persist route geometry in the app's document directory. */
export const saveOfflineRouteGeoJson = async (routeNumber: number, data: FeatureCollection): Promise<void> => {
  if (!isValidRouteNumber(routeNumber)) {
    throw new Error('A valid route number is required to save offline route data.');
  }
  routeDataDirectory().create({ intermediates: true, idempotent: true });
  const file = routeDataFile(routeNumber);
  file.create({ intermediates: true, overwrite: true });
  file.write(JSON.stringify(data));
};

/** Read route geometry from the app's document directory. */
export const getOfflineRouteGeoJson = async (routeNumber: number): Promise<FeatureCollection | null> => {
  if (!isValidRouteNumber(routeNumber)) return null;
  try {
    const file = routeDataFile(routeNumber);
    if (!file.exists) return null;
    const data: unknown = JSON.parse(await file.text());
    return isFeatureCollection(data) ? data : null;
  } catch {
    return null;
  }
};

/** Remove saved route geometry if it exists. */
export const deleteOfflineRouteGeoJson = async (routeNumber: number): Promise<void> => {
  if (!isValidRouteNumber(routeNumber)) return;
  const file = routeDataFile(routeNumber);
  if (file.exists) file.delete();
};

const isValidTileCoordinates = (z: number, x: number, y: number): boolean => {
  if (!Number.isInteger(z) || z < 0 || z > 22) return false;
  const maxCoordinate = 2 ** z - 1;
  return Number.isInteger(x) && Number.isInteger(y) &&
    x >= 0 && y >= 0 && x <= maxCoordinate && y <= maxCoordinate;
};

const fileModificationTimeMs = (value: number | null): number | null => {
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  // Expo File v19 reports milliseconds. Accept seconds defensively for older persisted metadata/runtime shims.
  return value < 100_000_000_000 ? value * 1000 : value;
};

/** Inspect locally stored tile files without downloading or removing old tiles. */
export const inspectCachedTiles = async (
  tiles: OfflineTile[],
  options: InspectCachedTilesOptions = {},
): Promise<OfflineTileInspectResult> => {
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
      const results = batch.map(tile => {
        if (!isValidTileCoordinates(tile.z, tile.x, tile.y)) return null;
        const file = tileFile(tile.z, tile.x, tile.y);
        if (!file.exists) return null;
        const modifiedAt = fileModificationTimeMs(file.modificationTime);
        return {
          tile,
          file,
          url: `https://tile.openstreetmap.org/${tile.z}/${tile.x}/${tile.y}.png`,
          size: options.includeSize === false ? 0 : file.size,
          isStale: modifiedAt !== null && Date.now() - modifiedAt > STALE_TILE_AGE_MS,
        };
      });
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

/** Delete the specified OSM tile identities from local storage. */
export const deleteCachedTilesByUrls = async (deletableIdentities: ReadonlySet<string>): Promise<number> => {
  let deleted = 0;
  for (const identity of deletableIdentities) {
    const coordinates = parseOsmTileCoords(identity);
    if (!coordinates) continue;
    const file = tileFile(coordinates.z, coordinates.x, coordinates.y);
    if (file.exists) {
      file.delete();
      deleted += 1;
    }
  }
  return deleted;
};

export const getOfflineTileFileUri = (z: number, x: number, y: number): string | null => {
  if (!isValidTileCoordinates(z, x, y)) return null;
  return tileFile(z, x, y).uri;
};
