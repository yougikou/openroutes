import React, { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { Text, Button } from 'react-native-paper';
import i18n from '../i18n/i18n';
import { exchangeToken } from '../apis/GitHubAPI';
import { readData } from '../apis/StorageAPI';

type TokenStatus = 'checking' | 'success' | 'failed';

type RouteParams = {
  code?: string;
};

const GithubAuthScreen = (): React.ReactElement => {
  const router = useRouter();
  const route = useRoute();
  const [tokenStatus, setTokenStatus] = useState<TokenStatus>('checking');
  const nativeCodeHandled = useRef<string | null>(null);

  useEffect(() => {
    const retrieveToken = async () => {
      try {
        const params = (route.params ?? {}) as RouteParams;
        const code = params.code ?? null;
        if (code) {
          if (Platform.OS !== 'web') {
            if (nativeCodeHandled.current === code) return;
            nativeCodeHandled.current = code;
          }
          await exchangeToken(
            code,
            Platform.OS === 'web'
              ? undefined
              : { client: 'native', redirectUri: 'oproutes://app/githubauth' },
          );
          router.replace('/app/(tabs)/setting');
        } else {
          const token = await readData('github_access_token');
          if (token) {
            setTokenStatus('success');
          } else {
            setTokenStatus('failed');
          }
        }
      } catch (error) {
        console.error('Error exchange Token:', error);
        router.replace('/app/(tabs)/setting');
      }
    };

    retrieveToken();
  }, [route.params]);

  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 }}>
      <Text variant="headlineLarge" style={{ alignItems: 'center', margin: 10 }}>
        {tokenStatus === 'success' && i18n.t('github_auth_success')}
        {tokenStatus === 'failed' && i18n.t('github_auth_failed')}
      </Text>
      <Button
        mode="elevated"
        onPress={() => {
          if (Platform.OS === 'web') {
            if (typeof window !== 'undefined') {
              window.close();
            }
            return;
          }
          router.replace('/app/(tabs)/setting');
        }}
      >
        Close
      </Button>
    </View>
  );
};

export default GithubAuthScreen;
