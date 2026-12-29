import { describe, expect, it, vi } from 'vitest';
import {
  readUiPreferences,
  UI_PREFERENCE_KEYS,
  writeThemeMode,
  writeUiLanguage,
  type KvStoreAdapter,
  type LocaleAdapter,
} from './preferences-store';

function createMemoryKvStore(initial: Record<string, string> = {}): KvStoreAdapter & {
  data: Map<string, string>;
  setCalls: number;
} {
  const data = new Map(Object.entries(initial));
  const store = {
    data,
    setCalls: 0,
    getItemSync(key: string): string | null {
      return data.get(key) ?? null;
    },
    setItemSync(key: string, value: string): void {
      store.setCalls += 1;
      data.set(key, value);
    },
  };
  return store;
}

describe('preferences-store (AC-2)', () => {
  it('detects Arabic device locale on first launch without writing ui.language', () => {
    const kv = createMemoryKvStore();
    const locale: LocaleAdapter = { getDeviceLanguageCode: () => 'ar' };

    const snapshot = readUiPreferences(kv, locale);

    expect(snapshot).toEqual({
      language: 'ar',
      hasExplicitLanguageChoice: false,
      themeMode: 'system',
    });
    expect(kv.setCalls).toBe(0);
    expect(kv.data.has(UI_PREFERENCE_KEYS.language)).toBe(false);
  });

  it('defaults non-Arabic device locales to English on first launch', () => {
    const kv = createMemoryKvStore();
    const locale: LocaleAdapter = { getDeviceLanguageCode: () => 'fr' };

    const snapshot = readUiPreferences(kv, locale);

    expect(snapshot).toEqual({
      language: 'en',
      hasExplicitLanguageChoice: false,
      themeMode: 'system',
    });
  });

  it('falls back safely without throwing on corrupt or unknown storage values', () => {
    const kv = createMemoryKvStore({
      [UI_PREFERENCE_KEYS.language]: 'klingon',
      [UI_PREFERENCE_KEYS.themeMode]: 'neon-purple',
    });
    const locale: LocaleAdapter = { getDeviceLanguageCode: () => 'en' };

    const snapshot = readUiPreferences(kv, locale);

    expect(snapshot).toEqual({
      language: 'en',
      hasExplicitLanguageChoice: false,
      themeMode: 'system',
    });
  });

  it('falls back safely if the underlying storage adapter throws synchronously', () => {
    const brokenKv: KvStoreAdapter = {
      getItemSync: vi.fn(() => {
        throw new Error('SQLite busy');
      }),
      setItemSync: vi.fn(),
    };
    const locale: LocaleAdapter = { getDeviceLanguageCode: () => 'ar' };

    const snapshot = readUiPreferences(brokenKv, locale);

    expect(snapshot).toEqual({
      language: 'ar',
      hasExplicitLanguageChoice: false,
      themeMode: 'system',
    });
  });

  it('persists explicit language and theme mode and hydrates hasExplicitLanguageChoice true', () => {
    const kv = createMemoryKvStore();
    const locale: LocaleAdapter = { getDeviceLanguageCode: () => 'en' };

    writeUiLanguage('ar', kv);
    writeThemeMode('dark', kv);

    const snapshot = readUiPreferences(kv, locale);

    expect(snapshot).toEqual({
      language: 'ar',
      hasExplicitLanguageChoice: true,
      themeMode: 'dark',
    });
  });
});
