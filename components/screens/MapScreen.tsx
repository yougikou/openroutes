import React, { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet, Platform, Linking, Alert, ScrollView } from 'react-native';
import { ActivityIndicator, FAB, Text, useTheme, Button, IconButton, Surface, Dialog, Portal, ProgressBar, Snackbar, TextInput, Chip } from 'react-native-paper';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import i18n from '../i18n/i18n';
import { radii, spacing } from '../designTokens';
import { convertBlobUrlToRawUrl } from '../../utils/url';
import { computeOfflineTilesForRoute, getOfflineRouteGeoJson, inspectCachedTiles, saveOfflineMap } from '../../utils/offlineMapUtils';
import { findNearestMissingTile, pickNextIncompleteLevel, summarizeOfflineLevels, tileBoundsLatLng, tileCacheKey } from '../../utils/offlineTileCoverage';
import type { OfflineLevelProgress, OfflineTile } from '../../utils/offlineTileCoverage';
import { getCachedRouteDetail, cacheRouteDetail } from '../../utils/RouteCache';
import { fetchIssueById } from '../apis/GitHubAPI';
import { readData } from '../apis/StorageAPI';
import { trackRouteOpen } from '../../utils/analytics';
import type { FeatureCollection } from 'geojson';

const LEAFLET_CSS_HREF = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';

// Only import Leaflet modules on Web to avoid Metro bundler issues on Native
let MapContainer: any, TileLayer: any, GeoJSON: any, CircleMarker: any, Circle: any, Popup: any, Marker: any, Rectangle: any, useMap: any, L: any;

interface DeviceOrientationEventiOS extends DeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
  webkitCompassHeading?: number;
}

if (Platform.OS === 'web') {
  // Ensure we are in a browser environment before requiring Leaflet
  if (typeof window !== 'undefined') {
    try {
      const ReactLeaflet = require('react-leaflet');
      MapContainer = ReactLeaflet.MapContainer;
      TileLayer = ReactLeaflet.TileLayer;
      GeoJSON = ReactLeaflet.GeoJSON;
      CircleMarker = ReactLeaflet.CircleMarker;
      Circle = ReactLeaflet.Circle;
      Popup = ReactLeaflet.Popup;
      Marker = ReactLeaflet.Marker;
      Rectangle = ReactLeaflet.Rectangle;
      useMap = ReactLeaflet.useMap;
      L = require('leaflet');
      // leaflet.offline removed in favor of Service Worker + Cache API
    } catch (e) {
      console.warn("Failed to load Leaflet modules", e);
    }
  }
}

const UserLocationMarker = ({ userLocation, heading }: { userLocation: Location.LocationObject, heading?: number | null }) => {
  const markerRef = React.useRef<any>(null);
  const accuracyCircleRef = React.useRef<any>(null);
  const headingMarkerRef = React.useRef<any>(null);
  const requestRef = React.useRef<number | null>(null);

  useEffect(() => {
    if (!userLocation) return;

    const duration = 1000; // ms
    const startTime = performance.now();

    // Get start position from map instance if available, else use userLocation
    // We try to use the current visual position to ensure smooth transition
    const startLatLng = markerRef.current ? markerRef.current.getLatLng() : { lat: userLocation.coords.latitude, lng: userLocation.coords.longitude };
    const startLat = startLatLng.lat;
    const startLng = startLatLng.lng;

    const endLat = userLocation.coords.latitude;
    const endLng = userLocation.coords.longitude;
    const endAccuracy = userLocation.coords.accuracy || 0;

    // Check distance to avoid animating across the world on first load or huge jumps
    const dist = Math.sqrt(Math.pow(endLat - startLat, 2) + Math.pow(endLng - startLng, 2));
    if (dist > 0.05) { // If jumped > ~5km (roughly), don't animate, just set.
      if (markerRef.current) markerRef.current.setLatLng([endLat, endLng]);
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.setLatLng([endLat, endLng]);
        accuracyCircleRef.current.setRadius(endAccuracy);
      }
      if (headingMarkerRef.current) {
        headingMarkerRef.current.setLatLng([endLat, endLng]);
      }
      return;
    }

    const animate = (time: number) => {
      const elapsed = time - startTime;
      const t = Math.min(elapsed / duration, 1); // 0 to 1

      // Linear interpolation
      const currentLat = startLat + (endLat - startLat) * t;
      const currentLng = startLng + (endLng - startLng) * t;

      if (markerRef.current) {
        markerRef.current.setLatLng([currentLat, currentLng]);
      }
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.setLatLng([currentLat, currentLng]);
        accuracyCircleRef.current.setRadius(endAccuracy);
      }
      if (headingMarkerRef.current) {
        headingMarkerRef.current.setLatLng([currentLat, currentLng]);
      }

      if (t < 1) {
        requestRef.current = requestAnimationFrame(animate);
      }
    };

    requestRef.current = requestAnimationFrame(animate);

    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [userLocation]);

  useEffect(() => {
    if (headingMarkerRef.current && heading != null) {
       const el = headingMarkerRef.current.getElement();
       if (el) {
          const inner = el.querySelector('.heading-arrow');
          if (inner) {
             (inner as HTMLElement).style.transform = `rotate(${heading}deg)`;
          }
       }
    }
  }, [heading]);

  const headingIcon = React.useMemo(() => {
     if (!L) return null;
     return L.divIcon({
        className: '',
        iconSize: [80, 80],
        iconAnchor: [40, 40],
        html: `<div class="heading-arrow" style="width: 80px; height: 80px; display: flex; justify-content: center; align-items: center; transform-origin: center; pointer-events: none;">
                 <svg width="80" height="80" viewBox="0 0 80 80" fill="none" style="display:block;">
                   <defs>
                     <radialGradient id="fanGradient" cx="40" cy="40" r="40" gradientUnits="userSpaceOnUse">
                       <stop offset="0%" stop-color="#4285F4" stop-opacity="0.5" />
                       <stop offset="100%" stop-color="#4285F4" stop-opacity="0" />
                     </radialGradient>
                   </defs>
                   <path d="M40 40 L17 7 A 40 40 0 0 1 63 7 Z" fill="url(#fanGradient)" />
                 </svg>
               </div>`
     });
  }, []);

  if (!userLocation) return null;

  return (
    <>
      <Circle
        ref={accuracyCircleRef}
        center={[userLocation.coords.latitude, userLocation.coords.longitude]}
        radius={userLocation.coords.accuracy || 0}
        pathOptions={{ color: '#4285F4', fillColor: '#4285F4', fillOpacity: 0.2, stroke: false }}
      />
      {heading != null && headingIcon && (
         <Marker
           ref={headingMarkerRef}
           position={[userLocation.coords.latitude, userLocation.coords.longitude]}
           icon={headingIcon}
           zIndexOffset={0}
         />
      )}
      <CircleMarker
        ref={markerRef}
        center={[userLocation.coords.latitude, userLocation.coords.longitude]}
        radius={8}
        pathOptions={{ color: 'white', fillColor: '#4285F4', fillOpacity: 1, weight: 2 }}
      >
        <Popup>You are here</Popup>
      </CircleMarker>
    </>
  );
};

const cleanPosition = (position: unknown): [number, number] | null => {
  if (!Array.isArray(position) || position.length < 2 ||
      !Number.isFinite(position[0]) || !Number.isFinite(position[1]) ||
      Math.abs(position[0]) > 180 || Math.abs(position[1]) > 90) return null;
  return [position[0], position[1]];
};

function cleanLine(coordinates: unknown): [number, number][] | null {
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  const positions = coordinates.map(cleanPosition);
  if (positions.some(position => position === null)) return null;
  return positions as [number, number][];
}

function cleanGeometry(geometry: any, hasTrack: { value: boolean }): any | null {
  if (!geometry || typeof geometry !== 'object') return null;
  const coordinates = geometry.coordinates;
  switch (geometry.type) {
    case 'Point': {
      const position = cleanPosition(coordinates);
      return position ? { type: 'Point', coordinates: position } : null;
    }
    case 'MultiPoint': {
      if (!Array.isArray(coordinates)) return null;
      const positions = coordinates.map(cleanPosition).filter(Boolean);
      return positions.length ? { type: 'MultiPoint', coordinates: positions } : null;
    }
    case 'LineString': {
      const line = cleanLine(coordinates);
      if (!line) return null;
      hasTrack.value = true;
      return { type: 'LineString', coordinates: line };
    }
    case 'MultiLineString': {
      if (!Array.isArray(coordinates)) return null;
      const lines = coordinates.map(cleanLine).filter(Boolean);
      if (lines.length === 0) return null;
      hasTrack.value = true;
      return { type: 'MultiLineString', coordinates: lines };
    }
    case 'GeometryCollection': {
      if (!Array.isArray(geometry.geometries)) return null;
      const geometries = geometry.geometries
        .map((child: any) => cleanGeometry(child, hasTrack))
        .filter(Boolean);
      return geometries.length ? { type: 'GeometryCollection', geometries } : null;
    }
    // Polygon helpers are not needed to draw the route and may be malformed in historical exports.
    case 'Polygon':
    case 'MultiPolygon':
    default:
      return null;
  }
}

function cleanRoute(data: any) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) return null;
  const hasTrack = { value: false };
  const features = data.features.flatMap((feature: any) => {
    if (feature?.type !== 'Feature') return [];
    const geometry = cleanGeometry(feature.geometry, hasTrack);
    return geometry ? [{ ...feature, geometry }] : [];
  });
  return hasTrack.value ? { ...data, features } : null;
}

const FitBounds = ({ layer, data, attempt, once = false, fitKey = '', maxZoom = 18 }: { layer: React.RefObject<any>, data: any, attempt: number, once?: boolean, fitKey?: string, maxZoom?: number }) => {
  const map = useMap();
  const fittedKey = React.useRef<string | null>(null);
  useEffect(() => {
    if (once && fittedKey.current === fitKey) return;
    const bounds = layer.current?.getBounds();
    if (bounds?.isValid()) {
      map.fitBounds(bounds, { paddingTopLeft: [48, 96], paddingBottomRight: [48, 140], maxZoom });
      if (once) fittedKey.current = fitKey;
    }
  }, [layer, map, data, attempt, once, fitKey]);
  return null;
};

interface CaptureViewBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

const CaptureMapEvents = ({ onZoomChange, onViewBoundsChange, onInspect }: {
  onZoomChange: (zoom: number) => void;
  onViewBoundsChange: (bounds: CaptureViewBounds) => void;
  onInspect: () => void;
}) => {
  const map = useMap();
  useEffect(() => {
    let quickTimer: ReturnType<typeof setTimeout> | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let longSettleTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleInspection = () => {
      if (quickTimer) clearTimeout(quickTimer);
      if (settleTimer) clearTimeout(settleTimer);
      if (longSettleTimer) clearTimeout(longSettleTimer);
      quickTimer = setTimeout(onInspect, 300);
      settleTimer = setTimeout(onInspect, 900);
      longSettleTimer = setTimeout(onInspect, 2000);
    };
    const updateView = () => {
      onZoomChange(Math.round(map.getZoom()));
      const bounds = map.getBounds();
      onViewBoundsChange({
        north: bounds.getNorth(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        west: bounds.getWest(),
      });
      scheduleInspection();
    };
    updateView();
    map.on('moveend zoomend', updateView);
    map.on('tileload', scheduleInspection);
    const tileLayers: any[] = [];
    map.eachLayer((layer: any) => {
      if (typeof layer?.on !== 'function') return;
      layer.on('tileload', scheduleInspection);
      tileLayers.push(layer);
    });
    return () => {
      map.off('moveend zoomend', updateView);
      map.off('tileload', scheduleInspection);
      tileLayers.forEach(layer => layer.off('tileload', scheduleInspection));
      if (quickTimer) clearTimeout(quickTimer);
      if (settleTimer) clearTimeout(settleTimer);
      if (longSettleTimer) clearTimeout(longSettleTimer);
    };
  }, [map, onZoomChange, onViewBoundsChange, onInspect]);
  return null;
};

const formatDefaultOfflineTitle = (baseTitle: string): string => {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${baseTitle} ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
};

type TileBoundsLatLng = ReturnType<typeof tileBoundsLatLng>;

const tileIntersectsView = (tileBounds: TileBoundsLatLng, view: CaptureViewBounds | null): boolean => {
  if (!view) return false;
  const [[south, west], [north, east]] = tileBounds;
  const latitudePad = Math.max((view.north - view.south) * 0.12, 0.001);
  const longitudePad = Math.max((view.east - view.west) * 0.12, 0.001);
  const viewSouth = view.south - latitudePad;
  const viewNorth = view.north + latitudePad;
  if (north < viewSouth || south > viewNorth) return false;
  const viewWest = view.west - longitudePad;
  const viewEast = view.east + longitudePad;
  return [-360, 0, 360].some(offset => east + offset >= viewWest && west + offset <= viewEast);
};

interface MapScreenProps {
  url?: string;
  title?: string;
  source?: string;
  standalone?: string;
  routeId?: string;
  mode?: string;
}

const MapScreen: React.FC<MapScreenProps> = ({ url, title, source, standalone, routeId, mode }) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [geoJsonData, setGeoJsonData] = useState<any>(null);
  const [userLocation, setUserLocation] = useState<Location.LocationObject | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isOfflineFallback, setIsOfflineFallback] = useState(false);
  const [mapInstance, setMapInstance] = useState<any>(null);
  const trackedRouteId = React.useRef<string | null>(null);
  const numericRouteId = Number(routeId);
  const validRouteId = Number.isSafeInteger(numericRouteId) && numericRouteId >= 1;
  const captureRequested = Platform.OS === 'web' && mode === 'offline-capture' && validRouteId;
  const [targetMaxZoom, setTargetMaxZoom] = useState<15 | 16>(15);
  const [capturePlan, setCapturePlan] = useState<{ tiles: OfflineTile[]; minZoom: number; maxZoom: number } | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [cachedKeys, setCachedKeys] = useState<Set<string>>(new Set());
  const [currentZoom, setCurrentZoom] = useState(0);
  const [viewBounds, setViewBounds] = useState<CaptureViewBounds | null>(null);
  const [captureHudExpanded, setCaptureHudExpanded] = useState(true);
  const [serviceWorkerReady, setServiceWorkerReady] = useState(false);
  const [captureHudHeight, setCaptureHudHeight] = useState(0);
  const [saveDialogVisible, setSaveDialogVisible] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [savingOfflineMap, setSavingOfflineMap] = useState(false);
  const [saveSnackbarVisible, setSaveSnackbarVisible] = useState(false);
  const [saveSnackbarText, setSaveSnackbarText] = useState('');
  const inspectionSequence = React.useRef(0);
  const mountedRef = React.useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      inspectionSequence.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!geoJsonData || !routeId || (source === 'detail' && standalone !== 'true')) return;
    if (trackedRouteId.current === routeId) return;
    trackedRouteId.current = routeId;
    const routeSource = standalone === 'true'
      ? 'shared_map'
      : source === 'home' || source === 'offline'
        ? source
        : 'map';
    trackRouteOpen(routeId, title ?? '', routeSource);
  }, [geoJsonData, routeId, source, standalone, title]);

  const layer = React.useRef<any>(null);
  const [attempt, retry] = React.useReducer(count => count + 1, 0);
  const [cssAttempt, retryCss] = React.useReducer(count => count + 1, 0);
  const [cssFailed, setCssFailed] = useState(false);
  const routeStyle = React.useMemo(() => ({ color: theme.colors.primary, weight: 4 }), [theme.colors.primary]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    setCssFailed(false);
    const existing = document.querySelector<HTMLLinkElement>(`link[href="${LEAFLET_CSS_HREF}"]`);
    const link = existing ?? document.createElement('link');
    const onError = () => {
      setCssFailed(true);
      link.remove();
    };
    const onLoad = () => setCssFailed(false);
    link.addEventListener('error', onError);
    link.addEventListener('load', onLoad);
    if (!existing) {
      link.rel = 'stylesheet';
      link.href = LEAFLET_CSS_HREF;
      document.head.appendChild(link);
    }
    return () => {
      link.removeEventListener('error', onError);
      link.removeEventListener('load', onLoad);
    };
  }, [cssAttempt]);

  // Fetch GeoJSON
  useEffect(() => {
    let cancelled = false;
    const fetchData = async () => {
      setLoading(true);
      setError(null);
      setGeoJsonData(null);
      setIsOfflineFallback(false);
      const readLocal = () => getOfflineRouteGeoJson(Number(routeId));
      try {
        let usedOfflineFallback = false;
        let data = source === 'offline' && routeId ? await readLocal() : null;
        if (data) usedOfflineFallback = true;
        if (!data) {
          try {
            if (!url) throw new Error('Missing route URL');
            const response = await fetch(convertBlobUrlToRawUrl(url));
            if (!response.ok) throw new Error('Failed to fetch GeoJSON');
            data = await response.json();
          } catch (err) {
            if (!routeId || source === 'offline' || cancelled) throw err;
            data = await readLocal();
            if (!data) throw err;
            usedOfflineFallback = true;
          }
        }
        if (cancelled) return;
        const cleanedData = cleanRoute(data);
        if (cleanedData) {
          setGeoJsonData(cleanedData);
          setIsOfflineFallback(usedOfflineFallback);
        } else {
          setError(i18n.t('map_route_invalid', { defaultValue: 'No valid route track found.' }));
        }
      } catch (err) {
        console.error(err);
        if (!cancelled) setError(i18n.t('map_load_failed', { defaultValue: 'Failed to load route map.' }));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void fetchData();
    return () => { cancelled = true; };
  }, [url, routeId, source, attempt]);

  const captureActive = captureRequested && !!geoJsonData;
  React.useLayoutEffect(() => {
    inspectionSequence.current += 1;
  }, [captureActive, geoJsonData, targetMaxZoom]);

  useEffect(() => {
    const sequence = ++inspectionSequence.current;
    if (!captureActive || !geoJsonData) {
      setCapturePlan(null);
      setCaptureError(null);
      setCachedKeys(new Set());
      return;
    }
    try {
      if (!L) throw new Error('Leaflet is unavailable to calculate map coverage.');
      const bounds = L.geoJSON(geoJsonData).getBounds();
      if (!bounds.isValid()) throw new Error('The route does not contain valid map coordinates.');
      const plan = computeOfflineTilesForRoute(geoJsonData as FeatureCollection, bounds, targetMaxZoom);
      setCapturePlan(plan);
      const planKeys = new Set(plan.tiles.map(tile => tileCacheKey(tile.z, tile.x, tile.y)));
      setCachedKeys(previous => new Set([...previous].filter(key => planKeys.has(key))));
      setCaptureError(null);
      void inspectCachedTiles(plan.tiles, { includeSize: false }).then(result => {
        if (mountedRef.current && sequence === inspectionSequence.current) setCachedKeys(result.cachedKeys);
      }).catch(error => console.warn('Could not inspect cached map tiles:', error));
    } catch (error) {
      console.error('Could not calculate offline map coverage:', error);
      setCapturePlan(null);
      setCachedKeys(new Set());
      setCaptureError(i18n.t('map_route_invalid'));
    }
  }, [captureActive, geoJsonData, targetMaxZoom]);

  const handleCaptureZoomChange = useCallback((zoom: number) => setCurrentZoom(zoom), []);
  const handleCaptureViewBoundsChange = useCallback((bounds: CaptureViewBounds) => setViewBounds(bounds), []);
  const handleCaptureInspect = useCallback(async () => {
    if (!capturePlan) return;
    const sequence = ++inspectionSequence.current;
    try {
      const result = await inspectCachedTiles(capturePlan.tiles, { includeSize: false });
      if (mountedRef.current && sequence === inspectionSequence.current) setCachedKeys(result.cachedKeys);
    } catch (error) {
      console.warn('Could not inspect cached map tiles:', error);
    }
  }, [capturePlan]);

  useEffect(() => {
    if (!captureActive || Platform.OS !== 'web' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      setServiceWorkerReady(false);
      return;
    }
    const updateController = () => setServiceWorkerReady(!!navigator.serviceWorker.controller);
    updateController();
    navigator.serviceWorker.addEventListener('controllerchange', updateController);
    return () => navigator.serviceWorker.removeEventListener('controllerchange', updateController);
  }, [captureActive]);

  useEffect(() => {
    if (!captureActive || Platform.OS !== 'web' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const onServiceWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'OPENROUTES_TILE_CACHED') return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void handleCaptureInspect();
      }, 180);
    };
    navigator.serviceWorker.addEventListener('message', onServiceWorkerMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onServiceWorkerMessage);
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [captureActive, handleCaptureInspect]);

  const openSaveDialog = () => {
    setSaveTitle(formatDefaultOfflineTitle(title || i18n.t('route_label')));
    setSaveDialogVisible(true);
  };

  const confirmSaveOfflineMap = async () => {
    if (!capturePlan || !routeId || !saveTitle.trim() || savingOfflineMap) return;
    setSavingOfflineMap(true);
    try {
      const issueNumber = Number(routeId);
      let route = getCachedRouteDetail(issueNumber);
      if (!route) {
        route = await fetchIssueById(issueNumber, await readData('github_access_token'));
        cacheRouteDetail(route);
      }
      if (!mountedRef.current) return;
      const cacheSnapshot = await inspectCachedTiles(capturePlan.tiles, { includeSize: true });
      if (!mountedRef.current) return;
      setCachedKeys(cacheSnapshot.cachedKeys);
      await saveOfflineMap(route, () => undefined, {
        customTitle: saveTitle,
        geojsonData: geoJsonData as FeatureCollection,
        tiles: capturePlan.tiles,
        minZoom: capturePlan.minZoom,
        maxZoom: capturePlan.maxZoom,
        cachedUrls: cacheSnapshot.cachedUrls,
        totalSize: cacheSnapshot.totalSize,
      });
      if (mountedRef.current) {
        setSaveDialogVisible(false);
        setSaveSnackbarText(i18n.t('offline_download_success'));
        setSaveSnackbarVisible(true);
      }
    } catch (error) {
      console.error('Could not save offline map package:', error);
      if (mountedRef.current) {
        setSaveSnackbarText(i18n.t('offline_download_error'));
        setSaveSnackbarVisible(true);
      }
    } finally {
      if (mountedRef.current) setSavingOfflineMap(false);
    }
  };

  const captureTileBounds = React.useMemo(() => {
    const bounds = new Map<string, TileBoundsLatLng>();
    for (const tile of capturePlan?.tiles ?? []) {
      bounds.set(tileCacheKey(tile.z, tile.x, tile.y), tileBoundsLatLng(tile.x, tile.y, tile.z));
    }
    return bounds;
  }, [capturePlan]);

  const captureStats = React.useMemo(() => {
    if (!capturePlan) return null;
    const levels = summarizeOfflineLevels(capturePlan.tiles, cachedKeys);
    const total = capturePlan.tiles.length;
    const cached = capturePlan.tiles.reduce((count, tile) =>
      count + (cachedKeys.has(tileCacheKey(tile.z, tile.x, tile.y)) ? 1 : 0), 0);
    const percent = total === 0 ? 100 : Math.min(100, Math.floor(cached * 100 / total));
    const currentZoomInRange = currentZoom >= capturePlan.minZoom && currentZoom <= capturePlan.maxZoom;
    const currentLevel = levels.find(level => level.zoom === currentZoom) ?? null;
    const nextLevel = pickNextIncompleteLevel(levels, currentZoom);
    const currentMissing = currentLevel?.remaining ?? 0;
    const currentTiles = capturePlan.tiles.filter(tile => tile.z === currentZoom);
    const visibleTiles = currentZoomInRange
      ? currentTiles.filter(tile => tileIntersectsView(
        captureTileBounds.get(tileCacheKey(tile.z, tile.x, tile.y))!, viewBounds,
      ))
      : [];
    const visibleMissing = visibleTiles.filter(tile => !cachedKeys.has(tileCacheKey(tile.z, tile.x, tile.y))).length;
    return { total, cached, percent, visibleTiles, visibleMissing, currentMissing, currentLevel, nextLevel, levels };
  }, [capturePlan, captureTileBounds, cachedKeys, currentZoom, viewBounds]);

  const captureSaveBottom = Math.max(24, insets.bottom + 16);
  const captureFabBottom = captureSaveBottom + 68;
  const captureSnackbarBottom = captureFabBottom + 48 + spacing.sm;
  const tileCenter = useCallback((tile: OfflineTile): [number, number] => {
    const [[south, west], [north, east]] = tileBoundsLatLng(tile.x, tile.y, tile.z);
    return [(south + north) / 2, (west + east) / 2];
  }, []);
  const moveToLevel = useCallback((level: OfflineLevelProgress, keepZoom = false) => {
    if (!mapInstance || !capturePlan) return;
    const center = mapInstance.getCenter();
    const missing = findNearestMissingTile(capturePlan.tiles, cachedKeys, level.zoom, center.lat, center.lng);
    if (missing) {
      const location = tileCenter(missing);
      if (keepZoom) mapInstance.panTo(location);
      else mapInstance.setView(location, level.zoom);
    } else if (!keepZoom) {
      mapInstance.setZoom(level.zoom);
    }
  }, [mapInstance, capturePlan, cachedKeys, tileCenter]);

  // Track User Location (Background/Auto)
  useEffect(() => {
    let subscription: Location.LocationSubscription | null = null;
    let watchId: number | null = null;

    const startTrackingNative = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          console.warn('Permission to access location was denied');
          return;
        }
        subscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: 1000, distanceInterval: 1 },
          (location) => setUserLocation(location)
        );
      } catch (err) {
        console.warn('Location tracking error:', err);
      }
    };

    if (Platform.OS === 'web') {
      if (typeof navigator !== 'undefined' && navigator.geolocation) {
        watchId = navigator.geolocation.watchPosition(
          (position) => {
            setUserLocation({
              coords: {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
                altitude: position.coords.altitude,
                accuracy: position.coords.accuracy,
                altitudeAccuracy: position.coords.altitudeAccuracy,
                heading: position.coords.heading,
                speed: position.coords.speed,
              },
              timestamp: position.timestamp,
            });
          },
          (error) => {
            console.warn('Geolocation error:', error);
          },
          {
            enableHighAccuracy: true,
            maximumAge: 0,
          }
        );
      }
    } else {
      startTrackingNative();
    }

    return () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
      }
      if (subscription) {
        try {
          subscription.remove();
        } catch (e) {
          console.warn('Failed to remove location subscription', e);
        }
      }
    };
  }, []);

  const handleOpenInBrowser = () => {
    if (Platform.OS === 'web') {
        const currentUrl = new URL(window.location.href);
        // Transform /openroutes/app/map -> /openroutes/view to escape PWA scope
        currentUrl.pathname = currentUrl.pathname.replace(/\/app\/map\/?$/, '/view');

        const link = document.createElement('a');
        link.href = currentUrl.toString();
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    } else {
        if (url) Linking.openURL(convertBlobUrlToRawUrl(url));
    }
  };

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/app/(tabs)/');
    }
  };

  const handleOrientation = useCallback((event: DeviceOrientationEvent) => {
    let compass = 0;
    const iOS = event as DeviceOrientationEventiOS;
    if (iOS.webkitCompassHeading !== undefined && iOS.webkitCompassHeading !== null) {
      compass = iOS.webkitCompassHeading;
    } else if (event.alpha !== null) {
       compass = Math.abs(event.alpha - 360) % 360;
    }
    setHeading(compass);
  }, []);

  useEffect(() => {
    return () => {
      if (Platform.OS === 'web') {
        window.removeEventListener('deviceorientation', handleOrientation);
      }
    };
  }, [handleOrientation]);

  const handleEnableCompass = async () => {
     if (Platform.OS !== 'web') return;

     if (typeof (DeviceOrientationEvent as unknown as DeviceOrientationEventiOS).requestPermission === 'function') {
        try {
           const permission = await (DeviceOrientationEvent as unknown as DeviceOrientationEventiOS).requestPermission!();
           if (permission === 'granted') {
              window.addEventListener('deviceorientation', handleOrientation);
           }
        } catch (error) {
           console.warn('Compass permission error:', error);
        }
     } else {
        window.addEventListener('deviceorientation', handleOrientation);
     }
  };

  const handleLocateMe = async () => {
    if (Platform.OS !== 'web') return;

    handleEnableCompass();

    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        if (Platform.OS === 'web') {
            window.alert('Permission to access location was denied');
        } else {
            Alert.alert('Permission denied', 'Allow location access to see your position.');
        }
        return;
      }

      const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setUserLocation(location);

      if (mapInstance) {
        mapInstance.flyTo([location.coords.latitude, location.coords.longitude], 15);
      }
    } catch (err) {
      console.warn(err);
      if (Platform.OS === 'web') {
          window.alert('Failed to get current location');
      }
    }
  };

  if (Platform.OS !== 'web') {
    return (
      <View style={styles.center}>
        <Text>Map view is currently supported on Web only.</Text>
        <Button mode="contained" onPress={handleBack} style={{marginTop: 20}}>Go Back</Button>
      </View>
    );
  }

  // Guard against server-side rendering where Leaflet is not loaded
  if (Platform.OS === 'web' && (!MapContainer || !TileLayer)) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (error) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.background }]}>
        <Text style={[styles.errorText, { color: theme.colors.error }]}>{error}</Text>
        <Button mode="contained" onPress={() => retry()}>{i18n.t('retry')}</Button>
        {!standalone && (
          <FAB
            icon="arrow-left"
            style={[styles.backFab, { top: 16 + insets.top, backgroundColor: theme.colors.surface }]}
            onPress={handleBack}
            label={i18n.t('back', { defaultValue: 'Back' })}
          />
        )}
      </View>
    );
  }

  return (
    <View style={styles.container}>
       <View style={styles.mapContainer}>
          <MapContainer
            preferCanvas={true}
            center={[0, 0]}
            zoom={2}
            minZoom={1}
            maxZoom={18}
            style={{ width: '100%', height: '100%' }}
            zoomControl={false}
            ref={setMapInstance}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              crossOrigin="anonymous"
            />

            {geoJsonData && <GeoJSON
              ref={layer}
              key={`${routeId ?? ''}-${url ?? ''}-${attempt}`}
              data={geoJsonData}
              style={routeStyle}
              pointToLayer={(_feature: any, latlng: any) => L.circleMarker(latlng, {
                radius: 6,
                color: theme.colors.primary,
                fillColor: theme.colors.primary,
                fillOpacity: 1,
                weight: 2,
              })}
            />}
            {geoJsonData && <FitBounds layer={layer} data={geoJsonData} attempt={attempt} once={captureActive} fitKey={`${routeId ?? ''}-${url ?? ''}`} maxZoom={captureActive ? 15 : 18} />}
            {captureActive && capturePlan && captureStats && <>
              <CaptureMapEvents
                key={`${routeId ?? ''}-${url ?? ''}-${targetMaxZoom}-${attempt}`}
                onZoomChange={handleCaptureZoomChange}
                onViewBoundsChange={handleCaptureViewBoundsChange}
                onInspect={handleCaptureInspect}
              />
              {captureStats.visibleTiles.map(tile => {
                const cached = cachedKeys.has(tileCacheKey(tile.z, tile.x, tile.y));
                return <Rectangle
                  key={tileCacheKey(tile.z, tile.x, tile.y)}
                  bounds={captureTileBounds.get(tileCacheKey(tile.z, tile.x, tile.y))!}
                  pathOptions={cached
                    ? { color: theme.colors.primary, weight: 1, fillColor: theme.colors.primary, fillOpacity: 0.06 }
                    : { color: '#D97706', weight: 1.5, fillColor: '#F59E0B', fillOpacity: 0.16, dashArray: '4 4' }}
                  interactive={false}
                />;
              })}
            </>}

            {userLocation && <UserLocationMarker userLocation={userLocation} heading={heading} />}
          </MapContainer>
       </View>

       {!standalone && (
         <FAB
           icon="arrow-left"
           style={[styles.backFab, { top: 16 + insets.top, backgroundColor: theme.colors.surface }]}
           onPress={handleBack}
           size="small"
         />
       )}

       <FAB
         icon="crosshairs-gps"
         style={[styles.locateFab, { bottom: captureActive ? captureFabBottom : 80 + insets.bottom, backgroundColor: theme.colors.surface }]}
         onPress={handleLocateMe}
         accessibilityLabel="Locate Me"
         size="small"
       />

       {captureActive && <View style={[styles.captureZoomControls, { bottom: captureFabBottom + 48 }]}>
         <IconButton
           icon="plus"
           size={18}
           mode="contained-tonal"
           disabled={!mapInstance || currentZoom >= 18}
           style={[styles.captureZoomButton, { backgroundColor: theme.colors.surface }]}
           accessibilityLabel={i18n.t('offline_zoom_in_accessibility')}
           onPress={() => mapInstance?.zoomIn(1)}
         />
         <IconButton
           icon="minus"
           size={18}
           mode="contained-tonal"
           disabled={!mapInstance || currentZoom <= 1}
           style={[styles.captureZoomButton, { backgroundColor: theme.colors.surface }]}
           accessibilityLabel={i18n.t('offline_zoom_out_accessibility')}
           onPress={() => mapInstance?.zoomOut(1)}
         />
       </View>}

       {!standalone && (
         <FAB
           icon="open-in-new"
         style={[styles.openFab, { bottom: captureActive ? captureFabBottom : 80 + insets.bottom, backgroundColor: theme.colors.surface }]}
           onPress={handleOpenInBrowser}
           size="small"
         />
       )}

       {!captureActive && <View style={[styles.titleContainer, { top: 16 + insets.top, backgroundColor: theme.colors.surfaceVariant }, standalone ? { left: 16 } : undefined]}>
          <Text variant="titleMedium" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant }}>{title || 'Route Map'}</Text>
       </View>}

       {captureActive && <View style={[styles.captureHudPositioner, { top: 68 + insets.top }]}>
         <Surface
           style={[styles.captureHud, { backgroundColor: theme.colors.surface }]}
           elevation={4}
           onLayout={event => {
             const nextHeight = Math.ceil(event.nativeEvent.layout.height);
             setCaptureHudHeight(previous => previous === nextHeight ? previous : nextHeight);
           }}
         >
            <View style={styles.captureHudTopRow}>
              <Text variant="titleSmall" numberOfLines={1} style={[styles.captureHudTitle, { color: theme.colors.onSurface }]}>{title || i18n.t('route_label')}</Text>
              <IconButton icon={captureHudExpanded ? 'chevron-up' : 'chevron-down'} size={20} style={styles.captureHudToggle} accessibilityLabel={i18n.t(captureHudExpanded ? 'offline_hud_collapse' : 'offline_hud_expand')} onPress={() => setCaptureHudExpanded(value => !value)} />
              <IconButton icon="refresh" size={20} style={styles.captureRefresh} disabled={!capturePlan} accessibilityLabel={i18n.t('offline_checking_cache')} onPress={() => void handleCaptureInspect()} />
            </View>
            {captureHudExpanded && <View style={styles.captureZoomRow}>
              <Chip compact selected={targetMaxZoom === 15} disabled={!capturePlan} showSelectedCheck={false} onPress={() => setTargetMaxZoom(15)} style={[styles.zoomChip, { backgroundColor: targetMaxZoom === 15 ? theme.colors.primaryContainer : theme.colors.surfaceVariant, borderColor: targetMaxZoom === 15 ? theme.colors.primary : theme.colors.outlineVariant }]} textStyle={[styles.zoomChipText, { color: targetMaxZoom === 15 ? theme.colors.onPrimaryContainer : theme.colors.onSurfaceVariant, fontWeight: targetMaxZoom === 15 ? '700' : '500' }]}>{i18n.t('offline_zoom_standard')}</Chip>
              <Chip compact selected={targetMaxZoom === 16} disabled={!capturePlan} showSelectedCheck={false} onPress={() => setTargetMaxZoom(16)} style={[styles.zoomChip, { backgroundColor: targetMaxZoom === 16 ? theme.colors.primaryContainer : theme.colors.surfaceVariant, borderColor: targetMaxZoom === 16 ? theme.colors.primary : theme.colors.outlineVariant }]} textStyle={[styles.zoomChipText, { color: targetMaxZoom === 16 ? theme.colors.onPrimaryContainer : theme.colors.onSurfaceVariant, fontWeight: targetMaxZoom === 16 ? '700' : '500' }]}>{i18n.t('offline_zoom_detail')}</Chip>
              {capturePlan && <Surface style={[styles.currentZoomBadge, { backgroundColor: theme.colors.secondaryContainer }]}>
                <Text variant="labelSmall" style={{ color: theme.colors.onSecondaryContainer }}>{i18n.t('offline_active_range', { min: capturePlan.minZoom, max: capturePlan.maxZoom })}</Text>
              </Surface>}
              <Surface style={[styles.currentZoomBadge, { backgroundColor: theme.colors.secondaryContainer }]}>
                <Text variant="labelSmall" style={{ color: theme.colors.onSecondaryContainer }}>{i18n.t('offline_current_zoom', { zoom: currentZoom })}</Text>
              </Surface>
              {capturePlan && capturePlan.maxZoom < targetMaxZoom && <Surface style={[styles.cappedBadge, { backgroundColor: theme.colors.errorContainer }]}>
                <Text variant="labelSmall" style={{ color: theme.colors.onErrorContainer }}>{i18n.t('offline_plan_capped', { zoom: capturePlan.maxZoom })}</Text>
              </Surface>}
            </View>}
            {captureStats && <>
              <View style={styles.captureProgressRow}>
                <Text variant="titleMedium" style={[styles.capturePercent, { color: theme.colors.primary }]}>{captureStats.percent}%</Text>
                <View style={[styles.captureProgressTrack, { backgroundColor: theme.colors.surfaceVariant }]}>
                  <ProgressBar progress={captureStats.percent / 100} color={theme.colors.primary} style={styles.captureProgressBar} />
                </View>
                <Text variant="bodySmall" numberOfLines={1} style={[styles.captureCount, { color: theme.colors.onSurfaceVariant }]}>{captureStats.cached} / {captureStats.total}</Text>
              </View>
              {captureHudExpanded && <View style={styles.captureLegendRow}>
                <View style={styles.captureLegendItem}><View style={styles.missingLegendSwatch} /><Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('offline_legend_missing')}</Text></View>
                <View style={styles.captureLegendItem}><View style={[styles.cachedLegendSwatch, { backgroundColor: theme.colors.primary }]} /><Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('offline_legend_cached')}</Text></View>
              </View>}
              {captureHudExpanded && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.captureLevelsRow}>
                {captureStats.levels.map(level => {
                  const selected = level.zoom === currentZoom;
                  const labelKey = level.complete ? 'offline_level_complete' : selected ? 'offline_level_current' : 'offline_level_incomplete';
                  return <Chip
                    key={level.zoom}
                    compact
                    selected={level.complete}
                    showSelectedCheck={false}
                    onPress={() => moveToLevel(level)}
                    style={[styles.levelChip, {
                      backgroundColor: level.complete ? theme.colors.primaryContainer : theme.colors.surfaceVariant,
                      borderColor: selected && !level.complete ? theme.colors.primary : level.complete ? theme.colors.primaryContainer : theme.colors.tertiary,
                    }]}
                    textStyle={{ color: level.complete ? theme.colors.onPrimaryContainer : theme.colors.onSurfaceVariant, fontWeight: selected ? '700' : '500', fontSize: 11 }}
                  >{i18n.t(labelKey, { zoom: level.zoom, cached: level.cached, total: level.total })}</Chip>;
                })}
              </ScrollView>}
              {!serviceWorkerReady ? <Surface style={[styles.captureStatusCard, { backgroundColor: theme.colors.errorContainer }]}>
                <Text variant="bodySmall" style={[styles.captureStatusText, { color: theme.colors.onErrorContainer }]}>{i18n.t('offline_sw_not_ready')}</Text>
                <Button compact mode="outlined" textColor={theme.colors.onErrorContainer} onPress={() => window.location.reload()}>{i18n.t('offline_reload_enable_cache')}</Button>
              </Surface> : captureStats.percent >= 100 ? <Surface style={[styles.captureStatusCard, { backgroundColor: theme.colors.primaryContainer }]}>
                <Text variant="bodySmall" style={[styles.captureStatusText, { color: theme.colors.onPrimaryContainer }]}>{i18n.t('offline_all_cached_levels', { min: capturePlan?.minZoom, max: capturePlan?.maxZoom })}</Text>
              </Surface> : currentZoom > (capturePlan?.maxZoom ?? 0) ? <View style={styles.captureStatusBlock}>
                <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{currentZoom === 16 && targetMaxZoom === 15 && capturePlan?.maxZoom === 15
                  ? i18n.t('offline_zoom_outside_plan', { current: currentZoom, max: capturePlan.maxZoom })
                  : i18n.t('offline_zoom_exceeds_plan', { current: currentZoom, max: capturePlan?.maxZoom })}</Text>
                <View style={styles.captureActionRow}>
                  {currentZoom === 16 && targetMaxZoom === 15 && capturePlan?.maxZoom === 15 && <Button compact mode="contained" onPress={() => setTargetMaxZoom(16)}>{i18n.t('offline_enable_detail')}</Button>}
                  {captureStats.nextLevel && <Button compact mode="outlined" onPress={() => moveToLevel(captureStats.nextLevel!)}>{i18n.t('offline_return_zoom', { zoom: captureStats.nextLevel.zoom })}</Button>}
                </View>
              </View> : currentZoom < (capturePlan?.minZoom ?? 0) ? <View style={styles.captureStatusBlock}>
                <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('offline_zoom_below_plan', { current: currentZoom, min: capturePlan?.minZoom, max: capturePlan?.maxZoom })}</Text>
                {captureStats.nextLevel && <Button compact mode="contained" onPress={() => moveToLevel(captureStats.nextLevel!)}>{i18n.t('offline_zoom_to', { zoom: captureStats.nextLevel.zoom })}</Button>}
              </View> : captureStats.currentMissing > 0 ? captureStats.visibleMissing < captureStats.currentMissing ? <View style={styles.captureStatusBlock}>
                <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('offline_hint_pan')}</Text>
                <Button compact mode="contained" onPress={() => {
                  const center = mapInstance?.getCenter();
                  const tile = center && capturePlan ? findNearestMissingTile(capturePlan.tiles, cachedKeys, currentZoom, center.lat, center.lng) : null;
                  if (tile && mapInstance) mapInstance.panTo(tileCenter(tile));
                }}>{i18n.t('offline_pan_to_missing', { zoom: currentZoom, count: captureStats.currentMissing })}</Button>
              </View> : <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('offline_wait_for_tiles', { zoom: currentZoom })}</Text> : <View style={styles.captureStatusBlock}>
                <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('offline_level_complete_continue', { zoom: currentZoom })}</Text>
                {captureStats.nextLevel && <Button compact mode="contained" onPress={() => moveToLevel(captureStats.nextLevel!)}>{i18n.t('offline_next_level', { zoom: captureStats.nextLevel.zoom, count: captureStats.nextLevel.remaining })}</Button>}
              </View>}
            </>}
            {!captureStats && <Text variant="bodySmall" style={{ color: theme.colors.error }}>{captureError || i18n.t('map_route_invalid')}</Text>}
         </Surface>
       </View>}

       {(cssFailed || isOfflineFallback) && (!captureActive || captureHudHeight > 0) && <View style={[
         styles.statusStack,
         captureActive
           ? { top: 68 + insets.top + captureHudHeight + spacing.sm, left: 12, right: 12, maxWidth: 460, alignSelf: 'center' }
           : { top: 64 + insets.top, left: standalone ? 16 : 70 },
       ]}>
         {cssFailed && <Surface style={[
           styles.cssWarning,
           { backgroundColor: theme.colors.errorContainer },
         ]} elevation={2}>
           <Text variant="bodySmall" style={[styles.cssWarningText, { color: theme.colors.onErrorContainer }]}>
             {i18n.t('map_css_failed', { defaultValue: 'Map styles could not load.' })}
           </Text>
           <Button compact textColor={theme.colors.onErrorContainer} onPress={() => { setCssFailed(false); retryCss(); }}>{i18n.t('retry')}</Button>
           <IconButton icon="close" size={18} iconColor={theme.colors.onErrorContainer} accessibilityLabel={i18n.t('close', { defaultValue: 'Close' })} onPress={() => setCssFailed(false)} />
         </Surface>}
         {isOfflineFallback && <Surface style={[
           styles.offlineBadge,
           { backgroundColor: theme.colors.secondaryContainer },
         ]} elevation={1}>
           <Text variant="labelSmall" style={{ color: theme.colors.onSecondaryContainer }}>
             {i18n.t('map_offline_fallback', { defaultValue: 'Showing offline cached route.' })}
           </Text>
         </Surface>}
       </View>}

       {captureActive && capturePlan && captureStats && <View style={[styles.captureSavePositioner, { bottom: captureSaveBottom }]}>
         <Button
           mode={captureStats.percent >= 100 ? 'contained' : 'outlined'}
           buttonColor={captureStats.percent >= 100 ? theme.colors.primary : theme.colors.surface}
           textColor={captureStats.percent >= 100 ? theme.colors.onPrimary : theme.colors.primary}
           style={[styles.captureSaveButton, { borderColor: theme.colors.outline, backgroundColor: captureStats.percent >= 100 ? theme.colors.primary : theme.colors.surface }]}
           contentStyle={styles.captureSaveButtonContent}
           onPress={openSaveDialog}
         >{captureStats.percent >= 100 ? i18n.t('offline_save_package') : `${i18n.t('offline_save_package')} (${captureStats.percent}%)`}</Button>
       </View>}

       {captureRequested && <Portal>
         <Dialog visible={saveDialogVisible} onDismiss={() => { if (!savingOfflineMap) setSaveDialogVisible(false); }}>
           <Dialog.Title>{i18n.t('offline_save_dialog_title')}</Dialog.Title>
           <Dialog.Content>
             <TextInput mode="outlined" label={i18n.t('offline_save_title_label')} value={saveTitle} onChangeText={setSaveTitle} disabled={savingOfflineMap} />
             {captureStats && captureStats.percent < 100 && <Surface style={[styles.partialWarning, { backgroundColor: theme.colors.errorContainer }]}>
               <Text variant="bodyMedium" style={{ color: theme.colors.onErrorContainer }}>
                 {i18n.t('offline_save_partial_warning', { percent: captureStats.percent, cached: captureStats.cached, total: captureStats.total })}
               </Text>
             </Surface>}
             {savingOfflineMap && <ProgressBar indeterminate style={{ marginTop: spacing.md }} />}
           </Dialog.Content>
           <Dialog.Actions>
             <Button disabled={savingOfflineMap} onPress={() => setSaveDialogVisible(false)}>{i18n.t('cancel')}</Button>
             <Button loading={savingOfflineMap} disabled={savingOfflineMap || !saveTitle.trim()} onPress={() => void confirmSaveOfflineMap()}>{i18n.t('offline_save_confirm')}</Button>
           </Dialog.Actions>
         </Dialog>
         <Snackbar
           visible={saveSnackbarVisible}
           onDismiss={() => setSaveSnackbarVisible(false)}
           duration={4000}
           style={captureActive ? [styles.captureSnackbar, { marginBottom: captureSnackbarBottom }] : undefined}
           action={saveSnackbarText === i18n.t('offline_download_success') ? {
             label: i18n.t('offline_view_saved'),
             onPress: () => { setSaveSnackbarVisible(false); router.push('/app/offline'); },
           } : undefined}
         >{saveSnackbarText}</Snackbar>
       </Portal>}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'relative',
  },
  mapContainer: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  errorText: {
    textAlign: 'center',
    maxWidth: 420,
  },
  backFab: {
    position: 'absolute',
    top: 16,
    left: 16,
    zIndex: 10000,
  },
  locateFab: {
    position: 'absolute',
    bottom: 80,
    right: 16,
    zIndex: 10000,
  },
  openFab: {
    position: 'absolute',
    bottom: 80,
    left: 16,
    zIndex: 10000,
  },
  captureZoomControls: {
    position: 'absolute',
    right: 16,
    alignItems: 'center',
    gap: 2,
    zIndex: 1000,
  },
  captureZoomButton: {
    margin: 0,
    width: 40,
    height: 40,
    elevation: 3,
  },
  titleContainer: {
    position: 'absolute',
    top: 16,
    left: 70,
    right: 16,
    padding: 8,
    borderRadius: 8,
    zIndex: 999,
    opacity: 0.9,
    alignItems: 'center',
    maxWidth: 480,
  },
  statusStack: {
    position: 'absolute',
    right: 16,
    maxWidth: 480,
    gap: spacing.sm,
    zIndex: 1000,
  },
  captureHud: {
    width: '100%',
    maxWidth: 460,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radii.md,
    gap: 5,
    zIndex: 1001,
  },
  captureHudPositioner: {
    position: 'absolute',
    left: 12,
    right: 12,
    alignItems: 'center',
    zIndex: 1001,
  },
  captureHudTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  captureHudTitle: {
    flex: 1,
    minWidth: 0,
  },
  captureHudToggle: {
    margin: 0,
  },
  captureZoomRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
  },
  zoomChip: {
    marginHorizontal: 0,
    paddingHorizontal: 0,
    borderWidth: 1,
  },
  zoomChipText: {
    fontSize: 12,
  },
  currentZoomBadge: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 18,
  },
  cappedBadge: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 14,
  },
  captureRefresh: {
    margin: 0,
  },
  captureProgressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  capturePercent: {
    minWidth: 42,
    fontWeight: '700',
    flexShrink: 0,
  },
  captureProgressTrack: {
    flex: 1,
    minWidth: 72,
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  captureCount: {
    flexShrink: 0,
  },
  captureLegendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingLeft: 2,
  },
  captureLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  missingLegendSwatch: {
    width: 13,
    height: 9,
    borderWidth: 1.5,
    borderColor: '#D97706',
    borderStyle: 'dashed',
    backgroundColor: '#FDE68A',
  },
  cachedLegendSwatch: {
    width: 13,
    height: 9,
    borderRadius: 2,
  },
  captureLevelsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingRight: 2,
  },
  levelChip: {
    marginHorizontal: 0,
    borderWidth: 1,
  },
  captureStatusCard: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: radii.sm,
  },
  captureStatusText: {
    flex: 1,
    minWidth: 150,
  },
  captureStatusBlock: {
    gap: 4,
    alignItems: 'flex-start',
  },
  captureActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  captureProgressBar: {
    width: '100%',
    height: 8,
    borderRadius: 4,
  },
  captureSavePositioner: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 1002,
  },
  captureSaveButton: {
    width: '100%',
    maxWidth: 420,
    borderWidth: 1,
  },
  captureSaveButtonContent: {
    minHeight: 48,
  },
  partialWarning: {
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: radii.sm,
  },
  captureSnackbar: {
    alignSelf: 'center',
    maxWidth: 480,
    marginHorizontal: 16,
  },
  cssWarning: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
  },
  cssWarningText: {
    flex: 1,
  },
  offlineBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
  }
});

export default MapScreen;
