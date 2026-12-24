import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { ActivityIndicator, FAB, Snackbar, Surface, Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { Camera, GeoJSONSource, Layer, Map as MapView } from '@maplibre/maplibre-react-native';
import type { CameraRef, GeoJSONSourceRef, PressEventWithFeatures } from '@maplibre/maplibre-react-native';
import type { Feature, FeatureCollection, Point } from 'geojson';
import MapRouteCard from '../MapRouteCard';
import MapFilterBar from '../MapFilterBar';
import { FilterState, filterRoutes } from '../../utils/filterUtils';
import { computeBoundsCamera } from '../../utils/mapBounds';
import i18n from '../i18n/i18n';

const OSM_STYLE = {
  version: 8 as const,
  glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
  sources: {
    osm: {
      type: 'raster' as const,
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [{ id: 'osm-raster', type: 'raster' as const, source: 'osm' }],
};

const EMPTY_FILTERS: FilterState = {
  types: new Set(),
  difficulties: new Set(),
  distance: { min: 0, max: Infinity },
  time: { min: 0, max: Infinity },
};

const isPointFeature = (value: unknown): value is Feature<Point> => {
  if (!value || typeof value !== 'object') return false;
  const feature = value as Feature;
  return feature.type === 'Feature' && feature.geometry?.type === 'Point' &&
    Array.isArray(feature.geometry.coordinates) && feature.geometry.coordinates.length >= 2 &&
    Number.isFinite(feature.geometry.coordinates[0]) && Number.isFinite(feature.geometry.coordinates[1]) &&
    Math.abs(feature.geometry.coordinates[0]) <= 180 && Math.abs(feature.geometry.coordinates[1]) <= 90 &&
    feature.properties != null && feature.properties.id != null;
};

const cleanIndex = (value: unknown): FeatureCollection | null => {
  if (!value || typeof value !== 'object' || (value as { type?: unknown }).type !== 'FeatureCollection' ||
      !Array.isArray((value as { features?: unknown }).features)) return null;
  const features = (value as FeatureCollection).features.filter(isPointFeature);
  return { type: 'FeatureCollection', features };
};

const WorldMapScreen: React.FC = () => {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const mapRef = useRef<GeoJSONSourceRef>(null);
  const cameraRef = useRef<CameraRef>(null);
  const locationSubscription = useRef<Location.LocationSubscription | null>(null);
  const mounted = useRef(true);
  const fitOnce = useRef(false);
  const mapReady = useRef(false);
  const [geoData, setGeoData] = useState<FeatureCollection | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [selectedRoutes, setSelectedRoutes] = useState<any[]>([]);
  const [filterVisible, setFilterVisible] = useState(false);
  const [mapAreaWidth, setMapAreaWidth] = useState(0);
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [location, setLocation] = useState<[number, number] | null>(null);

  const loadRoutesIndex = useCallback(async () => {
    if (loading) return;
    setLoading(true);
    try {
      const owner = process.env.EXPO_PUBLIC_GITHUB_OWNER || 'yougikou';
      const repo = process.env.EXPO_PUBLIC_GITHUB_REPO || 'openroutes';
      const indexUrl = `https://raw.githubusercontent.com/${owner}/${repo}/assets/routes-index.geojson`;
      const response = await fetch(indexUrl);
      if (!response.ok) throw new Error(`Route index request failed with status ${response.status}.`);
      const index = cleanIndex(await response.json());
      if (!index) throw new Error('The route index has an invalid GeoJSON structure.');
      if (!mounted.current) return;
      setGeoData(index);
      fitOnce.current = false;
    } catch (error) {
      console.warn('Failed to load routes index:', error);
      if (mounted.current) setMessage(i18n.t('map_loading_error'));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [loading]);

  useEffect(() => { void loadRoutesIndex(); }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      locationSubscription.current?.remove();
    };
  }, []);

  const routeMap = useMemo(() => {
    const result = new Map<string, any>();
    geoData?.features.forEach(feature => {
      const route = { ...feature.properties, geometry: feature.geometry };
      result.set(String(feature.properties?.id), route);
    });
    return result;
  }, [geoData]);

  const filteredRoutes = useMemo(() => geoData ? filterRoutes(geoData.features, filters) : [], [filters, geoData]);
  const markerData = useMemo(() => ({ type: 'FeatureCollection', features: filteredRoutes }) as FeatureCollection, [filteredRoutes]);

  const routeExtentBounds = useMemo<[number, number, number, number] | null>(() => {
    if (!geoData || geoData.features.length === 0) return null;
    const coordinates = geoData.features
      .map(feature => feature.geometry.type === 'Point' ? feature.geometry.coordinates : null)
      .filter(Boolean) as [number, number][];
    if (!coordinates.length) return null;
    const lngs = coordinates.map(point => point[0]);
    const lats = coordinates.map(point => point[1]);
    return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
  }, [geoData]);

  const initialCamera = useMemo(() => {
    if (!routeExtentBounds) return { center: [137.0, 36.5] as [number, number], zoom: 4.5 };
    return computeBoundsCamera(
      routeExtentBounds,
      viewportWidth || 390,
      viewportHeight || 844,
      { top: insets.top + 70, right: 54, bottom: 120, left: 54 },
      8,
    );
  }, [insets.top, routeExtentBounds, viewportHeight, viewportWidth]);

  const fitRouteExtent = useCallback(() => {
    if (!routeExtentBounds || fitOnce.current) return;
    const target = computeBoundsCamera(
      routeExtentBounds,
      viewportWidth || 390,
      viewportHeight || 844,
      { top: insets.top + 70, right: 54, bottom: 120, left: 54 },
      8,
    );
    cameraRef.current?.jumpTo({ center: target.center, zoom: target.zoom });
    fitOnce.current = true;
  }, [insets.top, routeExtentBounds, viewportHeight, viewportWidth]);

  useEffect(() => {
    if (mapReady.current && routeExtentBounds && !fitOnce.current) {
      fitRouteExtent();
    }
  }, [fitRouteExtent, routeExtentBounds]);

  const handleMarkerPress = useCallback((event: { nativeEvent: PressEventWithFeatures }) => {
    const nativeEvent = event.nativeEvent as PressEventWithFeatures & { stopPropagation?: () => void };
    nativeEvent.stopPropagation?.();
    const feature = nativeEvent.features?.[0];
    if (!feature) {
      setFilterVisible(false);
      return;
    }
    const properties = feature.properties ?? {};
    if (properties.cluster) {
      const clusterId = Number(properties.cluster_id);
      const center = feature.geometry.type === 'Point' ? feature.geometry.coordinates as [number, number] : nativeEvent.lngLat;
      const openLeaves = async () => {
        try {
          const leaves = await mapRef.current?.getClusterLeaves(clusterId, 50, 0);
          const routes = (leaves ?? [])
            .map(leaf => routeMap.get(String(leaf.properties?.id ?? leaf.id ?? '')))
            .filter(Boolean);
          if (routes.length > 0 && mounted.current) setSelectedRoutes(routes);
        } catch {
          // Ignore leaf fetch failures.
        }
      };
      void mapRef.current?.getClusterExpansionZoom(clusterId).then(zoom => {
        if (zoom >= 13) {
          void openLeaves();
        } else {
          cameraRef.current?.easeTo({ center, zoom: Math.min(zoom + 0.5, 16), duration: 400 });
        }
      }).catch(() => void openLeaves());
      return;
    }
    const routeId = String(properties.id ?? feature.id ?? '');
    const route = routeMap.get(routeId);
    if (route) setSelectedRoutes([route]);
  }, [routeMap]);

  const handleLocateMe = useCallback(async () => {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        setMessage(i18n.t('map_location_error'));
        return;
      }
      const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (!mounted.current) return;
      const center: [number, number] = [current.coords.longitude, current.coords.latitude];
      setLocation(center);
      cameraRef.current?.flyTo({ center, zoom: 10, duration: 700 });
      locationSubscription.current?.remove();
      const subscription = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 20, timeInterval: 5000 }, next => {
        setLocation([next.coords.longitude, next.coords.latitude]);
      });
      if (mounted.current) locationSubscription.current = subscription;
      else subscription.remove();
    } catch (error) {
      console.warn('Could not locate device:', error);
      setMessage(i18n.t('map_location_error'));
    }
  }, []);

  const locationData = useMemo(() => ({
    type: 'FeatureCollection',
    features: location ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: location } }] : [],
  }) as FeatureCollection, [location]);

  return (
    <View style={styles.container} onLayout={event => setMapAreaWidth(event.nativeEvent.layout.width)}>
      <MapView
        mapStyle={OSM_STYLE}
        style={StyleSheet.absoluteFill}
        onPress={() => setFilterVisible(false)}
        onDidFinishLoadingMap={() => {
          mapReady.current = true;
          fitRouteExtent();
        }}
      >
        <Camera ref={cameraRef} initialViewState={initialCamera} maxZoom={18} />
        <GeoJSONSource
          ref={mapRef}
          id="world-routes"
          data={markerData}
          cluster
          clusterRadius={50}
          clusterMaxZoom={12}
          onPress={handleMarkerPress}
        >
          <Layer
            id="route-clusters"
            type="circle"
            filter={['has', 'point_count']}
            paint={{
              'circle-color': ['step', ['get', 'point_count'], '#4a9f68', 20, '#e2a33a', 100, '#d96347'],
              'circle-radius': ['step', ['get', 'point_count'], 18, 20, 22, 100, 27],
              'circle-stroke-color': '#ffffff',
              'circle-stroke-width': 2,
            }}
          />
          <Layer
            id="route-cluster-count"
            type="symbol"
            filter={['has', 'point_count']}
            layout={{
              'text-field': ['get', 'point_count_abbreviated'],
              'text-font': ['Open Sans Semibold'],
              'text-size': 12,
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            }}
            paint={{ 'text-color': '#ffffff' }}
          />
          <Layer
            id="individual-route-dots"
            type="circle"
            filter={['!', ['has', 'point_count']]}
            paint={{ 'circle-color': theme.colors.primary, 'circle-radius': 7, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }}
          />
        </GeoJSONSource>
        {location && (
          <GeoJSONSource id="world-user-location" data={locationData}>
            <Layer id="world-user-location-dot" type="circle" paint={{ 'circle-color': '#4285F4', 'circle-radius': 7, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 }} />
          </GeoJSONSource>
        )}
      </MapView>

      <MapFilterBar onFilterChange={setFilters} visible={filterVisible} setVisible={setFilterVisible} availableWidth={mapAreaWidth} topOffset={insets.top + 10} />
      <Surface style={[styles.routeCountBadge, { top: insets.top + 12, backgroundColor: theme.colors.surface }]} elevation={2}>
        <Text variant="labelLarge" style={{ color: theme.colors.onSurface }}>{filteredRoutes.length} {i18n.t(filteredRoutes.length === 1 ? 'map_route' : 'map_routes')}</Text>
      </Surface>
      <FAB icon="record-circle-outline" color={theme.dark ? '#EF4444' : '#DC2626'} style={[styles.recordFab, { backgroundColor: theme.colors.surface }]} onPress={() => router.push('/app/record')} accessibilityLabel={i18n.t('record_title')} size="small" />
      <FAB icon="crosshairs-gps" style={[styles.locateFab, { backgroundColor: theme.colors.surface }]} onPress={handleLocateMe} accessibilityLabel={i18n.t('map_locate_me')} size="small" />
      <FAB icon="refresh" style={[styles.reloadFab, { backgroundColor: theme.colors.surface }]} onPress={() => void loadRoutesIndex()} loading={loading} accessibilityLabel={i18n.t('retry')} size="small" />
      {loading && !geoData && <View style={styles.loading}><ActivityIndicator size="large" /></View>}
      {selectedRoutes.length > 0 && <MapRouteCard routes={selectedRoutes} onClose={() => setSelectedRoutes([])} />}
      <Snackbar visible={Boolean(message)} onDismiss={() => setMessage('')}>{message}</Snackbar>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, position: 'relative' },
  loading: { ...StyleSheet.absoluteFillObject, justifyContent: 'center', alignItems: 'center' },
  recordFab: { position: 'absolute', bottom: 200, right: 16, zIndex: 10 },
  locateFab: { position: 'absolute', bottom: 140, right: 16, zIndex: 10 },
  reloadFab: { position: 'absolute', bottom: 80, right: 16, zIndex: 10 },
  routeCountBadge: { position: 'absolute', top: 16, right: 16, zIndex: 10, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9 },
});

export default WorldMapScreen;
