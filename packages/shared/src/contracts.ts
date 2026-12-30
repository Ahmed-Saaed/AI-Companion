/**
 * WHY ZOD 4.2+ SCHEMAS LIVE HERE:
 * NestJS 12 StandardSchemaValidationPipe validates incoming HTTP bodies/params directly
 * against Zod 4.2+ Standard Schema objects and exposes them to OpenAPI, while apps/mobile
 * uses the exact same schemas to parse RTK Query responses, SSE token envelopes, and forms.
 * Provider SDK exceptions never cross this boundary; they normalize into ProviderErrorCode.
 */
import { z } from 'zod';
import {
  ACCOUNT_QUOTA_MODES,
  AI_PROVIDERS,
  CHAT_FAILURE_CODES,
  DOCUMENT_INGESTION_STATES,
  DOCUMENT_LANGUAGES,
  EMBEDDING_MODELS,
  GROUNDING_STATUSES,
  INGESTION_FAILURE_CODES,
  INGESTION_JOB_STATUSES,
  isValidEmbeddingModelPair,
  MESSAGE_ROLES,
  MESSAGE_STATUSES,
  PUSH_PLATFORMS,
  RAG_CONFIG,
  SEARCH_CONFIG,
  SEARCH_FORMAT_FILTERS,
  SEARCH_MATCH_TYPES,
  SEARCH_MODES,
  SPACE_REINDEX_STATUSES,
  SUPPORTED_SOURCE_FORMATS,
  SUPPORTED_UI_LANGUAGES,
  SYSTEM_LIMITS,
} from './domain.js';

export const API_ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'ACCOUNT_DELETING',
  'CONFLICT',
  'SPACE_NOT_FOUND',
  'SPACE_ARCHIVED',
  'SPACE_LIMIT_REACHED',
  'DOCUMENT_NOT_FOUND',
  'DOCUMENT_NOT_READY',
  'DUPLICATE_DOCUMENT',
  'CONVERSATION_NOT_FOUND',
  'MESSAGE_NOT_FOUND',
  'CHUNK_NOT_FOUND',
  'SAVED_ITEM_NOT_FOUND',
  'GENERATION_NOT_FOUND',
  'CONCURRENCY_LIMIT_REACHED',
  'INVALID_STATE_TRANSITION',
  'UPLOAD_NOT_FOUND',
  'QUOTA_EXCEEDED',
  'QUOTA_EXHAUSTED',
  'BYOK_KEY_REQUIRED',
  'INVALID_API_KEY',
  'CONTENT_FILTERED',
  'EMBEDDING_MODEL_MISMATCH',
  'UPLOAD_INVALID',
  'INGESTION_FAILED',
  'GENERATION_TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'DATABASE_UNAVAILABLE',
  'SERVICE_UNAVAILABLE',
  'STREAM_EXPIRED',
  'INSUFFICIENT_EVIDENCE',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const PROVIDER_ERROR_CODES = [
  'INVALID_API_KEY',
  'RATE_LIMITED',
  'QUOTA_EXHAUSTED',
  'PROVIDER_TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'CONTENT_FILTERED',
] as const;

export type ProviderErrorCode = (typeof PROVIDER_ERROR_CODES)[number];

export const apiErrorEnvelopeSchema = z.object({
  code: z.enum(API_ERROR_CODES),
  message: z.string().min(1),
  requestId: z.string().min(1),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('ai-companion-api'),
  timestamp: z.string(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const dependencyCheckStatusSchema = z.enum(['up', 'down', 'stub']);

export const readinessResponseSchema = z.object({
  status: z.enum(['ok', 'degraded', 'error']),
  adapterMode: z.enum(['stub', 'live']),
  checks: z.record(z.string(), dependencyCheckStatusSchema),
  timestamp: z.string(),
});

export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;

/**
 * WHY 1-BASED MONOTONIC SEQUENCE NUMBERS ON EVERY SSE EVENT:
 * Mobile connections drop across cell handoffs and app backgrounding. Each generation
 * event carries a 1-based monotonic sequence integer (accepted = 1) so default
 * GET /v1/generations/:id/events?afterSequence=0 always replays from accepted onward
 * without off-by-one skips and clients deduplicate cleanly.
 */
const streamEventBaseSchema = z.object({
  eventId: z.string().min(1),
  generationId: z.string().min(1),
  sequence: z.number().int().min(1),
});

export const generationStreamEventSchema = z.discriminatedUnion('type', [
  streamEventBaseSchema.extend({
    type: z.literal('accepted'),
    data: z.object({
      conversationId: z.string().min(1),
      userMessageId: z.string().min(1),
      assistantMessageId: z.string().min(1),
      conversationTitle: z.string().min(1),
      quotaMode: z.enum(ACCOUNT_QUOTA_MODES),
      provider: z.enum(AI_PROVIDERS),
    }),
  }),
  streamEventBaseSchema.extend({
    type: z.literal('token'),
    data: z.object({
      delta: z.string(),
    }),
  }),
  streamEventBaseSchema.extend({
    type: z.literal('citation'),
    data: z.object({
      citationId: z.string().min(1),
      rank: z.number().int().min(1),
      documentId: z.string().min(1),
      chunkId: z.string().min(1),
      documentTitle: z.string().min(1),
      pageNumber: z.number().int().positive().nullable(),
      pageEnd: z.number().int().positive().nullable(),
      sectionPath: z.string().nullable(),
      excerpt: z.string().min(1),
      relevanceScore: z.number().nullable(),
    }),
  }),
  streamEventBaseSchema.extend({
    type: z.literal('usage'),
    data: z.object({
      inputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
    }),
  }),
  streamEventBaseSchema.extend({
    type: z.literal('completed'),
    data: z.object({
      assistantMessageId: z.string().min(1),
      groundingStatus: z.enum(GROUNDING_STATUSES),
    }),
  }),
  streamEventBaseSchema.extend({
    type: z.literal('failed'),
    data: z.object({
      assistantMessageId: z.string().min(1),
      errorCode: z.enum(CHAT_FAILURE_CODES),
      retryable: z.boolean(),
      message: z.string().min(1),
    }),
  }),
  streamEventBaseSchema.extend({
    type: z.literal('cancelled'),
    data: z.object({
      assistantMessageId: z.string().min(1),
      reason: z.enum(['user_requested', 'session_revoked', 'account_deleting']),
    }),
  }),
]);

export type GenerationStreamEvent = z.infer<typeof generationStreamEventSchema>;

export const spaceSummaryContractSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(SYSTEM_LIMITS.maxSpaceNameLength),
  embeddingProvider: z.enum(AI_PROVIDERS),
  embeddingModel: z.enum(EMBEDDING_MODELS),
  documentCount: z.number().int().nonnegative(),
});

export const documentStatusBadgeSchema = z.enum(DOCUMENT_INGESTION_STATES);

/**
 * WHY NORMALIZED OPTIONAL DESCRIPTION:
 * Mobile forms submit empty strings when a user clears an optional description field.
 * Normalizing whitespace-only strings to null at the contract boundary keeps database
 * rows canonical and avoids distinguishing "" from NULL in UI state checks.
 */
const normalizedSpaceDescriptionSchema = z
  .union([z.string(), z.null()])
  .transform((value) => {
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  .refine((value) => value === null || value.length <= SYSTEM_LIMITS.maxSpaceDescriptionLength, {
    message: `Space description must be at most ${SYSTEM_LIMITS.maxSpaceDescriptionLength} characters`,
  });

export const meResponseSchema = z.object({
  user: z.object({
    id: z.string().min(1),
    name: z.string().min(1).max(SYSTEM_LIMITS.maxUserNameLength),
    email: z.string().email(),
    emailVerified: z.boolean(),
  }),
  profile: z.object({
    preferredLanguage: z.enum(SUPPORTED_UI_LANGUAGES),
    activeQuotaMode: z.enum(ACCOUNT_QUOTA_MODES),
  }),
  quota: z.object({
    storageBytesUsed: z.number().int().nonnegative(),
    storageBytesLimit: z.number().int().nonnegative(),
    managedMicroUsdRemaining: z.number().int().nonnegative(),
  }),
  bookNotificationsEnabled: z.boolean(),
});

export type MeResponse = z.infer<typeof meResponseSchema>;

export const updateMeRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(SYSTEM_LIMITS.maxUserNameLength).optional(),
    preferredLanguage: z.enum(SUPPORTED_UI_LANGUAGES).optional(),
  })
  .strict()
  .refine((data) => data.name !== undefined || data.preferredLanguage !== undefined, {
    message: 'At least one field (name or preferredLanguage) must be provided',
  });

export type UpdateMeRequest = z.infer<typeof updateMeRequestSchema>;

/**
 * WHY SpaceDto OMITS ownerUserId AND deletingAt:
 * Spaces are strictly single-tenant per authenticated user and deleting spaces are
 * hidden behind 404 SPACE_NOT_FOUND. Excluding internal ownership and purge columns
 * from the public DTO prevents accidental leakage across API responses and logs.
 */
export const spaceDtoSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(SYSTEM_LIMITS.maxSpaceNameLength),
  description: z.string().max(SYSTEM_LIMITS.maxSpaceDescriptionLength).nullable(),
  embeddingProvider: z.enum(AI_PROVIDERS),
  embeddingModel: z.enum(EMBEDDING_MODELS),
  reindexStatus: z.enum(SPACE_REINDEX_STATUSES),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type SpaceDto = z.infer<typeof spaceDtoSchema>;

export const spaceResponseSchema = z.object({
  space: spaceDtoSchema,
});

export type SpaceResponse = z.infer<typeof spaceResponseSchema>;

export const spaceIdParamSchema = z.object({
  spaceId: z.string().uuid(),
});

export type SpaceIdParam = z.infer<typeof spaceIdParamSchema>;

export const SPACE_STATUS_FILTERS = ['active', 'archived'] as const;
export type SpaceStatusFilter = (typeof SPACE_STATUS_FILTERS)[number];

export const listSpacesQuerySchema = z.object({
  status: z.enum(SPACE_STATUS_FILTERS).default('active'),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(512).optional(),
});

export type ListSpacesQuery = z.infer<typeof listSpacesQuerySchema>;

export const listSpacesResponseSchema = z.object({
  items: z.array(spaceDtoSchema),
  nextCursor: z.string().nullable(),
  activeCount: z.number().int().nonnegative(),
  maxActiveSpaces: z.number().int().positive(),
});

export type ListSpacesResponse = z.infer<typeof listSpacesResponseSchema>;

export const createSpaceRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(SYSTEM_LIMITS.maxSpaceNameLength),
    description: normalizedSpaceDescriptionSchema.optional(),
    embeddingProvider: z.enum(AI_PROVIDERS).optional(),
    embeddingModel: z.enum(EMBEDDING_MODELS).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasProvider = data.embeddingProvider !== undefined;
    const hasModel = data.embeddingModel !== undefined;

    if (hasProvider !== hasModel) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'embeddingProvider and embeddingModel must either both be provided or both be omitted',
        path: hasProvider ? ['embeddingModel'] : ['embeddingProvider'],
      });
      return;
    }

    if (
      data.embeddingProvider !== undefined &&
      data.embeddingModel !== undefined &&
      !isValidEmbeddingModelPair(data.embeddingProvider, data.embeddingModel)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Embedding model ${data.embeddingModel} is not valid for provider ${data.embeddingProvider}`,
        path: ['embeddingModel'],
      });
    }
  });

export type CreateSpaceRequest = z.infer<typeof createSpaceRequestSchema>;

export const updateSpaceRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(SYSTEM_LIMITS.maxSpaceNameLength).optional(),
    description: normalizedSpaceDescriptionSchema.optional(),
  })
  .strict()
  .refine((data) => data.name !== undefined || data.description !== undefined, {
    message: 'At least one field (name or description) must be provided',
  });

export type UpdateSpaceRequest = z.infer<typeof updateSpaceRequestSchema>;

const SHA256_LOWERCASE_HEX_REGEX = /^[0-9a-f]{64}$/;

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/**
 * WHY DocumentDto OMITS ownerUserId AND objectStorageKey:
 * Documents are strictly scoped to the authenticated owner and private R2 storage keys
 * are internal infrastructure details. Keeping them out of the public contract prevents
 * storage key leakage and guarantees every API response matches the closed schema.
 */
export const documentDtoSchema = z.object({
  id: z.string().uuid(),
  knowledgeSpaceId: z.string().uuid(),
  originalFilename: z.string().min(1).max(SYSTEM_LIMITS.maxNoteFilenameLength),
  title: z.string().min(1).max(SYSTEM_LIMITS.maxBookTitleLength).nullable(),
  author: z.string().min(1).max(SYSTEM_LIMITS.maxBookAuthorLength).nullable(),
  format: z.enum(SUPPORTED_SOURCE_FORMATS),
  mimeType: z.string().min(1),
  byteSize: z.number().int().positive(),
  contentHash: z.string().regex(SHA256_LOWERCASE_HEX_REGEX),
  status: z.enum(DOCUMENT_INGESTION_STATES),
  pageCount: z.number().int().positive().nullable(),
  chapterCount: z.number().int().positive().nullable(),
  latestJobProgressPercent: z.number().int().min(0).max(100).nullable(),
  language: z.enum(DOCUMENT_LANGUAGES).nullable(),
  failureCode: z.enum(INGESTION_FAILURE_CODES).nullable(),
  indexedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type DocumentDto = z.infer<typeof documentDtoSchema>;

export const latestIngestionJobDtoSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(INGESTION_JOB_STATUSES),
  attempts: z.number().int().nonnegative(),
  progressPercent: z.number().int().min(0).max(100),
  lastErrorCode: z.enum(INGESTION_FAILURE_CODES).nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});

export type LatestIngestionJobDto = z.infer<typeof latestIngestionJobDtoSchema>;

export const documentDetailDtoSchema = documentDtoSchema.extend({
  chunkCount: z.number().int().nonnegative(),
  retryable: z.boolean(),
  latestJob: latestIngestionJobDtoSchema.nullable(),
});

export type DocumentDetailDto = z.infer<typeof documentDetailDtoSchema>;

export const documentChunkPreviewDtoSchema = z.object({
  id: z.string().uuid(),
  ordinal: z.number().int().nonnegative(),
  content: z.string(),
  tokenCount: z.number().int().nonnegative(),
  pageNumber: z.number().int().positive().nullable(),
  pageEnd: z.number().int().positive().nullable(),
  chapterIndex: z.number().int().positive().nullable(),
  chapterTitle: z.string().nullable(),
  sectionPath: z.string().nullable(),
  charStart: z.number().int().nonnegative().nullable(),
  charEnd: z.number().int().nonnegative().nullable(),
  lineStart: z.number().int().positive().nullable(),
  lineEnd: z.number().int().positive().nullable(),
  headingLevel: z.number().int().min(1).max(6).nullable(),
});

export type DocumentChunkPreviewDto = z.infer<typeof documentChunkPreviewDtoSchema>;

export const documentIdParamSchema = z.object({
  spaceId: z.string().uuid(),
  documentId: z.string().uuid(),
});

export type DocumentIdParam = z.infer<typeof documentIdParamSchema>;

export const createUploadUrlRequestSchema = z
  .object({
    originalFilename: z.string().trim().min(1).max(SYSTEM_LIMITS.maxNoteFilenameLength),
    format: z.enum(SUPPORTED_SOURCE_FORMATS),
    byteSize: z.number().int().min(1).max(SYSTEM_LIMITS.maxFileBytes),
    contentHash: z.string().regex(SHA256_LOWERCASE_HEX_REGEX, {
      message: 'contentHash must be a lowercase 64-character hex SHA256 digest',
    }),
    allowDuplicate: z.boolean().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const expectedExtension = `.${data.format}`;
    if (!data.originalFilename.toLowerCase().endsWith(expectedExtension)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `originalFilename must end with ${expectedExtension} to match format '${data.format}'`,
        path: ['originalFilename'],
      });
    }

    const maxBytes =
      data.format === 'txt' || data.format === 'md'
        ? SYSTEM_LIMITS.maxTextNoteBytes
        : SYSTEM_LIMITS.maxFileBytes;
    if (data.byteSize > maxBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `byteSize must be at most ${maxBytes} bytes for format '${data.format}'`,
        path: ['byteSize'],
      });
    }
  });

export type CreateUploadUrlRequest = z.infer<typeof createUploadUrlRequestSchema>;

export const createUploadUrlResponseSchema = z.object({
  document: documentDtoSchema,
  upload: z.object({
    uploadUrl: z.string().url(),
    method: z.literal('PUT'),
    requiredHeaders: z.record(z.string(), z.string()),
    expiresAtIso: z.string(),
  }),
});

export type CreateUploadUrlResponse = z.infer<typeof createUploadUrlResponseSchema>;

export const finalizeUploadRequestSchema = z
  .object({
    allowDuplicate: z.boolean().optional(),
  })
  .strict();

export type FinalizeUploadRequest = z.infer<typeof finalizeUploadRequestSchema>;

export const finalizeUploadResponseSchema = z.object({
  document: documentDtoSchema,
});

export type FinalizeUploadResponse = z.infer<typeof finalizeUploadResponseSchema>;

export const createQuickNoteRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(SYSTEM_LIMITS.maxQuickNoteTitleLength),
    content: z.string(),
    allowDuplicate: z.boolean().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const byteLength = utf8ByteLength(data.content);
    if (byteLength < 1 || data.content.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Quick note content cannot be empty or whitespace only',
        path: ['content'],
      });
      return;
    }
    if (byteLength > SYSTEM_LIMITS.maxQuickNoteBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Quick note content must be at most ${SYSTEM_LIMITS.maxQuickNoteBytes} UTF-8 bytes`,
        path: ['content'],
      });
    }
  });

export type CreateQuickNoteRequest = z.infer<typeof createQuickNoteRequestSchema>;

export const createQuickNoteResponseSchema = z.object({
  document: documentDtoSchema,
});

export type CreateQuickNoteResponse = z.infer<typeof createQuickNoteResponseSchema>;

export const listDocumentsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(512).optional(),
  status: z.enum(DOCUMENT_INGESTION_STATES).optional(),
});

export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;

export const listDocumentsResponseSchema = z.object({
  items: z.array(documentDtoSchema),
  nextCursor: z.string().nullable(),
  hasActiveJobs: z.boolean(),
});

export type ListDocumentsResponse = z.infer<typeof listDocumentsResponseSchema>;

export const documentDetailResponseSchema = z.object({
  document: documentDetailDtoSchema,
});

export type DocumentDetailResponse = z.infer<typeof documentDetailResponseSchema>;

/**
 * WHY MUTUALLY EXCLUSIVE CHUNK WINDOW CURSORS:
 * Document detail supports forward pagination (afterOrdinal), upward pagination
 * (beforeOrdinal), and direct deep source jumps from search hits (aroundOrdinal)
 * without loading preceding chunks into memory. Combining cursors is ambiguous and
 * rejected at the contract boundary with 400 VALIDATION_ERROR.
 */
export const listDocumentChunksQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(SEARCH_CONFIG.chunkWindowDefaultLimit),
    afterOrdinal: z.coerce.number().int().nonnegative().optional(),
    beforeOrdinal: z.coerce.number().int().nonnegative().optional(),
    aroundOrdinal: z.coerce.number().int().nonnegative().optional(),
  })
  .superRefine((data, ctx) => {
    const provided = [data.afterOrdinal, data.beforeOrdinal, data.aroundOrdinal].filter(
      (value) => value !== undefined,
    );
    if (provided.length > 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide at most one of afterOrdinal, beforeOrdinal, or aroundOrdinal',
      });
    }
  });

export type ListDocumentChunksQuery = z.infer<typeof listDocumentChunksQuerySchema>;

export const listDocumentChunksResponseSchema = z.object({
  items: z.array(documentChunkPreviewDtoSchema),
  nextAfterOrdinal: z.number().int().nonnegative().nullable(),
  prevBeforeOrdinal: z.number().int().nonnegative().nullable(),
  hasPrevious: z.boolean(),
  totalChunks: z.number().int().nonnegative(),
});

export type ListDocumentChunksResponse = z.infer<typeof listDocumentChunksResponseSchema>;

export const retryDocumentResponseSchema = z.object({
  document: documentDtoSchema,
});

export type RetryDocumentResponse = z.infer<typeof retryDocumentResponseSchema>;

export const deleteDocumentResponseSchema = z.object({
  documentId: z.string().uuid(),
  status: z.literal('deleting'),
});

export type DeleteDocumentResponse = z.infer<typeof deleteDocumentResponseSchema>;

export const duplicateDocumentDetailsSchema = z.object({
  existingDocument: z.object({
    id: z.string().uuid(),
    originalFilename: z.string(),
    status: z.enum(DOCUMENT_INGESTION_STATES),
    createdAt: z.string(),
  }),
});

export type DuplicateDocumentDetails = z.infer<typeof duplicateDocumentDetailsSchema>;

export const uploadInvalidDetailsSchema = z.object({
  failureCode: z.enum(INGESTION_FAILURE_CODES),
});

export type UploadInvalidDetails = z.infer<typeof uploadInvalidDetailsSchema>;

// ---------------------------------------------------------------------------
// Feature 7: Grounded streaming chat and citations contracts (Spec 0006)
// ---------------------------------------------------------------------------

export const conversationIdParamSchema = z.object({
  spaceId: z.string().uuid(),
  conversationId: z.string().uuid(),
});

export type ConversationIdParam = z.infer<typeof conversationIdParamSchema>;

export const generationIdParamSchema = z.object({
  generationId: z.string().uuid(),
});

export type GenerationIdParam = z.infer<typeof generationIdParamSchema>;

export const conversationSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  knowledgeSpaceId: z.string().uuid(),
  title: z.string().min(1).max(RAG_CONFIG.maxConversationTitleChars),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ConversationSummaryDto = z.infer<typeof conversationSummaryDtoSchema>;

export const messageCitationDtoSchema = z.object({
  id: z.string().uuid(),
  rank: z.number().int().min(1),
  documentId: z.string().uuid(),
  chunkId: z.string().uuid(),
  documentTitle: z.string().min(1),
  pageNumber: z.number().int().positive().nullable(),
  pageEnd: z.number().int().positive().nullable(),
  sectionPath: z.string().nullable(),
  excerpt: z.string().min(1),
  relevanceScore: z.number().nullable(),
});

export type MessageCitationDto = z.infer<typeof messageCitationDtoSchema>;

export const chatMessageDtoSchema = z.object({
  id: z.string().uuid(),
  conversationId: z.string().uuid(),
  role: z.enum(MESSAGE_ROLES),
  content: z.string(),
  status: z.enum(MESSAGE_STATUSES),
  generationId: z.string().uuid().nullable(),
  groundingStatus: z.enum(GROUNDING_STATUSES).nullable(),
  failureCode: z.enum(CHAT_FAILURE_CODES).nullable(),
  retryable: z.boolean(),
  citations: z.array(messageCitationDtoSchema),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});

export type ChatMessageDto = z.infer<typeof chatMessageDtoSchema>;

export const createConversationRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(RAG_CONFIG.maxConversationTitleChars).optional(),
  })
  .strict();

export type CreateConversationRequest = z.infer<typeof createConversationRequestSchema>;

export const listConversationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(512).optional(),
});

export type ListConversationsQuery = z.infer<typeof listConversationsQuerySchema>;

export const conversationListResponseSchema = z.object({
  items: z.array(conversationSummaryDtoSchema),
  nextCursor: z.string().nullable(),
  indexedDocumentCount: z.number().int().nonnegative(),
});

export type ConversationListResponse = z.infer<typeof conversationListResponseSchema>;

export const listMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  beforeCursor: z.string().min(1).max(512).optional(),
});

export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;

export const messageListResponseSchema = z.object({
  items: z.array(chatMessageDtoSchema),
  nextCursor: z.string().nullable(),
});

export type MessageListResponse = z.infer<typeof messageListResponseSchema>;

export const streamMessageRequestSchema = z
  .object({
    content: z.string().trim().min(1).max(RAG_CONFIG.maxQuestionChars),
    clientRequestId: z.string().uuid(),
    documentIds: z.array(z.string().uuid()).min(1).max(RAG_CONFIG.maxDocumentIdsFilter).optional(),
  })
  .strict();

export type StreamMessageRequest = z.infer<typeof streamMessageRequestSchema>;

export const generationEventsQuerySchema = z.object({
  afterSequence: z.coerce.number().int().min(0).default(0),
});

export type GenerationEventsQuery = z.infer<typeof generationEventsQuerySchema>;

export const cancelGenerationResponseSchema = z.object({
  generationId: z.string().uuid(),
  status: z.enum(['cancelling', 'completed', 'cancelled', 'failed']),
});

export type CancelGenerationResponse = z.infer<typeof cancelGenerationResponseSchema>;

// ---------------------------------------------------------------------------
// Feature 8: Push notification token registration contracts (Spec 0007)
// ---------------------------------------------------------------------------

export const EXPO_PUSH_TOKEN_REGEX = /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{8,128}\]$/;

export const registerPushTokenRequestSchema = z
  .object({
    expoPushToken: z.string().regex(EXPO_PUSH_TOKEN_REGEX, {
      message: 'expoPushToken must be a valid Expo push token',
    }),
    platform: z.enum(PUSH_PLATFORMS),
    bookNotificationsEnabled: z.boolean().optional(),
  })
  .strict();

export type RegisterPushTokenRequest = z.infer<typeof registerPushTokenRequestSchema>;

export const registerPushTokenResponseSchema = z.object({
  registered: z.literal(true),
  bookNotificationsEnabled: z.boolean(),
});

export type RegisterPushTokenResponse = z.infer<typeof registerPushTokenResponseSchema>;

export const unregisterPushTokenRequestSchema = z
  .object({
    expoPushToken: z.string().regex(EXPO_PUSH_TOKEN_REGEX, {
      message: 'expoPushToken must be a valid Expo push token',
    }),
  })
  .strict();

export type UnregisterPushTokenRequest = z.infer<typeof unregisterPushTokenRequestSchema>;

export const unregisterPushTokenResponseSchema = z.object({
  unregistered: z.literal(true),
});

export type UnregisterPushTokenResponse = z.infer<typeof unregisterPushTokenResponseSchema>;

// ---------------------------------------------------------------------------
// Feature 9: Conversation history and saved bookmarks contracts (Spec 0008)
// ---------------------------------------------------------------------------

export const updateConversationRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(RAG_CONFIG.maxConversationTitleChars),
  })
  .strict();

export type UpdateConversationRequest = z.infer<typeof updateConversationRequestSchema>;

export const deleteConversationResponseSchema = z.object({
  conversationId: z.string().uuid(),
  deleted: z.literal(true),
});

export type DeleteConversationResponse = z.infer<typeof deleteConversationResponseSchema>;

export const savedItemIdParamSchema = z.object({
  savedItemId: z.string().uuid(),
});

export type SavedItemIdParam = z.infer<typeof savedItemIdParamSchema>;

export const SAVED_ITEM_SOURCE_TYPES = ['message', 'chunk', 'detached'] as const;
export type SavedItemSourceType = (typeof SAVED_ITEM_SOURCE_TYPES)[number];

export const savedItemDtoSchema = z.object({
  id: z.string().uuid(),
  knowledgeSpaceId: z.string().uuid().nullable(),
  spaceName: z.string().nullable(),
  sourceType: z.enum(SAVED_ITEM_SOURCE_TYPES),
  sourceAvailable: z.boolean(),
  sourceMessageId: z.string().uuid().nullable(),
  sourceConversationId: z.string().uuid().nullable(),
  sourceDocumentId: z.string().uuid().nullable(),
  sourceChunkId: z.string().uuid().nullable(),
  sourceDocumentTitle: z.string().nullable(),
  sourceSectionPath: z.string().nullable(),
  sourcePageNumber: z.number().int().positive().nullable(),
  sourcePageEnd: z.number().int().positive().nullable(),
  title: z.string().min(1).max(SYSTEM_LIMITS.maxSavedItemTitleLength),
  excerptMarkdown: z.string().min(1),
  userNote: z.string().nullable(),
  citations: z.array(messageCitationDtoSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type SavedItemDto = z.infer<typeof savedItemDtoSchema>;

const optionalSavedItemNoteSchema = z
  .string()
  .max(SYSTEM_LIMITS.maxSavedItemNoteLength)
  .transform((value) => {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .nullable()
  .optional();

export const createSavedItemRequestSchema = z
  .object({
    sourceMessageId: z.string().uuid().optional(),
    sourceChunkId: z.string().uuid().optional(),
    title: z.string().trim().min(1).max(SYSTEM_LIMITS.maxSavedItemTitleLength).optional(),
    userNote: optionalSavedItemNoteSchema,
  })
  .strict()
  .refine(
    (value) =>
      (value.sourceMessageId !== undefined && value.sourceChunkId === undefined) ||
      (value.sourceMessageId === undefined && value.sourceChunkId !== undefined),
    {
      message: 'Provide exactly one of sourceMessageId or sourceChunkId',
    },
  );

export type CreateSavedItemRequest = z.infer<typeof createSavedItemRequestSchema>;

export const createSavedItemResponseSchema = z.object({
  savedItem: savedItemDtoSchema,
  alreadySaved: z.boolean(),
});

export type CreateSavedItemResponse = z.infer<typeof createSavedItemResponseSchema>;

export const updateSavedItemRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(SYSTEM_LIMITS.maxSavedItemTitleLength).optional(),
    userNote: optionalSavedItemNoteSchema,
  })
  .strict()
  .refine((value) => value.title !== undefined || value.userNote !== undefined, {
    message: 'Provide at least one field to update',
  });

export type UpdateSavedItemRequest = z.infer<typeof updateSavedItemRequestSchema>;

export const savedItemResponseSchema = z.object({
  savedItem: savedItemDtoSchema,
});

export type SavedItemResponse = z.infer<typeof savedItemResponseSchema>;

export const listSavedItemsQuerySchema = z.object({
  spaceId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().min(1).max(512).optional(),
});

export type ListSavedItemsQuery = z.infer<typeof listSavedItemsQuerySchema>;

export const listSavedItemsResponseSchema = z.object({
  items: z.array(savedItemDtoSchema),
  nextCursor: z.string().nullable(),
});

export type ListSavedItemsResponse = z.infer<typeof listSavedItemsResponseSchema>;

export const deleteSavedItemResponseSchema = z.object({
  savedItemId: z.string().uuid(),
  deleted: z.literal(true),
});

export type DeleteSavedItemResponse = z.infer<typeof deleteSavedItemResponseSchema>;

// ---------------------------------------------------------------------------
// Feature 10: Bilingual semantic search contracts (Spec 0009)
// ---------------------------------------------------------------------------

export const searchHighlightRangeSchema = z
  .object({
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
  })
  .refine((range) => range.end > range.start, {
    message: 'Highlight end offset must be greater than start offset',
  });

export type SearchHighlightRange = z.infer<typeof searchHighlightRangeSchema>;

export const searchHitDtoSchema = z.object({
  chunkId: z.string().uuid(),
  documentId: z.string().uuid(),
  documentTitle: z.string().min(1),
  documentFormat: z.enum(SUPPORTED_SOURCE_FORMATS),
  ordinal: z.number().int().nonnegative(),
  sectionPath: z.string().nullable(),
  pageNumber: z.number().int().positive().nullable(),
  pageEnd: z.number().int().positive().nullable(),
  chapterTitle: z.string().nullable(),
  matchType: z.enum(SEARCH_MATCH_TYPES),
  excerpt: z.string(),
  highlights: z.array(searchHighlightRangeSchema),
  content: z.string(),
});

export type SearchHitDto = z.infer<typeof searchHitDtoSchema>;

export const searchSpaceFiltersSchema = z
  .object({
    formats: z.array(z.enum(SEARCH_FORMAT_FILTERS)).min(1).optional(),
    documentIds: z
      .array(z.string().uuid())
      .min(1)
      .max(SEARCH_CONFIG.maxDocumentIdsFilter)
      .optional(),
  })
  .strict();

export type SearchSpaceFilters = z.infer<typeof searchSpaceFiltersSchema>;

export const searchSpaceRequestSchema = z
  .object({
    query: z.string().trim().min(SEARCH_CONFIG.minQueryLength).max(SEARCH_CONFIG.maxQueryLength),
    mode: z.enum(SEARCH_MODES).default('hybrid'),
    limit: z.number().int().min(1).max(SEARCH_CONFIG.maxLimit).default(SEARCH_CONFIG.defaultLimit),
    filters: searchSpaceFiltersSchema.optional(),
  })
  .strict();

export type SearchSpaceRequest = z.infer<typeof searchSpaceRequestSchema>;

export const searchSpaceResponseSchema = z.object({
  queryModeUsed: z.enum(SEARCH_MODES),
  degradedToExact: z.boolean(),
  indexedDocumentCount: z.number().int().nonnegative(),
  processingDocumentCount: z.number().int().nonnegative(),
  totalReturned: z.number().int().nonnegative(),
  results: z.array(searchHitDtoSchema),
});

export type SearchSpaceResponse = z.infer<typeof searchSpaceResponseSchema>;
