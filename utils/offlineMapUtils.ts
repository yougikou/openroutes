import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { RouteIssue } from '../components/apis/GitHubAPI';
import { convertBlobUrlToRawUrl } from './url';
import { getCorridorTileUrls } from './offlineTileCoverage';
import { removeOfflineTileRefs, replaceOfflineTileRefs } from './offlineTileRegistry';
import type { FeatureCollection } from 'geojson';

const OFFLINE_MAPS_KEY = 'offline_maps_metadata';
const TILE_LIMIT = 10000;
const CACHE_NAME = 'osm-tiles';
const ROUTE_DATA_CACHE_NAME = 'offline-route-data';

export interface OfflineMap extends RouteIssue {
  savedAt: number;
  tileCount: number;
  size?: number;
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

// Cache Storage keys used for offline route data.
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
    if (Platform.OS !== 'web' || typeof caches === 'undefined' || typeof window === 'undefined') {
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
    if (Platform.OS !== 'web' || typeof caches === 'undefined' || typeof window === 'undefined' ||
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

const deleteOfflineRouteGeoJson = async (routeNumber: number): Promise<void> => {
    if (typeof caches === 'undefined' || typeof window === 'undefined') return;
    const cache = await caches.open(ROUTE_DATA_CACHE_NAME);
    await cache.delete(routeDataCacheRequest(routeNumber));
};

const isValidTileResponse = (response: Response): boolean => {
    const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    return response.ok && !!contentType && contentType.startsWith('image/') && contentType !== 'image/svg+xml';
};

const getTileCacheExpiry = (response: Response): number => {
    const cacheControl = response.headers.get('cache-control') || '';
    if (/\bno-store\b/i.test(cacheControl) || /\bno-cache\b/i.test(cacheControl)) return 0;

    const responseDate = Date.parse(response.headers.get('date') || '');
    const cacheBase = Number.isFinite(responseDate) ? responseDate : Date.now();
    const age = Number(response.headers.get('age'));
    const ageSeconds = Number.isFinite(age) && age >= 0 ? age : 0;
    const maxAge = cacheControl.match(/(?:^|,)\s*(?:s-maxage|max-age)=(\d+)/i);
    if (maxAge) return cacheBase + Math.max(0, Number(maxAge[1]) - ageSeconds) * 1000;

    const expires = Date.parse(response.headers.get('expires') || '');
    if (Number.isFinite(expires)) return expires;
    return cacheBase + Math.max(0, 7 * 24 * 60 * 60 * 1000 - ageSeconds * 1000);
};

const findCachedTile = async (cache: Cache, url: string): Promise<{ response: Response; url: string } | null> => {
    const canonical = new URL(url);
    const hosts = ['tile.openstreetmap.org', 'a.tile.openstreetmap.org', 'b.tile.openstreetmap.org', 'c.tile.openstreetmap.org'];
    for (const hostname of hosts) {
        const candidate = new URL(canonical);
        candidate.hostname = hostname;
        const response = await cache.match(candidate.toString(), { ignoreSearch: true });
        if (response && isValidTileResponse(response) && getTileCacheExpiry(response) > Date.now()) {
            return { response, url: candidate.toString() };
        }
        if (response) await cache.delete(candidate.toString(), { ignoreSearch: true });
    }
    return null;
};

export const saveOfflineMap = async (
    route: RouteIssue,
    onProgress: (current: number, total: number) => void
): Promise<void> => {
    if (Platform.OS !== 'web' || !L || typeof caches === 'undefined') {
        throw new Error('Offline maps only supported on Web with Cache Storage and Leaflet loaded');
    }

    try {
        console.log('Starting saveOfflineMap for route:', route.id);

        // 1. Fetch GeoJSON to get bounds
        const geojsonUrl = convertBlobUrlToRawUrl(route.geojson.uri);
        console.log('Fetching GeoJSON:', geojsonUrl);
        const response = await fetch(geojsonUrl);
        if (!response.ok) throw new Error(`Failed to fetch GeoJSON: ${response.statusText}`);
        const geojsonData: unknown = await response.json();
        if (!isFeatureCollection(geojsonData)) throw new Error('The route data is not a valid GeoJSON FeatureCollection.');

        // 2. Calculate Bounds
        const geoLayer = L.geoJSON(geojsonData);
        const bounds = geoLayer.getBounds();
        if (!bounds.isValid()) throw new Error('The route does not contain valid map coordinates.');

        // 3. Prepare Tile Infos
        const urlTemplate = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

        // 4. Calculate Tiles to Save
        // Estimate appropriate zoom levels
        let fitZoom = estimateFitZoom(bounds);
        // Ensure we don't start too zoomed in if the route is tiny (e.g. 18),
        // allowing at least some context. But for huge routes, fitZoom is low.
        // Cap minZoom to 15 to ensure context around start/end.
        let minZoom = Math.min(fitZoom, 15);
        let maxZoom = 18; // Attempt max detail as requested

        let tiles;

        // A corridor keeps long routes from downloading every tile inside a large rectangle.
        // Lower the detail level when a route still exceeds the hard tile or candidate limit.
        while (true) {
            try {
                tiles = getCorridorTileUrls(geojsonData, {
                    minZoom,
                    maxZoom,
                    corridorRadiusMeters: 500,
                    tileUrlTemplate: urlTemplate,
                    maxTiles: TILE_LIMIT,
                });
                break;
            } catch (error) {
                if (!(error instanceof RangeError) || maxZoom <= minZoom) throw error;
                console.warn(`Route tile coverage exceeds limits at z${maxZoom}; retrying through z${maxZoom - 1}.`);
                maxZoom -= 1;
            }
        }

        console.log(`Calculated ${tiles.length} tiles for zoom ${minZoom}-${maxZoom}`);

        // Notify total immediately
        onProgress(0, tiles.length);

        let completed = 0;
        let totalSize = 0;
        const total = tiles.length;
        const cachedTileUrls: string[] = [];

        // Save track geometry before starting tile downloads; it remains useful when some tiles fail.
        await saveOfflineRouteGeoJson(route.number, geojsonData);

        // 5. Count only tiles already cached during normal interactive map use.
        // OpenStreetMap's standard tile service does not permit offline prefetching.
        const tileCache = await caches.open(CACHE_NAME);

        for (const tile of tiles) {
             const cached = await findCachedTile(tileCache, tile.url);
             if (cached) {
                 totalSize += (await cached.response.blob()).size;
                 cachedTileUrls.push(cached.url);
             }

             completed++;
             if (completed % 25 === 0 || completed === total) onProgress(completed, total);
        }

        // 6. Save Metadata to AsyncStorage
        const savedMaps = await getOfflineMaps();
        const filtered = savedMaps.filter((m: OfflineMap) => m.id !== route.id);
        const newMap: OfflineMap = {
            ...route,
            savedAt: Date.now(),
            tileCount: cachedTileUrls.length,
            size: totalSize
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

        if (mapToDelete && Platform.OS === 'web') {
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
