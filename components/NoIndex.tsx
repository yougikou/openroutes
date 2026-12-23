import React from 'react';
import { Platform } from 'react-native';
import Head from 'expo-router/head';

export default function NoIndex(): React.ReactElement | null {
  if (Platform.OS !== 'web') return null;
  return (
    <Head>
      <meta name="robots" content="noindex,follow" />
    </Head>
  );
}
