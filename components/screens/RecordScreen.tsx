import React, { useEffect, useMemo, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { Appbar, Banner, Button, Chip, Snackbar, Surface, Text, useTheme } from 'react-native-paper';
import { useRouter } from 'expo-router';
import type { FeatureCollection } from 'geojson';
import NoIndex from '../NoIndex';
import RoutePreview from '../RoutePreview';
import i18n from '../i18n/i18n';
import { convertBlobUrlToRawUrl } from '../../utils/url';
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

export interface RecordScreenProps {
  url?: string;
  title?: string;
  routeId?: string;
}

const formatDuration = (ms: number): string => [
  Math.floor(ms / 3_600_000),
  Math.floor((ms % 3_600_000) / 60_000),
  Math.floor((ms % 60_000) / 1_000),
].map((v) => String(v).padStart(2, '0')).join(':');

const formatDistance = (meters: number): string =>
  meters < 1_000 ? `${Math.round(meters)} m` : `${(meters / 1_000).toFixed(2)} km`;

export default function RecordScreen({ url, title, routeId }: RecordScreenProps): React.ReactElement {
  const theme = useTheme();
  const router = useRouter();
  const numericRouteId = Number(routeId);
  const validRouteId = Number.isSafeInteger(numericRouteId) && numericRouteId >= 1;
  const isFollowMode = Boolean(url || validRouteId);

  const [guideGeoJson, setGuideGeoJson] = useState<FeatureCollection | null>(null);
  const [guidePayload, setGuidePayload] = useState<WearRoutePayload | null>(null);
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

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    fetch(convertBlobUrlToRawUrl(url))
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: FeatureCollection) => {
        if (cancelled) return;
        setGuideGeoJson(data);
        try {
          setGuidePayload(buildWearRoutePayload(validRouteId ? numericRouteId : 0, title || i18n.t('route_label'), data));
        } catch (err) {
          console.warn('Could not build guide payload:', err);
        }
      })
      .catch(() => {
        if (!cancelled) setSnackbar(i18n.t('map_load_failed'));
      });
    return () => { cancelled = true; };
  }, [numericRouteId, title, url, validRouteId]);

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
      : hikeState.points[hikeState.points.length - 1]?.timestampMs ?? hikeState.startedAtMs ?? nowMs;
  const elapsedMs = hikeState.startedAtMs === null ? 0 : Math.max(0, endMs - hikeState.startedAtMs - (hikeState.pausedDurationMs ?? 0));
  const lastPoint = hikeState.points[hikeState.points.length - 1];
  const remainingM = useMemo(() => {
    if (!guidePayload || !lastPoint) return null;
    try {
      return computeOffRouteStatus(lastPoint.lat, lastPoint.lng, guidePayload).remainingDistanceM;
    } catch {
      return null;
    }
  }, [guidePayload, lastPoint]);

  const previewGeoJson = useMemo<FeatureCollection | null>(() => {
    const liveFeatures = hikeState.points.length >= 2
      ? trackPointsToGeoJson(hikeState.points, i18n.t('hike_recording')).features
      : [];
    const guideFeatures = guideGeoJson?.features ?? [];
    if (!liveFeatures.length && !guideFeatures.length) return null;
    return { type: 'FeatureCollection', features: [...guideFeatures, ...liveFeatures] };
  }, [guideGeoJson, hikeState.points]);

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <NoIndex />
      <Appbar.Header elevated>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title={i18n.t('record_title')} subtitle={isFollowMode ? title || i18n.t('record_follow_route') : i18n.t('record_free_mode')} />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.inner}>
          <Banner
            visible
            icon="alert-outline"
            style={{ backgroundColor: theme.colors.tertiaryContainer, borderRadius: 12 }}
            actions={[
              {
                label: 'App Releases',
                onPress: () => { void Linking.openURL('https://github.com/yougikou/openroutes/releases/latest'); },
              },
            ]}
          >
            {i18n.t('record_web_warning')}
          </Banner>

          {!isHikeRecorderSupported() && (
            <Text variant="bodyMedium" style={{ color: theme.colors.error }}>{i18n.t('record_no_gps_web')}</Text>
          )}

          {hikeState.isOffRoute && (
            <Chip icon="alert" style={styles.offRouteChip} textStyle={styles.offRouteText}>
              {i18n.t('hike_off_route', { distance: Math.round(hikeState.offRouteDistanceM ?? 0) })}
            </Chip>
          )}

          <Surface style={[styles.card, { backgroundColor: theme.colors.surface }]} elevation={2}>
            <View style={styles.metricsRow}>
              <View style={styles.metric}>
                <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_duration')}</Text>
                <Text variant="headlineSmall" style={styles.metricValue}>{formatDuration(elapsedMs)}</Text>
              </View>
              <View style={styles.metric}>
                <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_distance')}</Text>
                <Text variant="headlineSmall" style={styles.metricValue}>{formatDistance(summary.distanceM)}</Text>
              </View>
              <View style={styles.metric}>
                <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_ascent')}</Text>
                <Text variant="headlineSmall" style={styles.metricValue}>+{Math.round(summary.elevationGainM)} m</Text>
              </View>
              {remainingM !== null && (
                <View style={styles.metric}>
                  <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('record_remaining')}</Text>
                  <Text variant="headlineSmall" style={styles.metricValue}>{formatDistance(remainingM)}</Text>
                </View>
              )}
            </View>
            <Text variant="labelMedium" style={{ textAlign: 'center', color: theme.colors.onSurfaceVariant }}>
              {i18n.t('hike_points', { count: summary.pointCount })}
            </Text>

            {hikeState.status === 'idle' ? (
              <Button mode="contained" icon="record-circle-outline" loading={busy} disabled={busy || !isHikeRecorderSupported()} onPress={() => void handleStart()}>
                {i18n.t('hike_start')}
              </Button>
            ) : (
              <View style={styles.actionsRow}>
                <Button style={{ flex: 1 }} mode="outlined" icon={hikeState.status === 'recording' ? 'pause' : 'play'} loading={busy} disabled={busy} onPress={() => void handlePauseResume()}>
                  {hikeState.status === 'recording' ? i18n.t('hike_pause') : i18n.t('hike_resume')}
                </Button>
                <Button style={{ flex: 1 }} mode="contained" icon="stop" disabled={busy} onPress={() => void handleStopAndExport()}>
                  {i18n.t('hike_stop')}
                </Button>
              </View>
            )}
          </Surface>

          {previewGeoJson && (
            <Surface style={[styles.card, { backgroundColor: theme.colors.surface }]} elevation={1}>
              <Text variant="titleSmall" style={{ fontWeight: '700' }}>{i18n.t('detail_route_preview')}</Text>
              <RoutePreview geojson={previewGeoJson} />
            </Surface>
          )}
        </View>
      </ScrollView>

      {snackbar ? <Snackbar visible onDismiss={() => setSnackbar('')}>{snackbar}</Snackbar> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { padding: 16, alignItems: 'center' },
  inner: { width: '100%', maxWidth: 680, gap: 16 },
  card: { borderRadius: 16, padding: 16, gap: 14 },
  metricsRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  metric: { flex: 1, minWidth: 110, alignItems: 'center', gap: 4 },
  metricValue: { fontWeight: '700' },
  actionsRow: { flexDirection: 'row', gap: 12 },
  offRouteChip: { alignSelf: 'center', backgroundColor: '#ffe4dc' },
  offRouteText: { color: '#8a280e' },
});
