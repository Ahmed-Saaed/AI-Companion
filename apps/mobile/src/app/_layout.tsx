/**
 * WHY THIS EXACT ROOT PROVIDER NESTING AND SYNCHRONOUS BOOT HYDRATION:
 * 1. `SplashScreen.preventAutoHideAsync()` holds the native splash until bundled editorial
 *    fonts load (or the 3000ms safety timeout fires) so text never flashes unstyled (AC-2, AC-4).
 * 2. `readUiPreferences()` runs synchronously at module boot to hydrate Redux and `i18next`
 *    before the first render, eliminating light/dark and EN/AR startup flicker (AC-2).
 * 3. `GestureHandlerRootView` -> `SafeAreaProvider` -> `KeyboardProvider` -> Redux `Provider`
 *    -> `ThemeProvider` -> `<Stack headerShown: false>` satisfies native gesture, safe-area,
 *    keyboard-controller, and live RTL mirroring requirements (AC-3, AC-7).
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { Provider } from 'react-redux';
import { initI18n } from '@/core/i18n';
import { readUiPreferences } from '@/core/storage/preferences-store';
import { store } from '@/core/store/store';
import { hydrateUiPreferences } from '@/core/store/ui-preferences.slice';
import { EDITORIAL_FONTS, FONT_LOAD_TIMEOUT_MS, ThemeProvider } from '@/core/theme';

void SplashScreen.preventAutoHideAsync().catch(() => {
  // Ignore if splash screen was already hidden or unavailable on web.
});

// Synchronously hydrate saved UI preferences before first React render (AC-2).
const initialPreferences = readUiPreferences();
store.dispatch(hydrateUiPreferences(initialPreferences));
initI18n(initialPreferences.language);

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
