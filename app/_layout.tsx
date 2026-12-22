import 'react-native-gesture-handler';
import React, { useEffect } from 'react';
import { Platform } from 'react-native';
import { Stack, usePathname } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AppErrorBoundary from '../components/AppErrorBoundary';
import { LanguageProvider } from '../components/i18n/LanguageContext';
import { ThemeProvider } from '../components/ThemeContext';
import { GA_MEASUREMENT_ID } from '../utils/analyticsConfig';

function AnalyticsPageView(): null {
  const pathname = usePathname();

  useEffect(() => {
    if (Platform.OS !== 'web' || !GA_MEASUREMENT_ID || typeof window.gtag !== 'function') {
      return;
    }

    const pagePath = window.location.pathname;
    window.gtag('event', 'page_view', {
      page_path: pagePath,
      page_location: `${window.location.origin}${pagePath}`,
      page_title: pagePath,
    });
  }, [pathname]);

  return null;
}

export default function RootLayout(): React.ReactElement {
  useEffect(() => {
    if (Platform.OS === 'web' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/openroutes/sw.js', { scope: '/openroutes/' })
        .catch((err) => console.error('SW registration failed:', err));
    }

    if (Platform.OS === 'web' && navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().then((persistent) => {
        if (persistent) {
          console.log('存储被标记为持久化，iOS 较难自动清理。');
        } else {
          console.log('无法获取持久化存储权限。');
        }
      });
    }
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AppErrorBoundary>
          <LanguageProvider>
            <ThemeProvider>
              <AnalyticsPageView />
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="index" />
                <Stack.Screen name="app" />
                <Stack.Screen name="view" />
              </Stack>
            </ThemeProvider>
          </LanguageProvider>
        </AppErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
