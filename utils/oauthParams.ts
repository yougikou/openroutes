type OAuthCallbackResult = { code: string } | { error: string };

const getSearchParams = (url: string): URLSearchParams => {
  try {
    return new URL(url).searchParams;
  } catch {
    // Accept a query string even when the surrounding URL is not a valid absolute URL.
    const queryStart = url.indexOf('?');
    if (queryStart < 0) return new URLSearchParams();
    const hashStart = url.indexOf('#', queryStart);
    const query = url.slice(queryStart + 1, hashStart < 0 ? undefined : hashStart);
    return new URLSearchParams(query);
  }
};

export const parseOAuthCallback = (url: string, expectedState: string): OAuthCallbackResult => {
  const params = getSearchParams(url);
  const error = params.get('error');
  if (params.has('error')) return { error: params.get('error_description') || error || '' };

  const state = params.get('state');
  if (!state || state !== expectedState) return { error: 'OAuth state mismatch.' };

  const code = params.get('code');
  if (!code) return { error: 'Missing authorization code.' };

  return { code };
};

export const createOAuthState = (): string => {
  try {
    const crypto = globalThis.crypto;
    if (crypto?.getRandomValues) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fall back to a non-empty random value if secure randomness is unavailable.
  }

  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
};
