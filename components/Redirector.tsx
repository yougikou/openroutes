import React from 'react';
import { Platform } from 'react-native';
import { Redirect } from 'expo-router';

const Redirector = (): React.ReactElement | null => {
  if (
    Platform.OS === 'web' &&
    process.env.NODE_ENV === 'production' &&
    typeof window !== 'undefined' &&
    window.location
  ) {
    const currentPath = window.location.pathname;
    if (!currentPath.startsWith('/openroutes')) {
      const newPath = '/openroutes/' + currentPath;
      return <Redirect href={newPath} />;
    }
  }
  return null;
};

export default Redirector;
