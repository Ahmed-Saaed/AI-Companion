/**
 * WHY authSlice TRACKS pendingUnauthenticatedLanguageSync AS A TRANSIENT FLAG:
 * On a shared phone, User A may leave the phone in Arabic and sign out. If User B signs
 * in without touching the language toggle on (auth), the app must adopt User B's server
 * preferredLanguage instead of overwriting it. Only an explicit language toggle performed
 * on (auth) sets pendingUnauthenticatedLanguageSync = true so the next sign-in pushes
 * that preference via PATCH /v1/me and clears the flag.
 */
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type AuthSessionStatus = 'bootstrapping' | 'authenticated' | 'unauthenticated';
export type AuthNoticeKey = 'sessionExpired' | 'accountDeleting' | 'passwordResetSuccess' | null;

export interface AuthClientState {
  status: AuthSessionStatus;
  noticeKey: AuthNoticeKey;
  pendingUnauthenticatedLanguageSync: boolean;
  isOffline: boolean;
}

const initialState: AuthClientState = {
  status: 'bootstrapping',
  noticeKey: null,
  pendingUnauthenticatedLanguageSync: false,
  isOffline: false,
};

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setAuthStatus(state, action: PayloadAction<AuthSessionStatus>) {
      state.status = action.payload;
    },
    setAuthNotice(state, action: PayloadAction<AuthNoticeKey>) {
      state.noticeKey = action.payload;
    },
    clearAuthNotice(state) {
      state.noticeKey = null;
    },
    markPendingUnauthenticatedLanguageSync(state) {
      state.pendingUnauthenticatedLanguageSync = true;
    },
    clearPendingUnauthenticatedLanguageSync(state) {
      state.pendingUnauthenticatedLanguageSync = false;
    },
    setOfflineState(state, action: PayloadAction<boolean>) {
      state.isOffline = action.payload;
    },
    resetAuthClientState(state, action: PayloadAction<{ noticeKey?: AuthNoticeKey } | undefined>) {
      state.status = 'unauthenticated';
      state.noticeKey = action.payload?.noticeKey ?? null;
      state.pendingUnauthenticatedLanguageSync = false;
    },
  },
});

export const {
  setAuthStatus,
  setAuthNotice,
  clearAuthNotice,
  markPendingUnauthenticatedLanguageSync,
  clearPendingUnauthenticatedLanguageSync,
  setOfflineState,
  resetAuthClientState,
} = authSlice.actions;
