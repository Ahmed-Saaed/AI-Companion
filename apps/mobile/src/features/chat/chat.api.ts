import {
  cancelGenerationResponseSchema,
  conversationListResponseSchema,
  conversationSummaryDtoSchema,
  deleteConversationResponseSchema,
  messageListResponseSchema,
  type CancelGenerationResponse,
  type ConversationListResponse,
  type ConversationSummaryDto,
  type CreateConversationRequest,
  type DeleteConversationResponse,
  type MessageListResponse,
  type UpdateConversationRequest,
} from '@ai-companion/shared';
import { baseApi } from '@/core/api/base-api';

export const chatApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    listConversations: builder.query<
      ConversationListResponse,
      { readonly spaceId: string; readonly limit?: number; readonly cursor?: string }
    >({
      query: ({ spaceId, limit = 20, cursor }) => ({
        url: `/v1/spaces/${spaceId}/conversations`,
        params: cursor ? { limit, cursor } : { limit },
      }),
      transformResponse: (raw: unknown) => conversationListResponseSchema.parse(raw),
      providesTags: (_res, _err, arg) => [{ type: 'Conversation', id: `LIST:${arg.spaceId}` }],
    }),

    createConversation: builder.mutation<
      ConversationSummaryDto,
      { readonly spaceId: string; readonly body?: CreateConversationRequest }
    >({
      query: ({ spaceId, body }) => ({
        url: `/v1/spaces/${spaceId}/conversations`,
        method: 'POST',
        body: body ?? {},
      }),
      transformResponse: (raw: unknown) => conversationSummaryDtoSchema.parse(raw),
      invalidatesTags: (_res, _err, arg) => [{ type: 'Conversation', id: `LIST:${arg.spaceId}` }],
    }),

    updateConversation: builder.mutation<
      ConversationSummaryDto,
      {
        readonly spaceId: string;
        readonly conversationId: string;
        readonly body: UpdateConversationRequest;
      }
    >({
      query: ({ spaceId, conversationId, body }) => ({
        url: `/v1/spaces/${spaceId}/conversations/${conversationId}`,
        method: 'PATCH',
        body,
      }),
      transformResponse: (raw: unknown) => conversationSummaryDtoSchema.parse(raw),
      invalidatesTags: (_res, _err, arg) => [{ type: 'Conversation', id: `LIST:${arg.spaceId}` }],
    }),

    deleteConversation: builder.mutation<
      DeleteConversationResponse,
      { readonly spaceId: string; readonly conversationId: string }
    >({
      query: ({ spaceId, conversationId }) => ({
        url: `/v1/spaces/${spaceId}/conversations/${conversationId}`,
        method: 'DELETE',
      }),
      transformResponse: (raw: unknown) => deleteConversationResponseSchema.parse(raw),
      invalidatesTags: (_res, _err, arg) => [
        { type: 'Conversation', id: `LIST:${arg.spaceId}` },
        { type: 'Conversation', id: `MESSAGES:${arg.conversationId}` },
        { type: 'SavedKnowledge', id: 'LIST' },
      ],
    }),

    listMessages: builder.query<
      MessageListResponse,
      {
        readonly spaceId: string;
        readonly conversationId: string;
        readonly limit?: number;
        readonly beforeCursor?: string;
      }
    >({
      query: ({ spaceId, conversationId, limit = 30, beforeCursor }) => ({
        url: `/v1/spaces/${spaceId}/conversations/${conversationId}/messages`,
        params: beforeCursor ? { limit, beforeCursor } : { limit },
      }),
      transformResponse: (raw: unknown) => messageListResponseSchema.parse(raw),
      providesTags: (_res, _err, arg) => [
        { type: 'Conversation', id: `MESSAGES:${arg.conversationId}` },
      ],
    }),

    cancelGeneration: builder.mutation<CancelGenerationResponse, { readonly generationId: string }>(
      {
        query: ({ generationId }) => ({
          url: `/v1/generations/${generationId}/cancel`,
          method: 'POST',
        }),
        transformResponse: (raw: unknown) => cancelGenerationResponseSchema.parse(raw),
      },
    ),
  }),
  overrideExisting: false,
});

export const {
  useListConversationsQuery,
  useLazyListConversationsQuery,
  useCreateConversationMutation,
  useUpdateConversationMutation,
  useDeleteConversationMutation,
  useListMessagesQuery,
  useLazyListMessagesQuery,
  useCancelGenerationMutation,
} = chatApi;
