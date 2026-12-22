import type { FeatureCollection } from 'geojson';
import type { OfflineTile } from './offlineTileCoverage';

export interface OfflineTileInspectResult {
  cachedKeys: Set<string>;
  cachedUrls: string[];
  totalSize: number;
  staleTileCount: number;
}

export interface InspectCachedTilesOptions {
  includeSize?: boolean;
  onProgress?: (current: number, total: number) => void;
}

/** Safe fallback for runtimes without a platform-specific offline tile store. */
export const saveOfflineRouteGeoJson = async (_routeNumber: number, _data: FeatureCollection): Promise<void> => {};
export const getOfflineRouteGeoJson = async (_routeNumber: number): Promise<FeatureCollection | null> => null;
export const deleteOfflineRouteGeoJson = async (_routeNumber: number): Promise<void> => {};
export const inspectCachedTiles = async (
  _tiles: OfflineTile[],
  _options: InspectCachedTilesOptions = {},
): Promise<OfflineTileInspectResult> => ({
  cachedKeys: new Set(),
  cachedUrls: [],
  totalSize: 0,
  staleTileCount: 0,
});
export const deleteCachedTilesByUrls = async (_deletableIdentities: ReadonlySet<string>): Promise<number> => 0;
export const getOfflineTileFileUri = (_z: number, _x: number, _y: number): string | null => null;
