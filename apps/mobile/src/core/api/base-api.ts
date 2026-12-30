/**
 * WHY RTK QUERY USES credentials: 'omit' WITH EXPLICIT Cookie HEADER AND 401/403 WIPE:
 * 1. On React Native, @better-auth/expo stores the compact opaque session cookie in
 *    hardware-backed expo-secure-store. Attaching it explicitly via prepareHeaders with
 *    credentials: 'omit' avoids native cookie-jar drift between iOS and Android.
 * 2. Keeping RTK Query strictly in memory (never persisted to SQLite) and invoking
 *    performLocalSessionWipe() on unexpected 401 UNAUTHORIZED or 403 ACCOUNT_DELETING
 *    guarantees private space titles vanish immediately when a session is revoked.
 */
import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import { readinessResponseSchema, type ReadinessResponse } from '@ai-companion/shared';
import { getAuthSessionCookie } from '@/core/auth/auth-client';
import { performLocalSessionWipe } from '@/core/auth/session-wipe';
import { mobileEnv } from '@/core/config/env';
import { setOfflineState } from '@/core/store/auth.slice';

interface MinimalStateForHeaders {
  uiPreferences?: {
    language?: 'en' | 'ar';
  };
}

const rawBaseQuery = fetchBaseQuery({
  baseUrl: mobileEnv.apiBaseUrl,
  credentials: 'omit',
  prepareHeaders: (headers, { getState }) => {
    const cookie = getAuthSessionCookie();
    if (cookie.length > 0) {
      headers.set('Cookie', cookie);
    }

    const state = getState() as MinimalStateForHeaders;
    const language = state.uiPreferences?.language ?? 'en';
    headers.set('X-App-Language', language);
    return headers;
  },
});

const baseQueryWithAuthWipe: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (
  args,
  api,
  extraOptions,
) => {
  const result = await rawBaseQuery(args, api, extraOptions);

  if (result.error) {
    if (result.error.status === 'FETCH_ERROR') {
      api.dispatch(setOfflineState(true));
      return result;
    }

    api.dispatch(setOfflineState(false));

    const status = result.error.status;
    const errorData = result.error.data as { code?: string } | undefined;
    const isAccountDeleting = status === 403 && errorData?.code === 'ACCOUNT_DELETING';

    if (status === 401 || isAccountDeleting) {
      await performLocalSessionWipe({
        dispatch: api.dispatch,
        resetApiStateAction: () => baseApi.util.resetApiState(),
        noticeKey: isAccountDeleting ? 'accountDeleting' : 'sessionExpired',
      });
    }

    return result;
  }

  api.dispatch(setOfflineState(false));
  return result;
};

export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithAuthWipe,
  tagTypes: ['Me', 'Space', 'Document', 'Conversation', 'SavedKnowledge', 'Quota'],
  endpoints: (builder) => ({
    getApiReadiness: builder.query<ReadinessResponse, void>({
      query: () => '/ready',
      transformResponse: (raw: unknown) => readinessResponseSchema.parse(raw),
    }),
  }),
});

export const { useGetApiReadinessQuery } = baseApi;
