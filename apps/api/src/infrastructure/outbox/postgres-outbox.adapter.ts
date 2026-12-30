/**
 * WHY CROSS-PROCESS REDIS WAKEUP PAIRS WITH POSTGRESQL OUTBOX:
 * The API container stages outbox_jobs inside the exact same PostgreSQL transaction as
 * document/deletion state changes. Publishing a lightweight 'wake' signal on Redis
 * channel `outbox:wake` lets the separate worker.ts container pick up jobs in milliseconds
 * without tight DB polling, while a 5-second worker fallback poll guarantees zero dropped
 * jobs even if Redis momentarily blips.
 */
import { Logger } from '@nestjs/common';
import { createEntityId } from '@ai-companion/shared';
import type { Redis } from 'ioredis';
import type { DatabaseService } from '../database/database.service.js';
import { outboxJobs } from '../database/schema/index.js';
import type { EnqueueOutboxJobRequest, OutboxJobPort } from '../ports/index.js';

export const OUTBOX_WAKE_CHANNEL = 'outbox:wake';

export class PostgresOutboxJobAdapter implements OutboxJobPort {
  private readonly logger = new Logger(PostgresOutboxJobAdapter.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly redis: Redis | null,
  ) {}

  async stageInOutbox(request: EnqueueOutboxJobRequest): Promise<{ readonly outboxId: string }> {
    const db = this.databaseService.getDb();
    const outboxId = createEntityId();
    await db.insert(outboxJobs).values({
      id: outboxId,
      ownerUserId: request.ownerUserId,
      topic: request.topic,
      deduplicationJobId: request.deduplicationJobId,
      payload: request.payload,
      status: 'pending',
    });
    return { outboxId };
  }

  async triggerImmediateRelaySweep(): Promise<void> {
    if (!this.redis) {
      return;
    }
    try {
      await this.redis.publish(OUTBOX_WAKE_CHANNEL, 'wake');
    } catch (error) {
      this.logger.warn('Failed to publish outbox wake signal; worker fallback poll will catch up', {
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }
}
