import { describe, expect, it, vi } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import enAuth from '@/core/i18n/locales/en/auth.json';
import arAuth from '@/core/i18n/locales/ar/auth.json';
import { mapAuthErrorToTranslationKey } from '@/core/auth/auth-error-mapper';
import {
  BETTER_AUTH_STORAGE_KEYS,
  type SecureStoreAdapter,
} from '@/core/auth/secure-store-adapter';
import { performLocalSessionWipe, syncLanguageAfterAuth } from '@/core/auth/session-wipe';
import {
  authSlice,
  markPendingUnauthenticatedLanguageSync,
  setAuthStatus,
} from '@/core/store/auth.slice';
import {
  setActiveSpaceId,
  setSpacesStatusFilter,
  spacesUiSlice,
} from '@/core/store/spaces-ui.slice';
import { setThemeMode, setUiLanguage, uiPreferencesSlice } from '@/core/store/ui-preferences.slice';

function createMemorySecureStore(): SecureStoreAdapter {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    getItemAsync: async (key) => map.get(key) ?? null,
    setItemAsync: async (key, value) => {
      map.set(key, value);
    },
    deleteItemAsync: async (key) => {
      map.delete(key);
    },
  };
}

describe('Feature 5 mobile auth, session wipe, and shared-phone language sync', () => {
  it('wipes SecureStore, RTK Query cache, activeSpaceId, and pending sync while preserving device theme and language (AC-8)', async () => {
    const store = configureStore({
      reducer: {
        auth: authSlice.reducer,
        spacesUi: spacesUiSlice.reducer,
        uiPreferences: uiPreferencesSlice.reducer,
      },
    });

    const storage = createMemorySecureStore();
    for (const key of BETTER_AUTH_STORAGE_KEYS) {
      storage.setItem(key, 'secret-session-cookie');
    }

    store.dispatch(setUiLanguage('ar'));
    store.dispatch(setThemeMode('dark'));
    store.dispatch(setAuthStatus('authenticated'));
    store.dispatch(markPendingUnauthenticatedLanguageSync());
    store.dispatch(setActiveSpaceId('550e8400-e29b-41d4-a716-446655440000'));
    store.dispatch(setSpacesStatusFilter('archived'));

    const resetApiSpy = vi.fn(() => ({ type: 'api/resetApiState' }));

    await performLocalSessionWipe({
      dispatch: store.dispatch,
      resetApiStateAction: resetApiSpy,
      storage,
      noticeKey: 'sessionExpired',
    });

    for (const key of BETTER_AUTH_STORAGE_KEYS) {
      expect(storage.getItem(key)).toBeNull();
    }
    expect(resetApiSpy).toHaveBeenCalledTimes(1);

    const state = store.getState();
    expect(state.auth.status).toBe('unauthenticated');
    expect(state.auth.noticeKey).toBe('sessionExpired');
    expect(state.auth.pendingUnauthenticatedLanguageSync).toBe(false);
    expect(state.spacesUi.activeSpaceId).toBeNull();
    expect(state.spacesUi.statusFilter).toBe('active');
    // Device theme and language remain intact across sign-out.
    expect(state.uiPreferences.language).toBe('ar');
    expect(state.uiPreferences.themeMode).toBe('dark');
  });

  it('adopts server preferredLanguage on a shared phone when no unauthenticated toggle occurred (AC-7)', async () => {
    const store = configureStore({
      reducer: { auth: authSlice.reducer },
    });
    const pushServerLanguage = vi.fn(async () => undefined);
    const applyLocalLanguage = vi.fn(async () => undefined);

    const outcome = await syncLanguageAfterAuth({
      dispatch: store.dispatch,
      localLanguage: 'ar',
      serverLanguage: 'en',
      pendingUnauthenticatedLanguageSync: false,
      pushServerLanguage,
      applyLocalLanguage,
    });

    expect(outcome).toBe('adopted');
    expect(pushServerLanguage).not.toHaveBeenCalled();
    expect(applyLocalLanguage).toHaveBeenCalledWith('en');
  });

  it('pushes local language via PATCH /v1/me and clears pending flag when user toggled language on (auth) (AC-7)', async () => {
    const store = configureStore({
      reducer: { auth: authSlice.reducer },
    });
    store.dispatch(markPendingUnauthenticatedLanguageSync());

    const pushServerLanguage = vi.fn(async () => undefined);
    const applyLocalLanguage = vi.fn(async () => undefined);

    const outcome = await syncLanguageAfterAuth({
      dispatch: store.dispatch,
      localLanguage: 'ar',
      serverLanguage: 'en',
      pendingUnauthenticatedLanguageSync: true,
      pushServerLanguage,
      applyLocalLanguage,
    });

    expect(outcome).toBe('pushed');
    expect(pushServerLanguage).toHaveBeenCalledWith('ar');
    expect(applyLocalLanguage).not.toHaveBeenCalled();
    expect(store.getState().auth.pendingUnauthenticatedLanguageSync).toBe(false);
  });

  it('maps Better Auth and HTTP errors to existing EN and AR auth translation keys', () => {
    const cases: Array<[string | undefined, number | undefined, string]> = [
      ['INVALID_EMAIL_OR_PASSWORD', 401, 'errors.invalidCredentials'],
      ['USER_ALREADY_EXISTS', 422, 'errors.emailAlreadyExists'],
      ['PASSWORD_TOO_SHORT', 400, 'errors.passwordTooShort'],
      ['INVALID_TOKEN', 400, 'errors.invalidResetToken'],
      ['TOO_MANY_REQUESTS', 429, 'errors.rateLimited'],
      ['SERVICE_UNAVAILABLE', 503, 'errors.serviceUnavailable'],
      ['ACCOUNT_DELETING', 403, 'errors.accountDeleting'],
      [undefined, 0, 'errors.networkError'],
      [undefined, 500, 'errors.generic'],
    ];

    for (const [code, status, expected] of cases) {
      const mapped = mapAuthErrorToTranslationKey(code, status);
      expect(mapped).toBe(expected);

      const leaf = mapped.replace('errors.', '') as keyof typeof enAuth.errors;
      expect(enAuth.errors[leaf].length).toBeGreaterThan(0);
      expect(arAuth.errors[leaf].length).toBeGreaterThan(0);
    }
  });

  it('completes local Redux and RTK Query wipe even if SecureStore deletion rejects (offline safety AC-8)', async () => {
    const store = configureStore({
      reducer: {
        auth: authSlice.reducer,
        spacesUi: spacesUiSlice.reducer,
      },
    });
    store.dispatch(setAuthStatus('authenticated'));
    store.dispatch(setActiveSpaceId('550e8400-e29b-41d4-a716-446655440000'));

    const failingStorage: SecureStoreAdapter = {
      getItem: () => null,
      setItem: () => undefined,
      getItemAsync: async () => null,
      setItemAsync: async () => undefined,
      deleteItemAsync: async () => {
        throw new Error('SecureStore locked');
      },
    };
    const resetApiSpy = vi.fn(() => ({ type: 'api/resetApiState' }));

    await performLocalSessionWipe({
      dispatch: store.dispatch,
      resetApiStateAction: resetApiSpy,
      storage: failingStorage,
      noticeKey: 'accountDeleting',
    });

    expect(resetApiSpy).toHaveBeenCalledTimes(1);
    expect(store.getState().auth.status).toBe('unauthenticated');
    expect(store.getState().auth.noticeKey).toBe('accountDeleting');
    expect(store.getState().spacesUi.activeSpaceId).toBeNull();
  });

  it('clears pendingUnauthenticatedLanguageSync even when PATCH /v1/me throws (AC-7)', async () => {
    const store = configureStore({
      reducer: { auth: authSlice.reducer },
    });
    store.dispatch(markPendingUnauthenticatedLanguageSync());

    await expect(
      syncLanguageAfterAuth({
        dispatch: store.dispatch,
        localLanguage: 'ar',
        serverLanguage: 'en',
        pendingUnauthenticatedLanguageSync: true,
        pushServerLanguage: async () => {
          throw new Error('Network offline');
        },
        applyLocalLanguage: async () => undefined,
      }),
    ).rejects.toThrow('Network offline');

    expect(store.getState().auth.pendingUnauthenticatedLanguageSync).toBe(false);
  });
});
