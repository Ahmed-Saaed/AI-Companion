/**
 * WHY SAVED BOOKMARKS LIVE ONLY IN RTK QUERY MEMORY (NEVER expo-sqlite):
 * Saved excerpts and personal notes are private user knowledge. Keeping them exclusively
 * in RTK Query memory under the `SavedKnowledge` tag ensures `performLocalSessionWipe()`
 * evicts every cached bookmark immediately on Sign Out, `401`, or `403 ACCOUNT_DELETING`.
 */
import {
  createSavedItemResponseSchema,
  deleteSavedItemResponseSchema,
  listSavedItemsResponseSchema,
  savedItemResponseSchema,
  type CreateSavedItemRequest,
  type CreateSavedItemResponse,
  type DeleteSavedItemResponse,
  type ListSavedItemsResponse,
  type SavedItemResponse,
  type UpdateSavedItemRequest,
} from '@ai-companion/shared';
import { baseApi } from '@/core/api/base-api';

export const savedApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    listSavedItems: builder.query<
      ListSavedItemsResponse,
      { readonly spaceId?: string; readonly limit?: number; readonly cursor?: string }
    >({
      query: ({ spaceId, limit = 20, cursor }) => ({
        url: '/v1/saved-items',
        params: {
          limit,
          ...(spaceId ? { spaceId } : {}),
          ...(cursor ? { cursor } : {}),
        },
      }),
      transformResponse: (raw: unknown) => listSavedItemsResponseSchema.parse(raw),
      providesTags: [{ type: 'SavedKnowledge', id: 'LIST' }],
    }),

    createSavedItem: builder.mutation<CreateSavedItemResponse, CreateSavedItemRequest>({
      query: (body) => ({
        url: '/v1/saved-items',
        method: 'POST',
        body,
      }),
      transformResponse: (raw: unknown) => createSavedItemResponseSchema.parse(raw),
      invalidatesTags: [{ type: 'SavedKnowledge', id: 'LIST' }],
    }),

    updateSavedItem: builder.mutation<
      SavedItemResponse,
      { readonly savedItemId: string; readonly body: UpdateSavedItemRequest }
    >({
      query: ({ savedItemId, body }) => ({
        url: `/v1/saved-items/${savedItemId}`,
        method: 'PATCH',
        body,
      }),
      transformResponse: (raw: unknown) => savedItemResponseSchema.parse(raw),
      invalidatesTags: [{ type: 'SavedKnowledge', id: 'LIST' }],
    }),

    deleteSavedItem: builder.mutation<DeleteSavedItemResponse, string>({
      query: (savedItemId) => ({
        url: `/v1/saved-items/${savedItemId}`,
        method: 'DELETE',
      }),
      transformResponse: (raw: unknown) => deleteSavedItemResponseSchema.parse(raw),
      invalidatesTags: [{ type: 'SavedKnowledge', id: 'LIST' }],
    }),
  }),
  overrideExisting: false,
});

export const {
  useListSavedItemsQuery,
  useLazyListSavedItemsQuery,
  useCreateSavedItemMutation,
  useUpdateSavedItemMutation,
  useDeleteSavedItemMutation,
} = savedApi;
