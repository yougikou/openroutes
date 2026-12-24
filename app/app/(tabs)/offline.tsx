import React, { useState, useCallback } from 'react';
import { View, FlatList, StyleSheet, RefreshControl } from 'react-native';
import { Appbar, List, IconButton, Text, useTheme, Divider, Button, Portal, Dialog } from 'react-native-paper';
import { useRouter, useFocusEffect } from 'expo-router';
import NoIndex from '../../../components/NoIndex';
import i18n from '../../../components/i18n/i18n';
import { getOfflineMaps, deleteOfflineMap, OfflineMap } from '../../../utils/offlineMapUtils';

export default function OfflineMapsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [maps, setMaps] = useState<OfflineMap[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [deleteVisible, setDeleteVisible] = useState(false);
  const [mapToDelete, setMapToDelete] = useState<number | null>(null);

  const loadMaps = useCallback(async (isPullToRefresh = false) => {
    if (isPullToRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const data = await getOfflineMaps();
      setMaps(data);
    } catch (e) {
      console.error(e);
    } finally {
      if (isPullToRefresh) setRefreshing(false);
      else setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadMaps(false);
    }, [loadMaps])
  );

  const handleDeleteRequest = (id: number) => {
    setMapToDelete(id);
    setDeleteVisible(true);
  };

  const executeDelete = async () => {
    if (mapToDelete !== null) {
      await deleteOfflineMap(mapToDelete);
      setMapToDelete(null);
      setDeleteVisible(false);
      void loadMaps(false);
    }
  };

  const handleView = (item: OfflineMap) => {
     router.push({
        pathname: '/app/map',
        params: {
            url: item.geojson.uri,
            title: item.title,
            routeId: item.number.toString(),
            source: 'offline'
        }
     });
  };

  const formatSize = (bytes?: number) => {
      if (!bytes) return '';
      const mb = bytes / (1024 * 1024);
      if (mb < 1) {
          const kb = bytes / 1024;
          return `(${kb.toFixed(1)} KB)`;
      }
      return `(${mb.toFixed(1)} MB)`;
  };

  const renderItem = ({ item }: { item: OfflineMap }) => (
    <List.Item
      title={item.title}
      titleNumberOfLines={1}
      description={`${new Date(item.savedAt).toLocaleDateString()} - ${item.tileCount || 0} ${i18n.t('offline_cached_tiles')} ${formatSize(item.size)}`.trim()}
      descriptionNumberOfLines={2}
      left={props => <List.Icon {...props} icon="map-check" />}
      right={() => (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Button onPress={() => handleView(item)} mode="text" compact>{i18n.t('view_in_map')}</Button>
          <IconButton icon="delete" onPress={() => handleDeleteRequest(item.id)} iconColor={theme.colors.error} accessibilityLabel={i18n.t('offline_delete')} />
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

      {maps.length === 0 && !loading ? (
          <View style={styles.emptyContainer}>
              <Text variant="bodyLarge">{i18n.t('offline_empty')}</Text>
          </View>
      ) : (
          <FlatList
            data={maps}
            keyExtractor={(item) => item.id.toString()}
            renderItem={renderItem}
            ItemSeparatorComponent={Divider}
            contentInsetAdjustmentBehavior="never"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void loadMaps(true); }} />}
          />
      )}

      <Portal>
        <Dialog visible={deleteVisible} onDismiss={() => setDeleteVisible(false)}>
          <Dialog.Title>{i18n.t('offline_delete_title')}</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium">{i18n.t('offline_delete_message')}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setDeleteVisible(false)}>{i18n.t('cancel')}</Button>
            <Button onPress={executeDelete} textColor={theme.colors.error}>{i18n.t('offline_delete')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    opacity: 0.6
  }
});
