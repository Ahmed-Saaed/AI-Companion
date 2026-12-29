/**
 * WHY ONE THEME PROVIDER CONSUMED BY ALL COMPONENTS:
 * `ThemeProvider` resolves the active color scheme from Redux `uiPreferences.themeMode`
 * and the device `useColorScheme()`, syncs manual light/dark overrides to native OS chrome
 * (`Appearance.setColorScheme`, `expo-system-ui`, `expo-status-bar`), tracks system reduced
 * motion (`AccessibilityInfo.isReduceMotionEnabled`), and exposes whether bundled fonts are
 * ready so `AppText` switches seamlessly to `systemFallbackTypography` on timeout or error.
 */
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Appearance, useColorScheme } from 'react-native';
import * as SystemUI from 'expo-system-ui';
import { StatusBar } from 'expo-status-bar';
import type { SupportedUiLanguage } from '@ai-companion/shared';
import type { ThemeMode } from '@/core/storage/preferences-store';
import { useAppSelector } from '@/core/store/hooks';
import { isRtlLanguage } from '@/shared/utils/direction';
import {
  iconSize,
  motion,
  radius,
  resolveColorScheme,
  resolvePalette,
  shadows,
  spacing,
  systemFallbackTypography,
  typography,
  type ResolvedColorScheme,
  type SemanticColorPalette,
} from './tokens';

export interface ThemeContextValue {
  readonly mode: ThemeMode;
  readonly scheme: ResolvedColorScheme;
  readonly colors: SemanticColorPalette;
  readonly spacing: typeof spacing;
  readonly iconSize: typeof iconSize;
  readonly radius: typeof radius;
  readonly shadows: typeof shadows;
  readonly motion: typeof motion;
  readonly typography: typeof typography;
  readonly systemFallbackTypography: typeof systemFallbackTypography;
  readonly language: SupportedUiLanguage;
  readonly isRtl: boolean;
  readonly direction: 'ltr' | 'rtl';
  readonly reducedMotion: boolean;
  readonly fontsLoaded: boolean;
}

const defaultThemeValue: ThemeContextValue = {
  mode: 'system',
  scheme: 'light',
  colors: resolvePalette('light'),
  spacing,
  iconSize,
  radius,
  shadows,
  motion,
  typography,
  systemFallbackTypography,
  language: 'en',
  isRtl: false,
  direction: 'ltr',
  reducedMotion: false,
  fontsLoaded: false,
};

const ThemeContext = createContext<ThemeContextValue>(defaultThemeValue);

export interface ThemeProviderProps {
  readonly children: React.ReactNode;
  readonly fontsLoaded: boolean;
}

export function ThemeProvider({ children, fontsLoaded }: ThemeProviderProps) {
  const mode = useAppSelector((state) => state.uiPreferences.themeMode);
  const language = useAppSelector((state) => state.uiPreferences.language);
  const systemScheme = useColorScheme();
  const [reducedMotion, setReducedMotion] = useState(false);

  const scheme = resolveColorScheme(mode, systemScheme);
  const colors = resolvePalette(scheme);
  const isRtl = isRtlLanguage(language);
  const direction: 'ltr' | 'rtl' = isRtl ? 'rtl' : 'ltr';

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) {
          setReducedMotion(enabled);
        }
      })
      .catch(() => {
        // Ignore platform environments without AccessibilityInfo support.
      });

    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      setReducedMotion(enabled);
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    // WHY Appearance.setColorScheme + SystemUI.setBackgroundColorAsync:
    // Manual light/dark overrides must propagate to native OS alerts, sheets, and root
    // window backing so Android navigation bars and modal backdrops never clash (AC-2).
    try {
      if (typeof Appearance.setColorScheme === 'function') {
        Appearance.setColorScheme(mode === 'system' ? 'unspecified' : mode);
      }
    } catch {
      // Ignore on web or unsupported runtimes.
    }

    SystemUI.setBackgroundColorAsync(colors.bgCanvas).catch(() => {
      // Non-fatal in environments where native SystemUI is unavailable.
    });
  }, [mode, colors.bgCanvas]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      scheme,
      colors,
      spacing,
      iconSize,
      radius,
      shadows,
      motion,
      typography,
      systemFallbackTypography,
      language,
      isRtl,
      direction,
      reducedMotion,
      fontsLoaded,
    }),
    [mode, scheme, colors, language, isRtl, direction, reducedMotion, fontsLoaded],
  );

  return (
    <ThemeContext.Provider value={value}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
