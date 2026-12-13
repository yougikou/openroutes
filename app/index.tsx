import React from 'react';
import { Link, Redirect } from 'expo-router';
import Head from 'expo-router/head';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text, useTheme } from 'react-native-paper';

const SITE_URL = 'https://yougikou.github.io/openroutes';
const PAGE_TITLE = '登山・ハイキングコースを探す｜OpenRoutes';
const PAGE_DESCRIPTION = '日本の登山・ハイキングコースやサイクリングルートを、GPSログと山行記録から検索・共有。距離や所要時間、地図上のルートを見比べて次のアウトドア計画に。';

const websiteData = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'OpenRoutes',
  url: `${SITE_URL}/`,
  description: PAGE_DESCRIPTION,
  inLanguage: 'ja',
};

export default function Index() {
  const theme = useTheme();
  if (Platform.OS !== 'web') return <Redirect href="/app/" />;

  return (
    <>
      <Head>
        <title>{PAGE_TITLE}</title>
        <meta name="description" content={PAGE_DESCRIPTION} />
        <meta name="robots" content="index,follow" />
        <link rel="canonical" href={`${SITE_URL}/`} />
        <meta property="og:title" content={PAGE_TITLE} />
        <meta property="og:description" content={PAGE_DESCRIPTION} />
        <meta property="og:url" content={`${SITE_URL}/`} />
        <meta property="og:locale" content="ja_JP" />
        <meta property="og:type" content="website" />
        <meta name="twitter:card" content="summary" />
        <script type="application/ld+json">{JSON.stringify(websiteData)}</script>
      </Head>

      <ScrollView
        contentContainerStyle={[styles.page, { backgroundColor: theme.colors.background }]}
      >
        <View style={styles.content}>
          <Text variant="labelLarge" style={[styles.eyebrow, { color: theme.colors.primary }]}>
            OPENROUTES · 日本のアウトドアルート共有
          </Text>
          <Text accessibilityRole="header" variant="displaySmall" style={styles.title}>
            登山・ハイキングコースを、GPSログから探す
          </Text>
          <Text variant="bodyLarge" style={[styles.lead, { color: theme.colors.onSurfaceVariant }]}>
            山行記録のルート図、距離、所要時間を見比べて、日本各地の次のアウトドア計画に。登山やハイキング、徒歩、サイクリングのルートを探して共有できます。
          </Text>

          <View style={styles.actions}>
            <Link href="/app/" asChild>
              <Button mode="contained" icon="magnify" contentStyle={styles.buttonContent}>
                ルートを探す
              </Button>
            </Link>
            <Link href="/app/world/" asChild>
              <Button mode="outlined" icon="map-search-outline" contentStyle={styles.buttonContent}>
                地図から探す
              </Button>
            </Link>
          </View>

          <View style={styles.section}>
            <Text accessibilityRole="header" variant="headlineSmall" style={styles.sectionTitle}>
              OpenRoutesでできること
            </Text>
            <View style={styles.feature}>
              <Text variant="titleMedium" style={styles.featureTitle}>登山・ハイキングルートを検索</Text>
              <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>
                コースの種類やキーワードから、コミュニティに共有されたルート記録を探せます。
              </Text>
            </View>
            <View style={styles.feature}>
              <Text variant="titleMedium" style={styles.featureTitle}>GPSログとコース情報を確認</Text>
              <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>
                地図上の軌跡に加えて、登録された距離や所要時間を見ながらコースを比較できます。
              </Text>
            </View>
            <View style={styles.feature}>
              <Text variant="titleMedium" style={styles.featureTitle}>GPX・KMLに対応</Text>
              <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>
                対応するルートはGPXまたはKML形式で出力できます。自分の記録をコミュニティに共有することもできます。
              </Text>
            </View>
          </View>

          <View style={[styles.notice, { borderColor: theme.colors.outlineVariant }]}>
            <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
              ルート情報は利用者が共有した記録です。出発前に最新の天気、交通規制、現地の登山道情報をご確認ください。
            </Text>
          </View>

          <Link href="/app/" style={[styles.textLink, { color: theme.colors.primary }]}>
            登山・ハイキングコース一覧へ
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
    paddingVertical: 56,
  },
  content: {
    width: '100%',
    maxWidth: 880,
    alignSelf: 'center',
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
