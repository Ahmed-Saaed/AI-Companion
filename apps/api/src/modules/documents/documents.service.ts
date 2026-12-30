/**
 * WHY DocumentsService LOCKS quota_balances AND USES TRANSACTIONAL OUTBOX:
 * 1. Locking the user's 1:1 quota_balances row with SELECT ... FOR UPDATE serializes
 *    concurrent upload-url, finalize, quick-note, and retry requests around the 5 active
 *    documents cap and storage_bytes_used limit so parallel requests can never oversubscribe.
 * 2. Quick notes upload raw UTF-8 bytes to private R2 BEFORE opening the FOR UPDATE
 *    transaction (and delete the R2 object on rollback) so PostgreSQL row locks are never
 *    held across external object-storage network calls.
 * 3. DELETE computes storageCounted via EXISTS(SELECT 1 FROM ingestion_jobs WHERE document_id = $1)
 *    in the same transaction that transitions status -> 'deleting', guaranteeing pre-queue
 *    failed or cancelled 'uploaded' documents never decrement storage_bytes_used below zero.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ACTIVE_DOCUMENT_INGESTION_STATES,
  createEntityId,
  createQuickNoteResponseSchema,
  createUploadUrlResponseSchema,
  deleteDocumentResponseSchema,
  documentChunkPreviewDtoSchema,
  documentDetailDtoSchema,
  documentDetailResponseSchema,
  documentDtoSchema,
  finalizeUploadResponseSchema,
  getDeterministicDocumentMimeType,
  isRetryableIngestionFailureCode,
  listDocumentChunksResponseSchema,
  listDocumentsResponseSchema,
  normalizeDocumentFilename,
  retryDocumentResponseSchema,
  SYSTEM_LIMITS,
  type CreateQuickNoteRequest,
  type CreateQuickNoteResponse,
  type CreateUploadUrlRequest,
  type CreateUploadUrlResponse,
  type DeleteDocumentResponse,
  type DocumentDetailResponse,
  type DocumentDto,
  type FinalizeUploadRequest,
  type FinalizeUploadResponse,
  type ListDocumentChunksQuery,
  type ListDocumentChunksResponse,
  type ListDocumentsQuery,
  type ListDocumentsResponse,
  type RetryDocumentResponse,
} from '@ai-companion/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  notInArray,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import {
  deletionJobs,
  documentChunks,
  documents,
  ingestionJobs,
  knowledgeSpaces,
  outboxJobs,
  quotaBalances,
} from '../../infrastructure/database/schema/index.js';
import {
  OBJECT_STORAGE_PORT,
  OUTBOX_JOB_PORT,
  type ObjectStoragePort,
  type OutboxJobPort,
} from '../../infrastructure/ports/index.js';
import { IngestionValidationService } from './ingestion-validation.service.js';

const documentCursorPayloadSchema = z.object({
  createdAtUs: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  id: z.string().uuid(),
});

type DocumentCursorPayload = z.infer<typeof documentCursorPayloadSchema>;

function encodeDocumentCursor(payload: DocumentCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeDocumentCursor(rawCursor: string): DocumentCursorPayload {
  try {
    const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(decoded);
    return documentCursorPayloadSchema.parse(parsed);
  } catch {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Invalid pagination cursor',
    });
  }
}

interface RawDocumentRow {
  readonly id: string;
  readonly knowledgeSpaceId: string;
  readonly originalFilename: string;
  readonly title: string | null;
  readonly author: string | null;
  readonly format: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly contentHash: string;
  readonly status: string;
  readonly pageCount: number | null;
  readonly chapterCount: number | null;
  readonly latestJobProgressPercent?: number | null;
  readonly language: string | null;
  readonly failureCode: string | null;
  readonly indexedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const DOCUMENT_SELECT_FIELDS = {
  id: documents.id,
  knowledgeSpaceId: documents.knowledgeSpaceId,
  originalFilename: documents.originalFilename,
  title: documents.title,
  author: documents.author,
  format: documents.format,
  mimeType: documents.mimeType,
  byteSize: documents.byteSize,
  contentHash: documents.contentHash,
  status: documents.status,
  pageCount: documents.pageCount,
  chapterCount: documents.chapterCount,
  language: documents.language,
  failureCode: documents.failureCode,
  indexedAt: documents.indexedAt,
  createdAt: documents.createdAt,
  updatedAt: documents.updatedAt,
} as const;

function toDocumentDto(row: RawDocumentRow): DocumentDto {
  return documentDtoSchema.parse({
    id: row.id,
    knowledgeSpaceId: row.knowledgeSpaceId,
    originalFilename: row.originalFilename,
    title: row.title,
    author: row.author,
    format: row.format,
    mimeType: row.mimeType,
    byteSize: Number(row.byteSize),
    contentHash: row.contentHash,
    status: row.status,
    pageCount: row.pageCount === null ? null : Number(row.pageCount),
    chapterCount: row.chapterCount === null ? null : Number(row.chapterCount),
    latestJobProgressPercent:
      row.latestJobProgressPercent === undefined || row.latestJobProgressPercent === null
        ? null
        : Number(row.latestJobProgressPercent),
    language: row.language,
    failureCode: row.failureCode,
    indexedAt: row.indexedAt ? row.indexedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

function readOptionalString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function buildObjectStorageKey(
  ownerUserId: string,
  spaceId: string,
  documentId: string,
  normalizedFilename: string,
): string {
  return `users/${ownerUserId}/spaces/${spaceId}/docs/${documentId}/${normalizedFilename}`;
}

function readOptionalInt(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly validationService: IngestionValidationService,
    @Inject(OBJECT_STORAGE_PORT) private readonly objectStorage: ObjectStoragePort,
    @Inject(OUTBOX_JOB_PORT) private readonly outboxJobPort: OutboxJobPort,
  ) {}

  private async assertOwnedSpace(
    userId: string,
    spaceId: string,
    options?: { readonly requireActive?: boolean },
  ): Promise<{ readonly id: string; readonly archivedAt: Date | null }> {
    const db = this.databaseService.getDb();
    const [space] = await db
      .select({
        id: knowledgeSpaces.id,
        archivedAt: knowledgeSpaces.archivedAt,
      })
      .from(knowledgeSpaces)
      .where(
        and(
          eq(knowledgeSpaces.id, spaceId),
          eq(knowledgeSpaces.ownerUserId, userId),
          isNull(knowledgeSpaces.deletingAt),
        ),
      )
      .limit(1);

    if (!space) {
      throw new NotFoundException({
        code: 'SPACE_NOT_FOUND',
        message: 'Knowledge space not found',
      });
    }

    if (options?.requireActive && space.archivedAt !== null) {
      throw new ConflictException({
        code: 'SPACE_ARCHIVED',
        message:
          'Archived spaces are read only. Restore the space before adding or retrying notes.',
      });
    }

    return space;
  }

  async createUploadUrl(
    userId: string,
    spaceId: string,
    input: CreateUploadUrlRequest,
  ): Promise<CreateUploadUrlResponse> {
    await this.assertOwnedSpace(userId, spaceId, { requireActive: true });

    const normalizedFilename = normalizeDocumentFilename(input.originalFilename, input.format);
    const mimeType = getDeterministicDocumentMimeType(input.format);
    const documentId = createEntityId();
    const objectStorageKey = buildObjectStorageKey(userId, spaceId, documentId, normalizedFilename);

    const created = await this.databaseService.withTransaction(async (tx) => {
      const [quota] = await tx
        .select({
          storageBytesUsed: quotaBalances.storageBytesUsed,
          storageBytesLimit: quotaBalances.storageBytesLimit,
        })
        .from(quotaBalances)
        .where(eq(quotaBalances.ownerUserId, userId))
        .for('update');

      if (!quota) {
        throw new NotFoundException({
          code: 'SPACE_NOT_FOUND',
          message: 'Account quota record not found',
        });
      }

      const [activeCountRow] = await tx
        .select({ activeCount: count() })
        .from(documents)
        .where(
          and(
            eq(documents.ownerUserId, userId),
            inArray(documents.status, [...ACTIVE_DOCUMENT_INGESTION_STATES]),
          ),
        );

      if (Number(activeCountRow?.activeCount ?? 0) >= SYSTEM_LIMITS.maxActiveDocumentsPerUser) {
        throw new ConflictException({
          code: 'CONCURRENCY_LIMIT_REACHED',
          message: `You can process at most ${SYSTEM_LIMITS.maxActiveDocumentsPerUser} active notes at once. Wait for one to finish before uploading another.`,
        });
      }

      if (Number(quota.storageBytesUsed) + input.byteSize > Number(quota.storageBytesLimit)) {
        throw new ConflictException({
          code: 'QUOTA_EXCEEDED',
          message: 'Uploading this note would exceed your storage quota.',
        });
      }

      if (!input.allowDuplicate) {
        const [duplicate] = await tx
          .select({
            id: documents.id,
            originalFilename: documents.originalFilename,
            status: documents.status,
            createdAt: documents.createdAt,
          })
          .from(documents)
          .where(
            and(
              eq(documents.ownerUserId, userId),
              eq(documents.knowledgeSpaceId, spaceId),
              eq(documents.contentHash, input.contentHash),
              notInArray(documents.status, ['deleting', 'deleted']),
            ),
          )
          .orderBy(desc(documents.createdAt))
          .limit(1);

        if (duplicate) {
          throw new ConflictException({
            code: 'DUPLICATE_DOCUMENT',
            message: 'A note with identical content already exists in this space.',
            details: {
              existingDocument: {
                id: duplicate.id,
                originalFilename: duplicate.originalFilename,
                status: duplicate.status,
                createdAt: duplicate.createdAt.toISOString(),
              },
            },
          });
        }
      }

      const [inserted] = await tx
        .insert(documents)
        .values({
          id: documentId,
          knowledgeSpaceId: spaceId,
          ownerUserId: userId,
          originalFilename: input.originalFilename,
          normalizedFilename,
          format: input.format,
          mimeType,
          byteSize: input.byteSize,
          objectStorageKey,
          contentHash: input.contentHash,
          status: 'uploaded',
          pageCount: null,
        })
        .returning(DOCUMENT_SELECT_FIELDS);

      if (!inserted) {
        throw new Error('Failed to create uploaded document row');
      }

      return inserted;
    });

    const upload = await this.objectStorage.createPresignedUpload({
      objectKey: objectStorageKey,
      contentType: mimeType,
      exactByteLength: input.byteSize,
      expiresInSeconds: SYSTEM_LIMITS.presignedUploadExpiresSeconds,
    });

    return createUploadUrlResponseSchema.parse({
      document: toDocumentDto(created),
      upload,
    });
  }

  async finalizeUpload(
    userId: string,
    spaceId: string,
    documentId: string,
    input: FinalizeUploadRequest = {},
  ): Promise<FinalizeUploadResponse> {
    await this.assertOwnedSpace(userId, spaceId, { requireActive: true });

    const db = this.databaseService.getDb();
    const [doc] = await db
      .select({
        ...DOCUMENT_SELECT_FIELDS,
        objectStorageKey: documents.objectStorageKey,
      })
      .from(documents)
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.ownerUserId, userId),
          eq(documents.knowledgeSpaceId, spaceId),
          notInArray(documents.status, ['deleting', 'deleted']),
        ),
      )
      .limit(1);

    if (!doc) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'Document not found',
      });
    }

    if (
      doc.status === 'queued' ||
      doc.status === 'extracting' ||
      doc.status === 'chunking' ||
      doc.status === 'embedding' ||
      doc.status === 'indexed'
    ) {
      return finalizeUploadResponseSchema.parse({ document: toDocumentDto(doc) });
    }

    if (doc.status !== 'uploaded') {
      throw new ConflictException({
        code: 'INVALID_STATE_TRANSITION',
        message: `Document in state '${doc.status}' cannot be finalized`,
      });
    }

    const failAndPurgeInvalidUpload = async (
      failureCode:
        'FILE_TOO_LARGE' | 'EMPTY_DOCUMENT' | 'INVALID_FILE_SIGNATURE' | 'INVALID_UTF8_ENCODING',
    ): Promise<never> => {
      await db
        .update(documents)
        .set({
          status: 'failed',
          failureCode,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(documents.id, documentId),
            eq(documents.ownerUserId, userId),
            eq(documents.knowledgeSpaceId, spaceId),
            eq(documents.status, 'uploaded'),
          ),
        );
      await this.objectStorage.deleteObject(doc.objectStorageKey);
      throw new UnprocessableEntityException({
        code: 'UPLOAD_INVALID',
        message: `Uploaded source failed validation (${failureCode})`,
        details: { failureCode },
      });
    };

    let validatedByteSize: number;
    let validatedContentHash: string;

    if (doc.format === 'pdf' || doc.format === 'epub') {
      // Stream R2/MinIO in O(1) memory chunks to read leading 512 magic bytes + SHA256
      // while aborting immediately if actual bytes exceed the 50 MB book cap.
      const snapshot = await this.objectStorage.inspectAndHashObject(
        doc.objectStorageKey,
        512,
        SYSTEM_LIMITS.maxFileBytes,
      );

      if (!snapshot.exists) {
        throw new ConflictException({
          code: 'UPLOAD_NOT_FOUND',
          message:
            'Uploaded file was not found in private storage yet. Retry upload before finalizing.',
        });
      }

      const headerValidation = this.validationService.validateBookHeader(
        doc.format,
        snapshot.byteLength,
        snapshot.headerBytes,
        SYSTEM_LIMITS.maxFileBytes,
      );

      if (!headerValidation.ok) {
        return failAndPurgeInvalidUpload(headerValidation.failureCode);
      }

      validatedByteSize = snapshot.byteLength;
      validatedContentHash = snapshot.contentHash;
    } else {
      const headerSnapshot = await this.objectStorage.inspectUploadedObjectHeader(
        doc.objectStorageKey,
        64,
      );

      if (!headerSnapshot.exists) {
        throw new ConflictException({
          code: 'UPLOAD_NOT_FOUND',
          message:
            'Uploaded file was not found in private storage yet. Retry upload before finalizing.',
        });
      }

      if (headerSnapshot.byteLength > SYSTEM_LIMITS.maxTextNoteBytes) {
        return failAndPurgeInvalidUpload('FILE_TOO_LARGE');
      }

      if (headerSnapshot.byteLength === 0) {
        return failAndPurgeInvalidUpload('EMPTY_DOCUMENT');
      }

      const tempDir = await mkdtemp(join(tmpdir(), 'ai-companion-finalize-'));
      const tempFilePath = join(tempDir, 'payload.bin');
      let validation;
      try {
        await this.objectStorage.downloadObjectToTempFile(doc.objectStorageKey, tempFilePath);
        validation = await this.validationService.validateNoteFile(
          tempFilePath,
          SYSTEM_LIMITS.maxTextNoteBytes,
        );
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }

      if (!validation.ok) {
        return failAndPurgeInvalidUpload(validation.failureCode);
      }

      validatedByteSize = validation.byteSize;
      validatedContentHash = validation.contentHash;
    }

    // Unconditionally check active duplicates on the authoritative R2 SHA256 (closing
    // concurrent upload-url races). Keep status='uploaded' and R2 intact on 409 so the
    // user can confirm allowDuplicate: true and retry finalize without re-uploading.
    if (!input.allowDuplicate) {
      const [duplicate] = await db
        .select({
          id: documents.id,
          originalFilename: documents.originalFilename,
          status: documents.status,
          createdAt: documents.createdAt,
        })
        .from(documents)
        .where(
          and(
            eq(documents.ownerUserId, userId),
            eq(documents.knowledgeSpaceId, spaceId),
            eq(documents.contentHash, validatedContentHash),
            ne(documents.id, documentId),
            notInArray(documents.status, ['deleting', 'deleted']),
          ),
        )
        .orderBy(desc(documents.createdAt))
        .limit(1);

      if (duplicate) {
        throw new ConflictException({
          code: 'DUPLICATE_DOCUMENT',
          message: 'A source with identical content already exists in this space.',
          details: {
            existingDocument: {
              id: duplicate.id,
              originalFilename: duplicate.originalFilename,
              status: duplicate.status,
              createdAt: duplicate.createdAt.toISOString(),
            },
          },
        });
      }
    }

    const finalized = await this.databaseService.withTransaction(async (tx) => {
      const [quota] = await tx
        .select({
          storageBytesUsed: quotaBalances.storageBytesUsed,
          storageBytesLimit: quotaBalances.storageBytesLimit,
        })
        .from(quotaBalances)
        .where(eq(quotaBalances.ownerUserId, userId))
        .for('update');

      if (!quota) {
        throw new NotFoundException({
          code: 'DOCUMENT_NOT_FOUND',
          message: 'Account quota record not found',
        });
      }

      if (Number(quota.storageBytesUsed) + validatedByteSize > Number(quota.storageBytesLimit)) {
        throw new ConflictException({
          code: 'QUOTA_EXCEEDED',
          message: 'Finalizing this file would exceed your storage quota.',
        });
      }

      const now = new Date();
      const [updated] = await tx
        .update(documents)
        .set({
          status: 'queued',
          byteSize: validatedByteSize,
          contentHash: validatedContentHash,
          storageAccounted: true,
          failureCode: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(documents.id, documentId),
            eq(documents.ownerUserId, userId),
            eq(documents.knowledgeSpaceId, spaceId),
            eq(documents.status, 'uploaded'),
          ),
        )
        .returning(DOCUMENT_SELECT_FIELDS);

      if (!updated) {
        // Concurrent finalize or delete beat us; check if already queued/indexed for idempotency.
        const [current] = await tx
          .select(DOCUMENT_SELECT_FIELDS)
          .from(documents)
          .where(
            and(
              eq(documents.id, documentId),
              eq(documents.ownerUserId, userId),
              eq(documents.knowledgeSpaceId, spaceId),
            ),
          )
          .limit(1);

        if (
          current &&
          (current.status === 'queued' ||
            current.status === 'extracting' ||
            current.status === 'chunking' ||
            current.status === 'embedding' ||
            current.status === 'indexed')
        ) {
          return { doc: current, shouldWake: false };
        }

        throw new ConflictException({
          code: 'INVALID_STATE_TRANSITION',
          message: 'Document state changed concurrently during finalization',
        });
      }

      await tx
        .update(quotaBalances)
        .set({
          storageBytesUsed: sql`${quotaBalances.storageBytesUsed} + ${validatedByteSize}`,
          updatedAt: now,
        })
        .where(eq(quotaBalances.ownerUserId, userId));

      const ingestionJobId = createEntityId();
      await tx.insert(ingestionJobs).values({
        id: ingestionJobId,
        documentId,
        knowledgeSpaceId: spaceId,
        ownerUserId: userId,
        jobType: 'ingest',
        status: 'queued',
        progressPercent: 0,
      });

      await tx.insert(outboxJobs).values({
        id: createEntityId(),
        ownerUserId: userId,
        topic: 'document.ingest',
        deduplicationJobId: `document.ingest_${ingestionJobId}`,
        payload: {
          documentId,
          spaceId,
          ingestionJobId,
          ownerUserId: userId,
        },
        status: 'pending',
      });

      return { doc: { ...updated, latestJobProgressPercent: 0 }, shouldWake: true };
    });

    if (finalized.shouldWake) {
      await this.outboxJobPort.triggerImmediateRelaySweep();
    }

    return finalizeUploadResponseSchema.parse({ document: toDocumentDto(finalized.doc) });
  }

  async createQuickNote(
    userId: string,
    spaceId: string,
    input: CreateQuickNoteRequest,
  ): Promise<CreateQuickNoteResponse> {
    await this.assertOwnedSpace(userId, spaceId, { requireActive: true });

    const rawBytes = Buffer.from(input.content, 'utf8');
    const validation = this.validationService.validateNoteBytes(
      rawBytes,
      SYSTEM_LIMITS.maxQuickNoteBytes,
    );

    if (!validation.ok) {
      throw new UnprocessableEntityException({
        code: 'UPLOAD_INVALID',
        message: `Quick note failed validation (${validation.failureCode})`,
        details: { failureCode: validation.failureCode },
      });
    }

    const originalFilename = `${input.title}.md`;
    const normalizedFilename = normalizeDocumentFilename(originalFilename, 'md');
    const mimeType = getDeterministicDocumentMimeType('md');
    const documentId = createEntityId();
    const objectStorageKey = buildObjectStorageKey(userId, spaceId, documentId, normalizedFilename);

    // Upload raw UTF-8 bytes to private R2 outside the FOR UPDATE transaction so database
    // locks are never held across external storage I/O. Any DB failure cleans up the object.
    await this.objectStorage.putObjectBuffer({
      objectKey: objectStorageKey,
      contentType: mimeType,
      body: rawBytes,
    });

    let created: RawDocumentRow;
    try {
      created = await this.databaseService.withTransaction(async (tx) => {
        const [quota] = await tx
          .select({
            storageBytesUsed: quotaBalances.storageBytesUsed,
            storageBytesLimit: quotaBalances.storageBytesLimit,
          })
          .from(quotaBalances)
          .where(eq(quotaBalances.ownerUserId, userId))
          .for('update');

        if (!quota) {
          throw new NotFoundException({
            code: 'SPACE_NOT_FOUND',
            message: 'Account quota record not found',
          });
        }

        const [activeCountRow] = await tx
          .select({ activeCount: count() })
          .from(documents)
          .where(
            and(
              eq(documents.ownerUserId, userId),
              inArray(documents.status, [...ACTIVE_DOCUMENT_INGESTION_STATES]),
            ),
          );

        if (Number(activeCountRow?.activeCount ?? 0) >= SYSTEM_LIMITS.maxActiveDocumentsPerUser) {
          throw new ConflictException({
            code: 'CONCURRENCY_LIMIT_REACHED',
            message: `You can process at most ${SYSTEM_LIMITS.maxActiveDocumentsPerUser} active notes at once.`,
          });
        }

        if (
          Number(quota.storageBytesUsed) + validation.byteSize >
          Number(quota.storageBytesLimit)
        ) {
          throw new ConflictException({
            code: 'QUOTA_EXCEEDED',
            message: 'Saving this quick note would exceed your storage quota.',
          });
        }

        if (!input.allowDuplicate) {
          const [duplicate] = await tx
            .select({
              id: documents.id,
              originalFilename: documents.originalFilename,
              status: documents.status,
              createdAt: documents.createdAt,
            })
            .from(documents)
            .where(
              and(
                eq(documents.ownerUserId, userId),
                eq(documents.knowledgeSpaceId, spaceId),
                eq(documents.contentHash, validation.contentHash),
                notInArray(documents.status, ['deleting', 'deleted']),
              ),
            )
            .orderBy(desc(documents.createdAt))
            .limit(1);

          if (duplicate) {
            throw new ConflictException({
              code: 'DUPLICATE_DOCUMENT',
              message: 'A note with identical content already exists in this space.',
              details: {
                existingDocument: {
                  id: duplicate.id,
                  originalFilename: duplicate.originalFilename,
                  status: duplicate.status,
                  createdAt: duplicate.createdAt.toISOString(),
                },
              },
            });
          }
        }

        const now = new Date();
        const [inserted] = await tx
          .insert(documents)
          .values({
            id: documentId,
            knowledgeSpaceId: spaceId,
            ownerUserId: userId,
            originalFilename,
            normalizedFilename,
            format: 'md',
            mimeType,
            byteSize: validation.byteSize,
            objectStorageKey,
            contentHash: validation.contentHash,
            status: 'queued',
            storageAccounted: true,
            pageCount: null,
          })
          .returning(DOCUMENT_SELECT_FIELDS);

        if (!inserted) {
          throw new Error('Failed to create quick note document row');
        }

        await tx
          .update(quotaBalances)
          .set({
            storageBytesUsed: sql`${quotaBalances.storageBytesUsed} + ${validation.byteSize}`,
            updatedAt: now,
          })
          .where(eq(quotaBalances.ownerUserId, userId));

        const ingestionJobId = createEntityId();
        await tx.insert(ingestionJobs).values({
          id: ingestionJobId,
          documentId,
          knowledgeSpaceId: spaceId,
          ownerUserId: userId,
          jobType: 'ingest',
          status: 'queued',
          progressPercent: 0,
        });

        await tx.insert(outboxJobs).values({
          id: createEntityId(),
          ownerUserId: userId,
          topic: 'document.ingest',
          deduplicationJobId: `document.ingest_${ingestionJobId}`,
          payload: {
            documentId,
            spaceId,
            ingestionJobId,
            ownerUserId: userId,
          },
          status: 'pending',
        });

        return inserted;
      });
    } catch (error) {
      await this.objectStorage.deleteObject(objectStorageKey).catch(() => undefined);
      throw error;
    }

    await this.outboxJobPort.triggerImmediateRelaySweep();

    return createQuickNoteResponseSchema.parse({ document: toDocumentDto(created) });
  }

  async listDocuments(
    userId: string,
    spaceId: string,
    query: ListDocumentsQuery,
  ): Promise<ListDocumentsResponse> {
    await this.assertOwnedSpace(userId, spaceId);

    const db = this.databaseService.getDb();
    const cursor = query.cursor ? decodeDocumentCursor(query.cursor) : null;

    const [activeExistsRow] = await db
      .select({
        hasActive: sql<boolean>`EXISTS (
          SELECT 1 FROM documents
          WHERE owner_user_id = ${userId}
            AND knowledge_space_id = ${spaceId}
            AND status IN ('uploaded', 'queued', 'extracting', 'chunking', 'embedding')
        )`,
      })
      .from(sql`(SELECT 1) AS _one`);

    const hasActiveJobs = Boolean(activeExistsRow?.hasActive);

    if (query.status === 'deleting' || query.status === 'deleted') {
      return listDocumentsResponseSchema.parse({
        items: [],
        nextCursor: null,
        hasActiveJobs,
      });
    }

    const conditions = [
      eq(documents.ownerUserId, userId),
      eq(documents.knowledgeSpaceId, spaceId),
      notInArray(documents.status, ['deleting', 'deleted']),
    ];

    if (query.status) {
      conditions.push(eq(documents.status, query.status));
    }

    if (cursor) {
      conditions.push(
        sql`(${documents.createdAt} < ${cursor.createdAtUs}::timestamptz OR (${documents.createdAt} = ${cursor.createdAtUs}::timestamptz AND ${documents.id} < ${cursor.id}::uuid))`,
      );
    }

    const rows = await db
      .select({
        ...DOCUMENT_SELECT_FIELDS,
        // Table-qualify "documents"."id" explicitly because Drizzle emits unqualified "id"
        // for single-table queries, which would bind to ingestion_jobs.id inside the subquery.
        latestJobProgressPercent: sql<number | null>`(
          SELECT ij.progress_percent
          FROM ingestion_jobs ij
          WHERE ij.document_id = "documents"."id"
          ORDER BY ij.created_at DESC
          LIMIT 1
        )`.as('latest_job_progress_percent'),
        createdAtUs: sql<string>`to_char(${documents.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(documents)
      .where(and(...conditions))
      .orderBy(desc(documents.createdAt), desc(documents.id))
      .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastRow
        ? encodeDocumentCursor({ createdAtUs: lastRow.createdAtUs, id: lastRow.id })
        : null;

    return listDocumentsResponseSchema.parse({
      items: pageRows.map((row) => toDocumentDto(row)),
      nextCursor,
      hasActiveJobs,
    });
  }

  async getDocumentDetail(
    userId: string,
    spaceId: string,
    documentId: string,
  ): Promise<DocumentDetailResponse> {
    await this.assertOwnedSpace(userId, spaceId);

    const db = this.databaseService.getDb();
    const [doc] = await db
      .select(DOCUMENT_SELECT_FIELDS)
      .from(documents)
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.ownerUserId, userId),
          eq(documents.knowledgeSpaceId, spaceId),
          notInArray(documents.status, ['deleting', 'deleted']),
        ),
      )
      .limit(1);

    if (!doc) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'Document not found',
      });
    }

    const [chunkCountRows, latestJobRows] = await Promise.all([
      db
        .select({ chunkCount: count() })
        .from(documentChunks)
        .where(
          and(
            eq(documentChunks.documentId, documentId),
            eq(documentChunks.ownerUserId, userId),
            eq(documentChunks.knowledgeSpaceId, spaceId),
          ),
        ),
      db
        .select({
          id: ingestionJobs.id,
          status: ingestionJobs.status,
          attempts: ingestionJobs.attempts,
          progressPercent: ingestionJobs.progressPercent,
          lastErrorCode: ingestionJobs.lastErrorCode,
          startedAt: ingestionJobs.startedAt,
          completedAt: ingestionJobs.completedAt,
        })
        .from(ingestionJobs)
        .where(
          and(
            eq(ingestionJobs.documentId, documentId),
            eq(ingestionJobs.ownerUserId, userId),
            eq(ingestionJobs.knowledgeSpaceId, spaceId),
          ),
        )
        .orderBy(desc(ingestionJobs.createdAt))
        .limit(1),
    ]);

    const latest = latestJobRows[0];
    const baseDto = toDocumentDto({
      ...doc,
      latestJobProgressPercent: latest ? Number(latest.progressPercent) : null,
    });
    const detail = documentDetailDtoSchema.parse({
      ...baseDto,
      chunkCount: Number(chunkCountRows[0]?.chunkCount ?? 0),
      retryable:
        baseDto.status === 'failed' && isRetryableIngestionFailureCode(baseDto.failureCode),
      latestJob: latest
        ? {
            id: latest.id,
            status: latest.status,
            attempts: latest.attempts,
            progressPercent: Number(latest.progressPercent),
            lastErrorCode: latest.lastErrorCode,
            startedAt: latest.startedAt ? latest.startedAt.toISOString() : null,
            completedAt: latest.completedAt ? latest.completedAt.toISOString() : null,
          }
        : null,
    });

    return documentDetailResponseSchema.parse({ document: detail });
  }

  async listDocumentChunks(
    userId: string,
    spaceId: string,
    documentId: string,
    query: ListDocumentChunksQuery,
  ): Promise<ListDocumentChunksResponse> {
    await this.assertOwnedSpace(userId, spaceId);

    const db = this.databaseService.getDb();
    const [doc] = await db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.ownerUserId, userId),
          eq(documents.knowledgeSpaceId, spaceId),
          notInArray(documents.status, ['deleting', 'deleted']),
        ),
      )
      .limit(1);

    if (!doc) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'Document not found',
      });
    }

    const baseConditions = [
      eq(documentChunks.documentId, documentId),
      eq(documentChunks.ownerUserId, userId),
      eq(documentChunks.knowledgeSpaceId, spaceId),
    ];

    const chunkSelectFields = {
      id: documentChunks.id,
      ordinal: documentChunks.ordinal,
      content: documentChunks.content,
      tokenCount: documentChunks.tokenCount,
      pageNumber: documentChunks.pageNumber,
      sectionPath: documentChunks.sectionPath,
      charStart: documentChunks.charStart,
      charEnd: documentChunks.charEnd,
      metadata: documentChunks.metadata,
    };

    const [totalRows] = await db
      .select({ totalChunks: count() })
      .from(documentChunks)
      .where(and(...baseConditions));
    const totalChunks = Number(totalRows?.totalChunks ?? 0);

    let pageRows: Array<{
      id: string;
      ordinal: number;
      content: string;
      tokenCount: number;
      pageNumber: number | null;
      sectionPath: string | null;
      charStart: number | null;
      charEnd: number | null;
      metadata: Record<string, unknown> | null;
    }> = [];
    let nextAfterOrdinal: number | null = null;
    let prevBeforeOrdinal: number | null = null;
    let hasPrevious = false;

    const existsBefore = async (ordinalExclusive: number): Promise<boolean> => {
      const [earlier] = await db
        .select({ id: documentChunks.id })
        .from(documentChunks)
        .where(and(...baseConditions, lt(documentChunks.ordinal, ordinalExclusive)))
        .limit(1);
      return earlier !== undefined;
    };

    const existsAfter = async (ordinalExclusive: number): Promise<boolean> => {
      const [later] = await db
        .select({ id: documentChunks.id })
        .from(documentChunks)
        .where(and(...baseConditions, gt(documentChunks.ordinal, ordinalExclusive)))
        .limit(1);
      return later !== undefined;
    };

    if (query.aroundOrdinal !== undefined) {
      // WHY BOUNDED WINDOW CENTERED ON aroundOrdinal:
      // Jumping from a search hit at chunk 400 of an 800-page book must never fetch chunks
      // 0..399 into mobile RAM. Scanning ordinal >= start via the unique (document_id, ordinal)
      // index fetches at most limit + 1 rows directly around the target passage.
      const startOrdinal = Math.max(0, query.aroundOrdinal - Math.floor(query.limit / 2));
      const rows = await db
        .select(chunkSelectFields)
        .from(documentChunks)
        .where(and(...baseConditions, gte(documentChunks.ordinal, startOrdinal)))
        .orderBy(asc(documentChunks.ordinal))
        .limit(query.limit + 1);

      if (rows.length === 0) {
        pageRows = [];
        nextAfterOrdinal = null;
        hasPrevious = totalChunks > 0;
        prevBeforeOrdinal = null;
      } else {
        const hasMore = rows.length > query.limit;
        pageRows = hasMore ? rows.slice(0, query.limit) : rows;
        const firstRow = pageRows[0]!;
        const lastRow = pageRows[pageRows.length - 1]!;
        nextAfterOrdinal = hasMore ? lastRow.ordinal : null;
        hasPrevious = await existsBefore(firstRow.ordinal);
        prevBeforeOrdinal = hasPrevious ? firstRow.ordinal : null;
      }
    } else if (query.beforeOrdinal !== undefined) {
      const rowsDesc = await db
        .select(chunkSelectFields)
        .from(documentChunks)
        .where(and(...baseConditions, lt(documentChunks.ordinal, query.beforeOrdinal)))
        .orderBy(desc(documentChunks.ordinal))
        .limit(query.limit + 1);

      hasPrevious = rowsDesc.length > query.limit;
      pageRows = (hasPrevious ? rowsDesc.slice(0, query.limit) : rowsDesc).reverse();
      const firstRow = pageRows[0];
      const lastRow = pageRows[pageRows.length - 1];
      prevBeforeOrdinal = hasPrevious && firstRow ? firstRow.ordinal : null;
      if (lastRow) {
        const hasMore = await existsAfter(lastRow.ordinal);
        nextAfterOrdinal = hasMore ? lastRow.ordinal : null;
      } else {
        nextAfterOrdinal = null;
      }
    } else {
      const pageConditions =
        query.afterOrdinal !== undefined
          ? [...baseConditions, gt(documentChunks.ordinal, query.afterOrdinal)]
          : baseConditions;

      const rows = await db
        .select(chunkSelectFields)
        .from(documentChunks)
        .where(and(...pageConditions))
        .orderBy(asc(documentChunks.ordinal))
        .limit(query.limit + 1);

      const hasMore = rows.length > query.limit;
      pageRows = hasMore ? rows.slice(0, query.limit) : rows;
      const firstRow = pageRows[0];
      const lastRow = pageRows[pageRows.length - 1];
      nextAfterOrdinal = hasMore && lastRow ? lastRow.ordinal : null;

      if (query.afterOrdinal !== undefined) {
        hasPrevious = firstRow ? await existsBefore(firstRow.ordinal) : totalChunks > 0;
        prevBeforeOrdinal = hasPrevious && firstRow ? firstRow.ordinal : null;
      } else {
        hasPrevious = false;
        prevBeforeOrdinal = null;
      }
    }

    return listDocumentChunksResponseSchema.parse({
      items: pageRows.map((row) => {
        const meta = row.metadata ?? {};
        return documentChunkPreviewDtoSchema.parse({
          id: row.id,
          ordinal: row.ordinal,
          content: row.content,
          tokenCount: row.tokenCount,
          pageNumber: row.pageNumber === null ? null : Number(row.pageNumber),
          pageEnd: readOptionalInt(meta, 'pageEnd'),
          chapterIndex: readOptionalInt(meta, 'chapterIndex'),
          chapterTitle: readOptionalString(meta, 'chapterTitle'),
          sectionPath: row.sectionPath,
          charStart: row.charStart,
          charEnd: row.charEnd,
          lineStart: readOptionalInt(meta, 'lineStart'),
          lineEnd: readOptionalInt(meta, 'lineEnd'),
          headingLevel: readOptionalInt(meta, 'headingLevel'),
        });
      }),
      nextAfterOrdinal,
      prevBeforeOrdinal,
      hasPrevious,
      totalChunks,
    });
  }

  async retryDocument(
    userId: string,
    spaceId: string,
    documentId: string,
  ): Promise<RetryDocumentResponse> {
    await this.assertOwnedSpace(userId, spaceId, { requireActive: true });

    const updated = await this.databaseService.withTransaction(async (tx) => {
      await tx
        .select({ ownerUserId: quotaBalances.ownerUserId })
        .from(quotaBalances)
        .where(eq(quotaBalances.ownerUserId, userId))
        .for('update');

      const [existing] = await tx
        .select(DOCUMENT_SELECT_FIELDS)
        .from(documents)
        .where(
          and(
            eq(documents.id, documentId),
            eq(documents.ownerUserId, userId),
            eq(documents.knowledgeSpaceId, spaceId),
            notInArray(documents.status, ['deleting', 'deleted']),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundException({
          code: 'DOCUMENT_NOT_FOUND',
          message: 'Document not found',
        });
      }

      if (existing.status !== 'failed' || !isRetryableIngestionFailureCode(existing.failureCode)) {
        throw new ConflictException({
          code: 'INVALID_STATE_TRANSITION',
          message: 'Only failed documents with a retryable error can be retried',
        });
      }

      const [activeCountRow] = await tx
        .select({ activeCount: count() })
        .from(documents)
        .where(
          and(
            eq(documents.ownerUserId, userId),
            inArray(documents.status, [...ACTIVE_DOCUMENT_INGESTION_STATES]),
          ),
        );

      if (Number(activeCountRow?.activeCount ?? 0) >= SYSTEM_LIMITS.maxActiveDocumentsPerUser) {
        throw new ConflictException({
          code: 'CONCURRENCY_LIMIT_REACHED',
          message: `You can process at most ${SYSTEM_LIMITS.maxActiveDocumentsPerUser} active notes at once.`,
        });
      }

      const [queuedDoc] = await tx
        .update(documents)
        .set({
          status: 'queued',
          failureCode: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(documents.id, documentId),
            eq(documents.ownerUserId, userId),
            eq(documents.knowledgeSpaceId, spaceId),
            eq(documents.status, 'failed'),
          ),
        )
        .returning(DOCUMENT_SELECT_FIELDS);

      if (!queuedDoc) {
        throw new ConflictException({
          code: 'INVALID_STATE_TRANSITION',
          message: 'Document state changed concurrently during retry',
        });
      }

      const ingestionJobId = createEntityId();
      await tx.insert(ingestionJobs).values({
        id: ingestionJobId,
        documentId,
        knowledgeSpaceId: spaceId,
        ownerUserId: userId,
        jobType: 'ingest',
        status: 'queued',
        progressPercent: 0,
      });

      await tx.insert(outboxJobs).values({
        id: createEntityId(),
        ownerUserId: userId,
        topic: 'document.ingest',
        deduplicationJobId: `document.ingest_${ingestionJobId}`,
        payload: {
          documentId,
          spaceId,
          ingestionJobId,
          ownerUserId: userId,
        },
        status: 'pending',
      });

      return queuedDoc;
    });

    await this.outboxJobPort.triggerImmediateRelaySweep();

    return retryDocumentResponseSchema.parse({ document: toDocumentDto(updated) });
  }

  async deleteDocument(
    userId: string,
    spaceId: string,
    documentId: string,
  ): Promise<DeleteDocumentResponse> {
    await this.assertOwnedSpace(userId, spaceId);

    await this.databaseService.withTransaction(async (tx) => {
      // Lock quota_balances FOR UPDATE before reading and flipping storage_accounted so
      // concurrent invalid-file worker failure and user DELETE can never double-decrement
      // quota_balances.storage_bytes_used.
      await tx
        .select({ ownerUserId: quotaBalances.ownerUserId })
        .from(quotaBalances)
        .where(eq(quotaBalances.ownerUserId, userId))
        .for('update');

      const [existing] = await tx
        .select({
          id: documents.id,
          objectStorageKey: documents.objectStorageKey,
          byteSize: documents.byteSize,
          storageAccounted: documents.storageAccounted,
        })
        .from(documents)
        .where(
          and(
            eq(documents.id, documentId),
            eq(documents.ownerUserId, userId),
            eq(documents.knowledgeSpaceId, spaceId),
            notInArray(documents.status, ['deleting', 'deleted']),
          ),
        )
        .for('update')
        .limit(1);

      if (!existing) {
        throw new NotFoundException({
          code: 'DOCUMENT_NOT_FOUND',
          message: 'Document not found',
        });
      }

      await tx
        .update(documents)
        .set({
          status: 'deleting',
          storageAccounted: false,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(documents.id, documentId),
            eq(documents.ownerUserId, userId),
            eq(documents.knowledgeSpaceId, spaceId),
          ),
        );

      const storageCounted = Boolean(existing.storageAccounted);
      const deadlineAt = new Date(Date.now() + SYSTEM_LIMITS.deletionHardPurgeSlaHours * 3_600_000);

      await tx
        .insert(deletionJobs)
        .values({
          id: createEntityId(),
          ownerUserId: userId,
          targetType: 'document',
          targetId: documentId,
          status: 'queued',
          deadlineAt,
        })
        .onConflictDoNothing({ target: [deletionJobs.targetType, deletionJobs.targetId] });

      await tx
        .insert(outboxJobs)
        .values({
          id: createEntityId(),
          ownerUserId: userId,
          topic: 'resource.hard-purge',
          deduplicationJobId: `resource.hard-purge_document_${documentId}`,
          payload: {
            targetType: 'document',
            targetId: documentId,
            documentId,
            spaceId,
            ownerUserId: userId,
            objectStorageKey: existing.objectStorageKey,
            byteSize: Number(existing.byteSize),
            storageCounted,
          },
          status: 'pending',
        })
        .onConflictDoNothing({ target: outboxJobs.deduplicationJobId });
    });

    await this.outboxJobPort.triggerImmediateRelaySweep();

    return deleteDocumentResponseSchema.parse({
      documentId,
      status: 'deleting',
    });
  }
}
