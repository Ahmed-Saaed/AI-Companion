/**
 * WHY authClient USES @better-auth/expo WITH X-App-Language IN fetchOptions:
 * 1. expoClient() persists the opaque Better Auth session cookie into hardware-backed
 *    expo-secure-store and exposes synchronous getCookie() for zero-flash root routing.
 * 2. Attaching X-App-Language on every auth request ensures new accounts initialize
 *    user_profiles.preferred_language to the user's current UI language and password
 *    reset emails arrive in English or Arabic.
 */
import { createAuthClient } from 'better-auth/react';
import { expoClient } from '@better-auth/expo/client';
import type { SupportedUiLanguage } from '@ai-companion/shared';
import { mobileEnv } from '@/core/config/env';
import { AUTH_STORAGE_PREFIX, secureStoreAdapter } from './secure-store-adapter';

let activeLanguageProvider: () => SupportedUiLanguage = () => 'en';

export function registerAuthLanguageProvider(provider: () => SupportedUiLanguage): void {
  activeLanguageProvider = provider;
}

export const authClient = createAuthClient({
  baseURL: mobileEnv.apiBaseUrl,
  plugins: [
    expoClient({
      scheme: 'ai-companion',
      storagePrefix: AUTH_STORAGE_PREFIX,
      storage: secureStoreAdapter,
    }),
  ],
  fetchOptions: {
    onRequest: (context) => {
      context.headers.set('X-App-Language', activeLanguageProvider());
    },
  },
});

export function getAuthSessionCookie(): string {
  try {
    const raw = authClient.getCookie();
    if (typeof raw === 'string') {
      return raw;
    }
  } catch {
    // Fall through to synchronous SecureStore read.
  }

  const stored = secureStoreAdapter.getItem(`${AUTH_STORAGE_PREFIX}_cookie`);
  if (!stored) {
    return '';
  }
  try {
    const parsed = JSON.parse(stored) as Record<string, { value?: string }>;
    return Object.entries(parsed)
      .filter(([, entry]) => typeof entry?.value === 'string' && entry.value.length > 0)
      .map(([name, entry]) => `${name}=${entry.value}`)
      .join('; ');
  } catch {
    return '';
  }
}
