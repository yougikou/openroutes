import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, ScrollView, StyleSheet, useWindowDimensions, Linking, Platform } from 'react-native';
import { Appbar, Text, Avatar, Button, Surface, Chip, Divider, useTheme, Portal, Snackbar } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import Head from 'expo-router/head';
import { Image } from 'expo-image';
import i18n from '../i18n/i18n';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { RouteIssue, fetchIssueById } from '../apis/GitHubAPI';
import { cacheRouteDetail, getCachedRouteDetail } from '../../utils/RouteCache';
import { readData } from '../apis/StorageAPI';
import { convertBlobUrlToRawUrl, isRouteFilePendingArchive } from '../../utils/url';
import { downloadFile } from '../../utils/FileHelper';
import { createRouteFilename } from '../../utils/routeFilename';
import { buildStandardGpx } from '../../utils/gpxExport';
import { sendRouteToWatch } from '../../utils/wearSync';
import type { FeatureCollection } from 'geojson';
import tokml from 'geojson-to-kml';
import RoutePreview from '../RoutePreview';
import { trackRouteOpen } from '../../utils/analytics';

export default function RouteDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const [routeItem, setRouteItem] = useState<RouteIssue | null>(null);
  const [routeGeoJson, setRouteGeoJson] = useState<FeatureCollection | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [snackbarVisible, setSnackbarVisible] = useState(false);
  const [snackbarMsg, setSnackbarMsg] = useState('');
  const [isSendingToWatch, setIsSendingToWatch] = useState(false);
  const trackedRouteId = useRef<number | null>(null);

  useEffect(() => {
    if (!routeItem || trackedRouteId.current === routeItem.number) return;
    trackedRouteId.current = routeItem.number;
    trackRouteOpen(routeItem.number, routeItem.title, 'detail');
  }, [routeItem]);

  const handleSendToWatch = async () => {
    if (!routeItem || !routeGeoJson || isSendingToWatch) return;
    setIsSendingToWatch(true);
    try {
      const result = await sendRouteToWatch({
        routeId: routeItem.number,
        title: routeItem.title,
        geojson: routeGeoJson,
      });
      if (result.status === 'sent') {
        setSnackbarMsg(
          result.tileCount > 0
            ? i18n.t('wear_sent_with_tiles', { count: result.tileCount })
            : i18n.t('wear_sent_no_tiles'),
        );
      } else if (result.status === 'not_paired') {
        setSnackbarMsg(i18n.t('wear_not_paired'));
      } else if (result.status === 'unavailable') {
        setSnackbarMsg(i18n.t('wear_unavailable_build', { count: result.tileCount }));
      } else {
        setSnackbarMsg(i18n.t('wear_sync_error'));
      }
      setSnackbarVisible(true);
    } catch (error) {
      console.warn('Failed to send route to watch:', error);
      setSnackbarMsg(i18n.t('wear_sync_error'));
      setSnackbarVisible(true);
    } finally {
      setIsSendingToWatch(false);
    }
  };

  const handleDownloadPress = () => {
     if (!routeItem?.geojson?.uri) return;
     if (isRouteFilePendingArchive(routeItem.geojson.uri)) {
       setSnackbarMsg(i18n.t('detail_preview_archiving'));
       setSnackbarVisible(true);
       return;
     }
     cacheRouteDetail(routeItem);
     router.push({
       pathname: '/app/map',
       params: {
         url: routeItem.geojson.uri,
         title: routeItem.title,
         routeId: routeItem.number.toString(),
         mode: 'offline-capture',
       },
     });
  };

  const loadRoute = useCallback(async () => {
    setLoadError(false);
    setIsLoading(true);
    if (params.item && typeof params.item === 'string') {
      try {
        const parsed = JSON.parse(params.item) as RouteIssue;
        setRouteItem(parsed);
        cacheRouteDetail(parsed);
        setIsLoading(false);
        return;
      } catch (error) {
        console.error('Failed to parse item param', error);
      }
    }
    const idValue = params.id;
    const idStr = Array.isArray(idValue) ? idValue[0] : idValue;
    const issueNumber = Number(idStr);
    if (!Number.isInteger(issueNumber) || issueNumber < 1) {
      setRouteItem(null);
      setLoadError(true);
      setIsLoading(false);
      return;
    }
    const cached = getCachedRouteDetail(issueNumber);
    setRouteItem(cached);
    try {
      const token = await readData('github_access_token');
      const issue = await fetchIssueById(issueNumber, token);
      setRouteItem(issue);
      cacheRouteDetail(issue);
    } catch (error) {
      console.error('Failed to load route issue', error);
      if (!cached) setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, [params.item, params.id]);

  useEffect(() => { void loadRoute(); }, [loadRoute]);

  const previewUri = routeItem?.geojson?.uri;
  const isPendingArchive = isRouteFilePendingArchive(previewUri ?? '');
  const loadPreview = useCallback(async () => {
    setRouteGeoJson(null);
    setPreviewError(false);
    if (!previewUri) return;
    if (isRouteFilePendingArchive(previewUri)) {
      return;
    }
    try {
      const response = await fetch(convertBlobUrlToRawUrl(previewUri));
      if (!response.ok) throw new Error(`GeoJSON request failed (${response.status})`);
      setRouteGeoJson(await response.json() as FeatureCollection);
    } catch (error) {
      console.error('Failed to load route preview', error);
      setPreviewError(true);
    }
  }, [previewUri]);

  useEffect(() => { void loadPreview(); }, [loadPreview]);

  const retryPreview = useCallback(async () => {
    if (isPendingArchive && routeItem) {
      try {
        const latestIssue = await fetchIssueById(routeItem.number);
        setRouteItem(latestIssue);
        cacheRouteDetail(latestIssue);
      } catch (error) {
        console.error('Failed to refresh route while its file is being archived', error);
      }
      return;
    }
    void loadPreview();
  }, [isPendingArchive, loadPreview, routeItem]);

  const handleViewMap = () => {
    if (isRouteFilePendingArchive(previewUri ?? '')) {
      setSnackbarMsg(i18n.t('detail_preview_archiving'));
      setSnackbarVisible(true);
      return;
    }
    if (routeItem?.geojson?.uri) {
      router.push({ pathname: '/app/map', params: { url: routeItem.geojson.uri, title: routeItem.title, routeId: routeItem.number.toString(), source: 'detail' } });
    }
  };

  const exportRoute = async (format: 'gpx' | 'kml') => {
    const uri = routeItem?.geojson?.uri;
    if (!uri) return;
    if (isRouteFilePendingArchive(uri)) {
      setSnackbarMsg(i18n.t('detail_preview_archiving'));
      setSnackbarVisible(true);
      return;
    }
    try {
      const response = await fetch(convertBlobUrlToRawUrl(uri));
      if (!response.ok) throw new Error(`GeoJSON request failed (${response.status})`);
      const geojson = await response.json() as FeatureCollection;
      const data = format === 'gpx'
        ? buildStandardGpx(geojson, { title: routeItem.title, description: routeItem.description })
        : tokml(geojson);
      const filename = createRouteFilename(routeItem.number, routeItem.title, format);
      await downloadFile(data, filename, format === 'gpx' ? 'application/gpx+xml' : 'application/vnd.google-earth.kml+xml');
    } catch (error) {
      console.error(`Failed to export ${format.toUpperCase()}`, error);
      setSnackbarMsg(i18n.t('detail_export_error'));
      setSnackbarVisible(true);
    }
  };

  if (!routeItem && (isLoading || !loadError)) {
      return (
          <View style={{flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.colors.background}}>
              {Platform.OS === 'web' && (
                <Head>
                  <title>{i18n.t('loading')} - OpenRoutes</title>
                </Head>
              )}
              <Text>{i18n.t('loading')}</Text>
          </View>
      );
  }

  if (!routeItem) {
    return <View style={[styles.emptyState, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header elevated><Appbar.BackAction onPress={() => router.back()} /><Appbar.Content title={i18n.t('home_detail')} /></Appbar.Header>
      <View style={styles.emptyContent}>
        <Text variant="titleLarge" style={{ color: theme.colors.onSurface }}>{i18n.t('detail_load_error_title')}</Text>
        <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant, textAlign: 'center' }}>{i18n.t('detail_load_error')}</Text>
        <Button mode="contained" icon="refresh" onPress={() => void loadRoute()}>{i18n.t('retry')}</Button>
      </View>
    </View>;
  }

  const getLabelIcon = (labelName: string) => {
    switch (labelName.toLowerCase()) {
      case 'hiking': return 'hiking';
      case 'cycling': return 'bike';
      case 'walking': return 'walk';
      default: return undefined;
    }
  };

  const canonicalRouteUrl = `https://yougikou.github.io/openroutes/app/detail?id=${routeItem.number}`;
  const structuredData = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "name": routeItem.title,
    "description": routeItem.description || `Route shared by ${routeItem.user.login}`,
    "url": canonicalRouteUrl,
    "inLanguage": i18n.locale,
    "datePublished": routeItem.created_at,
    "author": {
        "@type": "Person",
        "name": routeItem.user.login
    },
    "image": routeItem.coverimg?.uri
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      {Platform.OS === 'web' && (
        <Head>
          <title>{routeItem.title} - OpenRoutes</title>
          <meta name="description" content={routeItem.description || `Route shared by ${routeItem.user.login}`} />
          <meta property="og:title" content={routeItem.title} />
          <meta property="og:description" content={routeItem.description || `Route shared by ${routeItem.user.login}`} />
          <meta property="og:url" content={canonicalRouteUrl} />
          <link rel="canonical" href={canonicalRouteUrl} />
          {routeItem.coverimg?.uri && <meta property="og:image" content={routeItem.coverimg.uri} />}
          <meta property="og:type" content="article" />
          <script type="application/ld+json">
            {JSON.stringify(structuredData)}
          </script>
        </Head>
      )}
      <Appbar.Header elevated>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title={i18n.t('home_detail')} />
      </Appbar.Header>

      <ScrollView contentContainerStyle={{ paddingBottom: 132 + insets.bottom }}>
         {/* Cover Image */}
         {routeItem.coverimg?.uri && (
             <Image
                source={{ uri: routeItem.coverimg.uri }}
                style={{ width: '100%', height: 250 }}
                contentFit="cover"
             />
         )}

         <View style={{ padding: 16, maxWidth: 800, alignSelf: 'center', width: '100%' }}>
            <Text variant="headlineMedium" style={{ fontWeight: 'bold', marginBottom: 8 }} accessibilityRole="header">{routeItem.title}</Text>

            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16 }}>
                <Avatar.Image size={44} source={{ uri: routeItem.user.avatar_url }} style={{ backgroundColor: 'transparent' }} />
                <View style={{ marginLeft: 12 }}>
                    <Text variant="titleSmall">{routeItem.user.login}</Text>
                    <Text variant="bodySmall" style={{ color: theme.colors.outline }}>{new Date(routeItem.created_at).toLocaleDateString(i18n.locale)}</Text>
                </View>
            </View>

            <View style={styles.statsContainer}>
                 <View style={[styles.statItem, { backgroundColor: theme.colors.surfaceVariant }]}>
                    <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('label_distance')}</Text>
                    <View style={styles.statValueRow}><MaterialCommunityIcons name="map-marker-distance" size={20} color={theme.colors.primary} /><Text variant="titleLarge" style={{fontWeight: 'bold'}}>{routeItem.distance ? `${routeItem.distance} ${i18n.t('home_unit_km')}` : i18n.t('unknown')}</Text></View>
                 </View>
                 <View style={[styles.statItem, { backgroundColor: theme.colors.surfaceVariant }]}>
                    <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('label_time')}</Text>
                    <View style={styles.statValueRow}><MaterialCommunityIcons name="clock-outline" size={20} color={theme.colors.tertiary} /><Text variant="titleLarge" style={{fontWeight: 'bold'}}>{routeItem.duration ? `${routeItem.duration} ${i18n.t('home_unit_hour')}` : i18n.t('unknown')}</Text></View>
                 </View>
            </View>

            <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 16}}>
                {routeItem.labels.map(l => (
                    <Chip key={l.id} icon={getLabelIcon(l.name)}>{i18n.t(l.name)}</Chip>
                ))}
            </View>

            <Divider style={{ marginVertical: 16 }} />

            {routeItem.geojson?.uri && (
                 <View style={{ gap: 12, marginTop: 24 }}>
                     <Text variant="titleMedium" style={{ fontWeight: 'bold' }}>{i18n.t('detail_route_preview')}</Text>
                     <RoutePreview geojson={routeGeoJson} isError={previewError} isArchiving={isPendingArchive} onRetry={() => { void retryPreview(); }} />
                     <View style={{ flexDirection: 'row', gap: 8 }}>
                       <Button style={{ flex: 1 }} mode="outlined" icon="download" onPress={() => void exportRoute('gpx')} disabled={isPendingArchive}>{i18n.t('home_download_gpx')}</Button>
                       <Button style={{ flex: 1 }} mode="outlined" icon="download" onPress={() => void exportRoute('kml')} disabled={isPendingArchive}>{i18n.t('home_download_kml')}</Button>
                     </View>
                     {Platform.OS !== 'web' && routeGeoJson && (
                       <Button
                         mode="contained-tonal"
                         icon="watch-variant"
                         loading={isSendingToWatch}
                         disabled={isPendingArchive || isSendingToWatch}
                         onPress={() => void handleSendToWatch()}
                       >
                         {i18n.t(isSendingToWatch ? 'wear_sending' : 'wear_send_to_watch')}
                       </Button>
                     )}
                 </View>
            )}

            {routeItem.html_url && (
              <Button style={{ marginTop: 8, alignSelf: 'flex-start' }} mode="text" icon="open-in-new" onPress={() => void Linking.openURL(routeItem.html_url)}>{i18n.t('detail_open_github')}</Button>
            )}

            {routeItem.description && (
                <View style={{ marginTop: 24 }}>
                   <Text variant="titleMedium" style={{ fontWeight: 'bold', marginBottom: 8 }}>{i18n.t('detail_info_title')}</Text>
                   <Text variant="bodyLarge">{routeItem.description}</Text>
                </View>
            )}
         </View>
      </ScrollView>

      {routeItem.geojson?.uri && (
        <View style={[styles.bottomActions, { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.outlineVariant, paddingHorizontal: Math.max(16, Math.min(32, (width - 760) / 2)), paddingBottom: Math.max(12, insets.bottom) }]}>
          <Button mode="contained" icon="map" style={{ flex: 1 }} contentStyle={{ minHeight: 48 }} onPress={handleViewMap}>{i18n.t('view_in_map')}</Button>
          <Button mode="outlined" icon="download" style={{ flex: 1 }} contentStyle={{ minHeight: 48 }} onPress={handleDownloadPress} disabled={isPendingArchive}>{i18n.t('offline_download_btn')}</Button>
      </View>
      )}

      <Portal>
        <Snackbar
            visible={snackbarVisible}
            onDismiss={() => setSnackbarVisible(false)}
            duration={3000}
        >
            {snackbarMsg}
        </Snackbar>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
    emptyState: { flex: 1 },
    emptyContent: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
    statsContainer: { flexDirection: 'row', gap: 12, marginVertical: 16 },
    statItem: { flex: 1, padding: 14, borderRadius: 16, gap: 8 },
    statValueRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    bottomActions: { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', gap: 12, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, elevation: 5 },
});
