import React from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { ActivityIndicator, Button, ProgressBar, Surface, Text, useTheme } from 'react-native-paper';
import type { FeatureCollection, LineString, MultiLineString } from 'geojson';
import i18n from './i18n/i18n';

export default function RoutePreview({ geojson, isError = false, isArchiving = false, onRetry }: { geojson: FeatureCollection | null; isError?: boolean; isArchiving?: boolean; onRetry?: () => void }) {
  const theme = useTheme();
  const { width: viewportWidth } = useWindowDimensions();
  if (isArchiving) return <Surface style={[styles.preview, styles.status, { backgroundColor: theme.colors.surfaceVariant }]} elevation={0}>
    <View style={styles.statusContent}>
      <View style={styles.archiveMessage}>
        <ActivityIndicator size="small" />
        <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('detail_preview_archiving')}</Text>
      </View>
      {onRetry ? <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retryAction}><Text variant="labelLarge" style={{ color: theme.colors.primary }}>{i18n.t('retry')}</Text></Pressable> : null}
    </View>
  </Surface>;
  if (isError) return <Surface style={[styles.preview, styles.status, { backgroundColor: theme.colors.surfaceVariant }]} elevation={0}>
    <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('detail_preview_error')}</Text>
    {onRetry ? <Button compact mode="text" onPress={onRetry}>{i18n.t('retry')}</Button> : null}
  </Surface>;
  if (!geojson) return <Surface style={[styles.preview, styles.status, { backgroundColor: theme.colors.surfaceVariant }]} elevation={0}><ProgressBar indeterminate /><Text>{i18n.t('loading')}</Text></Surface>;

  const lines = geojson.features.flatMap((feature) => {
    if (feature.geometry?.type === 'LineString') return [(feature.geometry as LineString).coordinates];
    if (feature.geometry?.type === 'MultiLineString') return (feature.geometry as MultiLineString).coordinates;
    return [];
  }).filter((line) => line.length > 1).map((line) => {
    const step = Math.max(1, Math.ceil(line.length / 250));
    return line.filter((_, index) => index === 0 || index === line.length - 1 || index % step === 0);
  });

  const allPoints = lines.flat();
  if (allPoints.length < 2) return <Surface style={[styles.preview, styles.status, { backgroundColor: theme.colors.surfaceVariant }]} elevation={0}><Text>{i18n.t('detail_preview_unavailable')}</Text></Surface>;
  const latitude = allPoints.reduce((sum, point) => sum + point[1], 0) / allPoints.length;
  const longitudeScale = Math.max(0.2, Math.cos(latitude * Math.PI / 180));
  const xValues = allPoints.map((point) => point[0] * longitudeScale);
  const minX = xValues.reduce((min, value) => Math.min(min, value), Infinity);
  const maxX = xValues.reduce((max, value) => Math.max(max, value), -Infinity);
  const minY = allPoints.reduce((min, point) => Math.min(min, point[1]), Infinity);
  const maxY = allPoints.reduce((max, point) => Math.max(max, point[1]), -Infinity);
  const deltaX = Math.max(maxX - minX, 1e-7), deltaY = Math.max(maxY - minY, 1e-7);
  const canvasWidth = Math.min(420, Math.max(220, viewportWidth - 80)), canvasHeight = 156, padding = 20;
  const scale = Math.min((canvasWidth - padding * 2) / deltaX, (canvasHeight - padding * 2) / deltaY);
  const offsetX = (canvasWidth - deltaX * scale) / 2, offsetY = (canvasHeight - deltaY * scale) / 2;
  const project = (point: number[]) => ({ x: offsetX + (point[0] * longitudeScale - minX) * scale, y: offsetY + (maxY - point[1]) * scale });
  const segments = lines.flatMap((line, lineIndex) => line.slice(1).map((point, index) => {
    const start = project(line[index]), end = project(point), length = Math.hypot(end.x - start.x, end.y - start.y);
    return { key: `${lineIndex}-${index}`, left: (start.x + end.x - length) / 2, top: (start.y + end.y) / 2 - 2, length, angle: Math.atan2(end.y - start.y, end.x - start.x), start: index === 0 && lineIndex === 0 ? start : null, end: index === line.length - 2 && lineIndex === lines.length - 1 ? end : null };
  }));
  return <Surface style={[styles.preview, { backgroundColor: theme.colors.surfaceVariant }]} elevation={0}>
    <View style={{ width: canvasWidth, height: canvasHeight, alignSelf: 'center', overflow: 'hidden' }}>
      {segments.map((segment) => <View key={segment.key} style={{ position: 'absolute', left: segment.left, top: segment.top, width: Math.max(2, segment.length), height: 4, borderRadius: 4, backgroundColor: theme.colors.primary, transform: [{ rotate: `${segment.angle}rad` }] }} />)}
      {segments[0]?.start && <View style={{ position: 'absolute', left: segments[0].start.x - 5, top: segments[0].start.y - 5, width: 10, height: 10, borderRadius: 5, backgroundColor: theme.colors.tertiary, borderWidth: 2, borderColor: theme.colors.surface }} />}
      {segments[segments.length - 1]?.end && <View style={{ position: 'absolute', left: segments[segments.length - 1].end!.x - 6, top: segments[segments.length - 1].end!.y - 6, width: 12, height: 12, borderRadius: 6, backgroundColor: theme.colors.error, borderWidth: 2, borderColor: theme.colors.surface }} />}
    </View>
  </Surface>;
}

const styles = StyleSheet.create({
  preview: { borderRadius: 16, padding: 12, overflow: 'hidden' },
  status: { minHeight: 156, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 },
  statusContent: { alignItems: 'center', justifyContent: 'center', gap: 12 },
  archiveMessage: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  retryAction: { paddingHorizontal: 12, paddingVertical: 8 },
});
