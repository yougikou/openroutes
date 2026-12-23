import React from 'react';
import { Platform } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import Head from 'expo-router/head';
import MapScreen from '../components/screens/MapScreen';

export default function ViewRoute() {
  const params = useLocalSearchParams<any>();
  return (
    <>
      {Platform.OS === 'web' && (
        <Head>
          <title>{params.title ? `${params.title} - Map` : 'Map View'} - OpenRoutes</title>
        </Head>
      )}
      <MapScreen {...params} standalone="true" />
    </>
  );
}
