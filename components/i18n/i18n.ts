import { Platform } from 'react-native';
import { getLocales } from 'expo-localization';
import { I18n } from 'i18n-js';
import { translations, type SupportedLocale } from './supportedLanguages';

const DEFAULT_LOCALE: SupportedLocale = 'zh';

const safeGetLocales = () => {
  try {
    const locales = getLocales();
    return Array.isArray(locales) ? locales : [];
  } catch {
    return [];
  }
};

const i18n = new I18n(translations);
i18n.enableFallback = true;
i18n.defaultLocale = DEFAULT_LOCALE;

if (Platform.OS === 'ios' || Platform.OS === 'android') {
  const deviceLocale = safeGetLocales()[0]?.languageCode?.toLowerCase() as SupportedLocale | undefined;
  if (deviceLocale && translations[deviceLocale]) {
    i18n.locale = deviceLocale;
  } else {
    i18n.locale = DEFAULT_LOCALE;
  }
} else {
  i18n.locale = DEFAULT_LOCALE;
}

export const detectWebLocale = (): SupportedLocale => {
  const browserLocale = safeGetLocales()
    .map(({ languageCode }) => languageCode?.toLowerCase())
    .find((locale): locale is SupportedLocale => !!locale && locale in translations);
  return browserLocale ?? DEFAULT_LOCALE;
};

export default i18n;
