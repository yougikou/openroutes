import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, useColorScheme } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAppTheme } from './theme';

export type ThemePreference = 'system' | 'light' | 'dark';
interface ThemeContextValue {
  preference: ThemePreference;
  isDark: boolean;
  setPreference: (value: ThemePreference) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export const ThemeProvider = ({ children }: { children: React.ReactNode }) => {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');
  const [hasMounted, setHasMounted] = useState(false);
  useEffect(() => { setHasMounted(true); }, []);
  useEffect(() => {
    AsyncStorage.getItem('user-theme').then((saved) => {
      if (saved === 'system' || saved === 'light' || saved === 'dark') setPreferenceState(saved);
    }).catch((error) => console.warn('Could not load theme preference', error));
  }, []);
  const setPreference = async (value: ThemePreference) => {
    setPreferenceState(value);
    try { await AsyncStorage.setItem('user-theme', value); }
    catch (error) { console.warn('Could not save theme preference', error); }
  };
  const isDark = preference === 'dark' || (preference === 'system' && (Platform.OS !== 'web' || hasMounted) && systemScheme === 'dark');
  const activeTheme = getAppTheme(isDark);
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const background = activeTheme.colors.background;
      document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
      document.documentElement.style.backgroundColor = background;
      document.body.style.backgroundColor = background;
    }
  }, [activeTheme.colors.background, isDark]);
  const value = useMemo(() => ({ preference, isDark, setPreference }), [preference, isDark]);
  return (
    <ThemeContext.Provider value={value}>
      <PaperProvider theme={activeTheme}>
        {Platform.OS !== 'web' && <StatusBar style={isDark ? 'light' : 'dark'} />}
        {children}
      </PaperProvider>
    </ThemeContext.Provider>
  );
};

export const useAppTheme = () => {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useAppTheme must be used within ThemeProvider');
  return value;
};
