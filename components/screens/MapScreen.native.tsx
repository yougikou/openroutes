import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ActivityIndicator, Button, Dialog, FAB, IconButton, Portal, ProgressBar, Snackbar, Surface, Text, TextInput, useTheme } from 'react-native-paper';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { Directory, Paths } from 'expo-file-system';
import { Camera, GeoJSONSource, Layer, Map as MapView } from '@maplibre/maplibre-react-native';
import type { CameraRef, MapRef, StyleSpecification, ViewStateChangeEvent } from '@maplibre/maplibre-react-native';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import i18n from '../i18n/i18n';
import { spacing } from '../designTokens';
import { convertBlobUrlToRawUrl } from '../../utils/url';
import { computeBoundsCamera } from '../../utils/mapBounds';
import { computeOfflineTilesForRoute, getOfflineMaps, getOfflineRouteGeoJson, inspectCachedTiles, saveOfflineRouteGeoJson } from '../../utils/offlineMapUtils';
import { getRecordedTrackGeoJson } from '../../utils/recordedTrackStore';
import { cacheOfflineTileFromUrl } from '../../utils/offlineTileStore.native';
import { findNearestMissingTile, summarizeOfflineLevels, tileBoundsLatLng, tileCacheKey } from '../../utils/offlineTileCoverage';
import type { OfflineLevelProgress, OfflineTile } from '../../utils/offlineTileCoverage';
import { getCachedRouteDetail, cacheRouteDetail } from '../../utils/RouteCache';
import { fetchIssueById } from '../apis/GitHubAPI';
import type { RouteIssue } from '../apis/GitHubAPI';
import { readData } from '../apis/StorageAPI';
import { trackRouteOpen } from '../../utils/analytics';

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
const OFFLINE_MAPS_KEY = 'offline_maps_metadata';
const AUTO_CACHE_DEBOUNCE_MS = 250;

export interface MapScreenProps {
  url?: string;
  title?: string;
  source?: string;
  standalone?: string;
  routeId?: string;
  trackId?: string;
  mode?: string;
}

interface CaptureViewBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

const cleanPosition = (position: unknown): Position | null => {
  if (!Array.isArray(position) || position.length < 2 ||
      !Number.isFinite(position[0]) || !Number.isFinite(position[1]) ||
      Math.abs(position[0]) > 180 || Math.abs(position[1]) > 90) return null;
  return [position[0], position[1]];
};

const cleanLine = (coordinates: unknown): Position[] | null => {
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  const positions = coordinates.map(cleanPosition);
  return positions.some(position => position === null) ? null : positions as Position[];
};

const cleanGeometry = (geometry: unknown): Geometry | null => {
  if (!geometry || typeof geometry !== 'object') return null;
  const value = geometry as { type?: unknown; coordinates?: unknown; geometries?: unknown };
  switch (value.type) {
    case 'Point': {
      const coordinates = cleanPosition(value.coordinates);
      return coordinates ? { type: 'Point', coordinates } : null;
    }
    case 'MultiPoint': {
      if (!Array.isArray(value.coordinates)) return null;
      const coordinates = value.coordinates.map(cleanPosition).filter(Boolean) as Position[];
      return coordinates.length ? { type: 'MultiPoint', coordinates } : null;
    }
    case 'LineString': {
      const coordinates = cleanLine(value.coordinates);
      return coordinates ? { type: 'LineString', coordinates } : null;
    }
    case 'MultiLineString': {
      if (!Array.isArray(value.coordinates)) return null;
      const coordinates = value.coordinates.map(cleanLine).filter(Boolean) as Position[][];
      return coordinates.length ? { type: 'MultiLineString', coordinates } : null;
    }
    case 'GeometryCollection': {
      if (!Array.isArray(value.geometries)) return null;
      const geometries = value.geometries.map(cleanGeometry).filter(Boolean) as Geometry[];
      return geometries.length ? { type: 'GeometryCollection', geometries } : null;
    }
    default:
      return null;
  }
};

const cleanRoute = (value: unknown): FeatureCollection | null => {
  if (!value || typeof value !== 'object' || (value as { type?: unknown }).type !== 'FeatureCollection' ||
      !Array.isArray((value as { features?: unknown }).features)) return null;
  const features = (value as FeatureCollection).features.flatMap((feature: Feature) => {
    if (!feature || feature.type !== 'Feature') return [];
    const geometry = cleanGeometry(feature.geometry);
    return geometry ? [{ ...feature, geometry }] : [];
  });
  const hasTrack = features.some(feature => feature.geometry.type === 'LineString' || feature.geometry.type === 'MultiLineString');
  return hasTrack ? { type: 'FeatureCollection', features } : null;
};

const getRouteBounds = (data: FeatureCollection) => {
  const points: Position[] = [];
  const visit = (geometry: Geometry) => {
    if (geometry.type === 'Point') points.push(geometry.coordinates);
    else if (geometry.type === 'MultiPoint' || geometry.type === 'LineString') points.push(...geometry.coordinates);
    else if (geometry.type === 'MultiLineString' || geometry.type === 'Polygon') points.push(...geometry.coordinates.flat());
    else if (geometry.type === 'MultiPolygon') points.push(...geometry.coordinates.flat(2));
    else if (geometry.type === 'GeometryCollection') geometry.geometries.forEach(visit);
  };
  data.features.forEach(feature => { if (feature.geometry) visit(feature.geometry); });
  const valid = points.filter(point => Number.isFinite(point[0]) && Number.isFinite(point[1]));
  if (!valid.length) return null;
  const longitudes = valid.map(point => point[0]);
  const latitudes = valid.map(point => point[1]);
  const west = Math.min(...longitudes);
  const east = Math.max(...longitudes);
  const south = Math.min(...latitudes);
  const north = Math.max(...latitudes);
  return {
    west, east, south, north,
    adapter: { getWest: () => west, getEast: () => east, getSouth: () => south, getNorth: () => north },
    cameraBounds: [west, south, east, north] as [number, number, number, number],
    center: [(west + east) / 2, (south + north) / 2] as [number, number],
  };
};

const tileIntersectsView = (tile: OfflineTile, view: CaptureViewBounds): boolean => {
  const [[south, west], [north, east]] = tileBoundsLatLng(tile.x, tile.y, tile.z);
  const latPad = Math.max((view.north - view.south) * 0.1, 0.001);
  const lngPad = Math.max((view.east - view.west) * 0.1, 0.001);
  return north >= view.south - latPad && south <= view.north + latPad &&
    [-360, 0, 360].some(offset => east + offset >= view.west - lngPad && west + offset <= view.east + lngPad);
};

const tileCenter = (tile: OfflineTile): [number, number] => {
  const [[south, west], [north, east]] = tileBoundsLatLng(tile.x, tile.y, tile.z);
  return [(west + east) / 2, (south + north) / 2];
};

const formatDefaultTitle = (title: string) => {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${title} ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
};

const MapScreen: React.FC<MapScreenProps> = ({ url, title, source, standalone, routeId, trackId, mode }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const mapRef = useRef<MapRef>(null);
  const cameraRef = useRef<CameraRef>(null);
  const locationSubscription = useRef<Location.LocationSubscription | null>(null);
  const abortController = useRef<AbortController | null>(null);
  const autoCacheTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  const mapReady = useRef(false);
  const hasFitted = useRef(false);
  const trackedRouteId = useRef<string | null>(null);
  const numericRouteId = Number(routeId);
  const validRouteId = Number.isSafeInteger(numericRouteId) && numericRouteId >= 1;
  const captureRequested = mode === 'offline-capture' && validRouteId;

  const [geoJsonData, setGeoJsonData] = useState<FeatureCollection | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isOfflineFallback, setIsOfflineFallback] = useState(false);
  const [capturePlan, setCapturePlan] = useState<{ tiles: OfflineTile[]; minZoom: number; maxZoom: number } | null>(null);
  const [cachedKeys, setCachedKeys] = useState<Set<string>>(new Set());
  const cachedKeysRef = useRef<Set<string>>(new Set());
  const [currentZoom, setCurrentZoom] = useState(2);
  const [viewBounds, setViewBounds] = useState<CaptureViewBounds | null>(null);
  const [captureHudExpanded, setCaptureHudExpanded] = useState(true);
  const [savingOfflineMap, setSavingOfflineMap] = useState(false);
  const [saveDialogVisible, setSaveDialogVisible] = useState(false);
  const [saveDialogSaved, setSaveDialogSaved] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [snackbar, setSnackbar] = useState('');
  const [location, setLocation] = useState<[number, number] | null>(null);
  const [cachingVisible, setCachingVisible] = useState(false);
  const [localTilesAvailable, setLocalTilesAvailable] = useState(false);

  useEffect(() => { cachedKeysRef.current = cachedKeys; }, [cachedKeys]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (autoCacheTimer.current) clearTimeout(autoCacheTimer.current);
      abortController.current?.abort();
      locationSubscription.current?.remove();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const fetchData = async () => {
      setLoading(true);
      setError(null);
      setGeoJsonData(null);
      setIsOfflineFallback(false);
      hasFitted.current = false;
      let data: unknown = null;
      if (source === 'recorded' && trackId) {
        data = await getRecordedTrackGeoJson(trackId);
        if (!data) throw new Error('Saved track not found');
      } else if (source === 'offline' && validRouteId) {
        data = await getOfflineRouteGeoJson(numericRouteId);
      }
      if (!data) {
        try {
          if (!url) throw new Error('Missing route URL');
          const response = await fetch(convertBlobUrlToRawUrl(url));
          if (!response.ok) throw new Error(`Route request failed with status ${response.status}.`);
          data = await response.json();
        } catch (networkError) {
          if (!validRouteId) throw networkError;
          data = await getOfflineRouteGeoJson(numericRouteId);
          if (!data) throw networkError;
          setIsOfflineFallback(true);
        }
      }
      if (cancelled) return;
      const cleaned = cleanRoute(data);
      if (cleaned) setGeoJsonData(cleaned);
      else setError(i18n.t('map_route_invalid', { defaultValue: 'No valid route track found.' }));
      setLoading(false);
    };
    void fetchData().catch(fetchError => {
      console.warn('Could not load route geometry:', fetchError);
      if (!cancelled) {
        setError(i18n.t('map_load_failed', { defaultValue: 'Failed to load route map.' }));
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [numericRouteId, routeId, source, trackId, url, validRouteId]);

  const routeBounds = useMemo(() => geoJsonData ? getRouteBounds(geoJsonData) : null, [geoJsonData]);
  const captureActive = captureRequested && Boolean(geoJsonData && routeBounds);

  const initialCamera = useMemo(() => {
    if (!routeBounds) return { center: [139.6917, 35.6895] as [number, number], zoom: 10 };
    return computeBoundsCamera(
      routeBounds.cameraBounds,
      viewportWidth || 390,
      viewportHeight || 844,
      { top: insets.top + 112, right: 44, bottom: captureActive ? 232 : 84, left: 44 },
      captureActive ? 15 : 16,
    );
  }, [captureActive, insets.top, routeBounds, viewportHeight, viewportWidth]);

  useEffect(() => {
    if (routeBounds) setCurrentZoom(Math.round(initialCamera.zoom));
  }, [initialCamera.zoom, routeBounds]);

  const fitRouteOnce = useCallback(() => {
    if (!routeBounds || hasFitted.current) return;
    hasFitted.current = true;
    const target = computeBoundsCamera(
      routeBounds.cameraBounds,
      viewportWidth || 390,
      viewportHeight || 844,
      { top: insets.top + 112, right: 44, bottom: captureActive ? 232 : 84, left: 44 },
      captureActive ? 15 : 16,
    );
    cameraRef.current?.jumpTo({ center: target.center, zoom: target.zoom });
    setCurrentZoom(Math.round(target.zoom));
  }, [captureActive, insets.top, routeBounds, viewportHeight, viewportWidth]);

  useEffect(() => {
    if (mapReady.current && routeBounds && !hasFitted.current) {
      fitRouteOnce();
    }
  }, [fitRouteOnce, routeBounds]);

  useEffect(() => {
    if (!geoJsonData || !routeBounds || !captureActive) {
      setCapturePlan(null);
      setCachedKeys(new Set());
      return;
    }
    try {
      const plan = computeOfflineTilesForRoute(geoJsonData, routeBounds.adapter, 18, 14);
      setCapturePlan(plan);
      void inspectCachedTiles(plan.tiles, { includeSize: false }).then(result => {
        if (mounted.current) {
          setCachedKeys(result.cachedKeys);
          if (result.cachedKeys.size > 0) setLocalTilesAvailable(true);
        }
      }).catch(inspectError => console.warn('Could not inspect cached tiles:', inspectError));
    } catch (planError) {
      console.warn('Could not calculate offline tile coverage:', planError);
      setSnackbar(i18n.t('map_route_invalid'));
    }
  }, [captureActive, geoJsonData, routeBounds]);

  useEffect(() => {
    if (source !== 'offline' && !isOfflineFallback && !captureActive) return;
    let cancelled = false;
    const inspectLocalTiles = async () => {
      if (!geoJsonData || !routeBounds) return;
      const plan = capturePlan ?? computeOfflineTilesForRoute(geoJsonData, routeBounds.adapter, 18, 14);
      const result = await inspectCachedTiles(plan.tiles, { includeSize: false });
      if (!cancelled && result.cachedKeys.size > 0) setLocalTilesAvailable(true);
    };
    void inspectLocalTiles().catch(() => undefined);
    return () => { cancelled = true; };
  }, [captureActive, capturePlan, geoJsonData, isOfflineFallback, routeBounds, source]);

  useEffect(() => {
    if (!geoJsonData || !routeId || (source === 'detail' && standalone !== 'true') || trackedRouteId.current === routeId) return;
    trackedRouteId.current = routeId;
    const routeSource = standalone === 'true' ? 'shared_map' : source === 'home' || source === 'offline' ? source : 'map';
    trackRouteOpen(routeId, title ?? '', routeSource);
  }, [geoJsonData, routeId, source, standalone, title]);

  const mapStyle = useMemo<StyleSpecification>(() => {
    const localTileTemplate = `${new Directory(Paths.document, 'osm-tiles').uri.replace(/\/$/, '')}/{z}/{x}/{y}.png`;
    const offlineOnly = (source === 'offline' || isOfflineFallback) && localTilesAvailable;
    if (offlineOnly) {
      return {
        version: 8 as const,
        sources: {
          'osm-local': { type: 'raster' as const, tiles: [localTileTemplate], tileSize: 256, minzoom: 14, maxzoom: 18, attribution: OSM_ATTRIBUTION },
        },
        layers: [{ id: 'osm-local-raster', type: 'raster' as const, source: 'osm-local' }],
      };
    }
    const sources: StyleSpecification['sources'] = {
      osm: { type: 'raster' as const, tiles: [OSM_TILE_URL], tileSize: 256, attribution: OSM_ATTRIBUTION },
    };
    const layers: StyleSpecification['layers'] = [
      { id: 'osm-raster', type: 'raster' as const, source: 'osm' },
    ];
    if (localTilesAvailable) {
      sources['osm-local'] = { type: 'raster' as const, tiles: [localTileTemplate], tileSize: 256, minzoom: 14, maxzoom: 18, attribution: OSM_ATTRIBUTION };
      layers.push({ id: 'osm-local-raster', type: 'raster' as const, source: 'osm-local' });
    }
    return { version: 8 as const, sources, layers };
  }, [isOfflineFallback, localTilesAvailable, source]);

  const routeTileFeatures = useMemo(() => {
    if (!capturePlan || !viewBounds) return { type: 'FeatureCollection', features: [] } as FeatureCollection;
    const currentTiles = capturePlan.tiles.filter(tile => tile.z === currentZoom && tileIntersectsView(tile, viewBounds));
    return {
      type: 'FeatureCollection',
      features: currentTiles.map(tile => {
        const [[south, west], [north, east]] = tileBoundsLatLng(tile.x, tile.y, tile.z);
        const cached = cachedKeys.has(tileCacheKey(tile.z, tile.x, tile.y));
        return {
          type: 'Feature',
          properties: { cached },
          geometry: { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] },
        };
      }),
    } as FeatureCollection;
  }, [cachedKeys, capturePlan, currentZoom, viewBounds]);

  const captureStats = useMemo(() => {
    if (!capturePlan) return null;
    const summarizedLevels = summarizeOfflineLevels(capturePlan.tiles, cachedKeys);
    const levels = Array.from({ length: 5 }, (_, index) => {
      const zoom = index + 14;
      return summarizedLevels.find(level => level.zoom === zoom) ?? {
        zoom, total: 0, cached: 0, remaining: 0, percent: 100, complete: true,
      };
    });
    const cached = capturePlan.tiles.reduce((count, tile) => count + Number(cachedKeys.has(tileCacheKey(tile.z, tile.x, tile.y))), 0);
    const total = capturePlan.tiles.length;
    const visibleTiles = viewBounds
      ? capturePlan.tiles.filter(tile => tile.z === currentZoom && tileIntersectsView(tile, viewBounds))
      : [];
    const missingVisible = visibleTiles.filter(tile => !cachedKeys.has(tileCacheKey(tile.z, tile.x, tile.y)));
    return { levels, cached, total, percent: total ? Math.floor(cached * 100 / total) : 100, visibleTiles, missingVisible };
  }, [cachedKeys, capturePlan, currentZoom, viewBounds]);

  // Automatically cache missing route tiles visible in the current viewport,
  // matching the Web Service Worker capture experience without manual tapping.
  const runAutoCache = useCallback(async (plan: OfflineTile[], zoom: number, bounds: CaptureViewBounds) => {
    if (zoom < 14 || zoom > 18) return;
    const missing = plan.filter(tile =>
      tile.z === zoom &&
      tileIntersectsView(tile, bounds) &&
      !cachedKeysRef.current.has(tileCacheKey(tile.z, tile.x, tile.y)),
    );
    if (missing.length === 0) return;

    abortController.current?.abort();
    const controller = new AbortController();
    abortController.current = controller;
    if (mounted.current) setCachingVisible(true);

    let nextIndex = 0;
    let cachedCount = 0;
    const worker = async () => {
      while (!controller.signal.aborted) {
        const index = nextIndex++;
        if (index >= missing.length) return;
        const tile = missing[index];
        const key = tileCacheKey(tile.z, tile.x, tile.y);
        if (cachedKeysRef.current.has(key)) continue;
        try {
          await cacheOfflineTileFromUrl(tile, controller.signal);
          cachedCount += 1;
          if (mounted.current) {
            setCachedKeys(previous => {
              if (previous.has(key)) return previous;
              const next = new Set(previous);
              next.add(key);
              return next;
            });
          }
        } catch (downloadError) {
          if (!controller.signal.aborted) console.warn('Could not auto-cache tile:', downloadError);
        }
      }
    };

    try {
      await Promise.all([worker(), worker()]);
      if (mounted.current && cachedCount > 0) setLocalTilesAvailable(true);
    } finally {
      if (abortController.current === controller) {
        abortController.current = null;
        if (mounted.current) setCachingVisible(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!captureActive || !capturePlan || !viewBounds) return;
    if (autoCacheTimer.current) clearTimeout(autoCacheTimer.current);
    autoCacheTimer.current = setTimeout(() => {
      void runAutoCache(capturePlan.tiles, currentZoom, viewBounds);
    }, AUTO_CACHE_DEBOUNCE_MS);
    return () => {
      if (autoCacheTimer.current) clearTimeout(autoCacheTimer.current);
    };
  }, [captureActive, capturePlan, currentZoom, runAutoCache, viewBounds]);

  const handleRegionDidChange = useCallback((event: { nativeEvent: ViewStateChangeEvent }) => {
    const { zoom, bounds } = event.nativeEvent;
    setCurrentZoom(Math.round(zoom));
    setViewBounds({ west: bounds[0], south: bounds[1], east: bounds[2], north: bounds[3] });
  }, []);

  const handleLocateMe = useCallback(async () => {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        setSnackbar(i18n.t('map_location_error'));
        return;
      }
      const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (!mounted.current) return;
      const center: [number, number] = [current.coords.longitude, current.coords.latitude];
      setLocation(center);
      cameraRef.current?.flyTo({ center, zoom: 15, duration: 650 });
      locationSubscription.current?.remove();
      const subscription = await Location.watchPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        distanceInterval: 10,
        timeInterval: 5000,
      }, position => setLocation([position.coords.longitude, position.coords.latitude]));
      if (mounted.current) locationSubscription.current = subscription;
      else subscription.remove();
    } catch (locationError) {
      console.warn('Could not locate device:', locationError);
      setSnackbar(i18n.t('map_location_error'));
    }
  }, []);

  const handleRefreshTiles = useCallback(async () => {
    if (!capturePlan) return;
    try {
      const result = await inspectCachedTiles(capturePlan.tiles, { includeSize: false });
      if (mounted.current) {
        setCachedKeys(result.cachedKeys);
        if (viewBounds) void runAutoCache(capturePlan.tiles, currentZoom, viewBounds);
      }
    } catch (refreshError) {
      console.warn('Could not refresh cached tile counts:', refreshError);
    }
  }, [capturePlan, currentZoom, runAutoCache, viewBounds]);

  const moveToLevel = useCallback((level: OfflineLevelProgress) => {
    if (!capturePlan) return;
    void mapRef.current?.getCenter().then(async center => {
      const missing = findNearestMissingTile(capturePlan.tiles, cachedKeys, level.zoom, center[1], center[0]);
      if (missing) cameraRef.current?.easeTo({ center: tileCenter(missing), zoom: level.zoom, duration: 450 });
      else cameraRef.current?.zoomTo(level.zoom, { duration: 450 });
    }).catch(() => cameraRef.current?.zoomTo(level.zoom, { duration: 450 }));
  }, [cachedKeys, capturePlan]);

  const openSaveDialog = () => {
    setSaveTitle(formatDefaultTitle(title || i18n.t('route_label')));
    setSaveDialogVisible(true);
  };

  const confirmSaveOfflineMap = async () => {
    if (!capturePlan || !geoJsonData || !validRouteId || !saveTitle.trim() || savingOfflineMap) return;
    setSavingOfflineMap(true);
    try {
      let route: RouteIssue | null = getCachedRouteDetail(numericRouteId);
      if (!route) {
        route = await fetchIssueById(numericRouteId, await readData('github_access_token'));
        cacheRouteDetail(route);
      }
      const cacheSnapshot = await inspectCachedTiles(capturePlan.tiles, { includeSize: true });
      await saveOfflineRouteGeoJson(route.number, geoJsonData);
      const savedMaps = await getOfflineMaps();
      const savedMap = {
        ...route,
        title: saveTitle.trim(),
        savedAt: Date.now(),
        tileCount: cacheSnapshot.cachedUrls.length,
        totalTiles: capturePlan.tiles.length,
        minZoom: capturePlan.minZoom,
        maxZoom: capturePlan.maxZoom,
        size: cacheSnapshot.totalSize,
      };
      await AsyncStorage.setItem(OFFLINE_MAPS_KEY, JSON.stringify([savedMap, ...savedMaps.filter(item => item.id !== route!.id)]));
      const { replaceOfflineTileRefs } = await import('../../utils/offlineTileRegistry');
      await replaceOfflineTileRefs(route.number, cacheSnapshot.cachedUrls);
      setCachedKeys(cacheSnapshot.cachedKeys);
      setSaveDialogVisible(false);
      setSaveDialogSaved(true);
      setSnackbar(i18n.t('offline_download_complete'));
    } catch (saveError) {
      console.warn('Could not save offline map package:', saveError);
      setSnackbar(i18n.t('offline_download_error'));
    } finally {
      if (mounted.current) setSavingOfflineMap(false);
    }
  };

  const zoomBy = (amount: number) => {
    const next = Math.max(0, Math.min(18, currentZoom + amount));
    cameraRef.current?.zoomTo(next, { duration: 220 });
    setCurrentZoom(next);
  };

  if (loading) {
    return <View style={[styles.center, { backgroundColor: theme.colors.background }]}><ActivityIndicator size="large" /></View>;
  }

  if (!geoJsonData || error) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.background, padding: 28 }]}>
        <Text>{error || i18n.t('map_load_failed')}</Text>
        <Button onPress={() => router.back()}>{i18n.t('back')}</Button>
      </View>
    );
  }

  const locationData: FeatureCollection = location
    ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: location } }] }
    : { type: 'FeatureCollection', features: [] };
  const captureBottom = Math.max(22, insets.bottom + 12);
  const captureStatsLabel = captureStats ? `(${captureStats.percent}%)` : '(0%)';

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        mapStyle={mapStyle}
        style={StyleSheet.absoluteFill}
        scaleBar={false}
        onDidFinishLoadingMap={() => {
          mapReady.current = true;
          fitRouteOnce();
        }}
        onRegionDidChange={handleRegionDidChange}
      >
        <Camera
          ref={cameraRef}
          initialViewState={initialCamera}
          maxZoom={18}
        />
        <GeoJSONSource id="route-geometry" data={geoJsonData}>
          <Layer
            id="route-line"
            type="line"
            filter={['any', ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'MultiLineString']]}
            paint={{ 'line-color': theme.colors.primary, 'line-width': 4 } as any}
          />
          <Layer
            id="route-waypoints"
            type="circle"
            filter={['==', ['geometry-type'], 'Point']}
            paint={{ 'circle-radius': 5, 'circle-color': theme.colors.primary, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }}
          />
        </GeoJSONSource>
        {location && (
          <GeoJSONSource id="device-location" data={locationData}>
            <Layer id="device-location-dot" type="circle" paint={{ 'circle-radius': 7, 'circle-color': '#4285F4', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 }} />
          </GeoJSONSource>
        )}
        {captureActive && capturePlan && (
          <GeoJSONSource id="offline-tile-coverage" data={routeTileFeatures}>
            <Layer id="cached-tile-fill" type="fill" filter={['==', ['get', 'cached'], true]} paint={{ 'fill-color': '#1f9d55', 'fill-opacity': 0.2 }} />
            <Layer id="cached-tile-outline" type="line" filter={['==', ['get', 'cached'], true]} paint={{ 'line-color': '#1f9d55', 'line-width': 2, 'line-opacity': 0.9 }} />
            <Layer id="missing-tile-outline" type="line" filter={['==', ['get', 'cached'], false]} paint={{ 'line-color': '#d88b18', 'line-width': 2, 'line-dasharray': [2, 1], 'line-opacity': 0.95 }} />
          </GeoJSONSource>
        )}
      </MapView>

      <FAB icon="arrow-left" size="small" style={[styles.backFab, { top: insets.top + 12, backgroundColor: theme.colors.surface }]} onPress={() => router.back()} accessibilityLabel={i18n.t('back')} />
      <FAB icon="crosshairs-gps" size="small" style={[styles.locateFab, { top: insets.top + 12, backgroundColor: theme.colors.surface }]} onPress={handleLocateMe} accessibilityLabel={i18n.t('map_locate_me')} />

      {!captureActive && (
        <Button
          mode="contained"
          icon="record-circle-outline"
          style={[styles.recordRouteBtn, { bottom: Math.max(22, insets.bottom + 12) }]}
          onPress={() => router.push({ pathname: '/app/record', params: { url, title, routeId } })}
        >
          {i18n.t('record_start_from_map')}
        </Button>
      )}

      {captureActive && captureStats && (
        <>
          <Surface style={[styles.captureHud, { top: insets.top + 68, backgroundColor: theme.colors.surface }]} elevation={3}>
            <View style={styles.captureHeader}>
              <Text variant="titleSmall" numberOfLines={1} style={styles.captureTitle}>{title || i18n.t('route_label')}</Text>
              <Surface style={styles.zoomBadge} elevation={0}><Text variant="labelMedium">{i18n.t('offline_current_zoom', { zoom: currentZoom })}</Text></Surface>
              <IconButton icon="refresh" size={19} onPress={handleRefreshTiles} accessibilityLabel={i18n.t('retry')} />
              <IconButton icon={captureHudExpanded ? 'chevron-up' : 'chevron-down'} size={19} onPress={() => setCaptureHudExpanded(value => !value)} accessibilityLabel={i18n.t(captureHudExpanded ? 'offline_hud_collapse' : 'offline_hud_expand')} />
            </View>
            <View style={styles.progressRow}>
              <Text variant="labelSmall">{captureStats.percent}%</Text>
              <View style={styles.progressBarWrap}>
                <ProgressBar progress={captureStats.total ? captureStats.cached / captureStats.total : 1} color={theme.colors.primary} style={styles.progressBar} />
              </View>
              <Text variant="labelSmall">{captureStats.cached}/{captureStats.total}</Text>
            </View>
            {captureHudExpanded && (
              <View style={styles.levelsRow}>
                {captureStats.levels.map(level => {
                  const color = level.complete ? '#238a4d' : theme.colors.onSurfaceVariant;
                  const levelKey = level.complete
                    ? 'offline_level_complete'
                    : level.zoom === currentZoom
                      ? 'offline_level_current'
                      : 'offline_level_incomplete';
                  return (
                    <Pressable key={level.zoom} onPress={() => moveToLevel(level)} style={[styles.levelPill, { backgroundColor: theme.colors.surfaceVariant }]}>
                      <Text variant="labelSmall" numberOfLines={1} style={{ color, fontSize: 11 }}>{i18n.t(levelKey, { zoom: level.zoom, cached: level.cached, total: level.total })}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </Surface>
          <View style={[styles.captureBottomRow, { bottom: captureBottom + 56 }]}>
            {(cachingVisible || (captureStats.visibleTiles.length > 0 && captureStats.missingVisible.length === 0)) && (
              <Surface style={[styles.cacheStatusPill, { backgroundColor: theme.colors.surface }]} elevation={2}>
                {cachingVisible && <ActivityIndicator size={14} />}
                <Text variant="labelSmall" style={{ color: cachingVisible ? theme.colors.onSurface : '#238a4d' }}>
                  {i18n.t(cachingVisible ? 'record_auto_caching' : 'record_viewport_cached')}
                </Text>
              </Surface>
            )}
            <Surface style={[styles.zoomControls, { backgroundColor: theme.colors.surface }]} elevation={2}>
              <IconButton icon="minus" size={20} onPress={() => zoomBy(-1)} accessibilityLabel={i18n.t('offline_zoom_out_accessibility')} />
              <IconButton icon="plus" size={20} onPress={() => zoomBy(1)} accessibilityLabel={i18n.t('offline_zoom_in_accessibility')} />
            </Surface>
          </View>
          <Button mode="contained" style={[styles.saveButton, { bottom: captureBottom }]} onPress={openSaveDialog}>
            {i18n.t('offline_save_package')} {captureStatsLabel}
          </Button>
        </>
      )}

      {isOfflineFallback && <Surface style={[styles.fallbackBanner, { top: insets.top + 68, backgroundColor: theme.colors.surface }]}><Text variant="labelMedium">{i18n.t('map_offline_fallback', { defaultValue: 'Using the saved offline route.' })}</Text></Surface>}
      {error ? <Snackbar visible onDismiss={() => setError(null)}>{error}</Snackbar> : null}
      {snackbar ? <Snackbar visible onDismiss={() => { setSnackbar(''); setSaveDialogSaved(false); }} action={saveDialogSaved ? { label: i18n.t('offline_view_saved'), onPress: () => router.push('/app/offline') } : undefined}>{snackbar}</Snackbar> : null}

      <Portal>
        <Dialog visible={saveDialogVisible} onDismiss={() => setSaveDialogVisible(false)}>
          <Dialog.Title>{i18n.t('offline_save_dialog_title')}</Dialog.Title>
          <Dialog.Content>
            <TextInput
              label={i18n.t('offline_save_title_label')}
              value={saveTitle}
              onChangeText={setSaveTitle}
              mode="outlined"
              multiline
              contentStyle={styles.saveTitleInputContent}
              style={styles.saveTitleInput}
            />
            {captureStats && captureStats.percent < 100 && (
              <Text variant="bodySmall" style={styles.partialWarning}>{i18n.t('offline_save_partial_warning', { percent: captureStats.percent, cached: captureStats.cached, total: captureStats.total })}</Text>
            )}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setSaveDialogVisible(false)}>{i18n.t('cancel')}</Button>
            <Button loading={savingOfflineMap} disabled={savingOfflineMap || !saveTitle.trim()} onPress={confirmSaveOfflineMap}>{i18n.t('offline_save_confirm')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#e9edf0' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  backFab: { position: 'absolute', left: 14, zIndex: 10 },
  locateFab: { position: 'absolute', right: 14, zIndex: 10 },
  recordRouteBtn: { position: 'absolute', alignSelf: 'center', zIndex: 9, borderRadius: 999 },
  captureHud: { position: 'absolute', left: 12, right: 12, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 14, zIndex: 8 },
  captureHeader: { minHeight: 38, flexDirection: 'row', alignItems: 'center' },
  captureTitle: { flex: 1, marginLeft: 6 },
  zoomBadge: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: 'rgba(128,128,128,0.14)' },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, paddingBottom: 6 },
  progressBarWrap: { flex: 1, justifyContent: 'center' },
  progressBar: { height: 7, borderRadius: 8 },
  levelsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 4, paddingBottom: 6 },
  levelPill: { alignItems: 'center', justifyContent: 'center', paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999 },
  saveTitleInput: { minHeight: 76 },
  saveTitleInputContent: { paddingTop: 12, paddingBottom: 12 },
  captureBottomRow: { position: 'absolute', left: 16, right: 16, zIndex: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cacheStatusPill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  zoomControls: { flexDirection: 'row', alignItems: 'center', borderRadius: 999, marginLeft: 'auto' },
  saveButton: { position: 'absolute', left: 16, right: 16, zIndex: 8 },
  fallbackBanner: { position: 'absolute', left: 80, right: 80, padding: 10, borderRadius: 10, alignItems: 'center' },
  partialWarning: { marginTop: spacing.sm },
});

export default MapScreen;
