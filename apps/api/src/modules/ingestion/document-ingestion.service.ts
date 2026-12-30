/**
 * WHY RETRY SAFE, STATUS AWARE INGESTION:
 * BullMQ delivers at least once and retries transient provider failures, so every step is
 * idempotent and guarded by conditional SQL (`WHERE status = <expected>`) plus a
 * `knowledge_spaces.deleting_at IS NULL` check. Re entry rules:
 *   - status 'embedding' with chunks present: skip extraction and chunking, resume at the
 *     chunks that still lack an embedding row (committed batches are never re embedded).
 *   - status 'queued' | 'extracting' | 'chunking': restart cleanly from extraction.
 * A hard purge that races the job surfaces as PostgreSQL 23503 (FK violation) or a missing
 * row; both end as a clean `cancelled` job instead of reviving a deleted document.
 * Raw note text is never logged, only ids, counts, and failure codes.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createEntityId,
  detectDocumentLanguage,
  isInvalidFileTerminalIngestionFailureCode,
  normalizeArabicSearchText,
  SYSTEM_LIMITS,
  type AiProviderId,
  type EmbeddingModelId,
  type IngestionFailureCode,
  type SupportedSourceFormat,
} from '@ai-companion/shared';
import { and, asc, count, eq, inArray, notExists, sql } from 'drizzle-orm';
import type { ApiEnv } from '../../config/env.schema.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import {
  documentChunkEmbeddings,
  documentChunks,
  documents,
  ingestionJobs,
  knowledgeSpaces,
  outboxJobs,
  quotaBalances,
  usageLedger,
  userApiKeys,
  userProfiles,
} from '../../infrastructure/database/schema/index.js';
import {
  CREDENTIAL_VAULT_PORT,
  DOCUMENT_PARSER_PORT,
  EMBEDDING_PROVIDER_PORT,
  NormalizedProviderException,
  OBJECT_STORAGE_PORT,
  OUTBOX_JOB_PORT,
  type CredentialVaultPort,
  type DocumentParserPort,
  type EmbeddingProviderPort,
  type ObjectStoragePort,
  type OutboxJobPort,
  type ResolvedAiCredential,
} from '../../infrastructure/ports/index.js';
import { IngestionValidationService } from '../documents/ingestion-validation.service.js';
import { MarkdownChunkerService } from './markdown-chunker.service.js';

export interface IngestJobPayload {
  readonly documentId: string;
  readonly spaceId: string;
  readonly ingestionJobId: string;
  readonly ownerUserId: string;
}

export interface IngestAttemptContext {
  readonly attemptsMade: number;
  readonly maxAttempts: number;
}

/** Thrown for failures that BullMQ must not retry (worker maps this to UnrecoverableError). */
export class TerminalIngestionError extends Error {
  constructor(public readonly failureCode: IngestionFailureCode) {
    super(failureCode);
    this.name = 'TerminalIngestionError';
  }
}

/** Thrown for transient failures: BullMQ retries until attempts are exhausted. */
export class RetryableIngestionError extends Error {
  constructor(public readonly failureCode: IngestionFailureCode) {
    super(failureCode);
    this.name = 'RetryableIngestionError';
  }
}

class IngestionCancelledSignal extends Error {}

const MICRO_USD_PER_TOKEN: Record<AiProviderId, number> = {
  openai: 0.02,
  'google-gemini': 0.15,
};

function isForeignKeyViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const record = error as { code?: unknown; cause?: unknown };
  if (record.code === '23503') {
    return true;
  }
  return record.cause !== undefined && isForeignKeyViolation(record.cause);
}

@Injectable()
export class DocumentIngestionService {
  private readonly logger = new Logger(DocumentIngestionService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly config: ConfigService<ApiEnv, true>,
    private readonly validationService: IngestionValidationService,
    private readonly chunker: MarkdownChunkerService,
    @Inject(OBJECT_STORAGE_PORT) private readonly objectStorage: ObjectStoragePort,
    @Inject(DOCUMENT_PARSER_PORT) private readonly documentParser: DocumentParserPort,
    @Inject(EMBEDDING_PROVIDER_PORT) private readonly embeddings: EmbeddingProviderPort,
    @Inject(CREDENTIAL_VAULT_PORT) private readonly vault: CredentialVaultPort,
    @Inject(OUTBOX_JOB_PORT) private readonly outboxJobPort: OutboxJobPort,
  ) {}

  /**
   * Runs one ingestion attempt. Throws RetryableIngestionError / TerminalIngestionError so the
   * BullMQ processor can choose retry vs UnrecoverableError; the document is only marked
   * `failed` on a terminal error or when the final retry is exhausted.
   */
  async process(payload: IngestJobPayload, attempt: IngestAttemptContext): Promise<void> {
    try {
      await this.run(payload, attempt);
    } catch (error) {
      if (error instanceof IngestionCancelledSignal || isForeignKeyViolation(error)) {
        await this.markJobCancelled(payload);
        return;
      }
      const failure = this.classify(error);
      const isFinalAttempt = attempt.attemptsMade + 1 >= attempt.maxAttempts;
      if (failure.terminal || isFinalAttempt) {
        await this.markFailed(payload, failure.code);
        throw new TerminalIngestionError(failure.code);
      }
      await this.recordRetryableAttempt(payload, failure.code);
      throw new RetryableIngestionError(failure.code);
    }
  }

  private classify(error: unknown): { code: IngestionFailureCode; terminal: boolean } {
    if (error instanceof TerminalIngestionError) {
      return { code: error.failureCode, terminal: true };
    }
    if (error instanceof NormalizedProviderException) {
      switch (error.code) {
        case 'INVALID_API_KEY':
          return { code: 'API_KEY_INVALID', terminal: true };
        case 'QUOTA_EXHAUSTED':
          return { code: 'EMBEDDING_QUOTA_EXHAUSTED', terminal: true };
        case 'CONTENT_FILTERED':
          return { code: 'EMBEDDING_CONTENT_FILTERED', terminal: true };
        case 'RATE_LIMITED':
          return { code: 'EMBEDDING_PROVIDER_RATE_LIMITED', terminal: false };
        case 'PROVIDER_TIMEOUT':
          return { code: 'EMBEDDING_PROVIDER_TIMEOUT', terminal: false };
        default:
          return { code: 'EMBEDDING_PROVIDER_UNAVAILABLE', terminal: false };
      }
    }
    if (error instanceof RetryableIngestionError) {
      return { code: error.failureCode, terminal: false };
    }
    return { code: 'INTERNAL_ERROR', terminal: false };
  }

  private async run(payload: IngestJobPayload, attempt: IngestAttemptContext): Promise<void> {
    const db = this.databaseService.getDb();

    const [row] = await db
      .select({
        status: documents.status,
        format: documents.format,
        objectStorageKey: documents.objectStorageKey,
        embeddingProvider: knowledgeSpaces.embeddingProvider,
        embeddingModel: knowledgeSpaces.embeddingModel,
        spaceDeletingAt: knowledgeSpaces.deletingAt,
      })
      .from(documents)
      .innerJoin(
        knowledgeSpaces,
        and(
          eq(knowledgeSpaces.id, documents.knowledgeSpaceId),
          eq(knowledgeSpaces.ownerUserId, documents.ownerUserId),
        ),
      )
      .where(
        and(
          eq(documents.id, payload.documentId),
          eq(documents.ownerUserId, payload.ownerUserId),
          eq(documents.knowledgeSpaceId, payload.spaceId),
        ),
      )
      .limit(1);

    if (!row || row.status === 'deleting' || row.status === 'deleted' || row.spaceDeletingAt) {
      throw new IngestionCancelledSignal();
    }
    if (row.status === 'indexed') {
      await this.completeJob(payload);
      return;
    }
    if (row.status === 'failed' || row.status === 'uploaded') {
      // A stale relay of an older job must never resurrect a failed or unfinalized document.
      throw new IngestionCancelledSignal();
    }

    await db
      .update(ingestionJobs)
      .set({
        status: 'running',
        attempts: attempt.attemptsMade + 1,
        startedAt: sql`COALESCE(${ingestionJobs.startedAt}, now())`,
        updatedAt: new Date(),
      })
      .where(eq(ingestionJobs.id, payload.ingestionJobId));

    const model = row.embeddingModel as EmbeddingModelId;
    const provider = row.embeddingProvider as AiProviderId;

    const [existingChunk] = await db
      .select({ id: documentChunks.id })
      .from(documentChunks)
      .where(eq(documentChunks.documentId, payload.documentId))
      .limit(1);

    const resumeAtEmbedding = row.status === 'embedding' && existingChunk !== undefined;
    const format = row.format as SupportedSourceFormat;
    if (!resumeAtEmbedding) {
      await this.extractAndChunk(payload, row.objectStorageKey, format);
    }

    await this.embedMissingChunks(payload, provider, model);
    await this.finishIndexing(payload, format);
  }

  private async guardedTransition(
    payload: IngestJobPayload,
    from: readonly string[],
    to: string,
    progressPercent?: number,
  ): Promise<void> {
    const db = this.databaseService.getDb();
    const updated = await db
      .update(documents)
      .set({ status: to, updatedAt: new Date() })
      .where(
        and(
          eq(documents.id, payload.documentId),
          eq(documents.ownerUserId, payload.ownerUserId),
          inArray(documents.status, [...from]),
          sql`EXISTS (SELECT 1 FROM knowledge_spaces ks WHERE ks.id = ${documents.knowledgeSpaceId} AND ks.deleting_at IS NULL)`,
        ),
      )
      .returning({ id: documents.id });
    if (updated.length === 0) {
      throw new IngestionCancelledSignal();
    }
    if (progressPercent !== undefined) {
      await db
        .update(ingestionJobs)
        .set({
          progressPercent: sql`GREATEST(${ingestionJobs.progressPercent}, ${progressPercent})`,
          updatedAt: new Date(),
        })
        .where(eq(ingestionJobs.id, payload.ingestionJobId));
    }
  }

  private async extractAndChunk(
    payload: IngestJobPayload,
    objectKey: string,
    format: SupportedSourceFormat,
  ): Promise<void> {
    await this.guardedTransition(
      payload,
      ['queued', 'extracting', 'chunking', 'embedding'],
      'extracting',
      15,
    );

    const tempDir = await mkdtemp(join(tmpdir(), 'ai-companion-ingest-'));
    const tempFile = join(tempDir, `source.${format}`);

    if (format === 'pdf' || format === 'epub') {
      let parseOutcome;
      try {
        try {
          await this.objectStorage.downloadObjectToTempFile(objectKey, tempFile);
        } catch {
          throw new RetryableIngestionError('STORAGE_READ_FAILED');
        }

        parseOutcome = await this.documentParser.parseFromTempFile({
          tempFilePath: tempFile,
          format,
          maxPages: SYSTEM_LIMITS.maxBookPages,
          maxExtractedChars: SYSTEM_LIMITS.maxExtractedChars,
          timeoutMs: SYSTEM_LIMITS.parserTimeoutMs,
        });
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }

      if (parseOutcome.status === 'rejected') {
        if (parseOutcome.failureCode === 'PARSER_TIMEOUT') {
          throw new RetryableIngestionError('PARSER_TIMEOUT');
        }
        throw new TerminalIngestionError(parseOutcome.failureCode);
      }

      await this.guardedTransition(payload, ['extracting'], 'chunking', 35);

      const bookChunks = this.chunker.chunkBookSegments(parseOutcome.segments);
      if (bookChunks.length === 0) {
        throw new TerminalIngestionError('EMPTY_DOCUMENT');
      }

      const db = this.databaseService.getDb();
      await db.transaction(async (tx) => {
        await tx.delete(documentChunks).where(eq(documentChunks.documentId, payload.documentId));
        for (let i = 0; i < bookChunks.length; i += 200) {
          const slice = bookChunks.slice(i, i + 200);
          await tx.insert(documentChunks).values(
            slice.map((chunk) => ({
              id: createEntityId(),
              documentId: payload.documentId,
              knowledgeSpaceId: payload.spaceId,
              ownerUserId: payload.ownerUserId,
              ordinal: chunk.ordinal,
              content: chunk.content,
              normalizedContent: normalizeArabicSearchText(chunk.content),
              tokenCount: chunk.tokenCount,
              pageNumber: chunk.pageNumber,
              sectionPath: chunk.sectionPath,
              charStart: chunk.charStart,
              charEnd: chunk.charEnd,
              metadata: {
                chapterIndex: chunk.chapterIndex,
                chapterTitle: chunk.chapterTitle,
                pageEnd: chunk.pageEnd,
                spineHref: chunk.spineHref,
              },
            })),
          );
        }
        const moved = await tx
          .update(documents)
          .set({
            status: 'embedding',
            title: parseOutcome.title,
            author: parseOutcome.author,
            pageCount: parseOutcome.totalPages,
            chapterCount: parseOutcome.chapterCount,
            language: parseOutcome.detectedLanguage,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(documents.id, payload.documentId),
              eq(documents.ownerUserId, payload.ownerUserId),
              eq(documents.status, 'chunking'),
            ),
          )
          .returning({ id: documents.id });
        if (moved.length === 0) {
          throw new IngestionCancelledSignal();
        }
        await tx
          .update(ingestionJobs)
          .set({
            progressPercent: sql`GREATEST(${ingestionJobs.progressPercent}, 40)`,
            updatedAt: new Date(),
          })
          .where(eq(ingestionJobs.id, payload.ingestionJobId));
      });
      return;
    }

    let normalizedText: string;
    try {
      try {
        await this.objectStorage.downloadObjectToTempFile(objectKey, tempFile);
      } catch {
        throw new RetryableIngestionError('STORAGE_READ_FAILED');
      }
      // Re validate server side: finalize already did, but the worker is the last line of defense.
      const validation = await this.validationService.validateNoteFile(
        tempFile,
        SYSTEM_LIMITS.maxTextNoteBytes,
      );
      if (!validation.ok) {
        throw new TerminalIngestionError(validation.failureCode);
      }
      normalizedText = validation.normalizedText;
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }

    await this.guardedTransition(payload, ['extracting'], 'chunking', 35);

    const language = detectDocumentLanguage(normalizedText);
    const chunks = this.chunker.chunk(normalizedText, format);
    if (chunks.length === 0) {
      throw new TerminalIngestionError('EMPTY_DOCUMENT');
    }

    const db = this.databaseService.getDb();
    await db.transaction(async (tx) => {
      // Replace chunks atomically so a retry never leaves a half written chunk set behind.
      await tx.delete(documentChunks).where(eq(documentChunks.documentId, payload.documentId));
      for (let i = 0; i < chunks.length; i += 200) {
        const slice = chunks.slice(i, i + 200);
        await tx.insert(documentChunks).values(
          slice.map((chunk) => ({
            id: createEntityId(),
            documentId: payload.documentId,
            knowledgeSpaceId: payload.spaceId,
            ownerUserId: payload.ownerUserId,
            ordinal: chunk.ordinal,
            content: chunk.content,
            normalizedContent: normalizeArabicSearchText(chunk.content),
            tokenCount: chunk.tokenCount,
            pageNumber: null,
            sectionPath: chunk.sectionPath,
            charStart: chunk.charStart,
            charEnd: chunk.charEnd,
            metadata: {
              lineStart: chunk.lineStart,
              lineEnd: chunk.lineEnd,
              headingLevel: chunk.headingLevel,
            },
          })),
        );
      }
      const moved = await tx
        .update(documents)
        .set({ status: 'embedding', language, updatedAt: new Date() })
        .where(
          and(
            eq(documents.id, payload.documentId),
            eq(documents.ownerUserId, payload.ownerUserId),
            eq(documents.status, 'chunking'),
          ),
        )
        .returning({ id: documents.id });
      if (moved.length === 0) {
        throw new IngestionCancelledSignal();
      }
      await tx
        .update(ingestionJobs)
        .set({
          progressPercent: sql`GREATEST(${ingestionJobs.progressPercent}, 40)`,
          updatedAt: new Date(),
        })
        .where(eq(ingestionJobs.id, payload.ingestionJobId));
    });
  }

  private async resolveCredential(
    ownerUserId: string,
    provider: AiProviderId,
  ): Promise<{ credential: ResolvedAiCredential }> {
    const aiMode = this.config.get('AI_PROVIDER_MODE', { infer: true });
    const db = this.databaseService.getDb();

    const [profile] = await db
      .select({ activeQuotaMode: userProfiles.activeQuotaMode })
      .from(userProfiles)
      .where(eq(userProfiles.userId, ownerUserId))
      .limit(1);
    const quotaMode = profile?.activeQuotaMode === 'managed' ? 'managed' : 'byok';

    if (aiMode === 'stub') {
      return { credential: { quotaMode, provider, apiKey: 'stub_non_network_credential' } };
    }

    const [keyRow] = await db
      .select()
      .from(userApiKeys)
      .where(
        and(
          eq(userApiKeys.ownerUserId, ownerUserId),
          eq(userApiKeys.provider, provider),
          eq(userApiKeys.healthStatus, 'active'),
        ),
      )
      .limit(1);

    if (keyRow) {
      const apiKey = await this.vault.decryptByokSecret({
        userId: ownerUserId,
        keyRecordId: keyRow.id,
        provider,
        envelope: {
          masterKeyVersion: keyRow.masterKeyVersion,
          wrappedDekBase64: keyRow.wrappedDekBase64,
          dekWrapIvBase64: keyRow.dekWrapIvBase64,
          dekWrapAuthTagBase64: keyRow.dekWrapAuthTagBase64,
          ciphertextBase64: keyRow.ciphertextBase64,
          payloadIvBase64: keyRow.payloadIvBase64,
          payloadAuthTagBase64: keyRow.payloadAuthTagBase64,
        },
      });
      return { credential: { quotaMode: 'byok', provider, apiKey, keyRecordId: keyRow.id } };
    }

    if (quotaMode === 'managed') {
      const serverKey =
        provider === 'openai'
          ? this.config.get('OPENAI_API_KEY', { infer: true })
          : this.config.get('GEMINI_API_KEY', { infer: true });
      if (serverKey) {
        return { credential: { quotaMode: 'managed', provider, apiKey: serverKey } };
      }
    }
    throw new TerminalIngestionError('API_KEY_REQUIRED');
  }

  private async embedMissingChunks(
    payload: IngestJobPayload,
    provider: AiProviderId,
    model: EmbeddingModelId,
  ): Promise<void> {
    const db = this.databaseService.getDb();
    const { credential } = await this.resolveCredential(payload.ownerUserId, provider);
    const controller = new AbortController();

    const [totalRow] = await db
      .select({ totalChunks: count() })
      .from(documentChunks)
      .where(
        and(
          eq(documentChunks.documentId, payload.documentId),
          eq(documentChunks.ownerUserId, payload.ownerUserId),
        ),
      );
    const totalChunks = Math.max(1, Number(totalRow?.totalChunks ?? 1));

    for (;;) {
      const pending = await db
        .select({
          id: documentChunks.id,
          ordinal: documentChunks.ordinal,
          content: documentChunks.content,
          sectionPath: documentChunks.sectionPath,
          tokenCount: documentChunks.tokenCount,
        })
        .from(documentChunks)
        .where(
          and(
            eq(documentChunks.documentId, payload.documentId),
            eq(documentChunks.ownerUserId, payload.ownerUserId),
            notExists(
              db
                .select({ one: sql`1` })
                .from(documentChunkEmbeddings)
                .where(
                  and(
                    eq(documentChunkEmbeddings.chunkId, documentChunks.id),
                    eq(documentChunkEmbeddings.embeddingModel, model),
                  ),
                ),
            ),
          ),
        )
        .orderBy(asc(documentChunks.ordinal))
        .limit(SYSTEM_LIMITS.embeddingBatchSize);

      const first = pending[0];
      if (!first) {
        return;
      }

      const result = await this.embeddings.embedBatch({
        credential,
        model,
        purpose: 'document',
        texts: pending.map((c) => (c.sectionPath ? `${c.sectionPath}\n\n${c.content}` : c.content)),
        signal: controller.signal,
      });

      // Stable per batch key: committed batches never shrink, so the first pending ordinal is
      // always a multiple of the batch size and a retry reuses the same idempotency key.
      const batchIndex = Math.floor(first.ordinal / SYSTEM_LIMITS.embeddingBatchSize);
      const inputTokens =
        result.inputTokens > 0
          ? result.inputTokens
          : pending.reduce((sum, c) => sum + c.tokenCount, 0);
      const estimatedMicroUsd =
        credential.quotaMode === 'managed'
          ? Math.round(inputTokens * MICRO_USD_PER_TOKEN[provider])
          : 0;

      const lastOrdinalInBatch = pending[pending.length - 1]?.ordinal ?? first.ordinal;
      const embeddedChunks = Math.min(totalChunks, lastOrdinalInBatch + 1);
      const progressPercent = Math.min(95, 40 + Math.floor((55 * embeddedChunks) / totalChunks));

      await db.transaction(async (tx) => {
        await tx
          .insert(documentChunkEmbeddings)
          .values(
            pending.map((chunk, index) => ({
              id: createEntityId(),
              chunkId: chunk.id,
              documentId: payload.documentId,
              knowledgeSpaceId: payload.spaceId,
              ownerUserId: payload.ownerUserId,
              embeddingProvider: provider,
              embeddingModel: model,
              // pgvector accepts the bracketed text form through drizzle's vector mapping.
              embedding: result.vectors[index] as number[],
            })),
          )
          .onConflictDoNothing({
            target: [documentChunkEmbeddings.chunkId, documentChunkEmbeddings.embeddingModel],
          });
        await tx
          .insert(usageLedger)
          .values({
            id: createEntityId(),
            ownerUserId: payload.ownerUserId,
            operation: 'embedding',
            quotaMode: credential.quotaMode,
            provider,
            model,
            referenceId: payload.documentId,
            inputTokens,
            outputTokens: 0,
            estimatedMicroUsd,
            idempotencyKey: `embed_${payload.ingestionJobId}_batch_${batchIndex}`,
          })
          .onConflictDoNothing({ target: usageLedger.idempotencyKey });
        await tx
          .update(ingestionJobs)
          .set({
            progressPercent: sql`GREATEST(${ingestionJobs.progressPercent}, ${progressPercent})`,
            updatedAt: new Date(),
          })
          .where(eq(ingestionJobs.id, payload.ingestionJobId));
      });
    }
  }

  private async finishIndexing(
    payload: IngestJobPayload,
    format: SupportedSourceFormat,
  ): Promise<void> {
    const db = this.databaseService.getDb();
    let stagedPush = false;

    await db.transaction(async (tx) => {
      const now = new Date();
      const updated = await tx
        .update(documents)
        .set({ status: 'indexed', indexedAt: now, failureCode: null, updatedAt: now })
        .where(
          and(
            eq(documents.id, payload.documentId),
            eq(documents.ownerUserId, payload.ownerUserId),
            eq(documents.status, 'embedding'),
          ),
        )
        .returning({ id: documents.id });
      if (updated.length === 0) {
        throw new IngestionCancelledSignal();
      }
      await tx
        .update(ingestionJobs)
        .set({
          status: 'completed',
          progressPercent: 100,
          completedAt: now,
          lastErrorCode: null,
          updatedAt: now,
        })
        .where(eq(ingestionJobs.id, payload.ingestionJobId));

      if (format === 'pdf' || format === 'epub') {
        await tx
          .insert(outboxJobs)
          .values({
            id: createEntityId(),
            ownerUserId: payload.ownerUserId,
            topic: 'notification.push',
            deduplicationJobId: `notification.push_doc_${payload.ingestionJobId}`,
            payload: {
              documentId: payload.documentId,
              spaceId: payload.spaceId,
              ownerUserId: payload.ownerUserId,
              outcome: 'indexed',
              failureCode: null,
            },
            status: 'pending',
          })
          .onConflictDoNothing({ target: outboxJobs.deduplicationJobId });
        stagedPush = true;
      }
    });

    if (stagedPush) {
      await this.outboxJobPort.triggerImmediateRelaySweep().catch(() => undefined);
    }
  }

  private async completeJob(payload: IngestJobPayload): Promise<void> {
    await this.databaseService
      .getDb()
      .update(ingestionJobs)
      .set({
        status: 'completed',
        progressPercent: 100,
        completedAt: new Date(),
        lastErrorCode: null,
        updatedAt: new Date(),
      })
      .where(eq(ingestionJobs.id, payload.ingestionJobId));
  }

  private async markJobCancelled(payload: IngestJobPayload): Promise<void> {
    await this.databaseService
      .getDb()
      .update(ingestionJobs)
      .set({ status: 'cancelled', completedAt: new Date(), updatedAt: new Date() })
      .where(eq(ingestionJobs.id, payload.ingestionJobId))
      .catch(() => undefined);
    this.logger.log({ msg: 'ingestion cancelled', documentId: payload.documentId });
  }

  private async recordRetryableAttempt(
    payload: IngestJobPayload,
    code: IngestionFailureCode,
  ): Promise<void> {
    await this.databaseService
      .getDb()
      .update(ingestionJobs)
      .set({ lastErrorCode: code, updatedAt: new Date() })
      .where(eq(ingestionJobs.id, payload.ingestionJobId));
    this.logger.warn({
      msg: 'ingestion attempt failed, will retry',
      documentId: payload.documentId,
      failureCode: code,
    });
  }

  /**
   * WHY INVALID-FILE TERMINAL FAILURES RELEASE STORAGE AND STAGE r2_only PURGE ATOMICALLY:
   * Rejecting a 50 MB scanned PDF or ZIP bomb can never succeed on retry. Inside one
   * quota_balances FOR UPDATE transaction we flip documents.storage_accounted = false,
   * decrement storage_bytes_used once, and stage a durable resource.hard-purge (mode: r2_only)
   * outbox row so the rejected object is freed without leaving 50 MB orphans or risking a
   * double decrement when the user later deletes the failed card.
   */
  private async markFailed(payload: IngestJobPayload, code: IngestionFailureCode): Promise<void> {
    const db = this.databaseService.getDb();
    const isInvalidFile = isInvalidFileTerminalIngestionFailureCode(code);
    let shouldWakeOutbox = false;

    await db.transaction(async (tx) => {
      const now = new Date();
      if (isInvalidFile) {
        await tx
          .select({ ownerUserId: quotaBalances.ownerUserId })
          .from(quotaBalances)
          .where(eq(quotaBalances.ownerUserId, payload.ownerUserId))
          .for('update');
      }

      const [existingDoc] = await tx
        .select({
          id: documents.id,
          format: documents.format,
          byteSize: documents.byteSize,
          objectStorageKey: documents.objectStorageKey,
          storageAccounted: documents.storageAccounted,
          status: documents.status,
        })
        .from(documents)
        .where(
          and(
            eq(documents.id, payload.documentId),
            eq(documents.ownerUserId, payload.ownerUserId),
            inArray(documents.status, ['queued', 'extracting', 'chunking', 'embedding']),
          ),
        )
        .for('update')
        .limit(1);

      if (existingDoc) {
        await tx
          .update(documents)
          .set({
            status: 'failed',
            failureCode: code,
            ...(isInvalidFile ? { storageAccounted: false } : {}),
            updatedAt: now,
          })
          .where(eq(documents.id, existingDoc.id));

        if (isInvalidFile) {
          if (existingDoc.storageAccounted) {
            await tx
              .update(quotaBalances)
              .set({
                storageBytesUsed: sql`GREATEST(${quotaBalances.storageBytesUsed} - ${Number(existingDoc.byteSize)}, 0)`,
                updatedAt: now,
              })
              .where(eq(quotaBalances.ownerUserId, payload.ownerUserId));
          }

          await tx
            .insert(outboxJobs)
            .values({
              id: createEntityId(),
              ownerUserId: payload.ownerUserId,
              topic: 'resource.hard-purge',
              deduplicationJobId: `resource.hard-purge_r2_${payload.documentId}`,
              payload: {
                targetType: 'document',
                targetId: payload.documentId,
                documentId: payload.documentId,
                spaceId: payload.spaceId,
                ownerUserId: payload.ownerUserId,
                objectStorageKey: existingDoc.objectStorageKey,
                mode: 'r2_only',
              },
              status: 'pending',
            })
            .onConflictDoNothing({ target: outboxJobs.deduplicationJobId });
          shouldWakeOutbox = true;
        }

        if (existingDoc.format === 'pdf' || existingDoc.format === 'epub') {
          await tx
            .insert(outboxJobs)
            .values({
              id: createEntityId(),
              ownerUserId: payload.ownerUserId,
              topic: 'notification.push',
              deduplicationJobId: `notification.push_doc_${payload.ingestionJobId}`,
              payload: {
                documentId: payload.documentId,
                spaceId: payload.spaceId,
                ownerUserId: payload.ownerUserId,
                outcome: 'failed',
                failureCode: code,
              },
              status: 'pending',
            })
            .onConflictDoNothing({ target: outboxJobs.deduplicationJobId });
          shouldWakeOutbox = true;
        }
      }

      await tx
        .update(ingestionJobs)
        .set({
          status: 'failed',
          lastErrorCode: code,
          completedAt: now,
          updatedAt: now,
        })
        .where(eq(ingestionJobs.id, payload.ingestionJobId));
    });

    if (shouldWakeOutbox) {
      await this.outboxJobPort.triggerImmediateRelaySweep().catch(() => undefined);
    }

    this.logger.warn({
      msg: 'ingestion failed',
      documentId: payload.documentId,
      failureCode: code,
    });
  }
}
