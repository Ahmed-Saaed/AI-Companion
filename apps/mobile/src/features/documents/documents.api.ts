import {
  createQuickNoteResponseSchema,
  createUploadUrlResponseSchema,
  deleteDocumentResponseSchema,
  documentDetailResponseSchema,
  finalizeUploadResponseSchema,
  listDocumentChunksResponseSchema,
  listDocumentsResponseSchema,
  retryDocumentResponseSchema,
  type CreateQuickNoteRequest,
  type CreateQuickNoteResponse,
  type CreateUploadUrlRequest,
  type CreateUploadUrlResponse,
  type DeleteDocumentResponse,
  type DocumentDetailResponse,
  type DocumentIngestionState,
  type FinalizeUploadRequest,
  type FinalizeUploadResponse,
  type ListDocumentChunksResponse,
  type ListDocumentsResponse,
  type RetryDocumentResponse,
} from '@ai-companion/shared';
import { baseApi } from '@/core/api/base-api';

export interface ListDocumentsArgs {
  readonly spaceId: string;
  readonly limit?: number;
  readonly cursor?: string;
  readonly status?: DocumentIngestionState;
}

export interface DocumentRefArgs {
  readonly spaceId: string;
  readonly documentId: string;
}

export interface ListChunksArgs extends DocumentRefArgs {
  readonly afterOrdinal?: number;
  readonly beforeOrdinal?: number;
  readonly aroundOrdinal?: number;
  readonly limit?: number;
}

/**
 * WHY TAGS ARE PER SPACE AND PER DOCUMENT:
 * Upload, finalize, retry, and delete all change what the Space Library and Note Detail show.
 * Invalidating `Document:LIST:<spaceId>` refreshes only the affected space, while
 * `Document:<id>:chunks` lets Note Detail refetch chunk previews exactly when a note becomes
 * indexed without refetching unrelated notes.
 */
export const documentListTag = (spaceId: string) => ({
  type: 'Document' as const,
  id: `LIST:${spaceId}`,
});
export const documentChunksTag = (documentId: string) => ({
  type: 'Document' as const,
  id: `${documentId}:chunks`,
});

export const documentsApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    listDocuments: builder.query<ListDocumentsResponse, ListDocumentsArgs>({
      query: ({ spaceId, limit, cursor, status }) => {
        const params = new URLSearchParams();
        params.set('limit', String(limit ?? 20));
        if (cursor) {
          params.set('cursor', cursor);
        }
        if (status) {
          params.set('status', status);
        }
        return `/v1/spaces/${spaceId}/documents?${params.toString()}`;
      },
      transformResponse: (raw: unknown) => listDocumentsResponseSchema.parse(raw),
      providesTags: (_result, _error, arg) => [documentListTag(arg.spaceId)],
    }),
    getDocument: builder.query<DocumentDetailResponse, DocumentRefArgs>({
      query: ({ spaceId, documentId }) => `/v1/spaces/${spaceId}/documents/${documentId}`,
      transformResponse: (raw: unknown) => documentDetailResponseSchema.parse(raw),
      providesTags: (_result, _error, arg) => [{ type: 'Document', id: arg.documentId }],
    }),
    listDocumentChunks: builder.query<ListDocumentChunksResponse, ListChunksArgs>({
      query: ({ spaceId, documentId, afterOrdinal, beforeOrdinal, aroundOrdinal, limit }) => {
        const params = new URLSearchParams();
        params.set('limit', String(limit ?? 20));
        if (aroundOrdinal !== undefined) {
          params.set('aroundOrdinal', String(aroundOrdinal));
        } else if (beforeOrdinal !== undefined) {
          params.set('beforeOrdinal', String(beforeOrdinal));
        } else if (afterOrdinal !== undefined) {
          params.set('afterOrdinal', String(afterOrdinal));
        }
        return `/v1/spaces/${spaceId}/documents/${documentId}/chunks?${params.toString()}`;
      },
      transformResponse: (raw: unknown) => listDocumentChunksResponseSchema.parse(raw),
      providesTags: (_result, _error, arg) => [documentChunksTag(arg.documentId)],
    }),
    createUploadUrl: builder.mutation<
      CreateUploadUrlResponse,
      { spaceId: string; body: CreateUploadUrlRequest }
    >({
      query: ({ spaceId, body }) => ({
        url: `/v1/spaces/${spaceId}/documents/upload-url`,
        method: 'POST',
        body,
      }),
      transformResponse: (raw: unknown) => createUploadUrlResponseSchema.parse(raw),
      invalidatesTags: (_result, _error, arg) => [documentListTag(arg.spaceId)],
    }),
    finalizeUpload: builder.mutation<
      FinalizeUploadResponse,
      { spaceId: string; documentId: string; body?: FinalizeUploadRequest }
    >({
      query: ({ spaceId, documentId, body }) => ({
        url: `/v1/spaces/${spaceId}/documents/${documentId}/finalize`,
        method: 'POST',
        body: body ?? {},
      }),
      transformResponse: (raw: unknown) => finalizeUploadResponseSchema.parse(raw),
      invalidatesTags: (_result, _error, arg) => [
        documentListTag(arg.spaceId),
        { type: 'Document', id: arg.documentId },
        'Me',
      ],
    }),
    createQuickNote: builder.mutation<
      CreateQuickNoteResponse,
      { spaceId: string; body: CreateQuickNoteRequest }
    >({
      query: ({ spaceId, body }) => ({
        url: `/v1/spaces/${spaceId}/notes`,
        method: 'POST',
        body,
      }),
      transformResponse: (raw: unknown) => createQuickNoteResponseSchema.parse(raw),
      invalidatesTags: (_result, _error, arg) => [documentListTag(arg.spaceId), 'Me'],
    }),
    retryDocument: builder.mutation<RetryDocumentResponse, DocumentRefArgs>({
      query: ({ spaceId, documentId }) => ({
        url: `/v1/spaces/${spaceId}/documents/${documentId}/retry`,
        method: 'POST',
      }),
      transformResponse: (raw: unknown) => retryDocumentResponseSchema.parse(raw),
      invalidatesTags: (_result, _error, arg) => [
        documentListTag(arg.spaceId),
        { type: 'Document', id: arg.documentId },
      ],
    }),
    deleteDocument: builder.mutation<DeleteDocumentResponse, DocumentRefArgs>({
      query: ({ spaceId, documentId }) => ({
        url: `/v1/spaces/${spaceId}/documents/${documentId}`,
        method: 'DELETE',
      }),
      transformResponse: (raw: unknown) => deleteDocumentResponseSchema.parse(raw),
      invalidatesTags: (_result, _error, arg) => [
        documentListTag(arg.spaceId),
        { type: 'Document', id: arg.documentId },
        'Me',
      ],
    }),
  }),
});

export const {
  useListDocumentsQuery,
  useLazyListDocumentsQuery,
  useGetDocumentQuery,
  useListDocumentChunksQuery,
  useLazyListDocumentChunksQuery,
  useCreateUploadUrlMutation,
  useFinalizeUploadMutation,
  useCreateQuickNoteMutation,
  useRetryDocumentMutation,
  useDeleteDocumentMutation,
} = documentsApi;

export interface ApiErrorInfo {
  readonly status: number | string | undefined;
  readonly code: string | undefined;
  readonly details: Record<string, unknown> | undefined;
}

/** Extracts the typed ApiErrorEnvelope fields from an RTK Query error without trusting its shape. */
export function readApiError(error: unknown): ApiErrorInfo {
  const record = (typeof error === 'object' && error !== null ? error : {}) as {
    status?: number | string;
    data?: { code?: unknown; details?: unknown };
  };
  const code = typeof record.data?.code === 'string' ? record.data.code : undefined;
  const rawDetails = record.data?.details;
  const details =
    typeof rawDetails === 'object' && rawDetails !== null && !Array.isArray(rawDetails)
      ? (rawDetails as Record<string, unknown>)
      : undefined;
  return { status: record.status, code, details };
}
