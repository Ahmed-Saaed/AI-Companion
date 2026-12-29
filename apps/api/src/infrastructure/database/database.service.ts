/**
 * WHY DatabaseService OWNS TRANSACTIONS, READINESS, AND POOL SHUTDOWN:
 * 1. Centralizing withTransaction() guarantees every PostgreSQL constraint error is
 *    translated through mapPgError() and reminds callers to keep transactions short
 *    (no HTTP, AI, or Redis calls inside the callback).
 * 2. In ADAPTER_MODE=stub, PG_POOL and DRIZZLE_DB are intentionally null so offline
 *    unit tests and local UI development boot without a running PostgreSQL server.
 * 3. onApplicationShutdown() closes pg.Pool gracefully so Railway deploys drain cleanly.
 */
import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Pool } from 'pg';
import type { ApiEnv } from '../../config/env.schema.js';
import { mapPgError } from './database-errors.js';
import { DRIZZLE_DB, PG_POOL, type AppDatabase, type AppTransaction } from './database.tokens.js';

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  constructor(
    private readonly config: ConfigService<ApiEnv, true>,
    @Optional() @Inject(DRIZZLE_DB) private readonly db: AppDatabase | null,
    @Optional() @Inject(PG_POOL) private readonly pool: Pool | null,
  ) {}

  getDb(): AppDatabase {
    if (!this.db) {
      throw new ServiceUnavailableException({
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database pool is disabled in ADAPTER_MODE=stub',
      });
    }
    return this.db;
  }

  async withTransaction<T>(fn: (tx: AppTransaction) => Promise<T>): Promise<T> {
    const db = this.getDb();
    try {
      return await db.transaction(fn);
    } catch (error: unknown) {
      throw mapPgError(error);
    }
  }

  async checkReadiness(): Promise<'up' | 'down' | 'stub'> {
    const adapterMode = this.config.get('ADAPTER_MODE', { infer: true });
    if (adapterMode === 'stub') {
      return 'stub';
    }
    if (!this.pool) {
      return 'down';
    }
    try {
      await this.pool.query('SELECT 1');
      return 'up';
    } catch {
      return 'down';
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
    }
  }
}
