import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import RecordScreen from '../../components/screens/RecordScreen';

export default function RecordRoute() {
  const { url, title, routeId } = useLocalSearchParams<{ url?: string; title?: string; routeId?: string }>();
  return <RecordScreen url={url} title={title} routeId={routeId} />;
}
