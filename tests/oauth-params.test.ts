import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Node loads TypeScript source directly and requires the extension.
import { createOAuthState, parseOAuthCallback } from '../utils/oauthParams.ts';

test('parses a valid custom-scheme callback', () => {
  assert.deepEqual(
    parseOAuthCallback('oproutes://app/githubauth?code=abc123&state=expected', 'expected'),
    { code: 'abc123' },
  );
});

test('rejects a missing or mismatched state', () => {
  assert.deepEqual(
    parseOAuthCallback('oproutes://app/githubauth?code=abc123', 'expected'),
    { error: 'OAuth state mismatch.' },
  );
  assert.deepEqual(
    parseOAuthCallback('oproutes://app/githubauth?code=abc123&state=other', 'expected'),
    { error: 'OAuth state mismatch.' },
  );
});

test('returns GitHub OAuth errors and prefers the description', () => {
  assert.deepEqual(
    parseOAuthCallback('oproutes://app/githubauth?error=access_denied', 'expected'),
    { error: 'access_denied' },
  );
  assert.deepEqual(
    parseOAuthCallback('oproutes://app/githubauth?error=access_denied&error_description=User%20cancelled', 'expected'),
    { error: 'User cancelled' },
  );
});

test('rejects an empty or missing authorization code', () => {
  assert.deepEqual(
    parseOAuthCallback('oproutes://app/githubauth?state=expected', 'expected'),
    { error: 'Missing authorization code.' },
  );
  assert.deepEqual(
    parseOAuthCallback('oproutes://app/githubauth?code=&state=expected', 'expected'),
    { error: 'Missing authorization code.' },
  );
});

test('handles malformed callback URLs without throwing', () => {
  assert.deepEqual(parseOAuthCallback('not a URL', 'expected'), { error: 'OAuth state mismatch.' });
  assert.deepEqual(
    parseOAuthCallback('not a URL?code=abc123&state=expected', 'expected'),
    { code: 'abc123' },
  );
});

test('creates non-empty unique OAuth states', () => {
  const first = createOAuthState();
  const second = createOAuthState();
  assert.match(first, /^[a-f0-9]+$/);
  assert.match(second, /^[a-f0-9]+$/);
  assert.notEqual(first, second);
});
