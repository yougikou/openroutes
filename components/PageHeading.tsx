import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text, useTheme } from 'react-native-paper';

export default function PageHeading({ title, subtitle, eyebrow }: { title: string; subtitle?: string; eyebrow?: string }) {
  const theme = useTheme();
  return (
    <View style={styles.container}>
      {eyebrow ? <Text variant="labelMedium" style={[styles.eyebrow, { color: theme.colors.primary }]}>{eyebrow}</Text> : null}
      <Text variant="headlineMedium" accessibilityRole="header" style={[styles.title, { color: theme.colors.onSurface }]}>{title}</Text>
      {subtitle ? <Text variant="bodyMedium" style={[styles.subtitle, { color: theme.colors.onSurfaceVariant }]}>{subtitle}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 6, paddingHorizontal: 8, paddingTop: 24, paddingBottom: 18 },
  eyebrow: { fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase' },
  title: { fontWeight: '700', letterSpacing: -0.4 },
  subtitle: { maxWidth: 620, lineHeight: 22 },
});
