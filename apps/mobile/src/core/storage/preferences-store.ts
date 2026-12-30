/**
 * WHY SYNCHRONOUS expo-sqlite/kv-store FOR UI PREFERENCES ONLY:
 * Hydrating language and theme mode synchronously before the native splash screen hides
 * prevents white-flash dark mode startup and wrong-language layout flicker (AC-2).
 *
 * SECURITY BOUNDARY:
 * This store holds ONLY non-sensitive UI preferences (`ui.language`, `ui.themeMode`).
 * Authentication tokens, BYOK API keys, and user document text are strictly forbidden
 * here and belong in `expo-secure-store` or encrypted backend storage (Spec 0001).
 */
import { SUPPORTED_UI_LANGUAGES, type SupportedUiLanguage } from '@ai-companion/shared';
import { z } from 'zod';

export const THEME_MODES = ['system', 'light', 'dark'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export const themeModeSchema = z.enum(THEME_MODES);
const supportedLanguageSchema = z.enum(SUPPORTED_UI_LANGUAGES);

export const UI_PREFERENCE_KEYS = {
  language: 'ui.language',
  themeMode: 'ui.themeMode',
} as const;

export interface UiPreferencesSnapshot {
  readonly language: SupportedUiLanguage;
  readonly hasExplicitLanguageChoice: boolean;
  readonly themeMode: ThemeMode;
}

/**
 * WHY INJECTABLE ADAPTERS:
 * Vitest runs mobile unit tests in Node without the React Native / Expo native runtime.
 * Isolating `expo-sqlite/kv-store` and `expo-localization` behind thin synchronous
 * adapters lets unit tests verify corrupt-storage fallbacks and locale detection cleanly.
 */
export interface KvStoreAdapter {
  getItemSync(key: string): string | null;
  setItemSync(key: string, value: string): void;
  removeItemSync?(key: string): void;
  getAllKeysSync?(): string[];
}

export interface LocaleAdapter {
  getDeviceLanguageCode(): string | null;
}

export function getDefaultKvStoreAdapter(): KvStoreAdapter {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const kvStore = require('expo-sqlite/kv-store') as {
      default?: KvStoreAdapter;
      Storage?: KvStoreAdapter;
    };
    const store = kvStore.Storage ?? kvStore.default;
    if (store && typeof store.getItemSync === 'function') {
      return store;
    }
  } catch {
    // Fallback below when executed outside Expo native runtime (for example, Node tests).
  }

  return {
    getItemSync: () => null,
    setItemSync: () => {},
    removeItemSync: () => {},
    getAllKeysSync: () => [],
  };
}

export function clearKvPrefixSync(
  prefix: string,
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
): void {
  try {
    const keys = kvAdapter.getAllKeysSync?.() ?? [];
    for (const key of keys) {
      if (key.startsWith(prefix)) {
        kvAdapter.removeItemSync?.(key);
      }
    }
  } catch {
    // Non-fatal outside native runtime.
  }
}

function getDefaultLocaleAdapter(): LocaleAdapter {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const localization = require('expo-localization') as {
      getLocales?: () => Array<{ languageCode?: string | null }>;
    };
    return {
      getDeviceLanguageCode: () => localization.getLocales?.()[0]?.languageCode ?? null,
    };
  } catch {
    return {
      getDeviceLanguageCode: () => null,
    };
  }
}

export function detectDeviceLanguage(
  localeAdapter: LocaleAdapter = getDefaultLocaleAdapter(),
): SupportedUiLanguage {
  try {
    const code = localeAdapter.getDeviceLanguageCode()?.toLowerCase();
    return code === 'ar' ? 'ar' : 'en';
  } catch {
    return 'en';
  }
}

/**
 * Reads and validates UI preferences synchronously on cold boot.
 * First launch with no saved `ui.language` detects the device locale without writing
 * `ui.language` so Slice 1 auth can distinguish device default from an explicit user pick.
 */
export function readUiPreferences(
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
  localeAdapter: LocaleAdapter = getDefaultLocaleAdapter(),
): UiPreferencesSnapshot {
  let rawLanguage: string | null = null;
  let rawThemeMode: string | null = null;

  try {
    rawLanguage = kvAdapter.getItemSync(UI_PREFERENCE_KEYS.language);
  } catch {
    rawLanguage = null;
  }

  try {
    rawThemeMode = kvAdapter.getItemSync(UI_PREFERENCE_KEYS.themeMode);
  } catch {
    rawThemeMode = null;
  }

  const parsedLanguage = supportedLanguageSchema.safeParse(rawLanguage);
  const parsedThemeMode = themeModeSchema.safeParse(rawThemeMode);

  if (parsedLanguage.success) {
    return {
      language: parsedLanguage.data,
      hasExplicitLanguageChoice: true,
      themeMode: parsedThemeMode.success ? parsedThemeMode.data : 'system',
    };
  }

  return {
    language: detectDeviceLanguage(localeAdapter),
    hasExplicitLanguageChoice: false,
    themeMode: parsedThemeMode.success ? parsedThemeMode.data : 'system',
  };
}

export function writeUiLanguage(
  language: SupportedUiLanguage,
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
): void {
  const validated = supportedLanguageSchema.parse(language);
  try {
    kvAdapter.setItemSync(UI_PREFERENCE_KEYS.language, validated);
  } catch {
    // Non-fatal: in-memory Redux state still updates even if local storage is unavailable.
  }
}

export function writeThemeMode(
  mode: ThemeMode,
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
): void {
  const validated = themeModeSchema.parse(mode);
  try {
    kvAdapter.setItemSync(UI_PREFERENCE_KEYS.themeMode, validated);
  } catch {
    // Non-fatal: in-memory Redux state still updates even if local storage is unavailable.
  }
}
