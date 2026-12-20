import React, { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet, Platform, Linking, Alert } from 'react-native';
import { ActivityIndicator, FAB, Text, useTheme, Button } from 'react-native-paper';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { convertBlobUrlToRawUrl } from '../../utils/url';
import { getOfflineRouteGeoJson } from '../../utils/offlineMapUtils';
import { trackRouteOpen } from '../../utils/analytics';

// Only import Leaflet modules on Web to avoid Metro bundler issues on Native
let MapContainer: any, TileLayer: any, GeoJSON: any, CircleMarker: any, Circle: any, Popup: any, Marker: any, useMap: any, L: any;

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

const validPosition = (p: unknown) => Array.isArray(p) && p.length >= 2 &&
  p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

const validLine = (line: unknown) => Array.isArray(line) && line.length >= 2 && line.every(validPosition);

function validateRoute(data: any) {
  let hasTrack = false;
  function validGeometry(g: any): boolean {
    const c = g?.coordinates;
    switch (g?.type) {
      case 'Point': return validPosition(c);
      case 'MultiPoint': return Array.isArray(c) && c.length > 0 && c.every(validPosition);
      case 'GeometryCollection':
        return Array.isArray(g.geometries) && g.geometries.every(validGeometry);
      case 'LineString':
        if (!validLine(c)) return false;
        hasTrack = true;
        return true;
      case 'MultiLineString':
        if (!Array.isArray(c) || !c.length || !c.every(validLine)) return false;
        hasTrack = true;
        return true;
      default: return false;
    }
  }
  return data?.type === 'FeatureCollection' && Array.isArray(data.features) &&
    data.features.every((f: any) => f?.type === 'Feature' && validGeometry(f.geometry)) && hasTrack;
}

const FitBounds = ({ layer }: { layer: React.RefObject<any> }) => {
  const map = useMap();
  useEffect(() => {
    const bounds = layer.current?.getBounds();
    if (bounds?.isValid()) map.fitBounds(bounds, { padding: [50, 50], maxZoom: 18 });
  }, [layer, map]);
  return null;
};

interface MapScreenProps {
  url?: string;
  title?: string;
  source?: string;
  standalone?: string;
  routeId?: string;
}

const MapScreen: React.FC<MapScreenProps> = ({ url, title, source, standalone, routeId }) => {
  const theme = useTheme();
  const router = useRouter();
  const [geoJsonData, setGeoJsonData] = useState<any>(null);
  const [userLocation, setUserLocation] = useState<Location.LocationObject | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mapInstance, setMapInstance] = useState<any>(null);
  const trackedRouteId = React.useRef<string | null>(null);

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
  const [cssFailed, setCssFailed] = useState(false);
  const routeStyle = React.useMemo(() => ({ color: theme.colors.primary, weight: 4 }), [theme.colors.primary]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const existing = document.querySelector<HTMLLinkElement>('#leaflet-css');
    const link = existing ?? document.createElement('link');
    const onError = () => {
      setCssFailed(true);
      if (!existing) link.remove();
    };
    link.addEventListener('error', onError);
    if (!existing) {
      link.id = 'leaflet-css';
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }
    return () => link.removeEventListener('error', onError);
  }, []);

  // Fetch GeoJSON
  useEffect(() => {
    let cancelled = false;
    const fetchData = async () => {
      setLoading(true);
      setError(null);
      setGeoJsonData(null);
      const readLocal = () => getOfflineRouteGeoJson(Number(routeId));
      try {
        let data = source === 'offline' && routeId ? await readLocal() : null;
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
          }
        }
        if (cancelled) return;
        if (validateRoute(data)) setGeoJsonData(data);
        else setError('The route is empty or contains invalid track data.');
      } catch (err) {
        console.error(err);
        if (!cancelled) setError('Failed to load route data');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void fetchData();
    return () => { cancelled = true; };
  }, [url, routeId, source, attempt]);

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
        <Text style={{ color: theme.colors.error }}>{error}</Text>
        <Button mode="contained" onPress={() => retry()}>Retry</Button>
        <FAB icon="arrow-left" style={styles.backFab} onPress={handleBack} label="Back" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
       {cssFailed && <Text>Map styles could not load. Some controls may appear misplaced.</Text>}
       <View style={styles.mapContainer}>
          <MapContainer
            preferCanvas={true}
            center={[0, 0]}
            zoom={2}
            style={{ width: '100%', height: '100%' }}
            zoomControl={false}
            ref={setMapInstance}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              crossOrigin="anonymous"
            />

            {geoJsonData && <GeoJSON ref={layer} key={url} data={geoJsonData} style={routeStyle} />}
            {geoJsonData && <FitBounds layer={layer} />}

            {userLocation && <UserLocationMarker userLocation={userLocation} heading={heading} />}
          </MapContainer>
       </View>

       {!standalone && (
         <FAB
           icon="arrow-left"
           style={[styles.backFab, { backgroundColor: theme.colors.surface }]}
           onPress={handleBack}
           size="small"
         />
       )}

       <FAB
         icon="crosshairs-gps"
         style={[styles.locateFab, { backgroundColor: theme.colors.surface }]}
         onPress={handleLocateMe}
         accessibilityLabel="Locate Me"
         size="small"
       />

       {!standalone && (
         <FAB
           icon="open-in-new"
           style={[styles.openFab, { backgroundColor: theme.colors.surface }]}
           onPress={handleOpenInBrowser}
           size="small"
         />
       )}

       <View style={[styles.titleContainer, { backgroundColor: theme.colors.surfaceVariant }, standalone ? { left: 16 } : undefined]}>
          <Text variant="titleMedium" numberOfLines={1}>{title || 'Route Map'}</Text>
       </View>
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
  }
});

export default MapScreen;
