import React from 'react';
import { Link, Redirect } from 'expo-router';
import Head from 'expo-router/head';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text, useTheme } from 'react-native-paper';

type LandingLocale = 'en' | 'zh' | 'ja';

const SITE_URL = 'https://yougikou.github.io/openroutes';

const languages: { locale: LandingLocale; label: string; path: string }[] = [
  { locale: 'ja', label: '日本語', path: '/' },
  { locale: 'zh', label: '中文', path: '/zh/' },
  { locale: 'en', label: 'English', path: '/en/' },
];

const content: Record<LandingLocale, {
  title: string;
  description: string;
  ogLocale: string;
  languageLabel: string;
  eyebrow: string;
  headline: string;
  lead: string;
  browseRoutes: string;
  browseMap: string;
  featuresTitle: string;
  featureSearchTitle: string;
  featureSearchDescription: string;
  featureDetailsTitle: string;
  featureDetailsDescription: string;
  featureExportTitle: string;
  featureExportDescription: string;
  notice: string;
  browseAll: string;
}> = {
  ja: {
    title: '登山・ハイキングコースを探す｜OpenRoutes',
    description: '日本の登山・ハイキングコースやサイクリングルートを、GPSログと山行記録から検索・共有。距離や所要時間、地図上のルートを見比べて次のアウトドア計画に。',
    ogLocale: 'ja_JP',
    languageLabel: '言語',
    eyebrow: 'OPENROUTES · 日本のアウトドアルート共有',
    headline: '登山・ハイキングコースを、GPSログから探す',
    lead: '山行記録のルート図、距離、所要時間を見比べて、日本各地の次のアウトドア計画に。登山やハイキング、徒歩、サイクリングのルートを探して共有できます。',
    browseRoutes: 'ルートを探す',
    browseMap: '地図から探す',
    featuresTitle: 'OpenRoutesでできること',
    featureSearchTitle: '登山・ハイキングルートを検索',
    featureSearchDescription: 'コースの種類やキーワードから、コミュニティに共有されたルート記録を探せます。',
    featureDetailsTitle: 'GPSログとコース情報を確認',
    featureDetailsDescription: '地図上の軌跡に加えて、登録された距離や所要時間を見ながらコースを比較できます。',
    featureExportTitle: 'GPX・KMLに対応',
    featureExportDescription: '対応するルートはGPXまたはKML形式で出力できます。自分の記録をコミュニティに共有することもできます。',
    notice: 'ルート情報は利用者が共有した記録です。出発前に最新の天気、交通規制、現地の登山道情報をご確認ください。',
    browseAll: '登山・ハイキングコース一覧へ',
  },
  zh: {
    title: '查找登山与徒步路线｜OpenRoutes',
    description: '搜索和分享社区发布的登山、徒步、步行与骑行路线，查看 GPS 轨迹、距离和预计时长，为下一次户外出行做好计划。',
    ogLocale: 'zh_CN',
    languageLabel: '语言',
    eyebrow: 'OPENROUTES · 户外路线社区',
    headline: '根据 GPS 轨迹查找登山与徒步路线',
    lead: '对照路线地图、距离和预计时长，探索各地用户分享的登山、徒步、步行与骑行路线，为下一次户外出行做好计划。',
    browseRoutes: '浏览路线',
    browseMap: '通过地图查找',
    featuresTitle: '使用 OpenRoutes',
    featureSearchTitle: '查找登山与徒步路线',
    featureSearchDescription: '按路线类型或关键词，查找户外爱好者分享的路线记录。',
    featureDetailsTitle: '查看 GPS 轨迹与路线信息',
    featureDetailsDescription: '在地图上查看轨迹，并对照路线距离和预计时长，比较不同路线。',
    featureExportTitle: '支持 GPX 和 KML',
    featureExportDescription: '支持的路线可导出为 GPX 或 KML 文件。你也可以把自己的路线记录分享给社区。',
    notice: '路线信息由用户分享。出发前请确认最新天气、交通管制和当地步道状况。',
    browseAll: '查看登山与徒步路线列表',
  },
  en: {
    title: 'Find hiking and walking routes | OpenRoutes',
    description: 'Explore community-shared hiking, walking, and cycling routes. Compare GPS tracks, distance, and estimated time to plan your next outdoor trip.',
    ogLocale: 'en_US',
    languageLabel: 'Language',
    eyebrow: 'OPENROUTES · COMMUNITY OUTDOOR ROUTES',
    headline: 'Find hiking and walking routes from GPS tracks',
    lead: 'Compare route maps, distance, and estimated time from shared hike records. Explore hiking, walking, and cycling routes to plan your next outdoor trip.',
    browseRoutes: 'Browse routes',
    browseMap: 'Explore the map',
    featuresTitle: 'Explore OpenRoutes',
    featureSearchTitle: 'Find hiking and walking routes',
    featureSearchDescription: 'Browse route records shared by the community by activity type or keyword.',
    featureDetailsTitle: 'Review GPS tracks and route details',
    featureDetailsDescription: 'Compare routes using their map tracks, listed distances, and estimated times.',
    featureExportTitle: 'Export GPX and KML',
    featureExportDescription: 'Supported routes can be exported as GPX or KML files. You can also share your own route records with the community.',
    notice: 'Routes are shared by users. Check current weather, closures, and local trail conditions before setting out.',
    browseAll: 'Browse all hiking and walking routes',
  },
};

export default function LandingPage({ locale }: { locale: LandingLocale }) {
  const theme = useTheme();
  if (Platform.OS !== 'web') return <Redirect href="/app/" />;

  const page = content[locale];
  const pagePath = languages.find((language) => language.locale === locale)?.path ?? '/';
  const canonicalUrl = `${SITE_URL}${pagePath}`;
  const websiteData = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'OpenRoutes',
    url: canonicalUrl,
    description: page.description,
    inLanguage: locale === 'zh' ? 'zh-CN' : locale,
  };

  return (
    <>
      <Head>
        <title>{page.title}</title>
        <meta name="description" content={page.description} />
        <meta name="robots" content="index,follow" />
        <link rel="canonical" href={canonicalUrl} />
        <link rel="alternate" hrefLang="ja" href={`${SITE_URL}/`} />
        <link rel="alternate" hrefLang="zh-CN" href={`${SITE_URL}/zh/`} />
        <link rel="alternate" hrefLang="en" href={`${SITE_URL}/en/`} />
        <link rel="alternate" hrefLang="x-default" href={`${SITE_URL}/`} />
        <meta property="og:title" content={page.title} />
        <meta property="og:description" content={page.description} />
        <meta property="og:url" content={canonicalUrl} />
        <meta property="og:locale" content={page.ogLocale} />
        <meta property="og:type" content="website" />
        <meta name="twitter:card" content="summary" />
        <script type="application/ld+json">{JSON.stringify(websiteData)}</script>
      </Head>

      <ScrollView contentContainerStyle={[styles.page, { backgroundColor: theme.colors.background }]}>
        <View style={styles.content}>
          <View style={styles.languageNav} accessibilityLabel={page.languageLabel}>
            <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{page.languageLabel}</Text>
            {languages.map((language) => (
              language.locale === locale ? (
                <Text key={language.locale} variant="labelLarge" style={{ color: theme.colors.primary, fontWeight: '700' }}>
                  {language.label}
                </Text>
              ) : (
                <Link key={language.locale} href={language.path} style={{ color: theme.colors.primary }}>
                  {language.label}
                </Link>
              )
            ))}
          </View>

          <Text variant="labelLarge" style={[styles.eyebrow, { color: theme.colors.primary }]}>
            {page.eyebrow}
          </Text>
          <Text accessibilityRole="header" variant="displaySmall" style={styles.title}>
            {page.headline}
          </Text>
          <Text variant="bodyLarge" style={[styles.lead, { color: theme.colors.onSurfaceVariant }]}>
            {page.lead}
          </Text>

          <View style={styles.actions}>
            <Link href="/app/" asChild>
              <Button mode="contained" icon="magnify" contentStyle={styles.buttonContent}>
                {page.browseRoutes}
              </Button>
            </Link>
            <Link href="/app/world/" asChild>
              <Button mode="outlined" icon="map-search-outline" contentStyle={styles.buttonContent}>
                {page.browseMap}
              </Button>
            </Link>
          </View>

          <View style={styles.section}>
            <Text accessibilityRole="header" variant="headlineSmall" style={styles.sectionTitle}>
              {page.featuresTitle}
            </Text>
            <View style={styles.feature}>
              <Text variant="titleMedium" style={styles.featureTitle}>{page.featureSearchTitle}</Text>
              <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>
                {page.featureSearchDescription}
              </Text>
            </View>
            <View style={styles.feature}>
              <Text variant="titleMedium" style={styles.featureTitle}>{page.featureDetailsTitle}</Text>
              <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>
                {page.featureDetailsDescription}
              </Text>
            </View>
            <View style={styles.feature}>
              <Text variant="titleMedium" style={styles.featureTitle}>{page.featureExportTitle}</Text>
              <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>
                {page.featureExportDescription}
              </Text>
            </View>
          </View>

          <View style={[styles.notice, { borderColor: theme.colors.outlineVariant }]}>
            <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
              {page.notice}
            </Text>
          </View>

          <Link href="/app/" style={[styles.textLink, { color: theme.colors.primary }]}>
            {page.browseAll}
          </Link>
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingVertical: 40,
  },
  content: {
    width: '100%',
    maxWidth: 880,
    alignSelf: 'center',
  },
  languageNav: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 14,
    marginBottom: 28,
  },
  eyebrow: {
    letterSpacing: 1,
    marginBottom: 16,
  },
  title: {
    maxWidth: 760,
    fontWeight: '700',
    lineHeight: 48,
  },
  lead: {
    maxWidth: 720,
    marginTop: 18,
    lineHeight: 30,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 24,
  },
  buttonContent: {
    minHeight: 46,
  },
  section: {
    marginTop: 56,
    gap: 20,
  },
  sectionTitle: {
    fontWeight: '700',
    marginBottom: 2,
  },
  feature: {
    gap: 6,
    maxWidth: 720,
  },
  featureTitle: {
    fontWeight: '700',
  },
  notice: {
    borderLeftWidth: 3,
    paddingLeft: 14,
    marginTop: 48,
    maxWidth: 720,
  },
  textLink: {
    marginTop: 24,
    textDecorationLine: 'underline',
  },
});
