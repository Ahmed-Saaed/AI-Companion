/**
 * WHY SESSION WIPE AND LANGUAGE SYNC LIVE IN PURE TESTABLE HELPERS:
 * 1. Sign Out, Sign Out All Devices, unexpected HTTP 401, and HTTP 403 ACCOUNT_DELETING
 *    must all perform the exact same wipe: clear expo-secure-store, reset RTK Query cache,
 *    clear activeSpaceId, and clear pendingUnauthenticatedLanguageSync while keeping device
 *    theme and language intact.
 * 2. Shared-phone language sync pushes the local language to PATCH /v1/me ONLY when the
 *    user explicitly toggled language on (auth) before signing in; otherwise it adopts the
 *    signed-in user's server preference.
 */
import type { SupportedUiLanguage } from '@ai-companion/shared';
import type { UnknownAction } from '@reduxjs/toolkit';
import {
  clearPendingUnauthenticatedLanguageSync,
  resetAuthClientState,
  type AuthNoticeKey,
} from '@/core/store/auth.slice';
import { resetChatStreamState } from '@/core/store/chat-stream.slice';
import { resetSpacesUiState } from '@/core/store/spaces-ui.slice';
import { clearAllChatDrafts } from '@/features/chat/chat-draft';
import { clearAllQuickNoteDrafts } from '@/features/documents/quick-note-draft';
import { clearAllRecentSearches } from '@/features/search/recent-searches.store';
import { clearBetterAuthSecureStore, type SecureStoreAdapter } from './secure-store-adapter';

export interface SessionWipeDeps {
  readonly dispatch: (action: UnknownAction) => unknown;
  readonly resetApiStateAction: () => UnknownAction;
  readonly storage?: SecureStoreAdapter;
  readonly noticeKey?: AuthNoticeKey;
}

export async function performLocalSessionWipe(deps: SessionWipeDeps): Promise<void> {
  try {
    await clearBetterAuthSecureStore(deps.storage);
  } finally {
    // Unsent quick notes, chat drafts, and recent searches are private text: they must not outlive the session.
    clearAllQuickNoteDrafts();
    clearAllChatDrafts();
    clearAllRecentSearches();
    deps.dispatch(deps.resetApiStateAction());
    deps.dispatch(resetChatStreamState());
    deps.dispatch(resetSpacesUiState());
    deps.dispatch(resetAuthClientState({ noticeKey: deps.noticeKey ?? null }));
  }
}

export interface SyncLanguageAfterAuthParams {
  readonly dispatch: (action: UnknownAction) => unknown;
  readonly localLanguage: SupportedUiLanguage;
  readonly serverLanguage: SupportedUiLanguage;
  readonly pendingUnauthenticatedLanguageSync: boolean;
  readonly pushServerLanguage: (language: SupportedUiLanguage) => Promise<void>;
  readonly applyLocalLanguage: (language: SupportedUiLanguage) => Promise<void>;
}

export async function syncLanguageAfterAuth(
  params: SyncLanguageAfterAuthParams,
): Promise<'pushed' | 'adopted' | 'noop'> {
  if (params.pendingUnauthenticatedLanguageSync) {
    try {
      if (params.localLanguage !== params.serverLanguage) {
        await params.pushServerLanguage(params.localLanguage);
        return 'pushed';
      }
      return 'noop';
    } finally {
      params.dispatch(clearPendingUnauthenticatedLanguageSync());
    }
  }

  if (params.serverLanguage !== params.localLanguage) {
    await params.applyLocalLanguage(params.serverLanguage);
    return 'adopted';
  }

  return 'noop';
}
