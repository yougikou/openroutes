import {
  bearing,
  bbox,
  distance,
  length,
  lineString,
  nearestPointOnLine,
  point,
  pointToLineDistance,
  simplify,
} from '@turf/turf';
import type { FeatureCollection, Position } from 'geojson';

export interface WearWaypoint {
  name: string;
  lat: number;
  lng: number;
  eleM?: number;
}

export interface WearRoutePayload {
  version: 1;
  routeId: number;
  title: string;
  updatedAt: number;
  totalDistanceM: number;
  totalAscentM: number;
  bounds: { south: number; west: number; north: number; east: number };
  /** Simplified [lng, lat] or [lng, lat, eleM] coordinates keeping UTF-8 JSON <= maxBytes (default 48 KB). */
  simplifiedCoords: Array<[number, number] | [number, number, number]>;
  waypoints: WearWaypoint[];
}

export interface OffRouteStatus {
  distanceFromRouteM: number;
  isOffRoute: boolean;
  remainingDistanceM: number | null;
  nextWaypointIndex: number | null;
  distanceToNextWaypointM: number | null;
  bearingToNextWaypointDeg: number | null;
}

export const DEFAULT_MAX_WEAR_PAYLOAD_BYTES = 48 * 1024;
export const DEFAULT_OFF_ROUTE_THRESHOLD_M = 50;
export const DEFAULT_WATCH_TILE_MIN_ZOOM = 14;
export const DEFAULT_WATCH_TILE_MAX_ZOOM = 15;
export const DEFAULT_MAX_WATCH_TILES = 64;
export const DEFAULT_MAX_WATCH_TILE_BYTES = 4 * 1024 * 1024;

export interface WearTileCoordinate {
  z: number;
  x: number;
  y: number;
}

export interface WearMapTileEntry extends WearTileCoordinate {
  fileName: string;
  sizeBytes: number;
}

export interface WearTileManifest {
  version: 1;
  routeId: number;
  minZoom: number;
  maxZoom: number;
  tiles: WearMapTileEntry[];
  totalBytes: number;
}

export const wearTileFileName = (z: number, x: number, y: number): string => `${z}_${x}_${y}.png`;

/**
 * Select a bounded set of already-cached low-zoom map tiles for Bluetooth watch sync.
 * Prioritizes lower zoom levels so the watch receives overview coverage before finer tiles.
 */
export function selectWatchTileEntries(
  routeId: number,
  candidates: ReadonlyArray<WearTileCoordinate & { sizeBytes: number }>,
  options: {
    minZoom?: number;
    maxZoom?: number;
    maxTiles?: number;
    maxBytes?: number;
  } = {},
): WearTileManifest {
  if (!Number.isInteger(routeId) || routeId <= 0) {
    throw new RangeError('routeId must be a positive integer.');
  }
  const minZoom = options.minZoom ?? DEFAULT_WATCH_TILE_MIN_ZOOM;
  const maxZoom = options.maxZoom ?? DEFAULT_WATCH_TILE_MAX_ZOOM;
  const maxTiles = options.maxTiles ?? DEFAULT_MAX_WATCH_TILES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_WATCH_TILE_BYTES;

  if (!Number.isInteger(minZoom) || !Number.isInteger(maxZoom) || minZoom < 0 || maxZoom < minZoom || maxZoom > 22) {
    throw new RangeError('Invalid watch tile zoom range.');
  }
  if (!Number.isInteger(maxTiles) || maxTiles < 0 || !Number.isInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError('Watch tile budgets must be non-negative integers.');
  }

  const seen = new Set<string>();
  const filtered = candidates
    .filter((tile) => {
      if (!Number.isInteger(tile.z) || !Number.isInteger(tile.x) || !Number.isInteger(tile.y)) return false;
      if (tile.z < minZoom || tile.z > maxZoom) return false;
      if (!Number.isFinite(tile.sizeBytes) || tile.sizeBytes <= 0) return false;
      const maxCoord = 2 ** tile.z - 1;
      if (tile.x < 0 || tile.y < 0 || tile.x > maxCoord || tile.y > maxCoord) return false;
      const key = `${tile.z}/${tile.x}/${tile.y}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => left.z - right.z || left.x - right.x || left.y - right.y);

  const tiles: WearMapTileEntry[] = [];
  let totalBytes = 0;
  for (const tile of filtered) {
    if (tiles.length >= maxTiles) break;
    const sizeBytes = Math.round(tile.sizeBytes);
    if (totalBytes + sizeBytes > maxBytes) continue;
    tiles.push({
      z: tile.z,
      x: tile.x,
      y: tile.y,
      fileName: wearTileFileName(tile.z, tile.x, tile.y),
      sizeBytes,
    });
    totalBytes += sizeBytes;
  }

  return {
    version: 1,
    routeId,
    minZoom,
    maxZoom,
    tiles,
    totalBytes,
  };
}

type TrackPoint = [number, number] | [number, number, number];

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const normalizePosition = (value: unknown): TrackPoint | null => {
  if (!Array.isArray(value) || !isFiniteNumber(value[0]) || !isFiniteNumber(value[1])) return null;
  const [lng, lat, eleM] = value;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return isFiniteNumber(eleM) ? [lng, lat, eleM] : [lng, lat];
};

/** Split at malformed coordinates so a broken sample never creates a false edge. */
const getTrackSegments = (geojson: FeatureCollection): TrackPoint[][] => {
  const segments: TrackPoint[][] = [];
  if (!Array.isArray(geojson?.features)) return segments;

  for (const feature of geojson.features) {
    const geometry = feature?.geometry;
    if (!geometry || (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString')) continue;
    const sourceLines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    if (!Array.isArray(sourceLines)) continue;
    for (const sourceLine of sourceLines) {
      if (!Array.isArray(sourceLine)) continue;
      let current: TrackPoint[] = [];
      for (const rawPosition of sourceLine) {
        const position = normalizePosition(rawPosition);
        if (position) current.push(position);
        else {
          if (current.length >= 2) segments.push(current);
          current = [];
        }
      }
      if (current.length >= 2) segments.push(current);
    }
  }
  return segments;
};

const flattenSegments = (segments: TrackPoint[][]): TrackPoint[] => segments.flatMap(segment => segment);

const roundedPosition = (position: TrackPoint): TrackPoint => {
  const lng = Number(position[0].toFixed(5));
  const lat = Number(position[1].toFixed(5));
  return position.length === 3 ? [lng, lat, Math.round(position[2])] : [lng, lat];
};

const payloadByteLength = (payload: WearRoutePayload): number =>
  new TextEncoder().encode(JSON.stringify(payload)).byteLength;

const validPointFeature = (feature: FeatureCollection['features'][number]): TrackPoint | null => {
  if (feature?.geometry?.type !== 'Point') return null;
  return normalizePosition(feature.geometry.coordinates);
};

const collectWaypoints = (
  geojson: FeatureCollection,
  start: TrackPoint,
  finish: TrackPoint,
  maxWaypoints: number,
): WearWaypoint[] => {
  if (maxWaypoints === 0) return [];
  const found: WearWaypoint[] = [];
  if (Array.isArray(geojson?.features)) {
    for (const feature of geojson.features) {
      const coordinates = validPointFeature(feature);
      if (!coordinates) continue;
      const properties = feature.properties as Record<string, unknown> | null | undefined;
      const rawName = properties && typeof properties.name === 'string' ? properties.name.trim() : '';
      found.push({
        name: rawName || `Waypoint ${found.length + 1}`,
        lat: coordinates[1],
        lng: coordinates[0],
        ...(coordinates.length === 3 ? { eleM: coordinates[2] } : {}),
      });
    }
  }

  const hasPosition = (position: TrackPoint) => found.some(item => item.lat === position[1] && item.lng === position[0]);
  const result: WearWaypoint[] = [];
  if (!hasPosition(start)) {
    result.push({ name: 'Start', lat: start[1], lng: start[0], ...(start.length === 3 ? { eleM: start[2] } : {}) });
  }
  if (!hasPosition(finish)) {
    result.push({ name: 'Finish', lat: finish[1], lng: finish[0], ...(finish.length === 3 ? { eleM: finish[2] } : {}) });
  }
  result.push(...found);
  return result.slice(0, maxWaypoints);
};

export function buildWearRoutePayload(
  routeId: number,
  title: string,
  geojson: FeatureCollection,
  options: { maxBytes?: number; maxWaypoints?: number; nowMs?: number } = {},
): WearRoutePayload {
  if (!Number.isInteger(routeId) || routeId <= 0) throw new RangeError('routeId must be a positive integer.');
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_WEAR_PAYLOAD_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) throw new RangeError('maxBytes must be a positive integer.');
  const maxWaypoints = options.maxWaypoints ?? 30;
  if (!Number.isInteger(maxWaypoints) || maxWaypoints < 0) throw new RangeError('maxWaypoints must be a non-negative integer.');

  const segments = getTrackSegments(geojson);
  const allCoordinates = flattenSegments(segments);
  if (allCoordinates.length < 2) throw new Error('Cannot build wearable payload: GeoJSON contains no usable track geometry.');

  const trackLines = segments.map(segment => lineString(segment as Position[]));
  const totalDistanceM = trackLines.reduce((sum, line) => sum + length(line, { units: 'meters' }), 0);
  // Ascent uses the straightforward sum of positive adjacent elevation deltas; missing elevations break the comparison.
  let totalAscentM = 0;
  for (const segment of segments) {
    let previousElevation: number | null = null;
    for (const coordinate of segment) {
      const elevation = coordinate.length === 3 ? coordinate[2] : null;
      if (elevation === null) {
        previousElevation = null;
        continue;
      }
      if (previousElevation !== null && elevation > previousElevation) totalAscentM += elevation - previousElevation;
      previousElevation = elevation;
    }
  }

  const [west, south, east, north] = bbox({
    type: 'FeatureCollection',
    features: trackLines,
  });
  const start = allCoordinates[0];
  const finish = allCoordinates[allCoordinates.length - 1];
  const waypoints = collectWaypoints(geojson, start, finish, maxWaypoints);
  const base = {
    version: 1 as const,
    routeId,
    title,
    updatedAt: options.nowMs ?? Date.now(),
    totalDistanceM,
    totalAscentM,
    bounds: { south, west, north, east },
    waypoints,
  };

  let tolerance = 0;
  let simplifiedCoords: TrackPoint[] = [];
  let payload: WearRoutePayload;
  while (true) {
    simplifiedCoords = segments.flatMap(segment => {
      const simplified = simplify(lineString(segment as Position[]), { tolerance, highQuality: false });
      return simplified.geometry.coordinates.map(coordinate => roundedPosition(coordinate as TrackPoint));
    });
    // Endpoints keep their original longitude/latitude even as intermediate samples are rounded to 5 decimals.
    if (simplifiedCoords.length === 0) simplifiedCoords = [start, finish];
    else {
      simplifiedCoords[0] = start;
      simplifiedCoords[simplifiedCoords.length - 1] = finish;
    }

    payload = { ...base, simplifiedCoords };
    if (payloadByteLength(payload) <= maxBytes) return payload;
    if (tolerance === 0) tolerance = 0.000005;
    else tolerance *= 2;
    if (tolerance > 360) {
      simplifiedCoords = [start, finish];
      payload = { ...base, simplifiedCoords };
      if (payloadByteLength(payload) <= maxBytes) return payload;
      throw new RangeError(`Wear route payload cannot fit within maxBytes (${maxBytes}).`);
    }
  }
}

export function computeOffRouteStatus(
  lat: number,
  lng: number,
  payload: WearRoutePayload,
  thresholdM = DEFAULT_OFF_ROUTE_THRESHOLD_M,
): OffRouteStatus {
  if (!isFiniteNumber(lat) || lat < -90 || lat > 90 || !isFiniteNumber(lng) || lng < -180 || lng > 180) {
    throw new RangeError('Current position must contain valid latitude and longitude values.');
  }
  if (!isFiniteNumber(thresholdM) || thresholdM < 0) throw new RangeError('thresholdM must be a finite non-negative number.');
  const coordinates = (Array.isArray(payload?.simplifiedCoords) ? payload.simplifiedCoords : [])
    .map(normalizePosition).filter((coordinate): coordinate is TrackPoint => coordinate !== null);
  if (coordinates.length < 2) throw new Error('Cannot calculate off-route status without at least two route coordinates.');

  const routeLine = lineString(coordinates as Position[]);
  const currentPoint = point([lng, lat]);
  const distanceFromRouteM = pointToLineDistance(currentPoint, routeLine, { units: 'meters' });
  const snapped = nearestPointOnLine(routeLine, currentPoint, { units: 'meters' });
  const routeLengthM = length(routeLine, { units: 'meters' });
  const currentProgressM = snapped.properties.location;
  const remainingDistanceM = Math.max(0, routeLengthM - currentProgressM);

  let nextWaypointIndex: number | null = null;
  let distanceToNextWaypointM: number | null = null;
  let bearingToNextWaypointDeg: number | null = null;
  let nearestForwardProgressM = Number.POSITIVE_INFINITY;
  for (let index = 0; index < (payload.waypoints?.length ?? 0); index += 1) {
    const waypoint = payload.waypoints[index];
    if (!isFiniteNumber(waypoint.lat) || !isFiniteNumber(waypoint.lng)) continue;
    const waypointPoint = point([waypoint.lng, waypoint.lat]);
    const projected = nearestPointOnLine(routeLine, waypointPoint, { units: 'meters' });
    const progressM = projected.properties.location;
    if (progressM + 0.01 < currentProgressM || progressM >= nearestForwardProgressM) continue;
    nearestForwardProgressM = progressM;
    nextWaypointIndex = index;
    distanceToNextWaypointM = distance(currentPoint, waypointPoint, { units: 'meters' });
    const rawBearing = bearing(currentPoint, waypointPoint);
    bearingToNextWaypointDeg = (rawBearing + 360) % 360;
  }

  return {
    distanceFromRouteM,
    isOffRoute: distanceFromRouteM > thresholdM,
    remainingDistanceM,
    nextWaypointIndex,
    distanceToNextWaypointM,
    bearingToNextWaypointDeg,
  };
}
