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
import { InfrastructureStubsModule } from './infrastructure/stubs/infrastructure-stubs.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateApiEnv,
    }),
    DatabaseModule,
    InfrastructureStubsModule,
  ],
})
export class WorkerModule {}
