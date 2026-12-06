import { Platform } from 'react-native';

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

export function trackRouteOpen(routeId: number | string, routeTitle: string, source: string): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.gtag !== 'function') {
    return;
  }

  const normalizedRouteId = String(routeId).trim();
  if (!/^\d+$/.test(normalizedRouteId)) return;

  window.gtag('event', 'route_open', {
    route_id: normalizedRouteId,
    route_title: routeTitle.trim().slice(0, 100),
    route_source: source,
  });
}
