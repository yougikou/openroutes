import { coordEach, booleanIntersects, buffer, bbox } from '@turf/turf';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  Polygon,
  MultiPolygon,
  Position,
} from 'geojson';

const MAX_MERCATOR_LATITUDE = 85.0511287798066;
const DEFAULT_TILE_URL_TEMPLATE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DEFAULT_MAX_TILES = 10_000;
const ABSOLUTE_CANDIDATE_LIMIT = 2_000_000;
const DEFAULT_TILE_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface TileCacheHeaders {
  cacheControl?: string | null;
  date?: string | null;
  age?: string | null;
  expires?: string | null;
  cachedAt?: string | null;
}

/** Calculate a bounded Cache Storage expiry from standard HTTP freshness headers. */
export function computeTileCacheExpiryMs(
  headers: TileCacheHeaders,
  nowMs = Date.now(),
  defaultAgeMs = DEFAULT_TILE_CACHE_AGE_MS,
): number {
  const cacheControl = headers.cacheControl ?? '';
  if (/\bno-store\b/i.test(cacheControl)) return 0;

  const hasCachedAt = headers.cachedAt != null && headers.cachedAt.trim() !== '';
  const cachedAt = hasCachedAt ? Number(headers.cachedAt) : Number.NaN;
  if (Number.isFinite(cachedAt)) return cachedAt + defaultAgeMs;

  const parsedDate = Date.parse(headers.date ?? '');
  const cacheBase = Number.isFinite(parsedDate) ? parsedDate : nowMs;
  const numericAge = Number(headers.age);
  const ageSeconds = Number.isFinite(numericAge) && numericAge >= 0 ? numericAge : 0;
  const maxAge = cacheControl.match(/(?:^|,)\s*(?:s-maxage|max-age)=(\d+)/i);
  const staleWhileRevalidate = cacheControl.match(/(?:^|,)\s*stale-while-revalidate=(\d+)/i);

  if (maxAge) {
    const swrSeconds = staleWhileRevalidate ? Number(staleWhileRevalidate[1]) : 0;
    const remainingSeconds = Math.max(0, Number(maxAge[1]) + swrSeconds - ageSeconds);
    const remainingMs = Math.min(defaultAgeMs, remainingSeconds * 1000);
    return cacheBase + remainingMs;
  }

  const expires = Date.parse(headers.expires ?? '');
  if (Number.isFinite(expires)) return expires;
  return cacheBase + defaultAgeMs;
}

/** Report local-cache age without treating old map tiles as unusable. */
export function isTileCacheStale(
  headers: TileCacheHeaders,
  nowMs = Date.now(),
  maxAgeMs = DEFAULT_TILE_CACHE_AGE_MS,
): boolean {
  if (/\bno-store\b/i.test(headers.cacheControl ?? '')) return false;
  const hasCachedAt = headers.cachedAt != null && headers.cachedAt.trim() !== '';
  const cachedAt = hasCachedAt ? Number(headers.cachedAt) : Number.NaN;
  return Number.isFinite(cachedAt) && computeTileCacheExpiryMs(headers, nowMs, maxAgeMs) <= nowMs;
}

export interface OfflineTile {
  /** Wrapped X coordinate used by the OSM URL. */
  x: number;
  /** Y coordinate in the Web Mercator tile matrix. */
  y: number;
  z: number;
  url: string;
}

export interface OfflineLevelProgress {
  zoom: number;
  total: number;
  cached: number;
  remaining: number;
  percent: number;
  complete: boolean;
}

/** Summarize every level in the tile plan, including levels with no tiles. */
export function summarizeOfflineLevels(tiles: OfflineTile[], cachedKeys: ReadonlySet<string>): OfflineLevelProgress[] {
  if (tiles.length === 0) return [];
  const zooms = tiles.map(tile => tile.z);
  const minZoom = Math.min(...zooms);
  const maxZoom = Math.max(...zooms);
  const totals = new Map<number, number>();
  const cached = new Map<number, number>();
  for (const tile of tiles) {
    totals.set(tile.z, (totals.get(tile.z) ?? 0) + 1);
    if (cachedKeys.has(tileCacheKey(tile.z, tile.x, tile.y))) {
      cached.set(tile.z, (cached.get(tile.z) ?? 0) + 1);
    }
  }
  return Array.from({ length: maxZoom - minZoom + 1 }, (_, offset) => {
    const zoom = minZoom + offset;
    const total = totals.get(zoom) ?? 0;
    const cachedCount = cached.get(zoom) ?? 0;
    const remaining = Math.max(0, total - cachedCount);
    return {
      zoom,
      total,
      cached: cachedCount,
      remaining,
      percent: total === 0 ? 100 : Math.floor(cachedCount * 100 / total),
      complete: remaining === 0,
    };
  });
}

/** Find the nearest uncached tile at one zoom level, wrapping across ±180°. */
export function findNearestMissingTile(
  tiles: OfflineTile[],
  cachedKeys: ReadonlySet<string>,
  targetZoom: number,
  refLat: number,
  refLng: number,
): OfflineTile | null {
  if (![targetZoom, refLat, refLng].every(Number.isFinite)) return null;
  let nearest: OfflineTile | null = null;
  let nearestDistance = Infinity;
  for (const tile of tiles) {
    if (tile.z !== targetZoom || cachedKeys.has(tileCacheKey(tile.z, tile.x, tile.y))) continue;
    const [[south, west], [north, east]] = tileBoundsLatLng(tile.x, tile.y, tile.z);
    const latitude = (south + north) / 2;
    const longitude = (west + east) / 2;
    const rawLongitudeDelta = Math.abs(longitude - refLng) % 360;
    const longitudeDelta = Math.min(rawLongitudeDelta, 360 - rawLongitudeDelta);
    const distance = (latitude - refLat) ** 2 + longitudeDelta ** 2;
    if (distance < nearestDistance) {
      nearest = tile;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/** Prefer the current incomplete zoom, then resume at the lowest incomplete level. */
export function pickNextIncompleteLevel(levels: OfflineLevelProgress[], currentZoom: number): OfflineLevelProgress | null {
  const current = levels.find(level => level.zoom === currentZoom && level.remaining > 0);
  if (current) return current;
  return levels.find(level => level.remaining > 0) ?? null;
}

/** Return Leaflet bounds for a standard Web Mercator XYZ tile. */
export function tileBoundsLatLng(x: number, y: number, z: number): [[number, number], [number, number]] {
  if (!Number.isInteger(z) || z < 0 || z > 22) {
    throw new RangeError('Zoom must be an integer from 0 to 22.');
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new RangeError('Tile coordinates must be finite numbers.');
  }
  const count = 2 ** z;
  const safeX = Math.max(0, Math.min(count - 1, Math.floor(x)));
  const safeY = Math.max(0, Math.min(count - 1, Math.floor(y)));
  const west = tileToLongitude(safeX, z);
  const east = tileToLongitude(safeX + 1, z);
  const north = tileToLatitude(safeY, z);
  const south = tileToLatitude(safeY + 1, z);
  return [[south, west], [north, east]];
}

export function tileCacheKey(z: number, x: number, y: number): string {
  return `${z}/${x}/${y}`;
}

/** Parse and validate a standard OpenStreetMap XYZ tile URL. */
export function parseOsmTileCoords(url: string): { z: number; x: number; y: number } | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' ||
        (parsed.hostname !== 'tile.openstreetmap.org' && !/^[abc]\.tile\.openstreetmap\.org$/.test(parsed.hostname))) {
      return null;
    }

    const match = parsed.pathname.match(/^\/(\d+)\/(\d+)\/(\d+)\.png$/);
    if (!match) return null;
    const z = Number(match[1]);
    const x = Number(match[2]);
    const y = Number(match[3]);
    if (!Number.isInteger(z) || z < 0 || z > 22) return null;
    const maxCoordinate = 2 ** z - 1;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x > maxCoordinate || y > maxCoordinate) {
      return null;
    }
    return { z, x, y };
  } catch {
    return null;
  }
}

export interface OfflineTileCoverageOptions {
  minZoom: number;
  maxZoom: number;
  /** Corridor width on each side of the route, in meters. Defaults to 500 m. */
  corridorRadiusMeters?: number;
  /** URL template must contain {z}, {x}, and {y}; {s} is optional. */
  tileUrlTemplate?: string;
  /** Hard upper bound that prevents unexpectedly large downloads. Defaults to 10,000. */
  maxTiles?: number;
}

/**
 * Select OSM tiles that intersect a buffered route corridor.
 *
 * Longitudes are split at the antimeridian before buffering, so a short route
 * crossing ±180° does not generate candidates across almost the whole world.
 * Tile X coordinates are wrapped when URLs are formed, while intersection
 * checks use their unwrapped geographic positions.
 */
export function getCorridorTileUrls(
  route: FeatureCollection,
  options: OfflineTileCoverageOptions,
): OfflineTile[] {
  const {
    minZoom,
    maxZoom,
    corridorRadiusMeters = 500,
    tileUrlTemplate = DEFAULT_TILE_URL_TEMPLATE,
    maxTiles = DEFAULT_MAX_TILES,
  } = options;

  validateOptions(options, corridorRadiusMeters, maxTiles, tileUrlTemplate);

  const lineFeatures = splitRouteAtAntimeridian(route);
  if (lineFeatures.length === 0) {
    throw new Error('The route GeoJSON does not contain a usable LineString.');
  }

  const corridors: Feature<Polygon | MultiPolygon>[] = [];
  for (const lineFeature of lineFeatures) {
    const corridor = buffer(lineFeature, corridorRadiusMeters, { units: 'meters', steps: 8 });
    if (!corridor) continue;
    // Turf wraps buffered vertices back into ±180. Keep each ring near its line.
    const [west, , east] = bbox(lineFeature);
    const center = (west + east) / 2;
    coordEach(corridor, position => {
      position[0] += 360 * Math.round((center - position[0]) / 360);
    });
    corridors.push(corridor);
  }
  if (corridors.length === 0) {
    throw new Error('Could not calculate a buffer around the route.');
  }

  const selected = new Map<string, OfflineTile>();
  for (let zoom = minZoom; zoom <= maxZoom; zoom += 1) {
    for (const corridor of corridors) {
      const [west, south, east, north] = bbox(corridor, { recompute: true });
      const tileRange = getTileRange(west, south, east, north, zoom);
      const candidateLimit = Math.min(
        ABSOLUTE_CANDIDATE_LIMIT,
        Math.max(10_000, maxTiles * 100),
      );
      if (tileRange.candidateCount > candidateLimit) {
        throw new RangeError(
          `Route corridor candidate grid exceeds ${candidateLimit.toLocaleString()} tiles at zoom ${zoom}.`,
        );
      }

      for (let x = tileRange.xMin; x <= tileRange.xMax; x += 1) {
        for (let y = tileRange.yMin; y <= tileRange.yMax; y += 1) {
          const tilePolygon = makeTilePolygon(x, y, zoom);
          if (!booleanIntersects(corridor, tilePolygon)) continue;

          const wrappedX = modulo(x, 2 ** zoom);
          const url = tileUrlTemplate
            .replace('{s}', 'a')
            .replace('{z}', String(zoom))
            .replace('{x}', String(wrappedX))
            .replace('{y}', String(y));
          const key = `${zoom}/${wrappedX}/${y}`;
          selected.set(key, { x: wrappedX, y, z: zoom, url });

          if (selected.size > maxTiles) {
            throw new RangeError(
              `Route corridor requires more than the ${maxTiles.toLocaleString()} tile limit.`,
            );
          }
        }
      }
    }
  }

  return [...selected.values()].sort((left, right) =>
    left.z - right.z || left.y - right.y || left.x - right.x,
  );
}

function validateOptions(
  options: OfflineTileCoverageOptions,
  corridorRadiusMeters: number,
  maxTiles: number,
  tileUrlTemplate: string,
): void {
  if (!Number.isInteger(options.minZoom) || !Number.isInteger(options.maxZoom) ||
      options.minZoom < 0 || options.maxZoom > 22 || options.minZoom > options.maxZoom) {
    throw new RangeError('Zoom levels must be integers from 0 to 22, with minZoom <= maxZoom.');
  }
  if (!Number.isFinite(corridorRadiusMeters) || corridorRadiusMeters <= 0) {
    throw new RangeError('corridorRadiusMeters must be a positive finite number.');
  }
  if (!Number.isSafeInteger(maxTiles) || maxTiles < 1) {
    throw new RangeError('maxTiles must be a positive safe integer.');
  }
  if (typeof tileUrlTemplate !== "string" || !tileUrlTemplate.includes('{z}') ||
      !tileUrlTemplate.includes('{x}') ||
      !tileUrlTemplate.includes('{y}')) {
    throw new Error('tileUrlTemplate must contain {z}, {x}, and {y}.');
  }
}

function splitRouteAtAntimeridian(route: FeatureCollection): Feature<LineString>[] {
  const output: Feature<LineString>[] = [];
  const appendGeometry = (geometry: Geometry | null, properties: Record<string, unknown> | null): void => {
    if (!geometry) return;
    if (geometry.type === 'LineString') {
      output.push(...splitLine(geometry.coordinates, properties));
      return;
    }
    if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
      for (const line of geometry.coordinates) output.push(...splitLine(line, properties));
      return;
    }
    if (geometry.type === 'GeometryCollection' && Array.isArray(geometry.geometries)) {
      for (const child of geometry.geometries) appendGeometry(child, properties);
    }
  };

  if (route?.type !== 'FeatureCollection' || !Array.isArray(route.features)) return output;
  for (const feature of route.features) {
    if (feature?.type !== 'Feature') continue;
    appendGeometry(feature.geometry, (feature.properties ?? {}) as Record<string, unknown>);
  }
  return output;
}

function splitLine(
  coordinates: Position[],
  properties: Record<string, unknown> | null,
): Feature<LineString>[] {
  if (!Array.isArray(coordinates)) return [];
  const points = coordinates
    .filter((position) => Array.isArray(position) && position.length >= 2 &&
      Number.isFinite(position[0]) && Number.isFinite(position[1]) &&
      Math.abs(position[0]) <= 180 && Math.abs(position[1]) <= 90)
    .map((position) => [position[0], clampLatitude(position[1])] as Position);
  if (points.length < 2) return [];

  const lines: Position[][] = [];
  let current: Position[] = [points[0]];

  for (let index = 1; index < points.length; index += 1) {
    const previous = current[current.length - 1];
    const point = points[index];
    const delta = point[0] - previous[0];

    if (delta > 180 || delta < -180) {
      const crossesEastward = delta < -180;
      const adjustedLongitude = point[0] + (crossesEastward ? 360 : -360);
      const boundaryLongitude = crossesEastward ? 180 : -180;
      const fraction = adjustedLongitude === previous[0] ? 0 : (boundaryLongitude - previous[0]) / (adjustedLongitude - previous[0]);
      const crossingLatitude = clampLatitude(previous[1] + (point[1] - previous[1]) * fraction);
      current.push([boundaryLongitude, crossingLatitude]);
      if (current.length >= 2) lines.push(current);
      current = [
        [crossesEastward ? -180 : 180, crossingLatitude],
        point,
      ];
    } else {
      current.push(point);
    }
  }
  if (current.length >= 2) lines.push(current);

  return lines.map((line) => ({
    type: 'Feature',
    properties: properties ?? {},
    geometry: { type: 'LineString', coordinates: line },
  }));
}

function getTileRange(west: number, south: number, east: number, north: number, zoom: number) {
  const count = 2 ** zoom;
  const xMin = longitudeToTile(west, zoom);
  const xMax = longitudeToTile(east, zoom);
  const yMin = latitudeToTile(north, zoom);
  const yMax = latitudeToTile(south, zoom);
  return {
    xMin: Math.min(xMin, xMax),
    xMax: Math.max(xMin, xMax),
    yMin: Math.max(0, Math.min(count - 1, Math.min(yMin, yMax))),
    yMax: Math.max(0, Math.min(count - 1, Math.max(yMin, yMax))),
    candidateCount: (Math.abs(xMax - xMin) + 1) *
      (Math.max(0, Math.min(count - 1, Math.max(yMin, yMax))) -
        Math.max(0, Math.min(count - 1, Math.min(yMin, yMax))) + 1),
  };
}

function makeTilePolygon(x: number, y: number, zoom: number): Feature<Polygon> {
  const west = tileToLongitude(x, zoom);
  const east = tileToLongitude(x + 1, zoom);
  const north = tileToLatitude(y, zoom);
  const south = tileToLatitude(y + 1, zoom);
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [west, north],
        [east, north],
        [east, south],
        [west, south],
        [west, north],
      ]],
    },
  };
}

function longitudeToTile(longitude: number, zoom: number): number {
  return Math.floor(((longitude + 180) / 360) * (2 ** zoom));
}

function latitudeToTile(latitude: number, zoom: number): number {
  const safeLatitude = clampLatitude(latitude) * Math.PI / 180;
  const count = 2 ** zoom;
  return Math.floor((1 - Math.asinh(Math.tan(safeLatitude)) / Math.PI) / 2 * count);
}

function tileToLongitude(x: number, zoom: number): number {
  return (x / (2 ** zoom)) * 360 - 180;
}

function tileToLatitude(y: number, zoom: number): number {
  const n = Math.PI - 2 * Math.PI * y / (2 ** zoom);
  return Math.atan(Math.sinh(n)) * 180 / Math.PI;
}

function clampLatitude(latitude: number): number {
  return Math.max(-MAX_MERCATOR_LATITUDE, Math.min(MAX_MERCATOR_LATITUDE, latitude));
}

function modulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}
