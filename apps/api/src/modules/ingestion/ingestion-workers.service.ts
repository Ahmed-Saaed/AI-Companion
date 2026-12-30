/**
 * WHY BullMQ WORKERS ARE STARTED FROM A NEST PROVIDER:
 * The worker process is a headless Nest application context, so processors are plain providers
 * that start `Worker`s on init and close them on shutdown (drains in flight jobs). Terminal
 * errors are rethrown as BullMQ `UnrecoverableError` so deterministic bad input never burns the
 * 5s / 25s / 125s retry budget.
 */
import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Worker, UnrecoverableError, type Job } from 'bullmq';
import {
  DocumentIngestionService,
  TerminalIngestionError,
  type IngestJobPayload,
} from './document-ingestion.service.js';
import {
  PushNotificationProcessor,
  type BookNotificationJobPayload,
} from './push-notification.processor.js';
import {
  QueueRegistry,
  INGEST_QUEUE_NAME,
  NOTIFICATION_QUEUE_NAME,
  PURGE_QUEUE_NAME,
} from './queue.registry.js';
import { ResourcePurgeService, type PurgeJobPayload } from './resource-purge.service.js';

const SWEEP_INTERVAL_MS = 15 * 60 * 1000;

@Injectable()
export class IngestionWorkersService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(IngestionWorkersService.name);
  private readonly workers: Worker[] = [];
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly queues: QueueRegistry,
    private readonly ingestion: DocumentIngestionService,
    private readonly purge: ResourcePurgeService,
    private readonly pushNotifications: PushNotificationProcessor,
  ) {}

  onModuleInit(): void {
    if (!this.queues.isEnabled()) {
      return;
    }

    this.workers.push(
      new Worker<IngestJobPayload>(
        INGEST_QUEUE_NAME,
        async (job: Job<IngestJobPayload>) => {
          try {
            await this.ingestion.process(job.data, {
              attemptsMade: job.attemptsMade,
              maxAttempts: job.opts.attempts ?? 1,
            });
          } catch (error) {
            if (error instanceof TerminalIngestionError) {
              throw new UnrecoverableError(error.failureCode);
            }
            throw error;
          }
        },
        {
          connection: this.queues.createBullConnection(),
          concurrency: 2,
          settings: {
            // 5s, 25s, 125s as specified for transient provider failures.
            backoffStrategy: (attemptsMade: number) => 5_000 * 5 ** Math.max(attemptsMade - 1, 0),
          },
        },
      ),
      new Worker<PurgeJobPayload>(
        PURGE_QUEUE_NAME,
        async (job: Job<PurgeJobPayload>) => this.purge.purge(job.data),
        { connection: this.queues.createBullConnection(), concurrency: 2 },
      ),
      new Worker<BookNotificationJobPayload>(
        NOTIFICATION_QUEUE_NAME,
        async (job: Job<BookNotificationJobPayload>) => this.pushNotifications.process(job.data),
        {
          connection: this.queues.createBullConnection(),
          concurrency: 4,
          settings: {
            // 5s, 25s, 125s backoff for transient Expo Push outages.
            backoffStrategy: (attemptsMade: number) => 5_000 * 5 ** Math.max(attemptsMade - 1, 0),
          },
        },
      ),
    );

    for (const worker of this.workers) {
      worker.on('error', (error) =>
        this.logger.error({ msg: 'bullmq worker error', errorName: error.name }),
      );
    }

    this.sweepTimer = setInterval(() => {
      this.purge.sweepStaleUploads().catch((error: unknown) =>
        this.logger.error({
          msg: 'stale upload sweep failed',
          errorName: error instanceof Error ? error.name : 'Unknown',
        }),
      );
    }, SWEEP_INTERVAL_MS);
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
    }
    await Promise.allSettled(this.workers.map((w) => w.close()));
  }
}
