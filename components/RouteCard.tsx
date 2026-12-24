import React, { memo, useState } from 'react';
import { Platform, View, StyleSheet, Pressable } from 'react-native';
import { Surface, Text, Avatar, IconButton, Button, Menu, useTheme } from 'react-native-paper';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Image } from 'expo-image';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import i18n from './i18n/i18n';
import type { RouteIssue } from './apis/GitHubAPI';

interface RouteCardProps {
  item: RouteIssue;
  index: number;
  shouldAnimate?: boolean;
  onDetailPress: (item: RouteIssue) => void;
  onGpxPress: (routeNumber: number, title: string, uri: string | null) => void;
  onKmlPress: (routeNumber: number, title: string, uri: string | null) => void;
  onMapPress: (uri: string | null, title: string, routeId: number) => void;
}

const RouteCard = memo(({ item, index, shouldAnimate = true, onDetailPress, onGpxPress, onKmlPress, onMapPress }: RouteCardProps) => {
  const theme = useTheme();
  const [menuVisible, setMenuVisible] = useState(false);
  const geoJsonUri = item.geojson?.uri ?? null;
  const coverUri = item.coverimg?.uri ?? null;

  // Extract Labels
  const difficultyLabel = item.labels.find(l => ['easy', 'normal', 'moderate', 'hard'].includes(l.name));
  const difficultyColor = difficultyLabel?.name === 'hard' ? theme.colors.error :
    difficultyLabel?.name === 'moderate' ? theme.colors.tertiary :
      difficultyLabel?.name === 'normal' ? theme.colors.secondary : theme.colors.primary;

  const otherLabels = item.labels.filter(l => l.name !== difficultyLabel?.name);
  const typeLabel = item.labels.find((label) => ['hiking', 'walking', 'cycling'].includes(label.name));
  const typeIcon = typeLabel?.name === 'hiking' ? 'hiking' : typeLabel?.name === 'cycling' ? 'bike' : 'walk';

  // Cap animation delay to avoid long waits for items further down the list
  const animationDelay = (index % 12) * 50;

  const CardWrapper = Platform.OS === 'web' ? View : Animated.View;
  const wrapperProps = Platform.OS === 'web'
    ? { style: { flex: 1, padding: 8 } }
    : { entering: shouldAnimate ? FadeInDown.delay(animationDelay).springify() : undefined, style: { flex: 1, padding: 8 } };
  const CardContainer = Platform.OS === 'web' ? View : Surface;
  const containerProps = Platform.OS === 'web'
    ? { style: [styles.cardSurfaceWeb, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant }] }
    : { style: [styles.cardSurface, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant }], elevation: 0 as const };

  return (
    <CardWrapper {...wrapperProps}>
      <Pressable onPress={() => onDetailPress(item)} style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel={`${item.title}, ${i18n.t('view_details')}`}>
        <CardContainer {...containerProps}>
          {/* Image Section */}
          <View style={styles.imageContainer}>
            {coverUri ? (
              Platform.OS === 'web' ? (
                <img
                  src={coverUri}
                  alt={item.title}
                  loading="lazy"
                  decoding="async"
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    display: 'block',
                    borderTopLeftRadius: 19,
                    borderTopRightRadius: 19,
                  }}
                />
              ) : (
                <Image source={{ uri: coverUri }} style={styles.cardImage} contentFit="cover" />
              )
            ) : (
              <View style={[styles.placeholderImage, Platform.OS === 'web' && styles.cardImageWeb, { backgroundColor: theme.colors.surfaceVariant }]}>
                <MaterialCommunityIcons name="terrain" size={52} color={theme.colors.outlineVariant} />
              </View>
            )}
            <View style={[styles.typeBadge, { backgroundColor: theme.colors.surface }]}>
              <MaterialCommunityIcons name={typeIcon} size={16} color={theme.colors.primary} />
              <Text variant="labelMedium" style={{ color: theme.colors.onSurface, fontWeight: '600' }}>{typeLabel ? i18n.t(typeLabel.name) : i18n.t('route_label')}</Text>
            </View>
            {difficultyLabel && (
              <View style={[styles.customBadge, Platform.OS === 'web' && styles.customBadgeWeb, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant }]}>
                <Text style={{ color: difficultyColor, fontWeight: 'bold', fontSize: 10, lineHeight: 12 }}>
                  {i18n.t(difficultyLabel.name).toUpperCase()}
                </Text>
              </View>
            )}
          </View>

          {/* Content Section */}
          <View style={styles.cardContent}>
            {/* Header: Title and Avatar */}
            <View style={styles.cardHeader}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text variant="titleLarge" numberOfLines={2} style={{ fontWeight: '700', color: theme.colors.onSurface, letterSpacing: -0.2 }}>
                  {item.title}
                </Text>
                <View style={styles.authorRow}>
                  {Platform.OS === 'web' ? (
                    <img
                      src={item.user.avatar_url}
                      alt={item.user.login}
                      width={22}
                      height={22}
                      loading="lazy"
                      decoding="async"
                      style={{ width: 22, height: 22, borderRadius: 11, objectFit: 'cover', display: 'block', flexShrink: 0 }}
                    />
                  ) : (
                    <Avatar.Image size={22} source={{ uri: item.user.avatar_url }} style={{ backgroundColor: 'transparent' }} />
                  )}
                  <Text variant="labelMedium" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant }}>{item.user.login}</Text>
                  <Text variant="labelSmall" style={{ color: theme.colors.outline, marginLeft: 'auto' }}>{new Date(item.created_at).toLocaleDateString(i18n.locale)}</Text>
                </View>
              </View>
            </View>

            {/* Stats Row */}
            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <MaterialCommunityIcons name="map-marker-distance" size={18} color={theme.colors.primary} style={{ marginRight: 8 }} />
                <View>
                  <Text variant="labelSmall" style={{ color: theme.colors.outline }}>{i18n.t('label_distance')}</Text>
                  <Text variant="titleSmall" style={{ fontWeight: '700', color: theme.colors.onSurface }}>
                  {item.distance ? `${item.distance} ${i18n.t('home_unit_km')}` : i18n.t('unknown')}
                </Text>
                </View>
              </View>
              <View style={styles.statItem}>
                <MaterialCommunityIcons name="clock-outline" size={18} color={theme.colors.tertiary} style={{ marginRight: 8 }} />
                <View>
                  <Text variant="labelSmall" style={{ color: theme.colors.outline }}>{i18n.t('label_time')}</Text>
                  <Text variant="titleSmall" style={{ fontWeight: '700', color: theme.colors.onSurface }}>
                  {item.duration ? `${item.duration} ${i18n.t('home_unit_hour')}` : i18n.t('unknown')}
                </Text>
                </View>
              </View>
            </View>

            {/* Tags */}
            {otherLabels.length > 0 && (
              <View style={styles.tagContainer}>
                {otherLabels.slice(0, 3).map(l => (
                  <View key={l.name} style={[styles.customTag, { borderColor: theme.colors.outline, borderWidth: StyleSheet.hairlineWidth }]}>
                    <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>
                      {i18n.t(l.name)}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            {/* Actions */}
            <View style={styles.actionRow}>
              <Button mode="contained" compact icon="arrow-right" onPress={(event) => { event.stopPropagation(); onDetailPress(item); }} style={{ flex: 1 }} contentStyle={{ minHeight: 44 }}>
                {i18n.t('view_details')}
              </Button>
              <Button mode="outlined" compact icon="map-search-outline" accessibilityLabel={i18n.t('view_in_map')} onPress={(event) => { event.stopPropagation(); onMapPress(geoJsonUri, item.title, item.number); }} disabled={!geoJsonUri} style={{ flex: 1 }} contentStyle={{ minHeight: 44 }}>
                {i18n.t('route_card_map_short')}
              </Button>
              <Menu
                visible={menuVisible}
                onDismiss={() => setMenuVisible(false)}
                anchor={<IconButton icon="dots-vertical" accessibilityLabel={i18n.t('more_actions')} onPress={(event) => { event.stopPropagation(); setMenuVisible(true); }} />}
              >
                <Menu.Item leadingIcon="download" onPress={() => { setMenuVisible(false); onGpxPress(item.number, item.title, geoJsonUri); }} title={i18n.t('home_download_gpx')} disabled={!geoJsonUri} />
                <Menu.Item leadingIcon="download" onPress={() => { setMenuVisible(false); onKmlPress(item.number, item.title, geoJsonUri); }} title={i18n.t('home_download_kml')} disabled={!geoJsonUri} />
              </Menu>
            </View>
          </View>
        </CardContainer>
      </Pressable>
    </CardWrapper>
  );
});

const styles = StyleSheet.create({
  cardSurface: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    height: '100%', // For grid alignment
    flexDirection: 'column',
  },
  // Avoid combining borderRadius + overflow: hidden on Web card roots, which can
  // trigger black-frame GPU compositor clipping glitches on Android tablet Chrome.
  cardSurfaceWeb: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    height: '100%',
    flexDirection: 'column',
  },
  imageContainer: {
    position: 'relative',
    height: 188,
  },
  cardImage: {
    width: '100%',
    height: '100%',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  cardImageWeb: {
    width: '100%',
    height: '100%',
    borderTopLeftRadius: 19,
    borderTopRightRadius: 19,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  placeholderImage: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  customBadge: {
    position: 'absolute',
    top: 12,
    right: 12,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 2, // Shadow for contrast against image
  },
  customBadgeWeb: {
    elevation: 0,
    borderWidth: StyleSheet.hairlineWidth,
  },
  typeBadge: { position: 'absolute', left: 12, top: 12, minHeight: 32, borderRadius: 999, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6 },
  customTag: {
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 2,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 4,
  },
  cardContent: {
    padding: 16,
    flex: 1,
    display: 'flex',
    flexDirection: 'column'
  },
  cardHeader: {
    marginBottom: 14,
  },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
    marginBottom: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#C0C9C2',
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    flex: 1,
  },
  tagContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 'auto',
    gap: 6,
  }
});

export default RouteCard;
