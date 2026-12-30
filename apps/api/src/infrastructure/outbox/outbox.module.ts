import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { ApiEnv } from '../../config/env.schema.js';
import { DatabaseService } from '../database/database.service.js';
import { OUTBOX_JOB_PORT, type OutboxJobPort } from '../ports/index.js';
import { REDIS_CLIENT } from '../redis/redis.module.js';
import { PostgresOutboxJobAdapter } from './postgres-outbox.adapter.js';

@Global()
@Module({
  providers: [
    {
      provide: OUTBOX_JOB_PORT,
      inject: [ConfigService, DatabaseService, { token: REDIS_CLIENT, optional: true }],
      useFactory: (
        config: ConfigService<ApiEnv, true>,
        databaseService: DatabaseService,
        redis: Redis | null,
      ): OutboxJobPort => {
        if (config.get('ADAPTER_MODE', { infer: true }) === 'stub') {
          return {
            async stageInOutbox(request) {
              return { outboxId: `stub_outbox_${request.deduplicationJobId}` };
            },
            async triggerImmediateRelaySweep() {},
          };
        }
        return new PostgresOutboxJobAdapter(databaseService, redis);
      },
    },
  ],
  exports: [OUTBOX_JOB_PORT],
})
export class OutboxModule {}
