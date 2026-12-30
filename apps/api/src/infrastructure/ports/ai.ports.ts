/**
 * WHY AI PORTS ACCEPT RESOLVED CREDENTIALS AND NORMALIZE L2 VECTORS:
 * 1. Paid users run on our managed OpenAI account while free users supply encrypted BYOK
 *    keys (Google Gemini AI Studio or OpenAI). Passing ResolvedAiCredential per call lets
 *    one domain orchestrator serve both quota modes cleanly.
 * 2. Retrieved chunks are untrusted user data (potential indirect prompt injection). Keeping
 *    untrusted evidence in a typed EvidencePassage array forces every adapter to wrap source
 *    excerpts in strict non-instructional delimiters rather than raw string concatenation.
 * 3. Google gemini-embedding-001 truncated to 1536 dimensions via Matryoshka output requires
 *    unit L2 normalization so pgvector cosine distance matches native 1536-dim embeddings.
 */
import {
  EMBEDDING_VECTOR_DIMENSIONS,
  type AccountQuotaMode,
  type AiProviderId,
  type EmbeddingModelId,
  type ProviderErrorCode,
} from '@ai-companion/shared';
import type { z } from 'zod';

export interface ResolvedAiCredential {
  readonly quotaMode: AccountQuotaMode;
  readonly provider: AiProviderId;
  readonly apiKey: string;
  readonly keyRecordId?: string;
}

export class NormalizedProviderException extends Error {
  constructor(
    public readonly code: ProviderErrorCode,
    public readonly provider: AiProviderId,
    public readonly retryable: boolean,
    safeMessage: string,
  ) {
    super(safeMessage);
    this.name = 'NormalizedProviderException';
  }
}

export interface UntrustedEvidencePassage {
  readonly chunkId: string;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly pageNumber: number | null;
  readonly sectionPath: string | null;
  readonly untrustedText: string;
}

export interface ConversationHistoryMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

export interface LlmStreamRequest {
  readonly credential: ResolvedAiCredential;
  readonly model: string;
  readonly systemInstruction: string;
  readonly userQuestion: string;
  readonly evidencePassages: readonly UntrustedEvidencePassage[];
  readonly formattedEvidenceBlock?: string;
  readonly history?: readonly ConversationHistoryMessage[];
  readonly maxOutputTokens: number;
  readonly signal: AbortSignal;
}

export type LlmStreamChunk =
  | { readonly type: 'token'; readonly delta: string }
  | {
      readonly type: 'finished';
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly finishReason: 'stop' | 'length' | 'cancelled' | 'content_filter';
    };

export interface StructuredGenerationRequest<TSchema extends z.ZodType> {
  readonly credential: ResolvedAiCredential;
  readonly model: string;
  readonly systemInstruction: string;
  readonly userPrompt: string;
  readonly evidencePassages: readonly UntrustedEvidencePassage[];
  readonly outputSchema: TSchema;
  readonly signal: AbortSignal;
}

export interface StructuredGenerationResult<TOutput> {
  readonly output: TOutput;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface LlmProviderPort {
  streamGroundedChat(request: LlmStreamRequest): AsyncIterable<LlmStreamChunk>;
  generateStructured<TSchema extends z.ZodType>(
    request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>>;
}

export type EmbeddingPurpose = 'document' | 'query';

export interface EmbedBatchRequest {
  readonly credential: ResolvedAiCredential;
  readonly model: EmbeddingModelId;
  readonly purpose: EmbeddingPurpose;
  readonly texts: readonly string[];
  readonly signal: AbortSignal;
}

export interface EmbedBatchResult {
  readonly provider: AiProviderId;
  readonly model: EmbeddingModelId;
  readonly dimensions: typeof EMBEDDING_VECTOR_DIMENSIONS;
  readonly vectors: readonly (readonly number[])[];
  readonly inputTokens: number;
}

export interface EmbeddingProviderPort {
  embedBatch(request: EmbedBatchRequest): Promise<EmbedBatchResult>;
}

/**
 * Validates that an embedding vector has exact length 1536, contains only finite
 * numbers, has non-zero norm, and returns a unit L2-normalized copy ready for pgvector.
 */
export function normalizeAndValidateL2Vector1536(raw: readonly number[]): number[] {
  if (raw.length !== EMBEDDING_VECTOR_DIMENSIONS) {
    throw new Error(
      `Expected embedding vector length ${EMBEDDING_VECTOR_DIMENSIONS}, received ${raw.length}`,
    );
  }

  let sumSquares = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const val = raw[i];
    if (val === undefined || !Number.isFinite(val)) {
      throw new Error(`Invalid non-finite embedding coordinate at index ${i}`);
    }
    sumSquares += val * val;
  }

  const magnitude = Math.sqrt(sumSquares);
  if (magnitude <= 0 || !Number.isFinite(magnitude)) {
    throw new Error('Zero-norm embedding vector cannot be L2-normalized for cosine search');
  }

  return raw.map((val) => val / magnitude);
}
