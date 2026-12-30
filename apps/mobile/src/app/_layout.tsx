/**
 * WHY THIS EXACT ROOT PROVIDER NESTING, SYNCHRONOUS COOKIE BOOTSTRAP, AND AUTH GATE:
 * 1. `SplashScreen.preventAutoHideAsync()` holds the native splash until bundled editorial
 *    fonts load (or the 3000ms safety timeout fires) so text never flashes unstyled.
 * 2. `readUiPreferences()` and `getAuthSessionCookie()` run synchronously at module boot
 *    so Redux, i18next, and the initial (auth) vs (app) route render with zero flicker.
 * 3. `AuthSessionGate` calls `authClient.getSession()` on launch and foreground reconnect
 *    to refresh Better Auth's 24-hour sliding expiration in expo-secure-store, and exempts
 *    `/(auth)/reset-password` from redirecting signed-in users so deep links always open.
 */
import React, { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet } from 'react-native';
import { Stack, usePathname, useRouter, useSegments } from 'expo-router';
import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { Provider } from 'react-redux';
import { baseApi } from '@/core/api/base-api';
import { authClient, getAuthSessionCookie } from '@/core/auth/auth-client';
import { performLocalSessionWipe } from '@/core/auth/session-wipe';
import { initI18n } from '@/core/i18n';
import {
  consumePendingBookDeepLink,
  extractBookTargetFromNotificationData,
  getExistingExpoPushTokenIfGranted,
  shouldSuppressForegroundBookAlert,
  stashPendingBookDeepLink,
} from '@/core/notifications/book-notifications';
import { readUiPreferences } from '@/core/storage/preferences-store';
import { setAuthStatus } from '@/core/store/auth.slice';
import { useAppDispatch, useAppSelector } from '@/core/store/hooks';
import { store } from '@/core/store/store';
import { hydrateUiPreferences } from '@/core/store/ui-preferences.slice';
import { EDITORIAL_FONTS, FONT_LOAD_TIMEOUT_MS, ThemeProvider } from '@/core/theme';
import { useRegisterPushTokenMutation } from '@/features/account/account.api';

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data as Record<string, unknown> | undefined;
    const suppress = shouldSuppressForegroundBookAlert(data);
    return {
      shouldShowBanner: !suppress,
      shouldShowList: !suppress,
      shouldPlaySound: !suppress,
      shouldSetBadge: false,
    };
  },
});

void SplashScreen.preventAutoHideAsync().catch(() => {
  // Ignore if splash screen was already hidden or unavailable on web.
});

// Synchronously hydrate saved UI preferences and opaque cookie presence before first render.
const initialPreferences = readUiPreferences();
store.dispatch(hydrateUiPreferences(initialPreferences));
store.dispatch(
  setAuthStatus(getAuthSessionCookie().length > 0 ? 'authenticated' : 'unauthenticated'),
);
initI18n(initialPreferences.language);

function AuthSessionGate() {
  const router = useRouter();
  const segments = useSegments();
  const pathname = usePathname();
  const dispatch = useAppDispatch();
  const authStatus = useAppSelector((state) => state.auth.status);
  const [registerPushToken] = useRegisterPushTokenMutation();
  const reclaimedForSessionRef = useRef(false);

  // Listen for push notification taps (both warm and cold launch) and stash target if signed out.
  useEffect(() => {
    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      const data = response?.notification.request.content.data as
        Record<string, unknown> | undefined;
      const target = extractBookTargetFromNotificationData(data);
      if (!target) {
        return;
      }
      if (store.getState().auth.status === 'authenticated') {
        router.push({
          pathname: '/(app)/spaces/[spaceId]/documents/[documentId]',
          params: { spaceId: target.spaceId, documentId: target.documentId },
        });
      } else {
        stashPendingBookDeepLink(target);
      }
    };

    void Notifications.getLastNotificationResponseAsync()
      .then((last) => handleResponse(last))
      .catch(() => undefined);

    const sub = Notifications.addNotificationResponseReceivedListener(handleResponse);
    return () => {
      sub.remove();
    };
  }, [router]);

  // Silently reclaim Expo push token on sign-in when OS permission is already granted
  // (closes the offline shared-device Sign Out window without prompting).
  useEffect(() => {
    if (authStatus !== 'authenticated') {
      reclaimedForSessionRef.current = false;
      return;
    }
    if (reclaimedForSessionRef.current) {
      return;
    }
    reclaimedForSessionRef.current = true;
    void getExistingExpoPushTokenIfGranted().then((existing) => {
      if (existing) {
        void registerPushToken({
          expoPushToken: existing.token,
          platform: existing.platform,
        }).catch(() => undefined);
      }
    });
  }, [authStatus, registerPushToken]);

  useEffect(() => {
    let active = true;

    const revalidateSession = async () => {
      if (getAuthSessionCookie().length === 0) {
        if (active) {
          dispatch(setAuthStatus('unauthenticated'));
        }
        return;
      }

      try {
        const result = await authClient.getSession();
        if (!active) {
          return;
        }
        if (result.data?.session) {
          dispatch(setAuthStatus('authenticated'));
        } else if (!result.error || result.error.status === 401) {
          await performLocalSessionWipe({
            dispatch,
            resetApiStateAction: () => baseApi.util.resetApiState(),
            noticeKey: 'sessionExpired',
          });
        }
      } catch {
        // Keep cached authenticated state offline so cached spaces remain readable.
      }
    };

    void revalidateSession();

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void revalidateSession();
      }
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, [dispatch]);

  useEffect(() => {
    if (authStatus === 'bootstrapping') {
      return;
    }

    const topSegment = segments[0];
    const inAuthGroup = topSegment === '(auth)';
    const isResetPasswordRoute = pathname.includes('reset-password');

    if (authStatus === 'unauthenticated' && !inAuthGroup) {
      router.replace('/(auth)/sign-in');
      return;
    }

    if (authStatus === 'authenticated' && inAuthGroup && !isResetPasswordRoute) {
      const pending = consumePendingBookDeepLink();
      if (pending) {
        router.replace({
          pathname: '/(app)/spaces/[spaceId]/documents/[documentId]',
          params: { spaceId: pending.spaceId, documentId: pending.documentId },
        });
        return;
      }
      router.replace('/(app)');
      return;
    }

    if (authStatus === 'authenticated' && !inAuthGroup) {
      const pending = consumePendingBookDeepLink();
      if (pending) {
        router.push({
          pathname: '/(app)/spaces/[spaceId]/documents/[documentId]',
          params: { spaceId: pending.spaceId, documentId: pending.documentId },
        });
      }
    }
  }, [authStatus, pathname, router, segments]);

  return null;
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(EDITORIAL_FONTS);
  const [fontTimedOut, setFontTimedOut] = useState(false);

  useEffect(() => {
    if (fontsLoaded || fontError) {
      return;
    }

    const timeoutId = setTimeout(() => {
      setFontTimedOut(true);
    }, FONT_LOAD_TIMEOUT_MS);

    return () => {
      clearTimeout(timeoutId);
    };
  }, [fontsLoaded, fontError]);

  const bootReady = fontsLoaded || Boolean(fontError) || fontTimedOut;

  useEffect(() => {
    if (bootReady) {
      void SplashScreen.hideAsync().catch(() => {
        // Ignore if already hidden.
      });
    }
  }, [bootReady]);

  if (!bootReady) {
    return null;
  }

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <Provider store={store}>
            <ThemeProvider fontsLoaded={fontsLoaded && !fontError}>
              <AuthSessionGate />
              <Stack
                screenOptions={{
                  headerShown: false,
                }}
              />
            </ThemeProvider>
          </Provider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
