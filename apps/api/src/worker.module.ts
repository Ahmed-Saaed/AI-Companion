/**
 * WHY A SEPARATE HEADLESS WORKER MODULE IN THE SAME CODEBASE:
 * CPU and I/O heavy book parsing (worker_threads), embedding batches, outbox relays,
 * and 24 hour hard purges run in a dedicated Railway worker container (src/worker.ts)
 * built from apps/api so background backlogs never starve low-latency HTTP or SSE streams,
 * while sharing the exact same TypeScript domain services, Drizzle schemas, and ports.
 */
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateApiEnv } from './config/env.schema.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { AiProvidersModule } from './infrastructure/ai/ai-providers.module.js';
import { NotificationModule } from './infrastructure/notifications/notification.module.js';
import { OutboxModule } from './infrastructure/outbox/outbox.module.js';
import { DocumentParserModule } from './infrastructure/parser/document-parser.module.js';
import { RedisModule } from './infrastructure/redis/redis.module.js';
import { StorageModule } from './infrastructure/storage/storage.module.js';
import { IngestionModule } from './modules/ingestion/ingestion.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateApiEnv,
    }),
    DatabaseModule,
    RedisModule,
    StorageModule,
    OutboxModule,
    NotificationModule,
    DocumentParserModule,
    AiProvidersModule,
    IngestionModule,
  ],
})
export class WorkerModule {}
