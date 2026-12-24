import React, { useEffect, useState } from 'react';
import { View, StyleSheet, useWindowDimensions, ScrollView, ActivityIndicator, Platform } from 'react-native';
import { List, useTheme, Surface, Text, Button, Divider, Avatar, Banner, Portal, Dialog, Paragraph } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import i18n from '../i18n/i18n';
import { readData, deleteData } from '../apis/StorageAPI';
import { exchangeToken } from '../apis/GitHubAPI';
import { createOAuthState, parseOAuthCallback } from '../../utils/oauthParams';
import Redirector from '../Redirector';
import { useLanguage } from '../i18n/LanguageContext';
import { SUPPORTED_LANGUAGES } from '../i18n/supportedLanguages';
import { useAppTheme, type ThemePreference } from '../ThemeContext';
import PageHeading from '../PageHeading';
import { layout } from '../designTokens';
import Constants from 'expo-constants';

const GITHUB_CLIENT_ID = process.env.EXPO_PUBLIC_GITHUB_CLIENT_ID?.trim();
const GITHUB_NATIVE_CLIENT_ID = process.env.EXPO_PUBLIC_GITHUB_NATIVE_CLIENT_ID?.trim();
const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';

const compareVersions = (left: string, right: string): number | null => {
  const parse = (value: string) => {
    const match = value.match(/^v?(\d+)\.(\d+)\.(\d+)$/);
    return match ? match.slice(1).map(Number) : null;
  };

  const leftParts = parse(left);
  const rightParts = parse(right);
  if (!leftParts || !rightParts) return null;

  for (let index = 0; index < leftParts.length; index += 1) {
    if (leftParts[index] !== rightParts[index]) return leftParts[index] > rightParts[index] ? 1 : -1;
  }
  return 0;
};

const SettingScreen = (): React.ReactElement => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isDesktop = width >= layout.desktop;
  const contentMaxWidth = isDesktop ? layout.reading : '100%';
  const router = useRouter();
  const { code } = useLocalSearchParams();

  const [githubToken, setGithubToken] = useState<string | null>(null);
  const [isExchanging, setIsExchanging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDisclaimerVisible, setIsDisclaimerVisible] = useState(false);
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [isRefreshingApp, setIsRefreshingApp] = useState(false);

  const updateAvailable = latestVersion !== null && compareVersions(latestVersion, APP_VERSION) === 1;

  useEffect(() => {
    if (Platform.OS === 'web') return;
    try {
      WebBrowser.maybeCompleteAuthSession();
    } catch (error) {
      console.warn('Could not complete the previous authentication session:', error);
    }
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web') return;

    let isMounted = true;
    const checkLatestVersion = async () => {
      try {
        const response = await fetch(`/openroutes/version.json?check=${Date.now()}`, { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json() as { version?: unknown };
        if (isMounted && typeof data.version === 'string') setLatestVersion(data.version);
      } catch {
        // Keep the current version usable when the update check is offline.
      }
    };

    void checkLatestVersion();
    const intervalId = window.setInterval(() => void checkLatestVersion(), 60_000);
    window.addEventListener('focus', checkLatestVersion);
    document.addEventListener('visibilitychange', checkLatestVersion);

    return () => {
      isMounted = false;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', checkLatestVersion);
      document.removeEventListener('visibilitychange', checkLatestVersion);
    };
  }, []);

  const handleForceRefresh = async () => {
    if (Platform.OS !== 'web') return;
    setIsRefreshingApp(true);

    try {
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.getRegistration('/openroutes/');
        if (registration) {
          const controllerChanged = new Promise<void>((resolve) => {
            const timeoutId = window.setTimeout(resolve, 10_000);
            navigator.serviceWorker.addEventListener('controllerchange', () => {
              window.clearTimeout(timeoutId);
              resolve();
            }, { once: true });
          });
          await registration.update();
          if (registration.waiting) registration.waiting.postMessage({ type: 'SKIP_WAITING' });
          if (registration.installing || registration.waiting) await controllerChanged;
        }
      }
    } catch (error) {
      console.warn('Could not update the service worker before refreshing:', error);
    }

    const refreshUrl = new URL(window.location.href);
    refreshUrl.searchParams.set('_appRefresh', Date.now().toString());
    window.location.replace(refreshUrl.toString());
  };

  const handleConnect = async () => {
    const workerUrl = process.env.EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL?.trim();
    if (Platform.OS === 'web') {
      if (!GITHUB_CLIENT_ID || !workerUrl) {
        setErrorMsg('GitHub authentication is not configured. Set EXPO_PUBLIC_GITHUB_CLIENT_ID and EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL.');
        return;
      }
      // Self-contained Auth Flow:
      // Open GitHub Authorize URL. We omit redirect_uri to let GitHub use the default registered callback,
      // which should be this Settings page (as per user instructions).
      // This avoids mismatch errors with the Worker which does not send redirect_uri during exchange.
      const authUrl = `https://github.com/login/oauth/authorize?client_id=${GITHUB_CLIENT_ID}&scope=identity%20public_repo`;
      window.location.href = authUrl;
      return;
    }

    if (!GITHUB_NATIVE_CLIENT_ID || !workerUrl) {
      setErrorMsg('Native GitHub authentication is not configured. Set EXPO_PUBLIC_GITHUB_NATIVE_CLIENT_ID and EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL.');
      return;
    }

    const state = createOAuthState();
    const redirectUri = Linking.createURL('app/githubauth');
    const authUrl = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(GITHUB_NATIVE_CLIENT_ID)}&scope=identity%20public_repo&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`;
    setIsExchanging(true);
    setErrorMsg(null);

    try {
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
      if (result.type === 'success' && result.url) {
        const callback = parseOAuthCallback(result.url, state);
        if ('error' in callback) {
          setErrorMsg(callback.error);
          return;
        }

        await exchangeToken(callback.code, { client: 'native', redirectUri });
        const token = await readData('github_access_token');
        if (token) {
          setGithubToken(token);
        } else {
          setErrorMsg('Failed to retrieve token.');
        }
      }
    } catch (error) {
      console.error('Error connecting to GitHub:', error);
      setErrorMsg(error instanceof Error ? error.message : 'Failed to connect to GitHub.');
    } finally {
      setIsExchanging(false);
    }
  };

  const handleDisconnect = async () => {
     await deleteData('github_access_token');
     setGithubToken(null);
  };

  useEffect(() => {
    const checkAuth = async () => {
      // 1. Check if we already have a token
      const token = await readData('github_access_token');
      if (token) {
        setGithubToken(token);
        // If we have a token but URL still has code, clean it up
        if (code) {
             router.setParams({ code: undefined });
        }
        return;
      }

      // 2. If no token, check if we have a code in URL to exchange
      if (code && typeof code === 'string' && !isExchanging) {
        setIsExchanging(true);
        setErrorMsg(null);
        try {
          await exchangeToken(code, Platform.OS === 'web' ? undefined : { client: 'native' });
          const newToken = await readData('github_access_token');
          if (newToken) {
            setGithubToken(newToken);
          } else {
             setErrorMsg('Failed to retrieve token.');
          }
        } catch (e: any) {
          console.error(e);
          setErrorMsg(e.message || 'Failed to connect to GitHub.');
        } finally {
          setIsExchanging(false);
          // 3. Clean URL (remove ?code=...)
          router.setParams({ code: undefined });
        }
      }
    };

    checkAuth();
  }, [code]);

  // Adjust container padding based on screen size
  const containerPadding = isDesktop ? 24 : 16;
  const { locale, changeLanguage } = useLanguage();
  const { preference: themePreference, setPreference: setThemePreference } = useAppTheme();
  const themeOptions: { value: ThemePreference; label: string }[] = [
    { value: 'system', label: i18n.t('theme_system') },
    { value: 'light', label: i18n.t('theme_light') },
    { value: 'dark', label: i18n.t('theme_dark') },
  ];

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Redirector />

      <ScrollView contentContainerStyle={{ alignItems: 'center', paddingTop: insets.top, paddingBottom: 24 }}>
        <View style={{ width: '100%', maxWidth: contentMaxWidth, padding: containerPadding }}>
          <PageHeading eyebrow={i18n.t('setting_eyebrow')} title={i18n.t('title_setting')} subtitle={i18n.t('setting_page_intro')} />

          {/* Error Banner */}
          <Banner
            visible={!!errorMsg}
            actions={[
              {
                label: i18n.t('confirm'),
                onPress: () => setErrorMsg(null),
              },
            ]}
            icon={({size}) => (
              <Avatar.Icon size={size} icon="alert-circle" style={{backgroundColor: theme.colors.errorContainer}} color={theme.colors.error} />
            )}
          >
            {errorMsg}
          </Banner>

          {/* Account Settings Section */}
          <View style={styles.sectionTitleContainer}>
            <Text variant="titleMedium" style={{ fontWeight: 'bold', color: theme.colors.onSurface }}>
              {i18n.t('setting_account')}
            </Text>
          </View>

          <Surface style={[styles.card, { backgroundColor: theme.colors.surface }]} elevation={1}>
            {isExchanging ? (
               <View style={styles.loadingState}>
                  <ActivityIndicator size="large" color={theme.colors.primary} />
                  <Text style={{ marginTop: 16 }}>{i18n.t('setting_connecting')}</Text>
               </View>
            ) : githubToken ? (
              <View style={styles.connectedState}>
                <Avatar.Icon size={48} icon="check-bold" style={{ backgroundColor: theme.colors.primaryContainer }} color={theme.colors.onPrimaryContainer} />
                <TitleSection title={i18n.t('setting_connected_title')} subtitle={i18n.t('setting_connected_desc')} />
                <Button mode="outlined" textColor={theme.colors.error} onPress={handleDisconnect}>
                  {i18n.t('setting_disconnect')}
                </Button>
              </View>
            ) : (
              <List.Item
                title={i18n.t('setting_github_oauth')}
                description={i18n.t('setting_connect_desc')}
                left={(props) => <List.Icon {...props} icon="github" color={theme.colors.onSurface} />}
                right={(props) => <Button mode="contained" compact style={{ alignSelf: 'center', marginLeft: 8 }} onPress={handleConnect}>{i18n.t('setting_connect_btn')}</Button>}
                style={{ paddingVertical: 12 }}
                titleStyle={{ fontWeight: 'bold' }}
              />
            )}
          </Surface>

          {/* Language Settings Section */}
          <View style={[styles.sectionTitleContainer, { marginTop: 24 }]}>
            <Text variant="titleMedium" style={{ fontWeight: 'bold', color: theme.colors.onSurface }}>
              {i18n.t('theme_appearance')}
            </Text>
          </View>
          <Surface style={[styles.card, { backgroundColor: theme.colors.surface }]} elevation={1}>
            <List.Accordion
              title={themeOptions.find((option) => option.value === themePreference)?.label || i18n.t('theme_system')}
              left={(props) => <List.Icon {...props} icon="theme-light-dark" />}
            >
              {themeOptions.map((option) => (
                <List.Item
                  key={option.value}
                  title={option.label}
                  right={(props) => (option.value === themePreference ? <List.Icon {...props} icon="check" /> : null)}
                  onPress={() => { void setThemePreference(option.value); }}
                />
              ))}
            </List.Accordion>
          </Surface>

          {/* Language Settings Section */}
          <View style={[styles.sectionTitleContainer, { marginTop: 24 }]}>
            <Text variant="titleMedium" style={{ fontWeight: 'bold', color: theme.colors.onSurface }}>
              {i18n.t('setting_language')}
            </Text>
          </View>
          <Surface style={[styles.card, { backgroundColor: theme.colors.surface }]} elevation={1}>
            <List.Accordion
              title={SUPPORTED_LANGUAGES.find((l) => l.code === locale)?.label || i18n.t('setting_select_language')}
              left={(props) => <List.Icon {...props} icon="translate" />}
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <List.Item
                  key={lang.code}
                  title={lang.label}
                  right={(props) => (lang.code === locale ? <List.Icon {...props} icon="check" /> : null)}
                  onPress={() => changeLanguage(lang.code)}
                />
              ))}
            </List.Accordion>
          </Surface>

          {/* Disclaimer Section */}
          <View style={[styles.sectionTitleContainer, { marginTop: 24 }]}>
            <Text variant="titleMedium" style={{ fontWeight: 'bold', color: theme.colors.onSurface }}>
              {i18n.t('disclaimer_title')}
            </Text>
          </View>
          <Surface style={[styles.card, { backgroundColor: theme.colors.surface, padding: 16 }]} elevation={1}>
             <Text variant="bodyMedium" style={{ marginBottom: 8 }}>{i18n.t('disclaimer_summary')}</Text>
             <Button mode="text" onPress={() => setIsDisclaimerVisible(true)} style={{ alignSelf: 'flex-start', marginLeft: -8 }}>
               {i18n.t('disclaimer_detail_btn')}
             </Button>
          </Surface>

          {/* App Info Section (Example) */}
          <View style={[styles.sectionTitleContainer, { marginTop: 24 }]}>
            <Text variant="titleMedium" style={{ fontWeight: 'bold', color: theme.colors.onSurface }}>
              {i18n.t('setting_about')}
            </Text>
          </View>
          <Surface style={[styles.card, { backgroundColor: theme.colors.surface }]} elevation={1}>
            <List.Item
              title={i18n.t('setting_version')}
              description={`v${APP_VERSION}`}
              left={(props) => <List.Icon {...props} icon="information-outline" />}
            />
            {updateAvailable && Platform.OS === 'web' && (
              <>
                <Divider />
                <View style={{ padding: 16, gap: 8 }}>
                  <Text variant="bodyMedium">{i18n.t('setting_update_available', { version: latestVersion })}</Text>
                  <Button mode="contained" icon="refresh" loading={isRefreshingApp} disabled={isRefreshingApp} onPress={() => void handleForceRefresh()}>
                    {i18n.t('setting_force_refresh')}
                  </Button>
                </View>
              </>
            )}
            <Divider />
            <List.Item
              title={i18n.t('setting_opensource')}
              description={i18n.t('setting_visit_repo')}
              left={(props) => <List.Icon {...props} icon="code-tags" />}
              onPress={() => Linking.openURL('https://github.com/yougikou/openroutes')}
            />
          </Surface>

        </View>
      </ScrollView>

      <Portal>
        <Dialog visible={isDisclaimerVisible} onDismiss={() => setIsDisclaimerVisible(false)}>
          <Dialog.Title>{i18n.t('disclaimer_title')}</Dialog.Title>
          <Dialog.ScrollArea style={{ maxHeight: Math.max(200, Math.round(height * 0.56)), paddingHorizontal: 0 }}>
            <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingVertical: 12 }}>
              <Paragraph>
                {i18n.t('disclaimer_full_text')}
              </Paragraph>
            </ScrollView>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            <Button onPress={() => setIsDisclaimerVisible(false)}>{i18n.t('confirm')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
};

const TitleSection = ({ title, subtitle }: {title: string, subtitle: string}) => (
  <View style={{ flex: 1, marginLeft: 16 }}>
    <Text variant="titleMedium" style={{ fontWeight: 'bold' }}>{title}</Text>
    <Text variant="bodyMedium" style={{ opacity: 0.7 }}>{subtitle}</Text>
  </View>
)

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerContainer: {
    zIndex: 1,
  },
  headerContent: {
    width: '100%',
    alignSelf: 'center',
  },
  sectionTitleContainer: {
    marginBottom: 12,
    paddingHorizontal: 4
  },
  card: {
    borderRadius: 16,
    overflow: 'hidden',
  },
  connectedState: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16
  },
  loadingState: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24
  }
});

export default SettingScreen;
