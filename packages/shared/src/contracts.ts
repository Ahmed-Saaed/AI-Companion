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
  DOCUMENT_INGESTION_STATES,
  EMBEDDING_MODELS,
} from './domain.js';

export const API_ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'CONFLICT',
  'SPACE_NOT_FOUND',
  'SPACE_LIMIT_REACHED',
  'ACCOUNT_DELETING',
  'SERVICE_UNAVAILABLE',
  'DOCUMENT_NOT_FOUND',
  'DOCUMENT_NOT_READY',
  'QUOTA_EXCEEDED',
  'BYOK_KEY_REQUIRED',
  'EMBEDDING_MODEL_MISMATCH',
  'UPLOAD_INVALID',
  'INGESTION_FAILED',
  'GENERATION_TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'DATABASE_UNAVAILABLE',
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
 * WHY MONOTONIC SEQUENCE NUMBERS ON EVERY SSE EVENT:
 * Mobile connections drop across cell handoffs and app backgrounding. Each generation
 * event carries a monotonic sequence integer so GET /v1/generations/:id/events?afterSequence=N
 * replays missed chunks from the 15 minute Redis Stream buffer and the client deduplicates cleanly.
 */
const streamEventBaseSchema = z.object({
  eventId: z.string().min(1),
  generationId: z.string().min(1),
  sequence: z.number().int().nonnegative(),
});

export const generationStreamEventSchema = z.discriminatedUnion('type', [
  streamEventBaseSchema.extend({
    type: z.literal('accepted'),
    data: z.object({
      conversationId: z.string().min(1),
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
      documentId: z.string().min(1),
      chunkId: z.string().min(1),
      documentTitle: z.string().min(1),
      pageNumber: z.number().int().positive().nullable(),
      sectionPath: z.string().nullable(),
      excerpt: z.string().min(1),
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
    }),
  }),
  streamEventBaseSchema.extend({
    type: z.literal('failed'),
    data: z.object({
      errorCode: z.enum(API_ERROR_CODES),
      message: z.string().min(1),
    }),
  }),
  streamEventBaseSchema.extend({
    type: z.literal('cancelled'),
    data: z.object({
      reason: z.enum(['user_requested', 'session_revoked', 'account_deleting']),
    }),
  }),
]);

export type GenerationStreamEvent = z.infer<typeof generationStreamEventSchema>;

export const spaceSummaryContractSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  embeddingProvider: z.enum(AI_PROVIDERS),
  embeddingModel: z.enum(EMBEDDING_MODELS),
  documentCount: z.number().int().nonnegative(),
});

export const documentStatusBadgeSchema = z.enum(DOCUMENT_INGESTION_STATES);
