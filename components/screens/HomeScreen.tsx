import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View, Platform, useWindowDimensions, ScrollView } from 'react-native';
import { FlashList, type FlashListRef, type ListRenderItem } from '@shopify/flash-list';
import { Appbar, Searchbar, Snackbar, ActivityIndicator, useTheme, IconButton, Text, Button, Chip, Portal, Dialog } from 'react-native-paper';
import type { FeatureCollection } from 'geojson';
import i18n from '../i18n/i18n';
import { fetchIssues, type RouteIssue, type RouteFilters } from '../apis/GitHubAPI';
import { readData, storeData } from '../apis/StorageAPI';
import tokml from 'geojson-to-kml';
import togpx from 'togpx';
import Redirector from '../Redirector';
import RouteCard from '../RouteCard';
import { useRouter, usePathname } from 'expo-router';
import Head from 'expo-router/head';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { downloadFile } from '../../utils/FileHelper';
import { createRouteFilename } from '../../utils/routeFilename';
import { convertBlobUrlToRawUrl, isRouteFilePendingArchive } from '../../utils/url';
import { cacheRouteDetail, getRouteCache, updateRouteCache, resetRouteCache } from '../../utils/RouteCache';
import PageHeading from '../PageHeading';
import { layout } from '../designTokens';
import { useLanguage } from '../i18n/LanguageContext';

const FILTERS: RouteFilters = { state: 'open' };
const PER_PAGE = 10;
const USAGE_NOTICE_STORAGE_KEY = 'site_usage_notice_acknowledged_v1';
const STATIC_BROWSE_TITLE = '日本の登山・ハイキングルート検索｜OpenRoutes';
const STATIC_BROWSE_DESCRIPTION = '山行記録とGPSログから、登山・ハイキング・徒歩・サイクリングのコースを検索。距離や所要時間を見比べ、対応ルートはGPX・KML形式で出力できます。';

interface SnackbarState {
  isVisible: boolean;
  message: string;
}

const INITIAL_SNACKBAR_STATE: SnackbarState = {
  isVisible: false,
  message: '',
};

const HomeScreen = (): React.ReactElement => {
  useLanguage(); // Re-render localized text and search metadata after language changes.
  const seoTitle = Platform.OS !== 'web' || typeof window === 'undefined' ? STATIC_BROWSE_TITLE : i18n.t('seo_home_title');
  const seoDescription = Platform.OS !== 'web' || typeof window === 'undefined' ? STATIC_BROWSE_DESCRIPTION : i18n.t('seo_home_description');
  const router = useRouter();
  const pathname = usePathname();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  // Responsive Layout Calculation
  const isUltrawide = width >= layout.ultrawide;
  const isWide = width >= layout.wide && width < layout.ultrawide;
  const isDesktop = width >= layout.desktop;
  const isTablet = width >= layout.tablet && width < layout.desktop;
  const numColumns = isUltrawide ? 5 : isWide ? 4 : isDesktop ? 3 : isTablet ? 2 : 1;
  const contentMaxWidth = isUltrawide
    ? layout.ultrawideContent
    : isWide
      ? layout.wideContent
      : isDesktop
        ? layout.content
        : layout.reading;

  const [githubToken, setGithubToken] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState(getRouteCache().searchQuery);
  const [selectedType, setSelectedType] = useState(getRouteCache().typeFilter);
  const [issues, setIssues] = useState<RouteIssue[]>(getRouteCache().issues);
  const pageRef = useRef(getRouteCache().page);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [currentPage, setCurrentPage] = useState(getRouteCache().page);
  const [isLoading, setIsLoading] = useState(false);
  const [isRestoringScroll, setIsRestoringScroll] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [snackbar, setSnackbar] = useState<SnackbarState>(INITIAL_SNACKBAR_STATE);
  const [isUsageNoticeVisible, setIsUsageNoticeVisible] = useState(false);
  const listRef = useRef<FlashListRef<RouteIssue> | null>(null);
  const webScrollRef = useRef<HTMLDivElement | null>(null);
  const requestIdRef = useRef(0);
  const isLoadingRef = useRef(false);
  const pendingRestoreOffsetRef = useRef<number | null>(null);
  const restoreFrameRef = useRef<number | null>(null);
  const restoreTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const autoRetryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasAutoRetriedRef = useRef(false);
  const isNavigatingAwayRef = useRef(false);

  useEffect(() => {
    if (Platform.OS !== 'web') return;

    let isMounted = true;
    void readData(USAGE_NOTICE_STORAGE_KEY).then((acknowledged) => {
      if (isMounted && acknowledged !== 'true') {
        setIsUsageNoticeVisible(true);
      }
    });

    return () => {
      isMounted = false;
    };
  }, []);

  const acknowledgeUsageNotice = useCallback(async () => {
    await storeData(USAGE_NOTICE_STORAGE_KEY, 'true');
    setIsUsageNoticeVisible(false);
  }, []);

  // Determine if we are restoring from cache to prevent animation re-run
  const isRestored = useRef(getRouteCache().issues.length > 0);

  const showSnackbar = useCallback((message: string) => {
    setSnackbar({ isVisible: true, message });
  }, []);

  const hideSnackbar = useCallback(() => {
    setSnackbar(INITIAL_SNACKBAR_STATE);
  }, []);

  const downloadGpxFile = useCallback(
    async (routeNumber: number, name: string, url?: string | null) => {
      if (url && isRouteFilePendingArchive(url)) {
        showSnackbar(i18n.t('detail_preview_archiving'));
        return;
      }
      if (!url || url.indexOf('github') === -1) {
        showSnackbar(i18n.t('home_download_prep'));
        return;
      }

      try {
        const response = await fetch(convertBlobUrlToRawUrl(url));
        const geoJsonData = (await response.json()) as FeatureCollection;
        const data = togpx(geoJsonData);
        const filename = createRouteFilename(routeNumber, name, 'gpx');
        await downloadFile(data, filename, 'application/gpx+xml');
      } catch (error) {
        console.error('Failed to download gpx or convert GeoJSON', error);
        showSnackbar(i18n.t('home_download_prep'));
      }
    },
    [showSnackbar],
  );

  const downloadKmlFile = useCallback(
    async (routeNumber: number, name: string, url?: string | null) => {
      if (url && isRouteFilePendingArchive(url)) {
        showSnackbar(i18n.t('detail_preview_archiving'));
        return;
      }
      if (!url || url.indexOf('github') === -1) {
        showSnackbar(i18n.t('home_download_prep'));
        return;
      }

      try {
        const response = await fetch(convertBlobUrlToRawUrl(url));
        const geoJsonData = (await response.json()) as FeatureCollection;
        const data = tokml(geoJsonData);
        const filename = createRouteFilename(routeNumber, name, 'kml');
        await downloadFile(data, filename, 'application/vnd.google-earth.kml+xml');
      } catch (error) {
        console.error('Failed to download kml or convert GeoJSON', error);
        showSnackbar(i18n.t('home_download_prep'));
      }
    },
    [showSnackbar],
  );

  const loadIssues = useCallback(async (query = searchQuery, type = selectedType) => {
    if (isLoadingRef.current) return;
    isLoadingRef.current = true;
    const requestId = ++requestIdRef.current;
    setIsLoading(true);
    try {
      const token = await readData('github_access_token');
      if (token) {
        setGithubToken(token);
      }

      const issuesData = await fetchIssues(pageRef.current, PER_PAGE, { ...FILTERS, type: type === 'all' ? undefined : type }, token, query);
      if (requestId !== requestIdRef.current) return;
      if (token) {
        const refreshedToken = await readData('github_access_token');
        if (requestId !== requestIdRef.current) return;
        setGithubToken(refreshedToken ?? null);
      }
      hasAutoRetriedRef.current = false;
      setLoadError(false);
      setHasMore(issuesData.length === PER_PAGE);
      if (issuesData.length > 0) {
        setIssues((prevIssues) => {
          const existingIds = new Set(prevIssues.map((i) => i.id));
          const uniqueIssues = issuesData.filter((i) => !existingIds.has(i.id));

          if (uniqueIssues.length === 0) {
            return prevIssues;
          }

          const newIssues = [...prevIssues, ...uniqueIssues];
          updateRouteCache({ issues: newIssues });
          return newIssues;
        });
        pageRef.current += 1;
        setCurrentPage(pageRef.current);
        updateRouteCache({ page: pageRef.current, searchQuery: query, typeFilter: type });
      }
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      console.error('Error fetching issues:', error);
      // When browsers restore a tab on wake-up, the first request can fail before
      // the radio/DNS is ready. Retry once automatically for an empty initial load.
      const isInitialEmpty = pageRef.current === 1 && !hasAutoRetriedRef.current;
      if (isInitialEmpty) {
        hasAutoRetriedRef.current = true;
        if (autoRetryTimeoutRef.current) clearTimeout(autoRetryTimeoutRef.current);
        autoRetryTimeoutRef.current = setTimeout(() => {
          autoRetryTimeoutRef.current = null;
          if (requestId === requestIdRef.current) {
            isLoadingRef.current = false;
            void loadIssues(query, type);
          }
        }, 1200);
        return;
      }
      setLoadError(true);
      setHasMore(false);
    } finally {
      if (requestId === requestIdRef.current && !autoRetryTimeoutRef.current) {
        isLoadingRef.current = false;
        setIsLoading(false);
      }
    }
  }, [searchQuery, selectedType]);

  useLayoutEffect(() => {
    const isBrowsePath = pathname === '/app' || pathname.endsWith('/app/(tabs)');
    if (!isBrowsePath) {
      isNavigatingAwayRef.current = true;
      return;
    }

    isNavigatingAwayRef.current = false;
    const cache = getRouteCache();
    if (cache.issues.length === 0 || cache.scrollOffset <= 0) return;

    const targetOffset = cache.scrollOffset;
    setIsRestoringScroll(true);
    pendingRestoreOffsetRef.current = targetOffset;
    restoreFrameRef.current = requestAnimationFrame(() => {
      restoreFrameRef.current = requestAnimationFrame(() => {
        if (pendingRestoreOffsetRef.current !== targetOffset) return;
        if (Platform.OS === 'web') {
          if (webScrollRef.current) webScrollRef.current.scrollTop = targetOffset;
        } else {
          listRef.current?.scrollToOffset({ offset: targetOffset, animated: false });
        }
        restoreTimeoutRef.current = setTimeout(() => {
          if (pendingRestoreOffsetRef.current === targetOffset) {
            pendingRestoreOffsetRef.current = null;
          }
          setIsRestoringScroll(false);
          restoreTimeoutRef.current = null;
        }, 500);
      });
    });

    return () => {
      if (pendingRestoreOffsetRef.current === targetOffset) {
        pendingRestoreOffsetRef.current = null;
      }
      if (restoreFrameRef.current !== null) {
        cancelAnimationFrame(restoreFrameRef.current);
        restoreFrameRef.current = null;
      }
      if (restoreTimeoutRef.current) {
        clearTimeout(restoreTimeoutRef.current);
        restoreTimeoutRef.current = null;
      }
    };
  }, [pathname]);

  useLayoutEffect(() => {
    const cache = getRouteCache();
    if (cache.issues.length > 0) return;
    loadIssues();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (autoRetryTimeoutRef.current) {
        clearTimeout(autoRetryTimeoutRef.current);
        autoRetryTimeoutRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !loadError || issues.length > 0) return;
    const handleOnline = () => {
      hasAutoRetriedRef.current = false;
      isLoadingRef.current = false;
      setLoadError(false);
      setHasMore(true);
      void loadIssues(searchQuery, selectedType);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [issues.length, loadError, loadIssues, searchQuery, selectedType]);

  const resetAndLoad = useCallback((query = searchQuery, type = selectedType) => {
    requestIdRef.current += 1;
    isLoadingRef.current = false;
    hasAutoRetriedRef.current = false;
    if (autoRetryTimeoutRef.current) {
      clearTimeout(autoRetryTimeoutRef.current);
      autoRetryTimeoutRef.current = null;
    }
    pendingRestoreOffsetRef.current = null;
    setIsRestoringScroll(false);
    if (restoreTimeoutRef.current) {
      clearTimeout(restoreTimeoutRef.current);
      restoreTimeoutRef.current = null;
    }
    resetRouteCache();
    updateRouteCache({ searchQuery: query, typeFilter: type });
    setLoadError(false);
    setHasMore(true);
    isRestored.current = false;
    pageRef.current = 1;
    setCurrentPage(1);
    setIssues([]);
    setIsLoading(false); // Reset loading state
    void loadIssues(query, type);
  }, [loadIssues, searchQuery, selectedType]);

  const handleToDetail = useCallback((item: RouteIssue) => {
    isNavigatingAwayRef.current = true;
    if (Platform.OS === 'web') {
      if (webScrollRef.current) updateRouteCache({ scrollOffset: webScrollRef.current.scrollTop });
    } else {
      const scroller = listRef.current?.getScrollableNode() as { scrollTop?: number } | null;
      if (typeof scroller?.scrollTop === 'number') {
        updateRouteCache({ scrollOffset: scroller.scrollTop });
      }
    }
    cacheRouteDetail(item);
    router.push({
      pathname: '/app/detail',
      params: { id: item.number.toString() }
    });
  }, [router]);

  const handleMapPress = useCallback(
    async (url: string | null, title: string, routeId: number) => {
      if (url && isRouteFilePendingArchive(url)) {
        showSnackbar(i18n.t('detail_preview_archiving'));
        return;
      }
      if (!url || url.indexOf('github') === -1) {
        showSnackbar(i18n.t('home_map_prep'));
        return;
      }
      try {
        const response = await fetch(convertBlobUrlToRawUrl(url));
        if (!response.ok) {
          showSnackbar(i18n.t('home_map_prep'));
          return;
        }

        try {
          await response.json();
        } catch (e) {
          showSnackbar(i18n.t('home_file_format_error'));
          return;
        }

        isNavigatingAwayRef.current = true;
        if (Platform.OS === 'web') {
          if (webScrollRef.current) updateRouteCache({ scrollOffset: webScrollRef.current.scrollTop });
        } else {
          const scroller = listRef.current?.getScrollableNode() as { scrollTop?: number } | null;
          if (typeof scroller?.scrollTop === 'number') {
            updateRouteCache({ scrollOffset: scroller.scrollTop });
          }
        }
        router.push({
          pathname: '/app/map',
          params: { url: url, title: title, routeId: routeId.toString(), source: 'home' },
        });
      } catch (error) {
        console.error('Failed to verify GeoJSON', error);
        showSnackbar(i18n.t('home_map_prep'));
      }
    },
    [router, showSnackbar],
  );

  const handleWebScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    if (isNavigatingAwayRef.current) return;
    const target = event.currentTarget;
    const offset = target.scrollTop;
    const pendingOffset = pendingRestoreOffsetRef.current;
    if (pendingOffset !== null && Math.abs(offset - pendingOffset) > 1) {
      return;
    }

    if (pendingOffset !== null) setIsRestoringScroll(false);
    updateRouteCache({ scrollOffset: offset });

    if (
      hasMore &&
      !isLoading &&
      !loadError &&
      issues.length > 0 &&
      offset + target.clientHeight >= target.scrollHeight - Math.max(240, target.clientHeight * 0.5)
    ) {
      void loadIssues(searchQuery, selectedType);
    }
  }, [hasMore, isLoading, issues.length, loadError, loadIssues, searchQuery, selectedType]);

  const handleScroll = useCallback((event: any) => {
    if (isNavigatingAwayRef.current) return;
    const offset = event.nativeEvent.contentOffset.y;
    const pendingOffset = pendingRestoreOffsetRef.current;
    if (pendingOffset !== null && Math.abs(offset - pendingOffset) > 1) {
      return;
    }

    if (pendingOffset !== null) setIsRestoringScroll(false);
    updateRouteCache({ scrollOffset: offset });
  }, []);

  const handleScrollBeginDrag = useCallback(() => {
    pendingRestoreOffsetRef.current = null;
    setIsRestoringScroll(false);
    if (restoreTimeoutRef.current) {
      clearTimeout(restoreTimeoutRef.current);
      restoreTimeoutRef.current = null;
    }
  }, []);

  const renderItem: ListRenderItem<RouteIssue> = useCallback(
    ({ item, index }) => {
      return (
        <View style={{ width: '100%', maxWidth: contentMaxWidth / numColumns, alignSelf: 'center' }}>
          <RouteCard
            item={item}
            index={index}
            shouldAnimate={!isRestored.current}
            onDetailPress={handleToDetail}
            onGpxPress={downloadGpxFile}
            onKmlPress={downloadKmlFile}
            onMapPress={handleMapPress}
          />
        </View>
      );
    },
    [contentMaxWidth, numColumns, downloadGpxFile, downloadKmlFile, handleToDetail, handleMapPress],
  );

  const renderFooter = useCallback(() => {
    if (isLoading && issues.length > 0) return <View style={styles.footer}><ActivityIndicator animating color={theme.colors.primary} /></View>;
    if (!hasMore && issues.length > 0) return <Text variant="labelMedium" style={[styles.endMessage, { color: theme.colors.outline }]}>{i18n.t('home_end_of_list')}</Text>;
    return null;
  }, [hasMore, isLoading, issues.length, theme.colors.primary, theme.colors.outline]);

  const renderEmpty = useCallback(() => {
    if (isLoading) return <View style={styles.emptyState}><ActivityIndicator size="large" color={theme.colors.primary} /><Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>{i18n.t('loading')}</Text></View>;
    if (loadError) return <View style={styles.emptyState}><Text variant="titleMedium">{i18n.t('home_load_error')}</Text><Button mode="contained" icon="refresh" onPress={() => resetAndLoad(searchQuery)}>{i18n.t('retry')}</Button></View>;
    return <View style={styles.emptyState}><Text variant="titleMedium">{searchQuery ? i18n.t('home_no_search_results') : i18n.t('home_empty')}</Text>{searchQuery ? <Button mode="text" onPress={() => { setSearchQuery(''); resetAndLoad(''); }}>{i18n.t('home_clear_search')}</Button> : null}</View>;
  }, [isLoading, loadError, resetAndLoad, searchQuery, selectedType, theme.colors.onSurfaceVariant, theme.colors.primary]);

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      {Platform.OS === 'web' && (
        <Head>
          <title>{seoTitle}</title>
          <meta name="description" content={seoDescription} />
          <link rel="canonical" href="https://yougikou.github.io/openroutes/app/" />
          <meta property="og:title" content={seoTitle} />
          <meta property="og:description" content={seoDescription} />
          <meta property="og:url" content="https://yougikou.github.io/openroutes/app/" />
          <meta property="og:type" content="website" />
          <meta name="twitter:card" content="summary" />
        </Head>
      )}
      <Redirector />
      {/* Header with Search */}
      <View style={[styles.headerContainer, Platform.OS === 'web' && styles.headerContainerWeb, { backgroundColor: theme.colors.surface, borderBottomColor: theme.colors.outlineVariant, paddingTop: insets.top + 12 }]}>
        <View style={[styles.headerContent, { maxWidth: contentMaxWidth }]}>
          <View style={styles.appBarRow}>
            <Searchbar
              style={[styles.searchbar, { backgroundColor: theme.colors.surfaceVariant, flex: 1, marginRight: 8 }]}
              inputStyle={{ minHeight: 0 }}
              mode="bar"
              placeholder={i18n.t('home_search')}
              onChangeText={setSearchQuery}
              value={searchQuery}
              onSubmitEditing={() => resetAndLoad(searchQuery)}
              onIconPress={() => resetAndLoad(searchQuery)}
              icon="magnify"
            />

            {/* Action Buttons */}
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <IconButton icon="record-circle-outline" iconColor={theme.dark ? '#EF4444' : '#DC2626'} accessibilityLabel={i18n.t('record_title')} onPress={() => router.push('/app/record')} />
              <IconButton icon="refresh" accessibilityLabel={i18n.t('retry')} onPress={() => resetAndLoad(searchQuery)} />
              <Appbar.Action icon="github" color={githubToken ? theme.colors.primary : theme.colors.outline} accessibilityLabel={i18n.t('setting_account')} onPress={() => router.push('/app/setting')} />
            </View>
          </View>
          {Platform.OS === 'web' ? (
            <div style={{ display: 'flex', flexDirection: 'row', overflowX: 'auto', gap: 8, paddingTop: 10, paddingBottom: 2, paddingLeft: 2, paddingRight: 2, scrollbarWidth: 'none' }}>
              {(['all', 'hiking', 'walking', 'cycling'] as const).map((type) => (
                <Chip
                  key={type}
                  selected={selectedType === type}
                  icon={type === 'all' ? 'map-marker-path' : type === 'hiking' ? 'hiking' : type === 'cycling' ? 'bike' : 'walk'}
                  onPress={() => { setSelectedType(type); resetAndLoad(searchQuery, type); }}
                  style={styles.filterChip}
                  showSelectedOverlay
                >{i18n.t(type === 'all' ? 'filter_all' : type)}</Chip>
              ))}
            </div>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
              {(['all', 'hiking', 'walking', 'cycling'] as const).map((type) => (
                <Chip
                  key={type}
                  selected={selectedType === type}
                  icon={type === 'all' ? 'map-marker-path' : type === 'hiking' ? 'hiking' : type === 'cycling' ? 'bike' : 'walk'}
                  onPress={() => { setSelectedType(type); resetAndLoad(searchQuery, type); }}
                  style={styles.filterChip}
                  showSelectedOverlay
                >{i18n.t(type === 'all' ? 'filter_all' : type)}</Chip>
              ))}
            </ScrollView>
          )}
        </View>
      </View>

      <View style={[styles.contentContainer, isRestoringScroll && styles.hiddenUntilRestored]}>
        {Platform.OS === 'web' ? (
          // Use a plain HTML overflow container + CSS Grid on Web so neither
          // FlashList nor RNW ScrollView adds forced transform GPU layers.
          <div
            ref={webScrollRef}
            onScroll={handleWebScroll}
            onTouchStart={handleScrollBeginDrag}
            onWheel={handleScrollBeginDrag}
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              padding: 8,
              paddingBottom: 40,
              boxSizing: 'border-box',
              WebkitOverflowScrolling: 'touch',
            }}
          >
            {/* Use explicit auto margins because plain div is block layout (alignSelf is ignored). */}
            <div
              style={{
                width: '100%',
                maxWidth: contentMaxWidth + 16,
                marginLeft: 'auto',
                marginRight: 'auto',
              }}
            >
              <View style={styles.webHeadingWrapper}>
                <PageHeading eyebrow={i18n.t('home_eyebrow')} title={i18n.t('title_explore')} subtitle={i18n.t('home_browse_intro')} />
              </View>
              {issues.length === 0 ? (
                renderEmpty()
              ) : (
                <View
                  style={[
                    styles.webGrid,
                    {
                      ...({
                        display: 'grid',
                        gridTemplateColumns: `repeat(${numColumns}, minmax(0, 1fr))`,
                      } as any),
                    },
                  ]}
                >
                  {issues.map((item, index) => (
                    <View key={item.id.toString()} style={styles.webGridItem}>
                      <RouteCard
                        item={item}
                        index={index}
                        shouldAnimate={false}
                        onDetailPress={handleToDetail}
                        onGpxPress={downloadGpxFile}
                        onKmlPress={downloadKmlFile}
                        onMapPress={handleMapPress}
                      />
                    </View>
                  ))}
                </View>
              )}
              {renderFooter()}
            </div>
          </div>
        ) : (
          <FlashList<RouteIssue>
            key={`routes-list-${numColumns}`}
            ref={listRef}
            keyExtractor={(item) => item.id.toString()}
            renderItem={renderItem}
            data={issues}
            ListHeaderComponent={(
              <View style={[styles.headerContent, { maxWidth: contentMaxWidth }]}>
                <PageHeading eyebrow={i18n.t('home_eyebrow')} title={i18n.t('title_explore')} subtitle={i18n.t('home_browse_intro')} />
              </View>
            )}
            ListEmptyComponent={renderEmpty}
            numColumns={numColumns}
            onEndReached={() => { if (hasMore && !isLoading && !loadError && issues.length > 0) void loadIssues(searchQuery, selectedType); }}
            onEndReachedThreshold={0.5}
            contentContainerStyle={styles.listContent}
            ListFooterComponent={renderFooter}
            showsVerticalScrollIndicator={false}
            onScroll={handleScroll}
            onScrollBeginDrag={handleScrollBeginDrag}
            scrollEventThrottle={16}
          />
        )}
      </View>

      <Snackbar visible={snackbar.isVisible} onDismiss={hideSnackbar} action={{ label: i18n.t('confirm'), onPress: hideSnackbar }}>
        {snackbar.message}
      </Snackbar>

      <Portal>
        <Dialog
          visible={isUsageNoticeVisible}
          onDismiss={() => undefined}
          dismissable={false}
        >
          <Dialog.Title>{i18n.t('usage_notice_title')}</Dialog.Title>
          <Dialog.ScrollArea style={{ maxHeight: Math.max(200, Math.round(height * 0.56)), paddingHorizontal: 0 }}>
            <ScrollView contentContainerStyle={{ gap: 12, paddingHorizontal: 24, paddingVertical: 12 }}>
              <Text variant="bodyMedium">{i18n.t('usage_notice_intro')}</Text>
              <Text variant="bodyMedium">{i18n.t('usage_notice_providers')}</Text>
              <Text variant="bodyMedium">{i18n.t('usage_notice_analytics')}</Text>
              <Text variant="bodyMedium">{i18n.t('usage_notice_location')}</Text>
              <Text variant="bodyMedium">{i18n.t('usage_notice_submission')}</Text>
              <Text variant="bodyMedium">{i18n.t('usage_notice_storage_privacy')}</Text>
              <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
                {i18n.t('usage_notice_details')}
              </Text>
            </ScrollView>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            <Button mode="contained" onPress={() => void acknowledgeUsageNotice()}>
              {i18n.t('usage_notice_continue')}
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerContainer: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    elevation: 2,
    zIndex: 1,
    // Web shadow
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  headerContainerWeb: {
    elevation: 0,
    shadowOpacity: 0,
    shadowRadius: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerContent: {
    width: '100%',
    alignSelf: 'center',
  },
  appBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 0,
  },
  contentContainer: {
    flex: 1,
    minHeight: 0,
    width: '100%',
    alignSelf: 'center',
  },
  hiddenUntilRestored: {
    opacity: 0,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyState: { minHeight: 220, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 24 },
  footer: { paddingVertical: 24, alignItems: 'center' },
  endMessage: { textAlign: 'center', paddingVertical: 20 },
  filterRow: { paddingTop: 10, paddingBottom: 2, gap: 8, paddingHorizontal: 2 },
  filterChip: { borderRadius: 999 },
  searchbar: {
    borderRadius: 24, // Pill shape
    height: 48,
  },
  listContent: {
    padding: 8,
    paddingBottom: 40,
  },
  webHeadingWrapper: {
    width: '100%',
    paddingHorizontal: 8,
  },
  webGrid: {
    width: '100%',
    alignItems: 'stretch',
  },
  webGridItem: {
    minWidth: 0,
    display: 'flex',
  },
});

export default HomeScreen;
