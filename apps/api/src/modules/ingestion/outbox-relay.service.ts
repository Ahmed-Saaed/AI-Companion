/**
 * WHY A LEASED, FENCED OUTBOX RELAY:
 * Rows are claimed with `FOR UPDATE SKIP LOCKED` so several worker replicas never publish the
 * same row, and each claim stamps `locked_by` + a 60s `locked_until` lease. A crashed worker's
 * lease simply expires and another replica reclaims the row. Publishing to BullMQ uses the
 * row's `deduplication_job_id` as the BullMQ jobId, so a double publish (lease expiry racing a
 * slow publish) collapses into one job. The final `published` update is fenced on `locked_by`
 * so a stalled worker can never overwrite a lease that was reclaimed by someone else.
 */
import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, lt, lte, or, sql } from 'drizzle-orm';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { ApiEnv } from '../../config/env.schema.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { outboxJobs } from '../../infrastructure/database/schema/index.js';
import { OUTBOX_WAKE_CHANNEL } from '../../infrastructure/outbox/postgres-outbox.adapter.js';
import { QueueRegistry } from './queue.registry.js';

const LEASE_MS = 60_000;
const FALLBACK_POLL_MS = 5_000;
const CLAIM_BATCH = 20;

@Injectable()
export class OutboxRelayService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxRelayService.name);
  private readonly workerId = `relay_${randomUUID()}`;
  private timer: NodeJS.Timeout | null = null;
  private subscriber: Redis | null = null;
  private sweeping = false;
  private rerun = false;

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly config: ConfigService<ApiEnv, true>,
    private readonly queues: QueueRegistry,
  ) {}

  onModuleInit(): void {
    if (!this.queues.isEnabled()) {
      return;
    }
    this.timer = setInterval(() => void this.sweep(), FALLBACK_POLL_MS);
    const subscriber = this.queues.duplicateConnection();
    if (subscriber) {
      this.subscriber = subscriber;
      void subscriber.subscribe(OUTBOX_WAKE_CHANNEL);
      subscriber.on('message', () => void this.sweep());
    }
    void this.sweep();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
    }
    if (this.subscriber) {
      await this.subscriber.quit().catch(() => undefined);
    }
  }

  /** Coalesces concurrent wakeups: a wake during a sweep schedules exactly one more pass. */
  async sweep(): Promise<number> {
    if (this.sweeping) {
      this.rerun = true;
      return 0;
    }
    this.sweeping = true;
    let published = 0;
    try {
      do {
        this.rerun = false;
        published += await this.sweepOnce();
      } while (this.rerun);
    } catch (error) {
      this.logger.error({
        msg: 'outbox sweep failed',
        errorName: error instanceof Error ? error.name : 'Unknown',
      });
    } finally {
      this.sweeping = false;
    }
    return published;
  }

  private async sweepOnce(): Promise<number> {
    const db = this.databaseService.getDb();
    const leaseUntil = new Date(Date.now() + LEASE_MS);

    const claimed = await db.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: outboxJobs.id,
          topic: outboxJobs.topic,
          deduplicationJobId: outboxJobs.deduplicationJobId,
          payload: outboxJobs.payload,
          attempts: outboxJobs.attempts,
          maxAttempts: outboxJobs.maxAttempts,
        })
        .from(outboxJobs)
        .where(
          or(
            and(eq(outboxJobs.status, 'pending'), lte(outboxJobs.availableAt, new Date())),
            and(eq(outboxJobs.status, 'leased'), lt(outboxJobs.lockedUntil, new Date())),
          ),
        )
        .orderBy(outboxJobs.createdAt)
        .limit(CLAIM_BATCH)
        .for('update', { skipLocked: true });

      for (const row of rows) {
        await tx
          .update(outboxJobs)
          .set({ status: 'leased', lockedBy: this.workerId, lockedUntil: leaseUntil })
          .where(eq(outboxJobs.id, row.id));
      }
      return rows;
    });

    let published = 0;
    for (const row of claimed) {
      try {
        const queue = this.queueForTopic(row.topic);
        if (!queue) {
          throw new Error(`Unsupported outbox topic ${row.topic}`);
        }
        await queue.add(row.topic, row.payload, {
          jobId: row.deduplicationJobId,
          removeOnComplete: 1000,
          removeOnFail: 5000,
          ...(row.topic === 'document.ingest'
            ? { attempts: 4, backoff: { type: 'custom' } }
            : row.topic === 'notification.push'
              ? { attempts: 3, backoff: { type: 'custom' } }
              : { attempts: 5, backoff: { type: 'exponential', delay: 10_000 } }),
        });
        await db
          .update(outboxJobs)
          .set({ status: 'published', publishedAt: new Date(), lockedBy: null, lockedUntil: null })
          .where(and(eq(outboxJobs.id, row.id), eq(outboxJobs.lockedBy, this.workerId)));
        published += 1;
      } catch (error) {
        const attempts = row.attempts + 1;
        const exhausted = attempts >= row.maxAttempts;
        await db
          .update(outboxJobs)
          .set({
            status: exhausted ? 'failed' : 'pending',
            attempts,
            lastErrorCode: 'PUBLISH_FAILED',
            availableAt: sql`now() + (${Math.min(2 ** attempts, 60)} * interval '1 second')`,
            lockedBy: null,
            lockedUntil: null,
          })
          .where(and(eq(outboxJobs.id, row.id), eq(outboxJobs.lockedBy, this.workerId)));
        this.logger.warn({
          msg: 'outbox publish failed',
          outboxId: row.id,
          topic: row.topic,
          errorName: error instanceof Error ? error.name : 'Unknown',
        });
      }
    }
    return published;
  }

  private queueForTopic(topic: string): Queue | null {
    switch (topic) {
      case 'document.ingest':
        return this.queues.ingestQueue();
      case 'resource.hard-purge':
        return this.queues.purgeQueue();
      case 'notification.push':
        return this.queues.notificationQueue();
      default:
        return null;
    }
  }
}
