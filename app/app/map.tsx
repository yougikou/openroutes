import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import MapScreen from '../../components/screens/MapScreen';

export default function MapRoute() {
  const { url, title, source, standalone, routeId, mode } = useLocalSearchParams<{ url: string; title: string; source: string; standalone?: string; routeId?: string; mode?: string }>();

  return <MapScreen url={url} title={title} source={source} standalone={standalone} routeId={routeId} mode={mode} />;
}
