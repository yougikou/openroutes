import React, { useEffect, useState } from 'react';
import { Platform, useWindowDimensions, View } from 'react-native';
import { Tabs } from 'expo-router/tabs';
import { IconButton, Surface, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import i18n from '../../../components/i18n/i18n';
import { useLanguage } from '../../../components/i18n/LanguageContext';
import { readData, storeData } from '../../../components/apis/StorageAPI';
import ActiveHikeBanner from '../../../components/ActiveHikeBanner';

export default function TabLayout() {
  const { locale } = useLanguage();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [hasMounted, setHasMounted] = useState(false);
  useEffect(() => { setHasMounted(true); }, []);
  const isWide = (Platform.OS !== 'web' || hasMounted) && width >= 1100;
  const bottomInset = isWide ? 0 : Math.max(insets.bottom, 8);
  const [isRailCollapsed, setIsRailCollapsed] = useState(false);
  const railWidth = isWide ? (isRailCollapsed ? 64 : 156) : undefined;

  useEffect(() => {
    void readData('nav-rail-collapsed').then((value) => setIsRailCollapsed(value === 'true'));
  }, []);

  const toggleRail = () => {
    const next = !isRailCollapsed;
    setIsRailCollapsed(next);
    void storeData('nav-rail-collapsed', String(next));
  };

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const focusStyle = document.createElement('style');
    focusStyle.textContent = `
      [role="tablist"] [role="tab"]:focus { outline: 2px solid ${theme.colors.primary}; outline-offset: 1px; border-radius: 14px; }
      ${isRailCollapsed ? '[role="tablist"] [role="tab"] { box-sizing: border-box; width: 48px !important; height: 48px !important; min-height: 48px !important; padding: 0 !important; justify-content: center !important; margin-left: auto !important; margin-right: auto !important; border-radius: 14px !important; }' : ''}
    `;
    document.head.appendChild(focusStyle);
    return () => focusStyle.remove();
  }, [isRailCollapsed, theme.colors.primary]);

  return (
    <View style={{ flex: 1 }}>
    <Tabs
      key={locale}
      screenOptions={{
        headerShown: false,
        tabBarPosition: isWide ? 'left' : 'bottom',
        tabBarShowLabel: !isWide || !isRailCollapsed,
        // Keep React Navigation's active surface aligned with the Paper theme.
        // Its default web sidebar surface is blue while the app brand is green.
        tabBarActiveTintColor: theme.colors.onPrimaryContainer,
        tabBarActiveBackgroundColor: theme.colors.primaryContainer,
        tabBarInactiveBackgroundColor: 'transparent',
        tabBarInactiveTintColor: theme.colors.onSurfaceVariant,
        tabBarLabelPosition: isWide ? 'beside-icon' : 'below-icon',
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600', lineHeight: 16 },
        tabBarItemStyle: {
          borderRadius: 12,
          overflow: Platform.OS === 'web' ? 'visible' : 'hidden',
          marginHorizontal: isWide ? 4 : 2,
          marginVertical: isWide ? 3 : 0,
        },
        tabBarStyle: {
          width: railWidth,
          // React Navigation enforces a wide minimum for horizontal sidebar labels.
          // Override it so the collapsed icon rail can actually shrink.
          minWidth: railWidth,
          height: isWide ? '100%' : 66 + bottomInset,
          paddingStart: isWide ? (isRailCollapsed ? 0 : 8) : 4,
          paddingEnd: isWide ? (isRailCollapsed ? 0 : 8) : 4,
          paddingBottom: isWide ? 16 : bottomInset,
          // Keep the toggle in its own header area above the first navigation item.
          paddingTop: isWide ? 64 : 8,
          backgroundColor: theme.colors.surface,
          borderTopColor: isWide ? 'transparent' : theme.colors.outlineVariant,
          borderTopWidth: isWide ? 0 : 1,
          borderRightColor: theme.colors.outlineVariant,
          borderRightWidth: isWide ? 1 : 0,
          elevation: 0,
          shadowOpacity: 0,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          tabBarLabel: i18n.t('bottom_explore'),
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="text-search" color={color} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="world"
        options={{
          tabBarLabel: i18n.t('bottom_map_search'),
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="map-search" color={color} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="offline"
        options={{
          tabBarLabel: i18n.t('bottom_offline'),
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="map-check" color={color} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="share"
        options={{
          tabBarLabel: i18n.t('bottom_share'),
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="cloud-upload" color={color} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="setting"
        options={{
          tabBarLabel: i18n.t('bottom_setting'),
          tabBarIcon: ({ color, size }) => (
            <MaterialCommunityIcons name="cog" color={color} size={size} />
          ),
        }}
      />
    </Tabs>
    <ActiveHikeBanner bottomOffset={isWide ? 16 : 74 + bottomInset} />
    {isWide ? (
      <Surface
        elevation={2}
        style={{ position: 'absolute', zIndex: 20, top: 12, left: ((railWidth ?? 0) - 34) / 2, width: 34, height: 34, borderRadius: 17, backgroundColor: theme.colors.surface }}
      >
        <IconButton
          icon={isRailCollapsed ? 'chevron-right' : 'chevron-left'}
          size={18}
          style={{ margin: 0, width: 34, height: 34 }}
          accessibilityLabel={i18n.t(isRailCollapsed ? 'nav_expand' : 'nav_collapse')}
          onPress={toggleRail}
        />
      </Surface>
    ) : null}
    </View>
  );
}
