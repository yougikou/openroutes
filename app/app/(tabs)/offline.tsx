import React, { useState, useCallback, useEffect } from 'react';
import { View, FlatList, StyleSheet, RefreshControl } from 'react-native';
import { Appbar, List, IconButton, Text, useTheme, Divider, Button, Portal, Dialog, SegmentedButtons } from 'react-native-paper';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import NoIndex from '../../../components/NoIndex';
import i18n from '../../../components/i18n/i18n';
import { getOfflineMaps, deleteOfflineMap, OfflineMap } from '../../../utils/offlineMapUtils';
import { listRecordedTracks, deleteRecordedTrack, type RecordedTrackMeta } from '../../../utils/recordedTrackStore';

type OfflineTab = 'maps' | 'tracks';

const formatSize = (bytes?: number) => {
  if (!bytes) return '';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) {
    return `(${(bytes / 1024).toFixed(1)} KB)`;
  }
  return `(${mb.toFixed(1)} MB)`;
};

const formatDistance = (meters: number) =>
  meters < 1_000 ? `${Math.round(meters)} m` : `${(meters / 1_000).toFixed(2)} km`;

const formatDuration = (ms: number) => [
  Math.floor(ms / 3_600_000),
  Math.floor((ms % 3_600_000) / 60_000),
  Math.floor((ms % 60_000) / 1_000),
].map((v) => String(v).padStart(2, '0')).join(':');

export default function OfflineDataScreen() {
  const theme = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [activeTab, setActiveTab] = useState<OfflineTab>(params.tab === 'tracks' ? 'tracks' : 'maps');
  const [maps, setMaps] = useState<OfflineMap[]>([]);
  const [tracks, setTracks] = useState<RecordedTrackMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'map'; id: number } | { kind: 'track'; id: string } | null>(null);

  useEffect(() => {
    if (params.tab === 'tracks') setActiveTab('tracks');
    else if (params.tab === 'maps') setActiveTab('maps');
  }, [params.tab]);

  const loadAll = useCallback(async (isPullToRefresh = false) => {
    if (isPullToRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const [mapData, trackData] = await Promise.all([getOfflineMaps(), listRecordedTracks()]);
      setMaps(mapData);
      setTracks(trackData);
    } catch (e) {
      console.error(e);
    } finally {
      if (isPullToRefresh) setRefreshing(false);
      else setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadAll(false);
    }, [loadAll]),
  );

  const executeDelete = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === 'map') {
      await deleteOfflineMap(deleteTarget.id);
    } else {
      await deleteRecordedTrack(deleteTarget.id);
    }
    setDeleteTarget(null);
    void loadAll(false);
  };

  const handleViewMap = (item: OfflineMap) => {
    router.push({
      pathname: '/app/map',
      params: {
        url: item.geojson.uri,
        title: item.title,
        routeId: item.number.toString(),
        source: 'offline',
      },
    });
  };

  const handleViewTrack = (item: RecordedTrackMeta) => {
    router.push({
      pathname: '/app/map',
      params: {
        trackId: item.id,
        title: item.title,
        source: 'recorded',
      },
    });
  };

  const handleShareTrack = (item: RecordedTrackMeta) => {
    router.push({
      pathname: '/app/(tabs)/share',
      params: {
        trackId: item.id,
      },
    });
  };

  const renderMapItem = ({ item }: { item: OfflineMap }) => (
    <List.Item
      title={item.title}
      titleNumberOfLines={1}
      description={`${new Date(item.savedAt).toLocaleDateString()} - ${item.tileCount || 0} ${i18n.t('offline_cached_tiles')} ${formatSize(item.size)}`.trim()}
      descriptionNumberOfLines={2}
      left={(props) => <List.Icon {...props} icon="map-check" />}
      right={() => (
        <View style={styles.rowActions}>
          <Button onPress={() => handleViewMap(item)} mode="text" compact>{i18n.t('view_in_map')}</Button>
          <IconButton
            icon="delete"
            onPress={() => setDeleteTarget({ kind: 'map', id: item.id })}
            iconColor={theme.colors.error}
            accessibilityLabel={i18n.t('offline_delete')}
          />
        </View>
      )}
    />
  );

  const renderTrackItem = ({ item }: { item: RecordedTrackMeta }) => (
    <List.Item
      title={item.title}
      titleNumberOfLines={1}
      description={`${new Date(item.recordedAtMs).toLocaleString()} · ${formatDistance(item.distanceM)} · ${formatDuration(item.durationMs)} · +${Math.round(item.elevationGainM)} m · ${item.pointCount} pts ${formatSize(item.sizeBytes)}`.trim()}
      descriptionNumberOfLines={2}
      left={(props) => <List.Icon {...props} icon="map-marker-path" color={theme.colors.primary} />}
      right={() => (
        <View style={styles.rowActions}>
          <IconButton
            icon="map-outline"
            onPress={() => handleViewTrack(item)}
            accessibilityLabel={i18n.t('view_in_map')}
          />
          <IconButton
            icon="share-variant-outline"
            iconColor={theme.colors.primary}
            onPress={() => handleShareTrack(item)}
            accessibilityLabel={i18n.t('offline_share_track')}
          />
          <IconButton
            icon="delete"
            onPress={() => setDeleteTarget({ kind: 'track', id: item.id })}
            iconColor={theme.colors.error}
            accessibilityLabel={i18n.t('offline_delete')}
          />
        </View>
      )}
    />
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <NoIndex />
      <Appbar.Header elevated>
        <Appbar.Content title={i18n.t('offline_manage_title')} />
      </Appbar.Header>

      <View style={styles.tabBar}>
        <SegmentedButtons
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as OfflineTab)}
          buttons={[
            {
              value: 'maps',
              icon: 'map-check',
              label: `${i18n.t('offline_tab_maps')} (${maps.length})`,
            },
            {
              value: 'tracks',
              icon: 'map-marker-path',
              label: `${i18n.t('offline_tab_tracks')} (${tracks.length})`,
            },
          ]}
        />
        {activeTab === 'tracks' && (
          <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant, textAlign: 'center' }}>
            {i18n.t('offline_tracks_online_hint')}
          </Text>
        )}
      </View>

      {activeTab === 'maps' ? (
        maps.length === 0 && !loading ? (
          <View style={styles.emptyContainer}>
            <Text variant="bodyLarge" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('offline_empty')}</Text>
          </View>
        ) : (
          <FlatList
            data={maps}
            keyExtractor={(item) => item.id.toString()}
            renderItem={renderMapItem}
            ItemSeparatorComponent={Divider}
            contentInsetAdjustmentBehavior="never"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void loadAll(true); }} />}
          />
        )
      ) : tracks.length === 0 && !loading ? (
        <View style={styles.emptyContainer}>
          <Text variant="bodyLarge" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('offline_tracks_empty')}</Text>
        </View>
      ) : (
        <FlatList
          data={tracks}
          keyExtractor={(item) => item.id}
          renderItem={renderTrackItem}
          ItemSeparatorComponent={Divider}
          contentInsetAdjustmentBehavior="never"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void loadAll(true); }} />}
        />
      )}

      <Portal>
        <Dialog visible={deleteTarget !== null} onDismiss={() => setDeleteTarget(null)}>
          <Dialog.Title>
            {deleteTarget?.kind === 'track' ? i18n.t('offline_delete_track_title') : i18n.t('offline_delete_title')}
          </Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium">
              {deleteTarget?.kind === 'track' ? i18n.t('offline_delete_track_message') : i18n.t('offline_delete_message')}
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setDeleteTarget(null)}>{i18n.t('cancel')}</Button>
            <Button onPress={() => { void executeDelete(); }} textColor={theme.colors.error}>{i18n.t('offline_delete')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabBar: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 6 },
  rowActions: { flexDirection: 'row', alignItems: 'center' },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
});
