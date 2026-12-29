/**
 * WHY @Global() DatabaseModule IS SHARED BY BOTH AppModule AND WorkerModule:
 * Both the HTTP/SSE API and the headless background worker share one Drizzle schema and
 * one connection pool per process. Marking DatabaseModule @Global() avoids boilerplate
 * re-imports across all 14 upcoming domain modules while keeping pg.Pool lazy-skipped
 * whenever ADAPTER_MODE=stub.
 */
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { ApiEnv } from '../../config/env.schema.js';
import { DatabaseService } from './database.service.js';
import { DRIZZLE_DB, PG_POOL, type AppDatabase } from './database.tokens.js';
import * as schema from './schema/index.js';

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ApiEnv, true>): Pool | null => {
        const adapterMode = config.get('ADAPTER_MODE', { infer: true });
        if (adapterMode === 'stub') {
          return null;
        }
        const databaseUrl = config.get('DATABASE_URL', { infer: true });
        return new Pool({
          connectionString: databaseUrl,
          max: 10,
          idleTimeoutMillis: 30_000,
          connectionTimeoutMillis: 5_000,
        });
      },
    },
    {
      provide: DRIZZLE_DB,
      inject: [PG_POOL],
      useFactory: (pool: Pool | null): AppDatabase | null => {
        if (!pool) {
          return null;
        }
        return drizzle(pool, { schema });
      },
    },
    DatabaseService,
  ],
  exports: [DRIZZLE_DB, DatabaseService],
})
export class DatabaseModule {}
