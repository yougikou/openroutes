import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Icon, Text, useTheme } from 'react-native-paper';
import i18n from './i18n/i18n';
import { loadHikeRecorderState } from '../utils/hikeRecorder.web';
import type { HikeRecorderState } from '../utils/hikeRecorder';
import { summarizeHikeTrack } from '../utils/hikeTracking';

const formatDuration = (ms: number): string => [
  Math.floor(ms / 3_600_000),
  Math.floor((ms % 3_600_000) / 60_000),
  Math.floor((ms % 60_000) / 1_000),
].map((value) => String(value).padStart(2, '0')).join(':');

const formatDistance = (meters: number): string =>
  meters < 1_000 ? `${Math.round(meters)} m` : `${(meters / 1_000).toFixed(2)} km`;

export default function ActiveHikeBanner({ bottomOffset = 16 }: { bottomOffset?: number }): React.ReactElement | null {
  const router = useRouter();
  const theme = useTheme();
  const [state, setState] = useState<HikeRecorderState | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const next = await loadHikeRecorderState();
        if (active) {
          setState((prev) => {
            if (
              prev &&
              prev.status === next.status &&
              prev.status === 'idle' &&
              prev.points.length === next.points.length
            ) {
              return prev;
            }
            return next;
          });
          if (next.status === 'recording') setNowMs(Date.now());
        }
      } catch {
        // Keep banner non-intrusive on transient storage errors.
      }
    };
    void poll();
    const timer = setInterval(() => { void poll(); }, 2_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  if (!state || state.status === 'idle') return null;

  const endMs = state.status === 'recording'
    ? nowMs
    : state.pausedAtMs ?? state.points[state.points.length - 1]?.timestampMs ?? state.startedAtMs ?? nowMs;
  const elapsedMs = state.startedAtMs === null ? 0 : Math.max(0, endMs - state.startedAtMs - (state.pausedDurationMs ?? 0));
  const summary = summarizeHikeTrack(state.points);
  const isAlert = state.isOffRoute;
  const bgColor = isAlert ? '#b3261e' : state.status === 'paused' ? theme.colors.secondaryContainer : theme.colors.primary;
  const fgColor = isAlert ? '#ffffff' : state.status === 'paused' ? theme.colors.onSecondaryContainer : theme.colors.onPrimary;
  const label = i18n.t(state.status === 'paused' ? 'record_paused_banner' : 'record_active_banner', {
    time: formatDuration(elapsedMs),
    distance: formatDistance(summary.distanceM),
  });

  return (
    <Pressable onPress={() => router.push('/app/record')} style={[styles.banner, { bottom: bottomOffset, backgroundColor: bgColor }]}>
      <View style={styles.row}>
        <Icon source={isAlert ? 'alert' : state.status === 'paused' ? 'pause-circle' : 'record-circle'} size={18} color={fgColor} />
        <Text variant="labelLarge" numberOfLines={1} style={[styles.text, { color: fgColor }]}>
          {isAlert ? `${i18n.t('hike_off_route', { distance: Math.round(state.offRouteDistanceM ?? 0) })} · ${label}` : label}
        </Text>
        <Icon source="chevron-right" size={18} color={fgColor} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: { position: 'absolute', left: 12, right: 12, zIndex: 30, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 10, elevation: 5, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  text: { flex: 1, fontWeight: '700' },
});
