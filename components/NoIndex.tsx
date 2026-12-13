import React from 'react';
import Head from 'expo-router/head';

export default function NoIndex(): React.ReactElement {
  return (
    <Head>
      <meta name="robots" content="noindex,follow" />
    </Head>
  );
}
