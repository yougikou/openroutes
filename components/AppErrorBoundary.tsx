import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

interface AppErrorBoundaryState {
  error: Error | null;
  componentStack: string;
}

export default class AppErrorBoundary extends React.Component<
  React.PropsWithChildren,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = {
    error: null,
    componentStack: '',
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('AppErrorBoundary caught an error:', error, info.componentStack);
    this.setState({ componentStack: info.componentStack ?? '' });
  }

  private retry = (): void => {
    this.setState({ error: null, componentStack: '' });
  };

  render(): React.ReactNode {
    const { error, componentStack } = this.state;
    if (!error) {
      return this.props.children;
    }

    const errorName = error.name || 'Error';
    const errorMessage = error.message || String(error);

    return (
      <View style={styles.container}>
        <Text style={styles.title}>Something went wrong</Text>
        <Text selectable style={styles.error}>
          {errorName}: {errorMessage}
        </Text>
        <Text style={styles.stackTitle}>Component stack</Text>
        <ScrollView style={styles.stackContainer} contentContainerStyle={styles.stackContent}>
          <Text selectable style={styles.stack}>
            {componentStack.slice(0, 12000) || 'No component stack available.'}
          </Text>
        </ScrollView>
        <Pressable accessibilityRole="button" onPress={this.retry} style={styles.button}>
          <Text style={styles.buttonText}>Retry / Reload</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  title: {
    color: '#111',
    fontSize: 24,
    fontWeight: '700',
    marginBottom: 16,
  },
  error: {
    color: '#8b1e1e',
    fontSize: 16,
    marginBottom: 20,
  },
  stackTitle: {
    color: '#111',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 8,
  },
  stackContainer: {
    maxHeight: 240,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#aaa',
    borderRadius: 6,
  },
  stackContent: {
    padding: 10,
  },
  stack: {
    color: '#333',
    fontFamily: 'monospace',
    fontSize: 12,
  },
  button: {
    alignSelf: 'flex-start',
    marginTop: 20,
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 6,
    backgroundColor: '#173f6d',
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
});
