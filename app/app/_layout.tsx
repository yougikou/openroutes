import { Stack } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { PWAInstallPrompt } from '../../components/PWAInstallPrompt';

export default function AppLayout() {
  // Interactive /app/** routes are marked noindex and depend on client-only state
  // (Paper vector icons, viewport width, locale, dark mode, Leaflet). Deferring
  // until mount prevents React #418 hydration mismatches while keeping public
  // landing pages (/, /en, /zh) fully server-rendered.
  const [hasMounted, setHasMounted] = useState(Platform.OS !== 'web');
  useEffect(() => { setHasMounted(true); }, []);

  if (!hasMounted) {
    return <View style={{ flex: 1 }} />;
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="map" />
        <Stack.Screen name="detail" />
        <Stack.Screen name="record" />
        <Stack.Screen name="githubauth" />
      </Stack>
      <PWAInstallPrompt />
    </View>
  );
}
