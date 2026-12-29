import { describe, expect, it } from 'vitest';
import {
  hydrateUiPreferences,
  setQuotaModePreview,
  setThemeMode,
  setUiLanguage,
  uiPreferencesSlice,
} from './ui-preferences.slice';
import { isRtlLanguage } from '@/shared/utils/direction';

describe('mobile uiPreferencesSlice and bilingual RTL direction helpers', () => {
  it('starts in English LTR, system theme, implicit language, and free BYOK preview by default', () => {
    const initial = uiPreferencesSlice.getInitialState();
    expect(initial.language).toBe('en');
    expect(initial.hasExplicitLanguageChoice).toBe(false);
    expect(initial.themeMode).toBe('system');
    expect(initial.quotaModePreview).toBe('byok');
    expect(isRtlLanguage(initial.language)).toBe(false);
  });

  it('hydrates preferences synchronously from storage snapshot without losing explicit choice flag', () => {
    const initial = uiPreferencesSlice.getInitialState();
    const hydrated = uiPreferencesSlice.reducer(
      initial,
      hydrateUiPreferences({
        language: 'ar',
        hasExplicitLanguageChoice: false,
        themeMode: 'dark',
      }),
    );

    expect(hydrated.language).toBe('ar');
    expect(hydrated.hasExplicitLanguageChoice).toBe(false);
    expect(hydrated.themeMode).toBe('dark');
    expect(isRtlLanguage(hydrated.language)).toBe(true);
  });

  it('marks hasExplicitLanguageChoice true when the user switches language', () => {
    const initial = uiPreferencesSlice.getInitialState();
    const arabicState = uiPreferencesSlice.reducer(initial, setUiLanguage('ar'));
    expect(arabicState.language).toBe('ar');
    expect(arabicState.hasExplicitLanguageChoice).toBe(true);
    expect(isRtlLanguage(arabicState.language)).toBe(true);

    const englishState = uiPreferencesSlice.reducer(arabicState, setUiLanguage('en'));
    expect(englishState.language).toBe('en');
    expect(englishState.hasExplicitLanguageChoice).toBe(true);
    expect(isRtlLanguage(englishState.language)).toBe(false);
  });

  it('switches themeMode cleanly between system, light, and dark', () => {
    const initial = uiPreferencesSlice.getInitialState();
    const dark = uiPreferencesSlice.reducer(initial, setThemeMode('dark'));
    expect(dark.themeMode).toBe('dark');

    const light = uiPreferencesSlice.reducer(dark, setThemeMode('light'));
    expect(light.themeMode).toBe('light');

    const system = uiPreferencesSlice.reducer(light, setThemeMode('system'));
    expect(system.themeMode).toBe('system');
  });

  it('toggles quota mode preview between free BYOK and managed paid allowance', () => {
    const initial = uiPreferencesSlice.getInitialState();
    const managed = uiPreferencesSlice.reducer(initial, setQuotaModePreview('managed'));
    expect(managed.quotaModePreview).toBe('managed');

    const byok = uiPreferencesSlice.reducer(managed, setQuotaModePreview('byok'));
    expect(byok.quotaModePreview).toBe('byok');
  });
});
