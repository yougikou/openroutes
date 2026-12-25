import { NativeModules, Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import type { FeatureCollection, Geometry, Position } from 'geojson';
import {
  DEFAULT_WATCH_TILE_MAX_ZOOM,
  DEFAULT_WATCH_TILE_MIN_ZOOM,
  buildWearRoutePayload,
  selectWatchTileEntries,
} from '../shared/wearProtocol';
import { computeOfflineTilesForRoute } from './offlineMapUtils';
import type { SendRouteToWatchInput, WearSyncCapabilities, WearSyncResult } from './wearSync';

interface NativeWearBridge {
  isAvailable?: () => Promise<boolean>;
  sendRoutePackage?: (payloadJson: string, manifestJson: string, tileFilePaths: string[]) => Promise<{
    status?: string;
    message?: string;
  }>;
}

const TILE_DIRECTORY = 'osm-tiles';

const getNativeWearBridge = (): NativeWearBridge | null => {
  const candidate = (NativeModules as Record<string, unknown>).OpenRoutesWear;
  if (!candidate || typeof candidate !== 'object') return null;
  return candidate as NativeWearBridge;
};

const getRouteBoundsAdapter = (data: FeatureCollection) => {
  const points: Position[] = [];
  const visit = (geometry: Geometry) => {
    if (geometry.type === 'Point') points.push(geometry.coordinates);
    else if (geometry.type === 'MultiPoint' || geometry.type === 'LineString') points.push(...geometry.coordinates);
    else if (geometry.type === 'MultiLineString' || geometry.type === 'Polygon') points.push(...geometry.coordinates.flat());
    else if (geometry.type === 'MultiPolygon') points.push(...geometry.coordinates.flat(2));
    else if (geometry.type === 'GeometryCollection') geometry.geometries.forEach(visit);
  };
  for (const feature of data.features ?? []) {
    if (feature?.geometry) visit(feature.geometry);
  }
  const valid = points.filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]));
  if (valid.length === 0) return null;
  const west = Math.min(...valid.map((pt) => pt[0]));
  const east = Math.max(...valid.map((pt) => pt[0]));
  const south = Math.min(...valid.map((pt) => pt[1]));
  const north = Math.max(...valid.map((pt) => pt[1]));
  return {
    getWest: () => west,
    getEast: () => east,
    getSouth: () => south,
    getNorth: () => north,
  };
};

const collectCachedWatchTiles = (routeId: number, geojson: FeatureCollection) => {
  const boundsAdapter = getRouteBoundsAdapter(geojson);
  if (!boundsAdapter) {
    return {
      manifest: selectWatchTileEntries(routeId, []),
      tileFilePaths: [] as string[],
    };
  }

  let plannedTiles: Array<{ z: number; x: number; y: number }> = [];
  try {
    const plan = computeOfflineTilesForRoute(
      geojson,
      boundsAdapter,
      DEFAULT_WATCH_TILE_MAX_ZOOM,
      DEFAULT_WATCH_TILE_MIN_ZOOM,
    );
    plannedTiles = plan.tiles;
  } catch {
    plannedTiles = [];
  }

  const available: Array<{ z: number; x: number; y: number; sizeBytes: number }> = [];
  const fileUriByKey = new Map<string, string>();
  for (const tile of plannedTiles) {
    const file = new File(Paths.document, TILE_DIRECTORY, String(tile.z), String(tile.x), `${tile.y}.png`);
    if (!file.exists) continue;
    const size = file.size ?? 0;
    if (size <= 0) continue;
    available.push({ z: tile.z, x: tile.x, y: tile.y, sizeBytes: size });
    fileUriByKey.set(`${tile.z}/${tile.x}/${tile.y}`, file.uri);
  }

  const manifest = selectWatchTileEntries(routeId, available);
  const tileFilePaths = manifest.tiles
    .map((entry) => fileUriByKey.get(`${entry.z}/${entry.x}/${entry.y}`))
    .filter((uri): uri is string => Boolean(uri));

  return { manifest, tileFilePaths };
};

export const getWearSyncCapabilities = async (): Promise<WearSyncCapabilities> => {
  const bridge = getNativeWearBridge();
  const linked = Boolean(bridge?.sendRoutePackage);
  let supported = linked;
  if (linked && typeof bridge?.isAvailable === 'function') {
    try {
      supported = await bridge.isAvailable();
    } catch {
      supported = false;
    }
  }
  return {
    supported,
    nativeModuleLinked: linked,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
  };
};

export const sendRouteToWatch = async (input: SendRouteToWatchInput): Promise<WearSyncResult> => {
  const payload = buildWearRoutePayload(input.routeId, input.title, input.geojson);
  const { manifest, tileFilePaths } = collectCachedWatchTiles(input.routeId, input.geojson);
  const bridge = getNativeWearBridge();

  if (!bridge?.sendRoutePackage) {
    return {
      status: 'unavailable',
      routeId: input.routeId,
      tileCount: manifest.tiles.length,
      totalTileBytes: manifest.totalBytes,
      message: 'Watch companion bridge is not linked in this build.',
    };
  }

  try {
    const response = await bridge.sendRoutePackage(
      JSON.stringify(payload),
      JSON.stringify(manifest),
      tileFilePaths,
    );
    const status = response?.status === 'not_paired'
      ? 'not_paired'
      : response?.status === 'error'
        ? 'error'
        : 'sent';
    return {
      status,
      routeId: input.routeId,
      tileCount: manifest.tiles.length,
      totalTileBytes: manifest.totalBytes,
      message: response?.message,
    };
  } catch (error) {
    return {
      status: 'error',
      routeId: input.routeId,
      tileCount: manifest.tiles.length,
      totalTileBytes: manifest.totalBytes,
      message: error instanceof Error ? error.message : 'Failed to sync route to watch.',
    };
  }
};
