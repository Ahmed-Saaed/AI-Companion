import { describe, expect, it } from 'vitest';
import {
  setQuotaModePreview,
  setUiLanguage,
  uiPreferencesSlice,
} from './ui-preferences.slice';
import { isRtlLanguage } from '@/shared/utils/direction';

describe('mobile uiPreferencesSlice and bilingual RTL direction helpers', () => {
  it('starts in English LTR and free BYOK quota preview mode by default', () => {
    // covers: Spec 0001 Redux Toolkit client state and zero-cost BYOK default preview
    const initial = uiPreferencesSlice.getInitialState();
    expect(initial.language).toBe('en');
    expect(initial.quotaModePreview).toBe('byok');
    expect(isRtlLanguage(initial.language)).toBe(false);
  });

  it('switches language cleanly between English LTR and Arabic RTL', () => {
    const initial = uiPreferencesSlice.getInitialState();
    const arabicState = uiPreferencesSlice.reducer(initial, setUiLanguage('ar'));
    expect(arabicState.language).toBe('ar');
    expect(isRtlLanguage(arabicState.language)).toBe(true);

    const englishState = uiPreferencesSlice.reducer(arabicState, setUiLanguage('en'));
    expect(englishState.language).toBe('en');
    expect(isRtlLanguage(englishState.language)).toBe(false);
  });

  it('toggles quota mode preview between free BYOK and managed paid allowance', () => {
    const initial = uiPreferencesSlice.getInitialState();
    const managed = uiPreferencesSlice.reducer(
      initial,
      setQuotaModePreview('managed'),
    );
    expect(managed.quotaModePreview).toBe('managed');

    const byok = uiPreferencesSlice.reducer(managed, setQuotaModePreview('byok'));
    expect(byok.quotaModePreview).toBe('byok');
  });
});
