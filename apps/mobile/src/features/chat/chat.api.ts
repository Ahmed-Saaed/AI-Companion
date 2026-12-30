import {
  cancelGenerationResponseSchema,
  conversationListResponseSchema,
  conversationSummaryDtoSchema,
  messageListResponseSchema,
  type CancelGenerationResponse,
  type ConversationListResponse,
  type ConversationSummaryDto,
  type CreateConversationRequest,
  type MessageListResponse,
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

    listMessages: builder.query<
      MessageListResponse,
      {
        readonly spaceId: string;
        readonly conversationId: string;
        readonly limit?: number;
        readonly beforeCursor?: string;
      }
    >({
      query: ({ spaceId, conversationId, limit = 50, beforeCursor }) => ({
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
  useCreateConversationMutation,
  useListMessagesQuery,
  useLazyListMessagesQuery,
  useCancelGenerationMutation,
} = chatApi;
