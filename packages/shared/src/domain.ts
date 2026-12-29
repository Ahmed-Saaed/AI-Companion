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

export const ACCOUNT_QUOTA_MODES = ['managed', 'byok'] as const;
export type AccountQuotaMode = (typeof ACCOUNT_QUOTA_MODES)[number];

export const SUPPORTED_UI_LANGUAGES = ['en', 'ar'] as const;
export type SupportedUiLanguage = (typeof SUPPORTED_UI_LANGUAGES)[number];

export const RETRIEVAL_LANGUAGE_HINTS = ['en', 'ar', 'auto'] as const;
export type RetrievalLanguageHint = (typeof RETRIEVAL_LANGUAGE_HINTS)[number];

export const SUPPORTED_SOURCE_FORMATS = ['txt', 'md', 'pdf', 'epub'] as const;
export type SupportedSourceFormat = (typeof SUPPORTED_SOURCE_FORMATS)[number];

export const SYSTEM_LIMITS = {
  maxFileBytes: 50 * 1024 * 1024,
  maxBookPages: 800,
  freeByokStorageCapBytes: 50 * 1024 * 1024,
  paidStarterStorageCapBytes: 1024 * 1024 * 1024,
  paidStarterWholesaleAiCeilingUsd: 0.75,
  parserWorkerMaxHeapMb: 256,
  parserMaxConcurrentThreadsPerWorker: 2,
  deletionHardPurgeSlaHours: 24,
  /**
   * WHY FEATURE 5 SPACE AND CREDENTIAL LIMITS LIVE IN THE SHARED SYSTEM_LIMITS:
   * The 20 active space cap, the name and description ceilings, and the password bounds are
   * enforced twice: NestJS Zod validation rejects a bad request, and apps/mobile disables the
   * create button before it ever leaves the phone. One source keeps both honest (Spec 0004 AC-1).
   */
  maxActiveSpacesPerUser: 20,
  maxSpaceNameLength: 80,
  maxSpaceDescriptionLength: 300,
  maxUserNameLength: 80,
  minPasswordLength: 8,
  maxPasswordLength: 128,
} as const;
