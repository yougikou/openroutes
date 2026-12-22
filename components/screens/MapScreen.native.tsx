import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ActivityIndicator, Button, Chip, Dialog, FAB, IconButton, Portal, ProgressBar, Snackbar, Surface, Text, TextInput, useTheme } from 'react-native-paper';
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
import { computeOfflineTilesForRoute, getOfflineMaps, getOfflineRouteGeoJson, inspectCachedTiles, saveOfflineRouteGeoJson } from '../../utils/offlineMapUtils';
import { cacheOfflineTileFromUrl } from '../../utils/offlineTileStore.native';
import { findNearestMissingTile, summarizeOfflineLevels, tileBoundsLatLng, tileCacheKey } from '../../utils/offlineTileCoverage';
import type { OfflineLevelProgress, OfflineTile } from '../../utils/offlineTileCoverage';
import { getCachedRouteDetail, cacheRouteDetail } from '../../utils/RouteCache';
import { fetchIssueById } from '../apis/GitHubAPI';
import type { RouteIssue } from '../apis/GitHubAPI';
import { readData } from '../apis/StorageAPI';
import { trackRouteOpen } from '../../utils/analytics';
import { buildWearRoutePayload } from '../../shared/wearProtocol';
import { buildStandardGpx } from '../../utils/gpxExport';
import { createRouteFilename } from '../../utils/routeFilename';
import { downloadFile } from '../../utils/FileHelper';
import { isHikeRecorderSupported, loadHikeRecorderState, pauseHikeRecording, resumeHikeRecording, startHikeRecording, stopHikeRecording } from '../../utils/hikeRecorder.native';
import type { HikeRecorderState } from '../../utils/hikeRecorder';
import { summarizeHikeTrack, trackPointsToGeoJson } from '../../utils/hikeTracking';

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
const OFFLINE_MAPS_KEY = 'offline_maps_metadata';

export interface MapScreenProps {
  url?: string;
  title?: string;
  source?: string;
  standalone?: string;
  routeId?: string;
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

const MapScreen: React.FC<MapScreenProps> = ({ url, title, source, standalone, routeId, mode }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const mapRef = useRef<MapRef>(null);
  const cameraRef = useRef<CameraRef>(null);
  const locationSubscription = useRef<Location.LocationSubscription | null>(null);
  const abortController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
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
  const [currentZoom, setCurrentZoom] = useState(2);
  const [viewBounds, setViewBounds] = useState<CaptureViewBounds | null>(null);
  const [captureHudExpanded, setCaptureHudExpanded] = useState(true);
  const [savingOfflineMap, setSavingOfflineMap] = useState(false);
  const [saveDialogVisible, setSaveDialogVisible] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [snackbar, setSnackbar] = useState('');
  const [location, setLocation] = useState<[number, number] | null>(null);
  const [cachingVisible, setCachingVisible] = useState(false);
  const [localTilesAvailable, setLocalTilesAvailable] = useState(false);
  const [hikeState, setHikeState] = useState<HikeRecorderState>({
    status: 'idle', startedAtMs: null, points: [], offRouteDistanceM: null, isOffRoute: false,
  });
  const [hikeNowMs, setHikeNowMs] = useState(Date.now());
  const [hikeBusy, setHikeBusy] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abortController.current?.abort();
      locationSubscription.current?.remove();
    };
  }, []);

  useEffect(() => {
    if (mode === 'offline-capture' || !isHikeRecorderSupported()) return;
    let cancelled = false;
    const refreshHikeState = async () => {
      try {
        const state = await loadHikeRecorderState();
        if (!cancelled) setHikeState(state);
      } catch (stateError) {
        console.warn('Could not load hike recorder state:', stateError);
      }
    };
    void refreshHikeState();
    const timer = setInterval(() => { void refreshHikeState(); }, 2_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [mode]);

  useEffect(() => {
    if (hikeState.status !== 'recording') return;
    const timer = setInterval(() => setHikeNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [hikeState.status]);

  useEffect(() => {
    let cancelled = false;
    const fetchData = async () => {
      setLoading(true);
      setError(null);
      setGeoJsonData(null);
      setIsOfflineFallback(false);
      let data: unknown = null;
      if (source === 'offline' && validRouteId) data = await getOfflineRouteGeoJson(numericRouteId);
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
  }, [numericRouteId, routeId, source, url, validRouteId]);

  const routeBounds = useMemo(() => geoJsonData ? getRouteBounds(geoJsonData) : null, [geoJsonData]);
  const captureActive = captureRequested && Boolean(geoJsonData && routeBounds);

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
        if (mounted.current) setCachedKeys(result.cachedKeys);
      }).catch(inspectError => console.warn('Could not inspect cached tiles:', inspectError));
    } catch (planError) {
      console.warn('Could not calculate offline tile coverage:', planError);
      setSnackbar(i18n.t('map_route_invalid'));
    }
  }, [captureActive, geoJsonData, routeBounds]);

  useEffect(() => {
    if (source !== 'offline') return;
    let cancelled = false;
    const inspectLocalTiles = async () => {
      if (!geoJsonData || !routeBounds) return;
      const plan = capturePlan ?? computeOfflineTilesForRoute(geoJsonData, routeBounds.adapter, 18, 14);
      const result = await inspectCachedTiles(plan.tiles, { includeSize: false });
      if (!cancelled && result.cachedKeys.size > 0) setLocalTilesAvailable(true);
    };
    void inspectLocalTiles().catch(() => undefined);
    return () => { cancelled = true; };
  }, [capturePlan, geoJsonData, routeBounds, source]);

  useEffect(() => {
    if (!geoJsonData || !routeId || (source === 'detail' && standalone !== 'true') || trackedRouteId.current === routeId) return;
    trackedRouteId.current = routeId;
    const routeSource = standalone === 'true' ? 'shared_map' : source === 'home' || source === 'offline' ? source : 'map';
    trackRouteOpen(routeId, title ?? '', routeSource);
  }, [geoJsonData, routeId, source, standalone, title]);

  useEffect(() => {
    if (!routeBounds) return;
    cameraRef.current?.fitBounds(routeBounds.cameraBounds, {
      padding: { top: 112, right: 44, bottom: captureActive ? 232 : 76, left: 44 },
      duration: 0,
    });
    const initialCaptureZoomTimer = captureActive ? setTimeout(() => {
      void mapRef.current?.getZoom().then(zoom => {
        if (zoom > 15) cameraRef.current?.zoomTo(15, { duration: 0 });
      }).catch(() => undefined);
    }, 400) : null;
    return () => { if (initialCaptureZoomTimer) clearTimeout(initialCaptureZoomTimer); };
  }, [captureActive, routeBounds]);

  const mapStyle = useMemo<StyleSpecification>(() => {
    const localTileTemplate = `${new Directory(Paths.document, 'osm-tiles').uri.replace(/\/$/, '')}/{z}/{x}/{y}.png`;
    const tiles = source === 'offline' && localTilesAvailable ? [localTileTemplate, OSM_TILE_URL] : [OSM_TILE_URL];
    return {
      version: 8 as const,
      sources: {
        osm: { type: 'raster' as const, tiles, tileSize: 256, attribution: OSM_ATTRIBUTION },
      },
      layers: [{ id: 'osm-raster', type: 'raster' as const, source: 'osm' }],
    };
  }, [localTilesAvailable, source]);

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
    return { levels, cached, total, percent: total ? Math.floor(cached * 100 / total) : 100, visibleTiles };
  }, [cachedKeys, capturePlan, currentZoom, viewBounds]);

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
      if (mounted.current) setCachedKeys(result.cachedKeys);
    } catch (refreshError) {
      console.warn('Could not refresh cached tile counts:', refreshError);
    }
  }, [capturePlan]);

  const cacheVisibleTiles = useCallback(async () => {
    if (!captureStats || cachingVisible || captureStats.visibleTiles.length === 0) return;
    const missing = captureStats.visibleTiles.filter(tile => !cachedKeys.has(tileCacheKey(tile.z, tile.x, tile.y)));
    if (missing.length === 0) {
      setSnackbar('当前视野的路线地图已缓存');
      return;
    }
    setCachingVisible(true);
    const controller = new AbortController();
    abortController.current = controller;
    let nextIndex = 0;
    let cachedCount = 0;
    const worker = async () => {
      while (!controller.signal.aborted) {
        const index = nextIndex++;
        if (index >= missing.length) return;
        try {
          await cacheOfflineTileFromUrl(missing[index], controller.signal);
          cachedCount += 1;
          if (mounted.current) setCachedKeys(previous => new Set([...previous, tileCacheKey(missing[index].z, missing[index].x, missing[index].y)]));
        } catch (downloadError) {
          if (!controller.signal.aborted) console.warn('Could not cache a visible tile:', downloadError);
        }
      }
    };
    try {
      await Promise.all([worker(), worker()]);
      if (mounted.current) {
        if (cachedCount > 0) setLocalTilesAvailable(true);
        setSnackbar(controller.signal.aborted ? '地图缓存已停止' : `已缓存当前视野 ${cachedCount} 张地图`);
      }
    } finally {
      if (abortController.current === controller) abortController.current = null;
      if (mounted.current) setCachingVisible(false);
    }
  }, [cachedKeys, cachingVisible, captureStats]);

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
      setSnackbar('离线地图包已保存');
    } catch (saveError) {
      console.warn('Could not save offline map package:', saveError);
      setSnackbar(i18n.t('offline_download_error'));
    } finally {
      if (mounted.current) setSavingOfflineMap(false);
    }
  };

  const handleStartHikeRecording = async () => {
    if (hikeBusy) return;
    setHikeBusy(true);
    try {
      let activeRoutePayload = null;
      if (validRouteId && geoJsonData) {
        try {
          activeRoutePayload = buildWearRoutePayload(numericRouteId, title || i18n.t('route_label'), geoJsonData);
        } catch (payloadError) {
          console.warn('Could not build the off-route reference for this hike:', payloadError);
        }
      }
      setHikeState(await startHikeRecording(activeRoutePayload));
    } catch (startError) {
      const message = startError instanceof Error ? startError.message : '';
      setSnackbar(message.includes('Background location permission')
        ? i18n.t('hike_background_permission_required')
        : message.includes('Location permission')
          ? i18n.t('hike_location_permission_required')
          : message || i18n.t('hike_start_error'));
    } finally {
      setHikeBusy(false);
    }
  };

  const handlePauseOrResumeHike = async () => {
    if (hikeBusy) return;
    setHikeBusy(true);
    try {
      setHikeState(hikeState.status === 'recording'
        ? await pauseHikeRecording()
        : await resumeHikeRecording());
    } catch (recordingError) {
      const message = recordingError instanceof Error ? recordingError.message : '';
      setSnackbar(message.includes('Background location permission')
        ? i18n.t('hike_background_permission_required')
        : message || i18n.t('hike_start_error'));
    } finally {
      setHikeBusy(false);
    }
  };

  const handleStopHikeRecording = async () => {
    if (hikeBusy) return;
    setHikeBusy(true);
    try {
      const points = await stopHikeRecording();
      setHikeState(await loadHikeRecorderState());
      if (points.length < 2) {
        setSnackbar(i18n.t('hike_export_minimum_points'));
        return;
      }
      const exportTitle = `${title || i18n.t('hike_recording')} ${new Date().toLocaleDateString()}`;
      const geojson = trackPointsToGeoJson(points, exportTitle);
      const gpx = buildStandardGpx(geojson, { title: exportTitle });
      await downloadFile(gpx, createRouteFilename(validRouteId ? numericRouteId : 0, exportTitle, 'gpx'), 'application/gpx+xml');
      setSnackbar(i18n.t('hike_exported'));
    } catch (stopError) {
      console.warn('Could not finish or export hike recording:', stopError);
      setSnackbar(stopError instanceof Error ? stopError.message : i18n.t('detail_export_error'));
    } finally {
      setHikeBusy(false);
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
  const hikeSummary = summarizeHikeTrack(hikeState.points);
  const hikeElapsedEndMs = hikeState.status === 'recording'
    ? hikeNowMs
    : hikeState.points[hikeState.points.length - 1]?.timestampMs ?? hikeState.startedAtMs ?? hikeNowMs;
  const hikeElapsedMs = hikeState.startedAtMs === null ? 0 : Math.max(0, hikeElapsedEndMs - hikeState.startedAtMs);
  const hikeElapsedLabel = [
    Math.floor(hikeElapsedMs / 3_600_000),
    Math.floor((hikeElapsedMs % 3_600_000) / 60_000),
    Math.floor((hikeElapsedMs % 60_000) / 1_000),
  ].map(value => String(value).padStart(2, '0')).join(':');
  const hikeDistanceLabel = hikeSummary.distanceM < 1_000
    ? `${Math.round(hikeSummary.distanceM)} m`
    : `${(hikeSummary.distanceM / 1_000).toFixed(2)} km`;

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        mapStyle={mapStyle}
        style={StyleSheet.absoluteFill}
        scaleBar={false}
        onRegionDidChange={handleRegionDidChange}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{ center: routeBounds?.center ?? [0, 20], zoom: 2 }}
          maxZoom={18}
        />
        <GeoJSONSource id="route-geometry" data={geoJsonData}>
          <Layer
            id="route-line"
            type="line"
            filter={['in', ['geometry-type'], 'LineString']}
            paint={{ 'line-color': theme.colors.primary, 'line-width': 4 } as any}
          />
          <Layer
            id="route-waypoints"
            type="circle"
            filter={['in', ['geometry-type'], 'Point']}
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

      {captureActive && captureStats && (
        <>
          <Surface style={[styles.captureHud, { top: insets.top + 68, backgroundColor: theme.colors.surface }]} elevation={3}>
            <View style={styles.captureHeader}>
              <Text variant="titleSmall" numberOfLines={1} style={styles.captureTitle}>{title || i18n.t('route_label')}</Text>
              <Surface style={styles.zoomBadge} elevation={0}><Text variant="labelMedium">地图 z{currentZoom}</Text></Surface>
              <IconButton icon="refresh" size={19} onPress={handleRefreshTiles} accessibilityLabel={i18n.t('retry')} />
              <IconButton icon={captureHudExpanded ? 'chevron-up' : 'chevron-down'} size={19} onPress={() => setCaptureHudExpanded(value => !value)} accessibilityLabel={captureHudExpanded ? '收起图层进度' : '展开图层进度'} />
            </View>
            <View style={styles.progressRow}>
              <Text variant="labelSmall">{captureStats.percent}%</Text>
              <ProgressBar progress={captureStats.total ? captureStats.cached / captureStats.total : 1} color={theme.colors.primary} style={styles.progressBar} />
              <Text variant="labelSmall">{captureStats.cached}/{captureStats.total}</Text>
            </View>
            {captureHudExpanded && (
              <View style={styles.levelsRow}>
                {captureStats.levels.map(level => {
                  const color = level.complete ? '#238a4d' : theme.colors.onSurfaceVariant;
                  return (
                    <Pressable key={level.zoom} onPress={() => moveToLevel(level)} style={[styles.levelPill, { backgroundColor: theme.colors.surfaceVariant }]}>
                      <Text variant="labelSmall" numberOfLines={1} style={{ color }}>{level.complete ? '✓' : '●'} z{level.zoom} {level.cached}/{level.total}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </Surface>
          <View style={[styles.captureActions, { bottom: captureBottom + 62 }]}>
            <IconButton icon="minus" size={20} mode="contained-tonal" onPress={() => zoomBy(-1)} accessibilityLabel="缩小一级" />
            <IconButton icon="plus" size={20} mode="contained-tonal" onPress={() => zoomBy(1)} accessibilityLabel="放大一级" />
            <Button mode="contained-tonal" icon="download" compact loading={cachingVisible} disabled={cachingVisible || captureStats.visibleTiles.length === 0} onPress={cacheVisibleTiles}>
              缓存当前视野
            </Button>
          </View>
          <Button mode="contained" style={[styles.saveButton, { bottom: captureBottom }]} onPress={openSaveDialog}>
            保存离线地图包 {captureStatsLabel}
          </Button>
        </>
      )}

      {mode !== 'offline-capture' && isHikeRecorderSupported() && (
        <Surface style={[styles.hikeHud, { bottom: Math.max(16, insets.bottom + 12), backgroundColor: theme.colors.surface }]} elevation={3}>
          <View style={styles.hikeHudHeader}>
            <Text variant="titleSmall" style={styles.hikeHudTitle}>{i18n.t('hike_recording')}</Text>
            {hikeState.isOffRoute && (
              <Chip compact icon="alert" style={styles.offRouteChip} textStyle={styles.offRouteChipText}>
                {i18n.t('hike_off_route', { distance: Math.round(hikeState.offRouteDistanceM ?? 0) })}
              </Chip>
            )}
          </View>
          {hikeState.status === 'idle' ? (
            <Button mode="contained" compact icon="record-circle-outline" loading={hikeBusy} disabled={hikeBusy} onPress={() => void handleStartHikeRecording()}>
              {i18n.t('hike_start')}
            </Button>
          ) : (
            <>
              <Text variant="labelMedium" style={styles.hikeStats}>
                {hikeElapsedLabel} · {hikeDistanceLabel} · {i18n.t('hike_points', { count: hikeSummary.pointCount })}
              </Text>
              <View style={styles.hikeButtons}>
                <Button mode="outlined" compact icon={hikeState.status === 'recording' ? 'pause' : 'play'} loading={hikeBusy} disabled={hikeBusy} onPress={() => void handlePauseOrResumeHike()}>
                  {hikeState.status === 'recording' ? i18n.t('hike_pause') : i18n.t('hike_resume')}
                </Button>
                <Button mode="contained" compact icon="stop" disabled={hikeBusy} onPress={() => void handleStopHikeRecording()}>
                  {i18n.t('hike_stop')}
                </Button>
              </View>
            </>
          )}
        </Surface>
      )}

      {isOfflineFallback && <Surface style={[styles.fallbackBanner, { top: insets.top + 68, backgroundColor: theme.colors.surface }]}><Text variant="labelMedium">{i18n.t('map_offline_fallback', { defaultValue: 'Using the saved offline route.' })}</Text></Surface>}
      {error ? <Snackbar visible onDismiss={() => setError(null)}>{error}</Snackbar> : null}
      {snackbar ? <Snackbar visible onDismiss={() => setSnackbar('')} action={snackbar.includes('已保存') ? { label: '查看离线地图', onPress: () => router.push('/app/offline') } : undefined}>{snackbar}</Snackbar> : null}

      <Portal>
        <Dialog visible={saveDialogVisible} onDismiss={() => setSaveDialogVisible(false)}>
          <Dialog.Title>保存离线地图包</Dialog.Title>
          <Dialog.Content>
            <TextInput label="地图包名称" value={saveTitle} onChangeText={setSaveTitle} mode="outlined" />
            {captureStats && captureStats.percent < 100 && (
              <Text variant="bodySmall" style={styles.partialWarning}>目前已缓存 {captureStats.percent}%，地图包会保留已下载部分，缺少的地图可之后继续缓存。</Text>
            )}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setSaveDialogVisible(false)}>{i18n.t('cancel')}</Button>
            <Button loading={savingOfflineMap} disabled={savingOfflineMap || !saveTitle.trim()} onPress={confirmSaveOfflineMap}>{i18n.t('save')}</Button>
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
  captureHud: { position: 'absolute', left: 12, right: 12, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 14, zIndex: 8 },
  captureHeader: { minHeight: 38, flexDirection: 'row', alignItems: 'center' },
  captureTitle: { flex: 1, marginLeft: 6 },
  zoomBadge: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: 'rgba(128,128,128,0.14)' },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, paddingBottom: 5 },
  progressBar: { flex: 1, height: 7, borderRadius: 8 },
  levelsRow: { flexDirection: 'row', gap: 4, paddingHorizontal: 2, paddingBottom: 5 },
  levelPill: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', paddingVertical: 7, paddingHorizontal: 2, borderRadius: 999 },
  captureActions: { position: 'absolute', right: 10, zIndex: 8, flexDirection: 'row', alignItems: 'center', gap: 2 },
  saveButton: { position: 'absolute', left: 16, right: 16, zIndex: 8 },
  fallbackBanner: { position: 'absolute', left: 80, right: 80, padding: 10, borderRadius: 10, alignItems: 'center' },
  hikeHud: { position: 'absolute', left: 12, right: 12, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 14, zIndex: 8 },
  hikeHudHeader: { minHeight: 30, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  hikeHudTitle: { flex: 1 },
  hikeStats: { marginTop: 1, marginBottom: 6 },
  hikeButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  offRouteChip: { backgroundColor: '#ffe4dc', maxWidth: '72%' },
  offRouteChipText: { color: '#8a280e' },
  partialWarning: { marginTop: spacing.sm },
});

export default MapScreen;
