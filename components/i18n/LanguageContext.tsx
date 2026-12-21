import React, { createContext, useState, useEffect, useContext } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { usePathname } from 'expo-router';
import i18n, { detectWebLocale } from './i18n';
import { translations, type SupportedLocale } from './supportedLanguages';

type LanguageContextType = {
  locale: SupportedLocale;
  changeLanguage: (locale: SupportedLocale) => Promise<void>;
};

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocale] = useState<SupportedLocale>(i18n.locale as SupportedLocale);
  const pathname = usePathname();

  useEffect(() => {
    const loadLanguage = async () => {
      try {
        const savedLocale = await AsyncStorage.getItem('user-language');
        const nextLocale = savedLocale && savedLocale in translations
          ? savedLocale as SupportedLocale
          : Platform.OS === 'web'
            ? detectWebLocale()
            : undefined;
        if (nextLocale && nextLocale !== locale) {
          i18n.locale = nextLocale;
          setLocale(nextLocale);
        }
      } catch (e) {
        console.error('Failed to load language', e);
      }
    };

    void loadLanguage();
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const normalizedPathname = pathname.replace(/\/+$/, '') || '/';
      const landingPageLocale: Record<string, string> = {
        '/': 'ja',
        '/en': 'en',
        '/zh': 'zh-CN',
      };
      document.documentElement.lang = landingPageLocale[normalizedPathname] ?? locale;
    }
  }, [locale, pathname]);

  const changeLanguage = async (newLocale: SupportedLocale) => {
    i18n.locale = newLocale;
    setLocale(newLocale);
    await AsyncStorage.setItem('user-language', newLocale);
  };

  return (
    <LanguageContext.Provider value={{ locale, changeLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
};
