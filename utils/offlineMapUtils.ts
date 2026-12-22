import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { RouteIssue } from '../components/apis/GitHubAPI';
import { convertBlobUrlToRawUrl } from './url';
import { getCorridorTileUrls } from './offlineTileCoverage';
import type { OfflineTile } from './offlineTileCoverage';
import { removeOfflineTileRefs, replaceOfflineTileRefs } from './offlineTileRegistry';
import type { FeatureCollection } from 'geojson';
import {
  deleteOfflineRouteGeoJson,
  getOfflineRouteGeoJson,
  inspectCachedTiles,
  saveOfflineRouteGeoJson,
} from './offlineTileStore';
import type { InspectCachedTilesOptions, OfflineTileInspectResult } from './offlineTileStore';

export { deleteOfflineRouteGeoJson, getOfflineRouteGeoJson, inspectCachedTiles, saveOfflineRouteGeoJson };
export type { InspectCachedTilesOptions, OfflineTileInspectResult };

const OFFLINE_MAPS_KEY = 'offline_maps_metadata';
const TILE_LIMIT = 10000;

export interface OfflineMap extends RouteIssue {
  savedAt: number;
  tileCount: number;
  minZoom?: number;
  maxZoom?: number;
  totalTiles?: number;
  size?: number;
}

export interface OfflineMapSaveOptions {
  customTitle?: string;
  geojsonData?: FeatureCollection;
  tiles?: OfflineTile[];
  minZoom?: number;
  maxZoom?: number;
  cachedUrls?: string[];
  totalSize?: number;
}

// Initialize Leaflet
let L: any;
if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') {
        try {
            // Ensure L is globally available for plugins that depend on window.L
            L = require('leaflet');
            // @ts-ignore
            window.L = L;
            // leaflet.offline is no longer required as we use Cache API directly
            console.log('Leaflet loaded successfully');
        } catch (e) {
            console.warn('Leaflet load failed', e);
        }
    }
}

// Helper to get normalized Mercator Y coordinate (0 at top, 1 at bottom)
const getNormalizedY = (lat: number) => {
    lat = Math.max(-85.0511287798066, Math.min(85.0511287798066, lat));
    return (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2;
}

const estimateFitZoom = (bounds: any): number => {
    const north = bounds.getNorth();
    const south = bounds.getSouth();
    const east = bounds.getEast();
    const west = bounds.getWest();

    if (![north, south, east, west].every(Number.isFinite)) return 15;
    const screenWidth = 360;
    const screenHeight = 600;

    const lngDiff = Math.abs(east - west);
    // x fraction = lngDiff / 360
    const xFraction = lngDiff / 360;

    const yNorth = getNormalizedY(north);
    const ySouth = getNormalizedY(south);
    const yFraction = Math.abs(ySouth - yNorth);

    // Avoid division by zero or infinites
    if (xFraction === 0 && yFraction === 0) return 15;

    const zoomX = xFraction === 0 ? 18 : Math.log2(screenWidth / (xFraction * 256));
    const zoomY = yFraction === 0 ? 18 : Math.log2(screenHeight / (yFraction * 256));

    const zoom = Math.min(zoomX, zoomY);
    // Clamp to [0, 18] and floor
    return Math.max(0, Math.min(Math.floor(zoom), 18));
}

export const computeOfflineTilesForRoute = (
    geojsonData: FeatureCollection,
    bounds: any,
    targetMaxZoom = 15,
    targetMinZoom?: number,
): { tiles: OfflineTile[]; minZoom: number; maxZoom: number } => {
    if (!Number.isInteger(targetMaxZoom) || targetMaxZoom < 0 || targetMaxZoom > 22) {
        throw new RangeError('targetMaxZoom must be an integer from 0 to 22.');
    }
    if (!bounds || typeof bounds.getNorth !== 'function' || typeof bounds.getSouth !== 'function' ||
        typeof bounds.getEast !== 'function' || typeof bounds.getWest !== 'function') {
        throw new Error('Valid route bounds are required to calculate offline map tiles.');
    }
    const hasValidTargetMinZoom = Number.isInteger(targetMinZoom) && targetMinZoom! >= 0 && targetMinZoom! <= 22;
    const minZoom = hasValidTargetMinZoom
        ? Math.min(targetMinZoom!, targetMaxZoom)
        : Math.min(estimateFitZoom(bounds), targetMaxZoom);
    let maxZoom = targetMaxZoom;
    while (true) {
        try {
            const tiles = getCorridorTileUrls(geojsonData, {
                minZoom,
                maxZoom,
                corridorRadiusMeters: 500,
                tileUrlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                maxTiles: TILE_LIMIT,
            });
            return { tiles, minZoom, maxZoom };
        } catch (error) {
            if (!(error instanceof RangeError) || maxZoom <= minZoom) throw error;
            maxZoom -= 1;
        }
    }
};

const isFeatureCollection = (value: unknown): value is FeatureCollection => {
    return typeof value === 'object' && value !== null &&
        (value as { type?: unknown }).type === 'FeatureCollection' &&
        Array.isArray((value as { features?: unknown }).features);
};

export const saveOfflineMap = async (
    route: RouteIssue,
    onProgress: (current: number, total: number) => void,
    options?: OfflineMapSaveOptions,
): Promise<void> => {
    if (Platform.OS !== 'web' || typeof caches === 'undefined') {
        throw new Error('Offline maps are only supported on Web with Cache Storage.');
    }

    try {
        console.log('Starting saveOfflineMap for route:', route.id);

        let geojsonData = options?.geojsonData;
        if (!geojsonData) {
            const geojsonUrl = convertBlobUrlToRawUrl(route.geojson.uri);
            const response = await fetch(geojsonUrl);
            if (!response.ok) throw new Error(`Failed to fetch GeoJSON: ${response.statusText}`);
            const data: unknown = await response.json();
            if (!isFeatureCollection(data)) throw new Error('The route data is not a valid GeoJSON FeatureCollection.');
            geojsonData = data;
        }

        let tiles = options?.tiles;
        let minZoom = options?.minZoom;
        let maxZoom = options?.maxZoom;
        if (!tiles) {
            if (!L) throw new Error('Leaflet is unavailable to calculate offline map coverage.');
            const bounds = L.geoJSON(geojsonData).getBounds();
            if (!bounds.isValid()) throw new Error('The route does not contain valid map coordinates.');
            const computed = computeOfflineTilesForRoute(geojsonData, bounds);
            tiles = computed.tiles;
            minZoom = computed.minZoom;
            maxZoom = computed.maxZoom;
        }

        onProgress(0, tiles.length);
        const inspected = options?.cachedUrls !== undefined && options?.totalSize !== undefined
            ? null
            : await inspectCachedTiles(tiles, { onProgress });
        const cachedTileUrls = options?.cachedUrls ?? inspected?.cachedUrls ?? [];
        const totalSize = options?.totalSize ?? inspected?.totalSize ?? 0;
        if (!inspected) onProgress(tiles.length, tiles.length);

        // Save track geometry before starting tile downloads; it remains useful when some tiles fail.
        await saveOfflineRouteGeoJson(route.number, geojsonData);

        // 6. Save Metadata to AsyncStorage
        const savedMaps = await getOfflineMaps();
        const filtered = savedMaps.filter((m: OfflineMap) => m.id !== route.id);
        const newMap: OfflineMap = {
            ...route,
            title: options?.customTitle?.trim() || route.title,
            savedAt: Date.now(),
            tileCount: cachedTileUrls.length,
            totalTiles: tiles.length,
            ...(minZoom !== undefined ? { minZoom } : {}),
            ...(maxZoom !== undefined ? { maxZoom } : {}),
            size: totalSize,
        };
        await replaceOfflineTileRefs(route.number, cachedTileUrls);
        await AsyncStorage.setItem(OFFLINE_MAPS_KEY, JSON.stringify([newMap, ...filtered]));
        console.log('Metadata saved');

    } catch (error) {
        console.error('Save offline map failed', error);
        throw error;
    }
};

export const getOfflineMaps = async (): Promise<OfflineMap[]> => {
    try {
        const json = await AsyncStorage.getItem(OFFLINE_MAPS_KEY);
        const data = json ? JSON.parse(json) : [];
        // Ensure unique IDs
        const seen = new Set();
        return data.filter((item: OfflineMap) => {
            const duplicate = seen.has(item.id);
            seen.add(item.id);
            return !duplicate;
        });
    } catch (e) {
        return [];
    }
};

export const deleteOfflineMap = async (id: number): Promise<void> => {
    try {
        const maps = await getOfflineMaps();
        const mapToDelete = maps.find(map => map.id === id);

        // Remove from List
        const newMaps = maps.filter(m => m.id !== id);
        await AsyncStorage.setItem(OFFLINE_MAPS_KEY, JSON.stringify(newMaps));

        if (mapToDelete) {
            const cleanups = await Promise.allSettled([
                deleteOfflineRouteGeoJson(mapToDelete.number),
                removeOfflineTileRefs(mapToDelete.number),
            ]);
            cleanups.forEach(result => {
                if (result.status === 'rejected') console.warn('Part of offline map cache cleanup failed:', result.reason);
            });
        }
    } catch (e) {
        console.error('Failed to delete map', e);
    }
};
