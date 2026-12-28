import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { Button, Chip, FAB, Snackbar, Surface, Text, useTheme } from 'react-native-paper';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { Camera, GeoJSONSource, Layer, Map as MapView } from '@maplibre/maplibre-react-native';
import type { CameraRef, StyleSpecification } from '@maplibre/maplibre-react-native';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import i18n from '../i18n/i18n';
import { convertBlobUrlToRawUrl } from '../../utils/url';
import { getOfflineRouteGeoJson } from '../../utils/offlineMapUtils';
import { computeBoundsCamera } from '../../utils/mapBounds';
import { buildWearRoutePayload, computeOffRouteStatus } from '../../shared/wearProtocol';
import type { WearRoutePayload } from '../../shared/wearProtocol';
import { saveRecordedTrack } from '../../utils/recordedTrackStore';
import {
  loadHikeRecorderState,
  pauseHikeRecording,
  resumeHikeRecording,
  startHikeRecording,
  stopHikeRecording,
} from '../../utils/hikeRecorder.native';
import type { HikeRecorderState } from '../../utils/hikeRecorder';
import { summarizeHikeTrack, trackPointsToGeoJson } from '../../utils/hikeTracking';

const OSM_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [{ id: 'osm-raster', type: 'raster', source: 'osm' }],
};

export interface RecordScreenProps {
  url?: string;
  title?: string;
  routeId?: string;
}

const extractBounds = (data: FeatureCollection): [number, number, number, number] | null => {
  const points: Position[] = [];
  const visit = (geometry: Geometry) => {
    if (geometry.type === 'Point') points.push(geometry.coordinates);
    else if (geometry.type === 'MultiPoint' || geometry.type === 'LineString') points.push(...geometry.coordinates);
    else if (geometry.type === 'MultiLineString' || geometry.type === 'Polygon') points.push(...geometry.coordinates.flat());
    else if (geometry.type === 'MultiPolygon') points.push(...geometry.coordinates.flat(2));
    else if (geometry.type === 'GeometryCollection') geometry.geometries.forEach(visit);
  };
  data.features.forEach((feature: Feature) => { if (feature.geometry) visit(feature.geometry); });
  const valid = points.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90);
  if (!valid.length) return null;
  const lngs = valid.map((p) => p[0]);
  const lats = valid.map((p) => p[1]);
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
};

const formatDuration = (ms: number): string => [
  Math.floor(ms / 3_600_000),
  Math.floor((ms % 3_600_000) / 60_000),
  Math.floor((ms % 60_000) / 1_000),
].map((v) => String(v).padStart(2, '0')).join(':');

const formatDistance = (meters: number): string =>
  meters < 1_000 ? `${Math.round(meters)} m` : `${(meters / 1_000).toFixed(2)} km`;

export default function RecordScreen({ url, title, routeId }: RecordScreenProps): React.ReactElement {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const cameraRef = useRef<CameraRef>(null);
  const locationSub = useRef<Location.LocationSubscription | null>(null);
  const mounted = useRef(true);
  const hasFitted = useRef(false);

  const numericRouteId = Number(routeId);
  const validRouteId = Number.isSafeInteger(numericRouteId) && numericRouteId >= 1;
  const isFollowMode = Boolean(url || validRouteId);

  const [guideGeoJson, setGuideGeoJson] = useState<FeatureCollection | null>(null);
  const [guidePayload, setGuidePayload] = useState<WearRoutePayload | null>(null);
  const [location, setLocation] = useState<[number, number] | null>(null);
  const [hikeState, setHikeState] = useState<HikeRecorderState>({
    status: 'idle',
    startedAtMs: null,
    pausedAtMs: null,
    pausedDurationMs: 0,
    backgroundLocationGranted: true,
    points: [],
    offRouteDistanceM: null,
    isOffRoute: false,
  });
  const [nowMs, setNowMs] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [snackbar, setSnackbar] = useState('');
  const [savedSnackbarVisible, setSavedSnackbarVisible] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      locationSub.current?.remove();
    };
  }, []);

  useEffect(() => {
    if (!isFollowMode) return;
    let cancelled = false;
    const loadGuide = async () => {
      let data: FeatureCollection | null = null;
      if (validRouteId) data = await getOfflineRouteGeoJson(numericRouteId);
      if (!data && url) {
        const res = await fetch(convertBlobUrlToRawUrl(url));
        if (!res.ok) throw new Error(`Route load failed (${res.status})`);
        data = (await res.json()) as FeatureCollection;
      }
      if (!data || cancelled) return;
      setGuideGeoJson(data);
      hasFitted.current = false;
      try {
        setGuidePayload(buildWearRoutePayload(validRouteId ? numericRouteId : 0, title || i18n.t('route_label'), data));
      } catch (err) {
        console.warn('Could not build off-route guide payload:', err);
      }
    };
    void loadGuide().catch((err) => {
      console.warn('Could not load guide route for recording:', err);
      if (!cancelled) setSnackbar(i18n.t('map_load_failed'));
    });
    return () => { cancelled = true; };
  }, [isFollowMode, numericRouteId, title, url, validRouteId]);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const state = await loadHikeRecorderState();
        if (!cancelled) setHikeState(state);
      } catch (err) {
        console.warn('Could not load hike state:', err);
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 2_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (hikeState.status !== 'recording') return;
    const timer = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [hikeState.status]);

  const startLocationWatch = useCallback(async (flyToCurrent: boolean) => {
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        if (flyToCurrent) setSnackbar(i18n.t('hike_location_permission_required'));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (!mounted.current) return;
      const center: [number, number] = [pos.coords.longitude, pos.coords.latitude];
      setLocation(center);
      if (flyToCurrent) {
        cameraRef.current?.flyTo({ center, zoom: 15, duration: 500 });
      }
      locationSub.current?.remove();
      const sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, distanceInterval: 8, timeInterval: 4000 },
        (next) => {
          if (mounted.current) setLocation([next.coords.longitude, next.coords.latitude]);
        },
      );
      if (mounted.current) locationSub.current = sub;
      else sub.remove();
    } catch {
      if (mounted.current && flyToCurrent) setSnackbar(i18n.t('map_location_error'));
    }
  }, []);

  const handleLocateMe = useCallback(() => {
    void startLocationWatch(true);
  }, [startLocationWatch]);

  useEffect(() => {
    // Always watch foreground position so the blue dot appears in both free and follow modes;
    // only fly to the user automatically when there is no guide route to frame.
    void startLocationWatch(!isFollowMode);
  }, [isFollowMode, startLocationWatch]);

  const guideBounds = useMemo(() => (guideGeoJson ? extractBounds(guideGeoJson) : null), [guideGeoJson]);
  const initialCamera = useMemo(() => {
    if (guideBounds) {
      return computeBoundsCamera(guideBounds, width, height, { top: insets.top + 80, right: 40, bottom: 260, left: 40 }, 15);
    }
    if (location) return { center: location, zoom: 14 };
    return { center: [139.6917, 35.6895] as [number, number], zoom: 10 };
  }, [guideBounds, height, insets.top, location, width]);

  const fitGuideOnce = useCallback(() => {
    if (!guideBounds || hasFitted.current) return;
    hasFitted.current = true;
    cameraRef.current?.fitBounds(guideBounds, {
      padding: { top: insets.top + 80, right: 40, bottom: 260, left: 40 },
      duration: 0,
    });
  }, [guideBounds, insets.top]);

  useEffect(() => {
    if (guideBounds && !hasFitted.current) fitGuideOnce();
  }, [fitGuideOnce, guideBounds]);

  const handleStart = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await startHikeRecording(guidePayload);
      setHikeState(next);
      if (next.backgroundLocationGranted === false) {
        setSnackbar(i18n.t('hike_background_permission_required'));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setSnackbar(msg.includes('Location permission') ? i18n.t('hike_location_permission_required') : msg || i18n.t('hike_start_error'));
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

  const handleStopAndSave = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const points = await stopHikeRecording();
      setHikeState(await loadHikeRecorderState());
      if (points.length < 2) {
        setSnackbar(i18n.t('hike_export_minimum_points'));
        return;
      }
      const saveTitle = `${title || i18n.t('hike_recording')} ${new Date().toLocaleDateString()}`;
      await saveRecordedTrack({
        title: saveTitle,
        points,
        durationMs: elapsedMs,
        ...(validRouteId ? { referenceRouteId: numericRouteId } : {}),
        ...(title ? { referenceRouteTitle: title } : {}),
      });
      setSavedSnackbarVisible(true);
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
      : hikeState.points[hikeState.points.length - 1]?.timestampMs ?? hikeState.startedAtMs ?? nowMs;
  const elapsedMs = hikeState.startedAtMs === null ? 0 : Math.max(0, endMs - hikeState.startedAtMs - (hikeState.pausedDurationMs ?? 0));
  const lastPoint = hikeState.points[hikeState.points.length - 1];
  const liveRemainingM = useMemo(() => {
    if (!guidePayload || !lastPoint) return null;
    try {
      return computeOffRouteStatus(lastPoint.lat, lastPoint.lng, guidePayload).remainingDistanceM;
    } catch {
      return null;
    }
  }, [guidePayload, lastPoint]);

  const liveTrackGeoJson: FeatureCollection = hikeState.points.length >= 2
    ? trackPointsToGeoJson(hikeState.points, i18n.t('hike_recording'))
    : { type: 'FeatureCollection', features: [] };
  const livePointGeoJson: FeatureCollection | null = hikeState.points.length === 1
    ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [hikeState.points[0].lng, hikeState.points[0].lat] } }] }
    : null;
  const displayLocation: [number, number] | null = location
    ?? (lastPoint ? [lastPoint.lng, lastPoint.lat] : null);
  const locationGeoJson: FeatureCollection = displayLocation
    ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: displayLocation } }] }
    : { type: 'FeatureCollection', features: [] };

  return (
    <View style={styles.container}>
      <MapView
        mapStyle={OSM_STYLE}
        style={StyleSheet.absoluteFill}
        scaleBar={false}
        onDidFinishLoadingMap={fitGuideOnce}
      >
        <Camera ref={cameraRef} initialViewState={initialCamera} maxZoom={18} />
        {guideGeoJson && (
          <GeoJSONSource id="record-guide-route" data={guideGeoJson}>
            <Layer
              id="record-guide-line"
              type="line"
              filter={['any', ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'MultiLineString']]}
              paint={{ 'line-color': theme.colors.primary, 'line-width': 4, 'line-opacity': 0.85 } as any}
            />
          </GeoJSONSource>
        )}
        {liveTrackGeoJson.features.length > 0 && (
          <GeoJSONSource id="record-live-track" data={liveTrackGeoJson}>
            <Layer
              id="record-live-line"
              type="line"
              paint={{ 'line-color': '#e53935', 'line-width': 4.5, 'line-opacity': 0.95 } as any}
            />
          </GeoJSONSource>
        )}
        {livePointGeoJson && (
          <GeoJSONSource id="record-live-point" data={livePointGeoJson}>
            <Layer id="record-live-start-dot" type="circle" paint={{ 'circle-radius': 5, 'circle-color': '#e53935', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }} />
          </GeoJSONSource>
        )}
        {displayLocation && (
          <GeoJSONSource id="record-location" data={locationGeoJson}>
            <Layer id="record-location-dot" type="circle" paint={{ 'circle-radius': 7, 'circle-color': '#4285F4', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 }} />
          </GeoJSONSource>
        )}
      </MapView>

      <FAB icon="arrow-left" size="small" style={[styles.backFab, { top: insets.top + 12, backgroundColor: theme.colors.surface }]} onPress={() => router.back()} accessibilityLabel={i18n.t('back')} />
      <Surface style={[styles.modeBadge, { top: insets.top + 14, backgroundColor: theme.colors.surface }]} elevation={2}>
        <Text variant="labelLarge" numberOfLines={1} style={{ color: theme.colors.onSurface }}>
          {isFollowMode ? `${i18n.t('record_follow_route')} · ${title || i18n.t('route_label')}` : i18n.t('record_free_mode')}
        </Text>
      </Surface>
      <View style={[styles.rightFabs, { top: insets.top + 12 }]}>
        <FAB icon="crosshairs-gps" size="small" style={{ backgroundColor: theme.colors.surface }} onPress={handleLocateMe} accessibilityLabel={i18n.t('map_locate_me')} />
        {guideBounds && (
          <FAB
            icon="fit-to-screen-outline"
            size="small"
            style={{ backgroundColor: theme.colors.surface }}
            onPress={() => cameraRef.current?.fitBounds(guideBounds, { padding: { top: insets.top + 80, right: 40, bottom: 260, left: 40 }, duration: 400 })}
            accessibilityLabel={i18n.t('record_fit_route')}
          />
        )}
      </View>

      <Surface style={[styles.panel, { bottom: Math.max(16, insets.bottom + 12), backgroundColor: theme.colors.surface }]} elevation={4}>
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
          {liveRemainingM !== null && (
            <View style={styles.metric}>
              <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_remaining')}</Text>
              <Text variant="titleMedium" style={styles.metricValue}>{formatDistance(liveRemainingM)}</Text>
            </View>
          )}
        </View>
        <Text variant="labelSmall" style={[styles.pointsText, { color: theme.colors.onSurfaceVariant }]}>
          {i18n.t('hike_points', { count: summary.pointCount })}
        </Text>
        {hikeState.status === 'idle' ? (
          <Button mode="contained" icon="record-circle-outline" loading={busy} disabled={busy} onPress={() => void handleStart()}>
            {i18n.t('hike_start')}
          </Button>
        ) : (
          <View style={styles.actionsRow}>
            <Button style={{ flex: 1 }} mode="outlined" icon={hikeState.status === 'recording' ? 'pause' : 'play'} loading={busy} disabled={busy} onPress={() => void handlePauseResume()}>
              {hikeState.status === 'recording' ? i18n.t('hike_pause') : i18n.t('hike_resume')}
            </Button>
            <Button style={{ flex: 1 }} mode="contained" icon="stop" disabled={busy} onPress={() => void handleStopAndSave()}>
              {i18n.t('hike_stop')}
            </Button>
          </View>
        )}
      </Surface>

      <Snackbar
        visible={savedSnackbarVisible}
        onDismiss={() => setSavedSnackbarVisible(false)}
        duration={6000}
        action={{
          label: i18n.t('record_view_offline_data'),
          onPress: () => {
            setSavedSnackbarVisible(false);
            router.push({ pathname: '/app/(tabs)/offline', params: { tab: 'tracks' } });
          },
        }}
      >
        {i18n.t('record_saved_offline')}
      </Snackbar>
      {snackbar ? <Snackbar visible onDismiss={() => setSnackbar('')}>{snackbar}</Snackbar> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#e9edf0' },
  backFab: { position: 'absolute', left: 14, zIndex: 10 },
  rightFabs: { position: 'absolute', right: 14, gap: 8, zIndex: 10 },
  modeBadge: { position: 'absolute', left: 66, right: 66, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, alignItems: 'center', zIndex: 9 },
  panel: { position: 'absolute', left: 12, right: 12, borderRadius: 18, padding: 14, gap: 10, zIndex: 10 },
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
