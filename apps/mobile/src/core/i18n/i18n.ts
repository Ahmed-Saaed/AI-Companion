/**
 * WHY LIVE i18next + I18nManager SYNC WITHOUT FORCED RESTART:
 * Calling `i18n.changeLanguage` + updating Redux `uiPreferences.language` flips `direction`
 * on `Screen` and `BottomSheet` immediately for instant bilingual switching, while syncing
 * `I18nManager.allowRTL(true)` and `I18nManager.forceRTL(isRtl)` keeps native OS dialogs
 * and the next cold boot aligned (AC-3).
 *
 * SECURITY BOUNDARY:
 * `escapeValue: false` is safe because React Native `<Text>` nodes do not parse HTML.
 * Never pass untrusted document text as an i18next translation key.
 */
import i18next, { type i18n as I18nInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import type { SupportedUiLanguage } from '@ai-companion/shared';
import { writeUiLanguage, type KvStoreAdapter } from '@/core/storage/preferences-store';
import { setUiLanguage } from '@/core/store/ui-preferences.slice';
import type { AppDispatch } from '@/core/store/store';
import { isRtlLanguage } from '@/shared/utils/direction';

import enCommon from './locales/en/common.json';
import enNavigation from './locales/en/navigation.json';
import enStates from './locales/en/states.json';
import enShowcase from './locales/en/showcase.json';
import enAuth from './locales/en/auth.json';
import enSpaces from './locales/en/spaces.json';
import enDocuments from './locales/en/documents.json';
import enChat from './locales/en/chat.json';
import enSaved from './locales/en/saved.json';
import enSearch from './locales/en/search.json';

import arCommon from './locales/ar/common.json';
import arNavigation from './locales/ar/navigation.json';
import arStates from './locales/ar/states.json';
import arShowcase from './locales/ar/showcase.json';
import arAuth from './locales/ar/auth.json';
import arSpaces from './locales/ar/spaces.json';
import arDocuments from './locales/ar/documents.json';
import arChat from './locales/ar/chat.json';
import arSaved from './locales/ar/saved.json';
import arSearch from './locales/ar/search.json';

export const I18N_NAMESPACES = [
  'common',
  'navigation',
  'states',
  'showcase',
  'auth',
  'spaces',
  'documents',
  'chat',
  'saved',
  'search',
] as const;

export const i18nResources = {
  en: {
    common: enCommon,
    navigation: enNavigation,
    states: enStates,
    showcase: enShowcase,
    auth: enAuth,
    spaces: enSpaces,
    documents: enDocuments,
    chat: enChat,
    saved: enSaved,
    search: enSearch,
  },
  ar: {
    common: arCommon,
    navigation: arNavigation,
    states: arStates,
    showcase: arShowcase,
    auth: arAuth,
    spaces: arSpaces,
    documents: arDocuments,
    chat: arChat,
    saved: arSaved,
    search: arSearch,
  },
} as const;

export interface RtlSyncAdapter {
  allowRTL(allow: boolean): void;
  forceRTL(force: boolean): void;
}

function getDefaultRtlSyncAdapter(): RtlSyncAdapter {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      I18nManager?: RtlSyncAdapter;
    };
    if (rn.I18nManager && typeof rn.I18nManager.forceRTL === 'function') {
      return rn.I18nManager;
    }
  } catch {
    // Fallback for Node Vitest environment where react-native is not loaded.
  }

  return {
    allowRTL: () => {},
    forceRTL: () => {},
  };
}

export function createI18nInstance(initialLanguage: SupportedUiLanguage = 'en'): I18nInstance {
  const instance = i18next.createInstance();
  void instance.init({
    lng: initialLanguage,
    fallbackLng: 'en',
    defaultNS: 'common',
    ns: [...I18N_NAMESPACES],
    resources: i18nResources,
    interpolation: {
      escapeValue: false,
    },
    returnNull: false,
  });
  return instance;
}

let initialized = false;

export function initI18n(initialLanguage: SupportedUiLanguage = 'en'): I18nInstance {
  if (!initialized && !i18next.isInitialized) {
    initialized = true;
    void i18next.use(initReactI18next).init({
      lng: initialLanguage,
      fallbackLng: 'en',
      defaultNS: 'common',
      ns: [...I18N_NAMESPACES],
      resources: i18nResources,
      interpolation: {
        escapeValue: false,
      },
      returnNull: false,
    });
  } else if (i18next.language !== initialLanguage) {
    void i18next.changeLanguage(initialLanguage);
  }

  const rtlAdapter = getDefaultRtlSyncAdapter();
  try {
    rtlAdapter.allowRTL(true);
    rtlAdapter.forceRTL(isRtlLanguage(initialLanguage));
  } catch {
    // Non-fatal outside native runtime.
  }

  return i18next;
}

export async function setAppLanguage(
  language: SupportedUiLanguage,
  options?: {
    readonly dispatch?: AppDispatch;
    readonly kvStore?: KvStoreAdapter;
    readonly rtlAdapter?: RtlSyncAdapter;
    readonly instance?: I18nInstance;
  },
): Promise<void> {
  const targetInstance = options?.instance ?? i18next;
  const rtlAdapter = options?.rtlAdapter ?? getDefaultRtlSyncAdapter();

  writeUiLanguage(language, options?.kvStore);
  await targetInstance.changeLanguage(language);
  options?.dispatch?.(setUiLanguage(language));

  try {
    rtlAdapter.allowRTL(true);
    rtlAdapter.forceRTL(isRtlLanguage(language));
  } catch {
    // Non-fatal outside native runtime.
  }
}

export { i18next as i18n };
