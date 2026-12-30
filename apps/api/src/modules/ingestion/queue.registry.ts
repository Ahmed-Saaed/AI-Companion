/**
 * WHY ONE QueueRegistry OWNS THE BullMQ CONNECTIONS:
 * BullMQ requires `maxRetriesPerRequest: null` on its ioredis connections, which differs from
 * the API's shared REDIS_CLIENT. The registry builds dedicated connections only when the
 * worker runs with ADAPTER_MODE=live, so stub mode and unit tests never touch Redis.
 */
import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { ApiEnv } from '../../config/env.schema.js';

export const INGEST_QUEUE_NAME = 'document-ingest';
export const PURGE_QUEUE_NAME = 'resource-hard-purge';
export const NOTIFICATION_QUEUE_NAME = 'notification-push';

@Injectable()
export class QueueRegistry implements OnApplicationShutdown {
  private readonly redisUrl: string;
  private readonly enabled: boolean;
  private readonly connections: Redis[] = [];
  private ingest: Queue | null = null;
  private purge: Queue | null = null;
  private notification: Queue | null = null;

  constructor(config: ConfigService<ApiEnv, true>) {
    this.redisUrl = config.get('REDIS_URL', { infer: true });
    this.enabled =
      config.get('ADAPTER_MODE', { infer: true }) === 'live' &&
      config.get('NODE_ENV', { infer: true }) !== 'test';
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** Fresh ioredis connection configured the way BullMQ requires. */
  createBullConnection(): Redis {
    const connection = new Redis(this.redisUrl, { maxRetriesPerRequest: null });
    this.connections.push(connection);
    return connection;
  }

  /** Plain duplicate used for pub/sub subscriptions (a subscribed connection can't run commands). */
  duplicateConnection(): Redis | null {
    if (!this.enabled) {
      return null;
    }
    const connection = new Redis(this.redisUrl);
    this.connections.push(connection);
    return connection;
  }

  ingestQueue(): Queue | null {
    if (!this.enabled) {
      return null;
    }
    this.ingest ??= new Queue(INGEST_QUEUE_NAME, { connection: this.createBullConnection() });
    return this.ingest;
  }

  purgeQueue(): Queue | null {
    if (!this.enabled) {
      return null;
    }
    this.purge ??= new Queue(PURGE_QUEUE_NAME, { connection: this.createBullConnection() });
    return this.purge;
  }

  notificationQueue(): Queue | null {
    if (!this.enabled) {
      return null;
    }
    this.notification ??= new Queue(NOTIFICATION_QUEUE_NAME, {
      connection: this.createBullConnection(),
    });
    return this.notification;
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([
      this.ingest?.close(),
      this.purge?.close(),
      this.notification?.close(),
    ]);
    await Promise.allSettled(this.connections.map((c) => c.quit()));
  }
}
