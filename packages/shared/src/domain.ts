/**
 * WHY THIS MODULE LIVES IN packages/shared:
 * Both apps/mobile (Expo React Native) and apps/api (NestJS HTTP + BullMQ worker)
 * must agree on ingestion lifecycle states, bilingual language tags, quota modes,
 * vector dimensionality, and hard file limits without importing backend infrastructure
 * into mobile or mobile UI code into the backend. Keep this package 100% pure
 * TypeScript + Zod with zero Node.js or React Native runtime imports.
 */

export const DOCUMENT_INGESTION_STATES = [
  'uploaded',
  'queued',
  'extracting',
  'chunking',
  'embedding',
  'indexed',
  'failed',
  'deleting',
  'deleted',
] as const;

export type DocumentIngestionState = (typeof DOCUMENT_INGESTION_STATES)[number];

/**
 * WHY EXPLICIT STATE TRANSITIONS:
 * Background BullMQ jobs run at-least-once and user deletion can interrupt an
 * in-flight ingestion job. Encoding allowed state transitions in one pure map
 * stops out-of-order worker retries from复活/reviving a deleting document or
 * exposing partially chunked files as indexed.
 */
export const ALLOWED_INGESTION_TRANSITIONS: Readonly<
  Record<DocumentIngestionState, readonly DocumentIngestionState[]>
> = {
  uploaded: ['queued', 'failed', 'deleting'],
  queued: ['extracting', 'failed', 'deleting'],
  extracting: ['chunking', 'failed', 'deleting'],
  chunking: ['embedding', 'failed', 'deleting'],
  embedding: ['indexed', 'failed', 'deleting'],
  indexed: ['queued', 'deleting'],
  failed: ['queued', 'deleting'],
  deleting: ['deleted', 'failed'],
  deleted: [],
};

export function canTransitionIngestionState(
  from: DocumentIngestionState,
  to: DocumentIngestionState,
): boolean {
  return ALLOWED_INGESTION_TRANSITIONS[from].includes(to);
}

export const AI_PROVIDERS = ['openai', 'google-gemini'] as const;
export type AiProviderId = (typeof AI_PROVIDERS)[number];

/**
 * WHY FIXED 1536 DIMENSIONS WITH EXPLICIT MODEL IDENTIFIERS:
 * Both OpenAI text-embedding-3-small (native 1536) and Google gemini-embedding-001
 * (Matryoshka outputDimensionality: 1536 + L2 normalization) fit a single typed
 * Drizzle vector(1536) column, while tagging every KnowledgeSpace and chunk with
 * its exact EmbeddingModelId guarantees retrieval never mixes incompatible vector spaces.
 */
export const EMBEDDING_VECTOR_DIMENSIONS = 1536 as const;

export const EMBEDDING_MODELS = ['text-embedding-3-small', 'gemini-embedding-001'] as const;
export type EmbeddingModelId = (typeof EMBEDDING_MODELS)[number];

/**
 * WHY EXPLICIT PROVIDER/MODEL PAIRS:
 * Both PostgreSQL CHECK constraints and Zod request validation must enforce the exact
 * same supported provider-to-embedding-model mapping so a space can never be created
 * with an impossible combination like ('openai', 'gemini-embedding-001').
 */
export const VALID_EMBEDDING_MODEL_PAIRS = [
  { provider: 'openai', model: 'text-embedding-3-small' },
  { provider: 'google-gemini', model: 'gemini-embedding-001' },
] as const satisfies ReadonlyArray<{
  readonly provider: AiProviderId;
  readonly model: EmbeddingModelId;
}>;

export function isValidEmbeddingModelPair(
  provider: AiProviderId,
  model: EmbeddingModelId,
): boolean {
  return VALID_EMBEDDING_MODEL_PAIRS.some(
    (pair) => pair.provider === provider && pair.model === model,
  );
}

export const SPACE_REINDEX_STATUSES = ['idle', 'reindexing', 'failed'] as const;
export type SpaceReindexStatus = (typeof SPACE_REINDEX_STATUSES)[number];

export const ACCOUNT_QUOTA_MODES = ['managed', 'byok'] as const;
export type AccountQuotaMode = (typeof ACCOUNT_QUOTA_MODES)[number];

export const SUPPORTED_UI_LANGUAGES = ['en', 'ar'] as const;
export type SupportedUiLanguage = (typeof SUPPORTED_UI_LANGUAGES)[number];

export const RETRIEVAL_LANGUAGE_HINTS = ['en', 'ar', 'auto'] as const;
export type RetrievalLanguageHint = (typeof RETRIEVAL_LANGUAGE_HINTS)[number];

export const SUPPORTED_SOURCE_FORMATS = ['txt', 'md', 'pdf', 'epub'] as const;
export type SupportedSourceFormat = (typeof SUPPORTED_SOURCE_FORMATS)[number];

export const NOTE_UPLOAD_FORMATS = ['txt', 'md'] as const;
export type NoteUploadFormat = (typeof NOTE_UPLOAD_FORMATS)[number];

export const DOCUMENT_LANGUAGES = ['en', 'ar', 'mixed'] as const;
export type DocumentLanguage = (typeof DOCUMENT_LANGUAGES)[number];

export const INGESTION_JOB_STATUSES = [
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
] as const;
export type IngestionJobStatus = (typeof INGESTION_JOB_STATUSES)[number];

export const ACTIVE_DOCUMENT_INGESTION_STATES = [
  'uploaded',
  'queued',
  'extracting',
  'chunking',
  'embedding',
] as const satisfies readonly DocumentIngestionState[];

/**
 * WHY RETRYABLE vs TERMINAL INGESTION FAILURE CODES ARE SPLIT HERE:
 * BullMQ retries transient provider/network failures automatically and mobile shows a
 * Retry button only for retryable codes. Terminal failures (malformed signature, invalid
 * UTF-8, missing BYOK key, empty document) throw UnrecoverableError immediately so workers
 * never burn retries on deterministic bad inputs.
 */
export const RETRYABLE_INGESTION_FAILURE_CODES = [
  'EMBEDDING_PROVIDER_RATE_LIMITED',
  'EMBEDDING_PROVIDER_TIMEOUT',
  'EMBEDDING_PROVIDER_UNAVAILABLE',
  'STORAGE_READ_FAILED',
  'PARSER_TIMEOUT',
  'INTERNAL_ERROR',
] as const;

export type RetryableIngestionFailureCode = (typeof RETRYABLE_INGESTION_FAILURE_CODES)[number];

/**
 * WHY TERMINAL FAILURES SPLIT INTO INVALID-FILE VS NON-FILE SETS:
 * When a file itself is invalid (scanned PDF, encrypted, DRM, ZIP bomb, malformed, too large),
 * retrying can never succeed so the worker immediately releases quota_balances.storage_bytes_used
 * (flipping documents.storage_accounted = false) and stages a durable r2_only purge.
 * Non-file failures (missing/invalid BYOK key, quota exhausted) keep the uploaded object intact
 * so the user can fix their key or quota and retry without re-uploading 50 MB.
 */
export const INVALID_FILE_TERMINAL_INGESTION_FAILURE_CODES = [
  'INVALID_FILE_SIGNATURE',
  'INVALID_UTF8_ENCODING',
  'EMPTY_DOCUMENT',
  'FILE_TOO_LARGE',
  'SCANNED_IMAGE_PDF_UNSUPPORTED',
  'PAGE_LIMIT_EXCEEDED',
  'EXTRACTED_TEXT_LIMIT_EXCEEDED',
  'PASSWORD_PROTECTED_DOCUMENT',
  'DRM_PROTECTED_EPUB',
  'ARCHIVE_BOMB_DETECTED',
  'MALFORMED_DOCUMENT',
] as const;

export type InvalidFileTerminalIngestionFailureCode =
  (typeof INVALID_FILE_TERMINAL_INGESTION_FAILURE_CODES)[number];

export const NON_FILE_TERMINAL_INGESTION_FAILURE_CODES = [
  'STORAGE_QUOTA_EXCEEDED',
  'UPLOAD_EXPIRED',
  'API_KEY_REQUIRED',
  'API_KEY_INVALID',
  'EMBEDDING_QUOTA_EXHAUSTED',
  'EMBEDDING_CONTENT_FILTERED',
  'SPACE_DELETING',
] as const;

export type NonFileTerminalIngestionFailureCode =
  (typeof NON_FILE_TERMINAL_INGESTION_FAILURE_CODES)[number];

export const TERMINAL_INGESTION_FAILURE_CODES = [
  ...INVALID_FILE_TERMINAL_INGESTION_FAILURE_CODES,
  ...NON_FILE_TERMINAL_INGESTION_FAILURE_CODES,
] as const;

export type TerminalIngestionFailureCode = (typeof TERMINAL_INGESTION_FAILURE_CODES)[number];

export const INGESTION_FAILURE_CODES = [
  ...RETRYABLE_INGESTION_FAILURE_CODES,
  ...TERMINAL_INGESTION_FAILURE_CODES,
] as const;

export type IngestionFailureCode = (typeof INGESTION_FAILURE_CODES)[number];

export function isRetryableIngestionFailureCode(
  code: string | null | undefined,
): code is RetryableIngestionFailureCode {
  return (
    typeof code === 'string' &&
    (RETRYABLE_INGESTION_FAILURE_CODES as readonly string[]).includes(code)
  );
}

export function isInvalidFileTerminalIngestionFailureCode(
  code: string | null | undefined,
): code is InvalidFileTerminalIngestionFailureCode {
  return (
    typeof code === 'string' &&
    (INVALID_FILE_TERMINAL_INGESTION_FAILURE_CODES as readonly string[]).includes(code)
  );
}

export const PUSH_PLATFORMS = ['android', 'ios'] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

/**
 * WHY CHAT FAILURE CODES ARE SPLIT INTO RETRYABLE AND TERMINAL SETS:
 * Mobile renders a Retry button on failed assistant messages only when failureCode is
 * retryable (transient provider outages, timeouts, rate limits). Terminal failures such as
 * missing/invalid BYOK keys, content filters, or quota exhaustion require user action first.
 */
export const RETRYABLE_CHAT_FAILURE_CODES = [
  'PROVIDER_UNAVAILABLE',
  'GENERATION_TIMEOUT',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

export type RetryableChatFailureCode = (typeof RETRYABLE_CHAT_FAILURE_CODES)[number];

export const TERMINAL_CHAT_FAILURE_CODES = [
  'BYOK_KEY_REQUIRED',
  'INVALID_API_KEY',
  'CONTENT_FILTERED',
  'EMBEDDING_MODEL_MISMATCH',
  'QUOTA_EXHAUSTED',
] as const;

export type TerminalChatFailureCode = (typeof TERMINAL_CHAT_FAILURE_CODES)[number];

export const CHAT_FAILURE_CODES = [
  ...RETRYABLE_CHAT_FAILURE_CODES,
  ...TERMINAL_CHAT_FAILURE_CODES,
] as const;

export type ChatFailureCode = (typeof CHAT_FAILURE_CODES)[number];

export function isRetryableChatFailureCode(
  code: string | null | undefined,
): code is RetryableChatFailureCode {
  return (
    typeof code === 'string' && (RETRYABLE_CHAT_FAILURE_CODES as readonly string[]).includes(code)
  );
}

export const GROUNDING_STATUSES = ['grounded', 'insufficient_evidence'] as const;
export type GroundingStatus = (typeof GROUNDING_STATUSES)[number];

export const MESSAGE_ROLES = ['user', 'assistant'] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

export const MESSAGE_STATUSES = [
  'pending',
  'streaming',
  'completed',
  'failed',
  'cancelled',
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/**
 * WHY CENTRALIZED RAG_CONFIG CONSTANTS:
 * Retrieval depth, RRF constant, context token budget, similarity floor, stream TTLs,
 * and rate limits are shared invariants across backend orchestration, tests, and mobile UI
 * validation (such as maxQuestionChars and maxConversationTitleChars).
 */
export const RAG_CONFIG = {
  maxQuestionChars: 2000,
  maxConversationTitleChars: 80,
  maxHistoryTurns: 6,
  maxHistoryTokens: 1500,
  maxDocumentIdsFilter: 50,
  semanticTopK: 20,
  lexicalTopK: 20,
  rrfK: 60,
  maxContextChunks: 8,
  maxContextTokens: 4000,
  minCosineSimilarityFloor: 0.25,
  maxOutputTokens: 1024,
  retrievalTimeoutMs: 15000,
  generationTimeoutMs: 60000,
  staleStreamReaperSeconds: 120,
  streamReplayTtlSeconds: 900,
  streamKeepaliveMs: 15000,
  maxConcurrentStreamsPerUser: 2,
  chatRateLimitPerMinute: 20,
  activePromptVersion: 'rag-chat-v1',
} as const;

export const SEARCH_MODES = ['hybrid', 'exact'] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];

export const SEARCH_MATCH_TYPES = ['both', 'semantic', 'exact'] as const;
export type SearchMatchType = (typeof SEARCH_MATCH_TYPES)[number];

export const SEARCH_FORMAT_FILTERS = ['book', 'note'] as const;
export type SearchFormatFilter = (typeof SEARCH_FORMAT_FILTERS)[number];

/**
 * WHY CENTRALIZED SEARCH_CONFIG CONSTANTS:
 * Search query bounds, semantic relevance ceiling, excerpt window sizing, Redis cache
 * TTL/timeouts, and mobile recent query limits must stay aligned across backend
 * retrieval, API validation, eval tests, and mobile UI without drifting.
 */
export const SEARCH_CONFIG = {
  minQueryLength: 2,
  maxQueryLength: 500,
  defaultLimit: 20,
  maxLimit: 30,
  maxDocumentIdsFilter: 25,
  semanticTopK: 40,
  lexicalTopK: 40,
  rrfK: 60,
  maxSemanticDistance: 0.72,
  excerptMaxChars: 280,
  excerptContextBeforeChars: 80,
  queryEmbeddingCacheTtlSeconds: 300,
  queryEmbeddingCacheTimeoutMs: 250,
  embeddingTimeoutMs: 6000,
  recentSearchesMaxPerSpace: 10,
  chunkWindowDefaultLimit: 20,
  searchRateLimitPerMinute: 30,
} as const;

export const SYSTEM_LIMITS = {
  maxFileBytes: 50 * 1024 * 1024,
  maxTextNoteBytes: 5_242_880,
  maxQuickNoteBytes: 102_400,
  maxNoteFilenameLength: 160,
  maxQuickNoteTitleLength: 120,
  maxActiveDocumentsPerUser: 5,
  chunkTargetTokens: 500,
  chunkOverlapTokens: 60,
  chunkHardCapTokens: 700,
  embeddingBatchSize: 64,
  presignedUploadExpiresSeconds: 900,
  maxBookPages: 800,
  maxBookTitleLength: 200,
  maxBookAuthorLength: 160,
  maxEpubUncompressedBytes: 200 * 1024 * 1024,
  maxEpubEntryBytes: 20 * 1024 * 1024,
  maxEpubEntries: 500,
  maxEpubCompressionRatio: 50,
  maxExtractedChars: 2_500_000,
  minPdfAvgNonWhitespaceCharsPerPage: 30,
  parserTimeoutMs: 60_000,
  pushTitleMaxChars: 60,
  freeByokStorageCapBytes: 50 * 1024 * 1024,
  paidStarterStorageCapBytes: 1024 * 1024 * 1024,
  paidStarterWholesaleAiCeilingUsd: 0.75,
  parserWorkerMaxHeapMb: 256,
  parserMaxConcurrentThreadsPerWorker: 2,
  deletionHardPurgeSlaHours: 24,
  maxActiveSpacesPerUser: 20,
  maxSpaceNameLength: 80,
  maxSpaceDescriptionLength: 300,
  maxUserNameLength: 80,
  minPasswordLength: 8,
  maxPasswordLength: 128,
  maxSavedItemTitleLength: 160,
  maxSavedItemNoteLength: 2000,
  maxSavedItemExcerptLength: 8000,
  maxLocalChatDrafts: 50,
} as const;
