/**
 * WHY REDUX TOOLKIT SLICES HOLD CLIENT-OWNED UI PREFERENCES ONLY:
 * Ephemeral and local UI concerns (active display language, theme mode, whether the user
 * explicitly chose a language on device, and quota mode preview) live in this focused
 * slice, hydrated synchronously from expo-sqlite/kv-store before the splash screen hides.
 * Remote entities stay in RTK Query and secrets stay in expo-secure-store.
 */
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { AccountQuotaMode, SupportedUiLanguage } from '@ai-companion/shared';
import type { ThemeMode, UiPreferencesSnapshot } from '@/core/storage/preferences-store';

export interface UiPreferencesState {
  readonly language: SupportedUiLanguage;
  readonly hasExplicitLanguageChoice: boolean;
  readonly themeMode: ThemeMode;
  readonly quotaModePreview: AccountQuotaMode;
}

const initialState: UiPreferencesState = {
  language: 'en',
  hasExplicitLanguageChoice: false,
  themeMode: 'system',
  quotaModePreview: 'byok',
};

export const uiPreferencesSlice = createSlice({
  name: 'uiPreferences',
  initialState,
  reducers: {
    hydrateUiPreferences(state, action: PayloadAction<UiPreferencesSnapshot>) {
      state.language = action.payload.language;
      state.hasExplicitLanguageChoice = action.payload.hasExplicitLanguageChoice;
      state.themeMode = action.payload.themeMode;
    },
    setUiLanguage(state, action: PayloadAction<SupportedUiLanguage>) {
      state.language = action.payload;
      state.hasExplicitLanguageChoice = true;
    },
    setThemeMode(state, action: PayloadAction<ThemeMode>) {
      state.themeMode = action.payload;
    },
    setQuotaModePreview(state, action: PayloadAction<AccountQuotaMode>) {
      state.quotaModePreview = action.payload;
    },
  },
});

export const { hydrateUiPreferences, setUiLanguage, setThemeMode, setQuotaModePreview } =
  uiPreferencesSlice.actions;
