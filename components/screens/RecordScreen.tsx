import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Chip, FAB, IconButton, Snackbar, Surface, Text, useTheme } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import NoIndex from '../NoIndex';
import i18n from '../i18n/i18n';
import { convertBlobUrlToRawUrl } from '../../utils/url';
import { getOfflineRouteGeoJson } from '../../utils/offlineMapUtils';
import { buildWearRoutePayload, computeOffRouteStatus } from '../../shared/wearProtocol';
import type { WearRoutePayload } from '../../shared/wearProtocol';
import { buildStandardGpx } from '../../utils/gpxExport';
import { createRouteFilename } from '../../utils/routeFilename';
import { downloadFile } from '../../utils/FileHelper';
import {
  isHikeRecorderSupported,
  loadHikeRecorderState,
  pauseHikeRecording,
  resumeHikeRecording,
  startHikeRecording,
  stopHikeRecording,
} from '../../utils/hikeRecorder.web';
import type { HikeRecorderState } from '../../utils/hikeRecorder';
import { summarizeHikeTrack, trackPointsToGeoJson } from '../../utils/hikeTracking';

const LEAFLET_CSS_HREF = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
const DEFAULT_CENTER: [number, number] = [35.6895, 139.6917];

let MapContainer: any;
let TileLayer: any;
let GeoJSONLayer: any;
let Polyline: any;
let CircleMarker: any;
let Circle: any;
let useMap: any;

if (Platform.OS === 'web' && typeof window !== 'undefined') {
  try {
    const ReactLeaflet = require('react-leaflet');
    MapContainer = ReactLeaflet.MapContainer;
    TileLayer = ReactLeaflet.TileLayer;
    GeoJSONLayer = ReactLeaflet.GeoJSON;
    Polyline = ReactLeaflet.Polyline;
    CircleMarker = ReactLeaflet.CircleMarker;
    Circle = ReactLeaflet.Circle;
    useMap = ReactLeaflet.useMap;
  } catch (e) {
    console.warn('Failed to load Leaflet modules for RecordScreen', e);
  }
}

export interface RecordScreenProps {
  url?: string;
  title?: string;
  routeId?: string;
}

interface PreviewLocation {
  lat: number;
  lng: number;
  accuracy?: number;
}

type LatLngBoundsPair = [[number, number], [number, number]];

const extractLatLngBounds = (data: FeatureCollection): LatLngBoundsPair | null => {
  const points: Position[] = [];
  const visit = (geometry: Geometry) => {
    if (geometry.type === 'Point') points.push(geometry.coordinates);
    else if (geometry.type === 'MultiPoint' || geometry.type === 'LineString') points.push(...geometry.coordinates);
    else if (geometry.type === 'MultiLineString' || geometry.type === 'Polygon') points.push(...geometry.coordinates.flat());
    else if (geometry.type === 'MultiPolygon') points.push(...geometry.coordinates.flat(2));
    else if (geometry.type === 'GeometryCollection') geometry.geometries.forEach(visit);
  };
  data.features.forEach((feature: Feature) => {
    if (feature.geometry) visit(feature.geometry);
  });
  const valid = points.filter(
    (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90,
  );
  if (!valid.length) return null;
  const lngs = valid.map((p) => p[0]);
  const lats = valid.map((p) => p[1]);
  return [
    [Math.min(...lats), Math.min(...lngs)],
    [Math.max(...lats), Math.max(...lngs)],
  ];
};

const formatDuration = (ms: number): string => [
  Math.floor(ms / 3_600_000),
  Math.floor((ms % 3_600_000) / 60_000),
  Math.floor((ms % 60_000) / 1_000),
].map((v) => String(v).padStart(2, '0')).join(':');

const formatDistance = (meters: number): string =>
  meters < 1_000 ? `${Math.round(meters)} m` : `${(meters / 1_000).toFixed(2)} km`;

const MapController = ({
  onMapReady,
}: {
  onMapReady: (map: any) => void;
}) => {
  const map = useMap();
  useEffect(() => {
    onMapReady(map);
  }, [map, onMapReady]);
  return null;
};

export default function RecordScreen({ url, title, routeId }: RecordScreenProps): React.ReactElement {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const numericRouteId = Number(routeId);
  const validRouteId = Number.isSafeInteger(numericRouteId) && numericRouteId >= 1;
  const isFollowMode = Boolean(url || validRouteId);

  const mapRef = useRef<any>(null);
  const hasFittedRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);

  const [guideGeoJson, setGuideGeoJson] = useState<FeatureCollection | null>(null);
  const [guidePayload, setGuidePayload] = useState<WearRoutePayload | null>(null);
  const [previewLocation, setPreviewLocation] = useState<PreviewLocation | null>(null);
  const [showWebWarning, setShowWebWarning] = useState(true);
  const [hikeState, setHikeState] = useState<HikeRecorderState>({
    status: 'idle',
    startedAtMs: null,
    pausedAtMs: null,
    pausedDurationMs: 0,
    backgroundLocationGranted: false,
    points: [],
    offRouteDistanceM: null,
    isOffRoute: false,
  });
  const [nowMs, setNowMs] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [snackbar, setSnackbar] = useState('');

  // Ensure Leaflet CSS is loaded once on Web.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const existing = document.querySelector<HTMLLinkElement>(`link[href="${LEAFLET_CSS_HREF}"]`);
    if (existing) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = LEAFLET_CSS_HREF;
    document.head.appendChild(link);
  }, []);

  // Load reference route (offline cache first, then network).
  useEffect(() => {
    if (!isFollowMode) return;
    let cancelled = false;
    const loadGuide = async () => {
      let data: FeatureCollection | null = null;
      if (validRouteId) {
        try {
          data = await getOfflineRouteGeoJson(numericRouteId);
        } catch {
          data = null;
        }
      }
      if (!data && url) {
        const res = await fetch(convertBlobUrlToRawUrl(url));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = (await res.json()) as FeatureCollection;
      }
      if (!data || cancelled) return;
      hasFittedRef.current = false;
      setGuideGeoJson(data);
      try {
        setGuidePayload(buildWearRoutePayload(validRouteId ? numericRouteId : 0, title || i18n.t('route_label'), data));
      } catch (err) {
        console.warn('Could not build guide payload:', err);
      }
    };
    void loadGuide().catch(() => {
      if (!cancelled) setSnackbar(i18n.t('map_load_failed'));
    });
    return () => { cancelled = true; };
  }, [isFollowMode, numericRouteId, title, url, validRouteId]);

  // Continuously watch current browser location for live map positioning.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        setPreviewLocation({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : undefined,
        });
      },
      () => {
        // Silent while waiting for permission or GPS lock.
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  // Poll persisted recorder state (handles reload and active track updates).
  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const next = await loadHikeRecorderState();
        if (active) setHikeState(next);
      } catch {
        // Ignore transient storage errors.
      }
    };
    void poll();
    const timer = setInterval(() => { void poll(); }, 1_500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (hikeState.status !== 'recording') return;
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [hikeState.status]);

  const guideBounds = useMemo(() => (guideGeoJson ? extractLatLngBounds(guideGeoJson) : null), [guideGeoJson]);
  const lastPoint = hikeState.points[hikeState.points.length - 1];
  const displayLocation: PreviewLocation | null = previewLocation
    ?? (lastPoint ? { lat: lastPoint.lat, lng: lastPoint.lng, accuracy: lastPoint.accuracyM } : null);

  const handleMapReady = useCallback((map: any) => {
    mapRef.current = map;
    setMapReady(true);
  }, []);

  const fitGuideBounds = useCallback(() => {
    const map = mapRef.current;
    if (!map || !guideBounds) return;
    map.fitBounds(guideBounds, {
      paddingTopLeft: [40, showWebWarning ? 120 : 72],
      paddingBottomRight: [40, 230],
      maxZoom: 16,
    });
  }, [guideBounds, showWebWarning]);

  // Fit camera once: reference route in follow mode, current position in free mode.
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || hasFittedRef.current) return;
    if (guideBounds) {
      hasFittedRef.current = true;
      fitGuideBounds();
    } else if (!isFollowMode && displayLocation) {
      hasFittedRef.current = true;
      map.setView([displayLocation.lat, displayLocation.lng], 15);
    }
  }, [displayLocation, fitGuideBounds, guideBounds, isFollowMode, mapReady]);

  const handleLocateMe = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setSnackbar(i18n.t('record_no_gps_web'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const next: PreviewLocation = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : undefined,
        };
        setPreviewLocation(next);
        mapRef.current?.flyTo([next.lat, next.lng], Math.max(mapRef.current?.getZoom?.() ?? 15, 15));
      },
      () => {
        if (displayLocation) {
          mapRef.current?.flyTo([displayLocation.lat, displayLocation.lng], Math.max(mapRef.current?.getZoom?.() ?? 15, 15));
        } else {
          setSnackbar(i18n.t('map_location_error'));
        }
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }, [displayLocation]);

  const handleStart = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setHikeState(await startHikeRecording(guidePayload));
    } catch (err) {
      setSnackbar(err instanceof Error ? err.message : i18n.t('hike_start_error'));
    } finally {
      setBusy(false);
    }
  };

  const handlePauseResume = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setHikeState(hikeState.status === 'recording' ? await pauseHikeRecording() : await resumeHikeRecording());
    } catch (err) {
      setSnackbar(err instanceof Error ? err.message : i18n.t('hike_start_error'));
    } finally {
      setBusy(false);
    }
  };

  const handleStopAndExport = async () => {
    if (busy) return;
    setBusy(true);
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
    } catch (err) {
      setSnackbar(err instanceof Error ? err.message : i18n.t('detail_export_error'));
    } finally {
      setBusy(false);
    }
  };

  const summary = useMemo(() => summarizeHikeTrack(hikeState.points), [hikeState.points]);
  const endMs = hikeState.status === 'recording'
    ? nowMs
    : hikeState.status === 'paused' && hikeState.pausedAtMs
      ? hikeState.pausedAtMs
      : lastPoint?.timestampMs ?? hikeState.startedAtMs ?? nowMs;
  const elapsedMs = hikeState.startedAtMs === null ? 0 : Math.max(0, endMs - hikeState.startedAtMs - (hikeState.pausedDurationMs ?? 0));
  const remainingM = useMemo(() => {
    if (!guidePayload || !lastPoint) return null;
    try {
      return computeOffRouteStatus(lastPoint.lat, lastPoint.lng, guidePayload).remainingDistanceM;
    } catch {
      return null;
    }
  }, [guidePayload, lastPoint]);

  const livePositions = useMemo<[number, number][]>(
    () => hikeState.points.map((pt) => [pt.lat, pt.lng]),
    [hikeState.points],
  );
  const guideStyle = useMemo(
    () => ({ color: theme.colors.primary, weight: 4, opacity: 0.85 }),
    [theme.colors.primary],
  );
  const guideFilter = useCallback(
    (feature: Feature) => feature.geometry?.type === 'LineString' || feature.geometry?.type === 'MultiLineString',
    [],
  );
  const guideKey = `${validRouteId ? numericRouteId : url || 'guide'}-${guideGeoJson?.features.length ?? 0}`;

  const mapContent = Platform.OS === 'web' && MapContainer && TileLayer ? (
    <MapContainer
      center={displayLocation ? [displayLocation.lat, displayLocation.lng] : DEFAULT_CENTER}
      zoom={displayLocation ? 15 : 10}
      zoomControl={false}
      style={{ width: '100%', height: '100%' }}
    >
      <MapController onMapReady={handleMapReady} />
      <TileLayer
        attribution="&copy; OpenStreetMap contributors"
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={18}
      />
      {guideGeoJson && (
        <GeoJSONLayer
          key={guideKey}
          data={guideGeoJson}
          filter={guideFilter}
          style={guideStyle}
        />
      )}
      {livePositions.length >= 2 && (
        <Polyline
          positions={livePositions}
          pathOptions={{ color: '#e53935', weight: 4.5, opacity: 0.95 }}
        />
      )}
      {livePositions.length === 1 && (
        <CircleMarker
          center={livePositions[0]}
          radius={5}
          pathOptions={{ color: '#ffffff', fillColor: '#e53935', fillOpacity: 1, weight: 2 }}
        />
      )}
      {displayLocation && (
        <>
          {displayLocation.accuracy && displayLocation.accuracy > 0 && (
            <Circle
              center={[displayLocation.lat, displayLocation.lng]}
              radius={displayLocation.accuracy}
              pathOptions={{ color: '#4285F4', fillColor: '#4285F4', fillOpacity: 0.16, stroke: false }}
            />
          )}
          <CircleMarker
            center={[displayLocation.lat, displayLocation.lng]}
            radius={7}
            pathOptions={{ color: '#ffffff', fillColor: '#4285F4', fillOpacity: 1, weight: 3 }}
          />
        </>
      )}
    </MapContainer>
  ) : (
    <View style={styles.mapFallback}>
      <ActivityIndicator size="large" color={theme.colors.primary} />
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <NoIndex />

      <View style={StyleSheet.absoluteFill}>
        {mapContent}
      </View>

      {/* Top floating controls */}
      <FAB
        icon="arrow-left"
        size="small"
        style={[styles.backFab, { top: insets.top + 12, backgroundColor: theme.colors.surface }]}
        onPress={() => router.back()}
        accessibilityLabel={i18n.t('back')}
      />
      <Surface style={[styles.modeBadge, { top: insets.top + 14, backgroundColor: theme.colors.surface }]} elevation={2}>
        <Text variant="labelLarge" numberOfLines={1} style={{ color: theme.colors.onSurface }}>
          {isFollowMode ? `${i18n.t('record_follow_route')} · ${title || i18n.t('route_label')}` : i18n.t('record_free_mode')}
        </Text>
      </Surface>
      <View style={[styles.rightFabs, { top: insets.top + 12 }]}>
        <FAB
          icon="crosshairs-gps"
          size="small"
          style={{ backgroundColor: theme.colors.surface }}
          onPress={handleLocateMe}
          accessibilityLabel={i18n.t('map_locate_me')}
        />
        {guideBounds && (
          <FAB
            icon="fit-to-screen-outline"
            size="small"
            style={{ backgroundColor: theme.colors.surface }}
            onPress={fitGuideBounds}
            accessibilityLabel={i18n.t('record_fit_route')}
          />
        )}
      </View>

      {/* Compact Web background-recording notice */}
      {showWebWarning && (
        <Surface
          style={[styles.warningStrip, { top: insets.top + 62, backgroundColor: theme.colors.tertiaryContainer }]}
          elevation={2}
        >
          <Text variant="labelSmall" numberOfLines={2} style={{ flex: 1, color: theme.colors.onTertiaryContainer }}>
            {i18n.t('record_web_warning')}
          </Text>
          <Button
            compact
            mode="text"
            onPress={() => { void Linking.openURL('https://github.com/yougikou/openroutes/releases'); }}
          >
            App
          </Button>
          <IconButton
            icon="close"
            size={16}
            style={{ margin: 0 }}
            onPress={() => setShowWebWarning(false)}
            accessibilityLabel={i18n.t('confirm')}
          />
        </Surface>
      )}

      {/* Bottom floating recording HUD */}
      <View pointerEvents="box-none" style={[styles.panelWrapper, { bottom: Math.max(16, insets.bottom + 12) }]}>
        <Surface style={[styles.panel, { backgroundColor: theme.colors.surface }]} elevation={4}>
        {!isHikeRecorderSupported() && (
          <Text variant="bodySmall" style={{ color: theme.colors.error, textAlign: 'center' }}>
            {i18n.t('record_no_gps_web')}
          </Text>
        )}

        {hikeState.isOffRoute && (
          <Chip icon="alert" compact style={styles.offRouteChip} textStyle={styles.offRouteText}>
            {i18n.t('hike_off_route', { distance: Math.round(hikeState.offRouteDistanceM ?? 0) })}
          </Chip>
        )}

        <View style={styles.legendRow}>
          {guideGeoJson && (
            <View style={styles.legendItem}>
              <View style={[styles.legendLine, { backgroundColor: theme.colors.primary }]} />
              <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_legend_guide')}</Text>
            </View>
          )}
          <View style={styles.legendItem}>
            <View style={[styles.legendLine, { backgroundColor: '#e53935' }]} />
            <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_legend_track')}</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={styles.legendDot} />
            <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_legend_me')}</Text>
          </View>
        </View>

        <View style={styles.metricsRow}>
          <View style={styles.metric}>
            <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_duration')}</Text>
            <Text variant="titleMedium" style={styles.metricValue}>{formatDuration(elapsedMs)}</Text>
          </View>
          <View style={styles.metric}>
            <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_distance')}</Text>
            <Text variant="titleMedium" style={styles.metricValue}>{formatDistance(summary.distanceM)}</Text>
          </View>
          <View style={styles.metric}>
            <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_ascent')}</Text>
            <Text variant="titleMedium" style={styles.metricValue}>+{Math.round(summary.elevationGainM)} m</Text>
          </View>
          {remainingM !== null && (
            <View style={styles.metric}>
              <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_remaining')}</Text>
              <Text variant="titleMedium" style={styles.metricValue}>{formatDistance(remainingM)}</Text>
            </View>
          )}
        </View>

        <Text variant="labelSmall" style={[styles.pointsText, { color: theme.colors.onSurfaceVariant }]}>
          {i18n.t('hike_points', { count: summary.pointCount })}
        </Text>

        {hikeState.status === 'idle' ? (
          <Button
            mode="contained"
            icon="record-circle-outline"
            loading={busy}
            disabled={busy || !isHikeRecorderSupported()}
            onPress={() => void handleStart()}
          >
            {i18n.t('hike_start')}
          </Button>
        ) : (
          <View style={styles.actionsRow}>
            <Button
              style={{ flex: 1 }}
              mode="outlined"
              icon={hikeState.status === 'recording' ? 'pause' : 'play'}
              loading={busy}
              disabled={busy}
              onPress={() => void handlePauseResume()}
            >
              {hikeState.status === 'recording' ? i18n.t('hike_pause') : i18n.t('hike_resume')}
            </Button>
            <Button style={{ flex: 1 }} mode="contained" icon="stop" disabled={busy} onPress={() => void handleStopAndExport()}>
              {i18n.t('hike_stop')}
            </Button>
          </View>
        )}
        </Surface>
      </View>

      {snackbar ? <Snackbar visible onDismiss={() => setSnackbar('')}>{snackbar}</Snackbar> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#e9edf0' },
  mapFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  backFab: { position: 'absolute', left: 14, zIndex: 1000 },
  rightFabs: { position: 'absolute', right: 14, gap: 8, zIndex: 1000 },
  modeBadge: {
    position: 'absolute',
    left: 66,
    right: 66,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: 'center',
    zIndex: 999,
  },
  warningStrip: {
    position: 'absolute',
    left: 14,
    right: 66,
    borderRadius: 12,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    zIndex: 999,
  },
  panelWrapper: {
    position: 'absolute',
    left: 12,
    right: 12,
    alignItems: 'center',
    zIndex: 1000,
  },
  panel: {
    width: '100%',
    maxWidth: 680,
    borderRadius: 18,
    padding: 14,
    gap: 10,
  },
  legendRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendLine: { width: 18, height: 4, borderRadius: 2 },
  legendDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#4285F4', borderWidth: 2, borderColor: '#ffffff' },
  metricsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  metric: { flex: 1, alignItems: 'center' },
  metricValue: { fontWeight: '700' },
  pointsText: { textAlign: 'center' },
  actionsRow: { flexDirection: 'row', gap: 10 },
  offRouteChip: { alignSelf: 'center', backgroundColor: '#ffe4dc' },
  offRouteText: { color: '#8a280e' },
});
