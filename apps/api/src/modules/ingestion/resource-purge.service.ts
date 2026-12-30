/**
 * WHY PURGE AND SWEEP LIVE NEXT TO INGESTION:
 * Hard purge removes the R2 object first (idempotent, 404 is success) and only then deletes
 * the `documents` row (cascading chunks, embeddings, and jobs) in the same transaction that
 * decrements `storage_bytes_used`. The decrement happens ONLY when the delete actually removed
 * a row AND `storageCounted` was true, so a BullMQ retry can never double decrement and a
 * pre queue failed document (never counted) can never push usage below zero.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import {
  deletionJobs,
  documents,
  quotaBalances,
} from '../../infrastructure/database/schema/index.js';
import { OBJECT_STORAGE_PORT, type ObjectStoragePort } from '../../infrastructure/ports/index.js';

export interface PurgeJobPayload {
  readonly targetType: string;
  readonly targetId: string;
  readonly documentId?: string;
  readonly spaceId?: string;
  readonly ownerUserId: string;
  readonly objectStorageKey?: string;
  readonly byteSize?: number;
  readonly storageCounted?: boolean;
  readonly mode?: 'full' | 'r2_only';
}

const STALE_UPLOAD_MS = 60 * 60 * 1000;

@Injectable()
export class ResourcePurgeService {
  private readonly logger = new Logger(ResourcePurgeService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    @Inject(OBJECT_STORAGE_PORT) private readonly objectStorage: ObjectStoragePort,
  ) {}

  async purge(payload: PurgeJobPayload): Promise<void> {
    if (payload.targetType !== 'document' || !payload.documentId) {
      throw new Error(`Unsupported purge target ${payload.targetType}`);
    }
    const db = this.databaseService.getDb();
    const documentId = payload.documentId;

    // Invalid-file worker failures stage mode: 'r2_only' after already releasing
    // quota_balances.storage_bytes_used and flipping storage_accounted = false. Delete
    // only the rejected R2 object so the failed document card remains visible to the user.
    if (payload.mode === 'r2_only') {
      if (payload.objectStorageKey) {
        await this.objectStorage.deleteObject(payload.objectStorageKey);
      }
      this.logger.log({ msg: 'rejected document R2 object purged', documentId });
      return;
    }

    await db
      .update(deletionJobs)
      .set({
        status: 'running',
        attempts: sql`${deletionJobs.attempts} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(deletionJobs.targetType, 'document'), eq(deletionJobs.targetId, documentId)));

    if (payload.objectStorageKey) {
      await this.objectStorage.deleteObject(payload.objectStorageKey);
    }

    await db.transaction(async (tx) => {
      const removed = await tx
        .delete(documents)
        .where(and(eq(documents.id, documentId), eq(documents.ownerUserId, payload.ownerUserId)))
        .returning({ id: documents.id });

      if (removed.length > 0 && payload.storageCounted === true && payload.byteSize) {
        await tx
          .update(quotaBalances)
          .set({
            storageBytesUsed: sql`GREATEST(${quotaBalances.storageBytesUsed} - ${payload.byteSize}, 0)`,
            updatedAt: new Date(),
          })
          .where(eq(quotaBalances.ownerUserId, payload.ownerUserId));
      }

      const now = new Date();
      await tx
        .update(deletionJobs)
        .set({
          status: 'completed',
          r2PurgedAt: now,
          vectorsPurgedAt: now,
          cachePurgedAt: now,
          completedAt: now,
          updatedAt: now,
        })
        .where(and(eq(deletionJobs.targetType, 'document'), eq(deletionJobs.targetId, documentId)));
    });
    this.logger.log({ msg: 'document purged', documentId });
  }

  /** Marks abandoned `uploaded` documents (older than 1h) failed and removes orphan objects. */
  async sweepStaleUploads(): Promise<number> {
    const db = this.databaseService.getDb();
    const cutoff = new Date(Date.now() - STALE_UPLOAD_MS);
    const expired = await db
      .update(documents)
      .set({ status: 'failed', failureCode: 'UPLOAD_EXPIRED', updatedAt: new Date() })
      .where(and(eq(documents.status, 'uploaded'), lt(documents.createdAt, cutoff)))
      .returning({ key: documents.objectStorageKey });

    for (const row of expired) {
      await this.objectStorage.deleteObject(row.key).catch(() => undefined);
    }
    return expired.length;
  }
}
