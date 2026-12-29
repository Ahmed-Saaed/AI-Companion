/**
 * WHY RTK QUERY OWNS SERVER STATE SEPARATELY FROM REDUX CLIENT SLICES:
 * Per AGENTS.md, server-authoritative data (spaces, documents, readiness, conversations,
 * saved bookmarks, and quota meters) flows through RTK Query cache tags and Zod parsing
 * rather than being manually mirrored into hand-written Redux reducers.
 */
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import {
  readinessResponseSchema,
  type ReadinessResponse,
} from '@ai-companion/shared';
import { mobileEnv } from '@/core/config/env';

export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: fetchBaseQuery({
    baseUrl: mobileEnv.apiBaseUrl,
    credentials: 'include',
  }),
  tagTypes: ['Space', 'Document', 'Conversation', 'SavedKnowledge', 'Quota'],
  endpoints: (builder) => ({
    getApiReadiness: builder.query<ReadinessResponse, void>({
      query: () => '/ready',
      transformResponse: (raw: unknown) => readinessResponseSchema.parse(raw),
    }),
  }),
});

export const { useGetApiReadinessQuery } = baseApi;
