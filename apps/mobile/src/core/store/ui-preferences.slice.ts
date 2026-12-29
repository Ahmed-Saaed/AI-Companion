/**
 * WHY REDUX TOOLKIT SLICES HOLD CLIENT-OWNED UI PREFERENCES ONLY:
 * Ephemeral UI concerns (active display language preview, selected space filter,
 * citation sheet open state) live in focused Redux slices, while unsent chat drafts
 * persist in expo-sqlite (Slice 3) and remote entities stay in RTK Query.
 */
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { AccountQuotaMode, SupportedUiLanguage } from '@ai-companion/shared';

export interface UiPreferencesState {
  readonly language: SupportedUiLanguage;
  readonly quotaModePreview: AccountQuotaMode;
}

const initialState: UiPreferencesState = {
  language: 'en',
  quotaModePreview: 'byok',
};

export const uiPreferencesSlice = createSlice({
  name: 'uiPreferences',
  initialState,
  reducers: {
    setUiLanguage(state, action: PayloadAction<SupportedUiLanguage>) {
      state.language = action.payload;
    },
    setQuotaModePreview(state, action: PayloadAction<AccountQuotaMode>) {
      state.quotaModePreview = action.payload;
    },
  },
});

export const { setUiLanguage, setQuotaModePreview } = uiPreferencesSlice.actions;
