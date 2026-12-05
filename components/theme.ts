import { MD3DarkTheme, MD3LightTheme as DefaultTheme, type MD3Theme } from 'react-native-paper';

export const theme: MD3Theme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    // Primary: A bright, modern 'Spring/Nature' green. Distinctive but not harsh.
    primary: '#00BA63',
    onPrimary: '#FFFFFF',
    primaryContainer: '#D1F7E2',
    onPrimaryContainer: '#00391D',

    // Secondary: Blue Grey. Modern, serious, complements green without clashing.
    secondary: '#546E7A',
    onSecondary: '#FFFFFF',
    secondaryContainer: '#ECEFF1',
    onSecondaryContainer: '#263238',

    // Tertiary: Ocean Blue. For accents/info.
    tertiary: '#0288D1',
    onTertiary: '#FFFFFF',
    tertiaryContainer: '#E1F5FE',
    onTertiaryContainer: '#002845',

    error: '#BA1A1A',
    onError: '#FFFFFF',
    errorContainer: '#FFDAD6',
    onErrorContainer: '#410002',

    // Backgrounds: Pure White for that 'Bright/Light' feel.
    background: '#F3F5F1',
    onBackground: '#191C1C',

    surface: '#FFFFFF',
    onSurface: '#191C1C',
    // Surface Variant: Neutral clean gray. Removed the green tint to avoid 'overwhelming green'.
    surfaceVariant: '#E9EEE8',
    onSurfaceVariant: '#46524A',

    outline: '#707973',
    outlineVariant: '#D5DDD5',

    // Elevation: subtle cool gray/white tones.
    elevation: {
      level0: 'transparent',
      level1: '#F8FAF7',
      level2: '#EEF2ED',
      level3: '#E8EDE7',
      level4: '#E2E8E1',
      level5: '#DDE4DC',
    },
  },
};

export const darkTheme: MD3Theme = {
  ...MD3DarkTheme,
  colors: {
    ...MD3DarkTheme.colors,
    primary: '#6DD58C', onPrimary: '#00391D', primaryContainer: '#00522B', onPrimaryContainer: '#B5F3CA',
    secondary: '#B8C9CF', onSecondary: '#243238', secondaryContainer: '#3A4A50', onSecondaryContainer: '#D4E4E9',
    tertiary: '#8ACCF4', onTertiary: '#00344D', tertiaryContainer: '#004B6D', onTertiaryContainer: '#C6E7FF',
    background: '#111412', onBackground: '#E1E3DF', surface: '#191D1A', onSurface: '#E1E3DF',
    surfaceVariant: '#252B27', onSurfaceVariant: '#C0C9C2', outline: '#8A938C', outlineVariant: '#414943',
  },
};

export const getAppTheme = (isDark: boolean): MD3Theme => isDark ? darkTheme : theme;
